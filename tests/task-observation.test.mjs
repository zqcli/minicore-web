import assert from 'node:assert/strict';
import test from 'node:test';
import { TaskObservation } from '../web/task-observation.js';

const identity = { host_id: 'host', host_incarnation: 'inc', agent_id: 'agent', session_id: 'child' };
const modelSource = { ...identity, turn_id: 'turn', load_id: 'load', response_index: 0 };
const session = { ...identity, kind: 'session.state', data: { controller_revision: 1, runner_revision: 1, load_id: 'load', active_turn_id: 'turn', lifecycle: 'open', pending_interactions: [], scheduling: 'auto' } };
const tick = () => new Promise(resolve => setImmediate(resolve));
const history = (items = [], next_cursor = null) => ({ ...identity, data: { items, upper_bound: 10, next_cursor } });
const delta = (text, start = 0) => ({ ...modelSource, kind: 'model.output.delta', data: { channel: 'text', start, end: start + Buffer.byteLength(text), text } });
const toolSource = { ...identity, turn_id: 'turn', load_id: 'load', tool_call_id: 'tool' };
const toolState = revision => ({ ...toolSource, kind: 'toolcall.state', data: { runner_revision: revision, response_index: 0, name: 'bash', state: 'running' } });
const toolSnapshot = (revision, command = 'command-' + revision) => ({ ...toolSource, data: { runner_revision: revision, response_index: 0, name: 'bash', state: 'running', arguments: { command } } });
function fixture({ positions = [], states = [session], page = history(), call } = {}) {
  const calls = [], streams = [], updates = [];
  const client = { online: true, async subscribe(request, callbacks) {
    calls.push({ method: 'events.subscribe', request });
    const stream = { ...callbacks, ended: false, async close() { this.ended = true; } };
    streams.push(stream); callbacks.onBaseline({ initial_states: states, output_positions: positions }); return stream;
  }, async call(method, params) {
    calls.push({ method, params });
    if (call) { const answer = call(method, params); if (answer !== undefined) return answer; }
    if (method === 'session.get') return { id: identity.session_id, agent_id: identity.agent_id, title: 'Child' };
    if (method === 'session.history.read') return page;
    throw new Error('Unexpected read: ' + method);
  } };
  let current = true;
  const viewer = new TaskObservation(client, identity, data => updates.push(data), () => current);
  return { viewer, calls, streams, updates, client, obsolete: () => { current = false; } };
}

test('child preview subscribes and reads real source data without writes or parent navigation', async () => {
  const f = fixture(); await f.viewer.ready;
  f.streams[0].onEvent(delta('Live child 中文🙂'));
  assert.equal(f.updates.at(-1).blocks[0].text, 'Live child 中文🙂');
  assert.equal(f.updates.at(-1).status.turn_id, 'turn');
  assert.ok(f.calls.every(c => ['events.subscribe', 'session.get', 'session.history.read'].includes(c.method)));
  f.viewer.close(); assert.equal(f.streams[0].ended, true);
  const count = f.updates.length; f.streams[0].onEvent(delta('late'));
  assert.equal(f.updates.length, count);
});

test('child output repair tolerates overlap while retaining exact UTF-8 text', async () => {
  const read = Promise.withResolvers(), text = '中文🙂 complete';
  const f = fixture({ positions: [{ ...modelSource, kind: 'model', channel: 'text', end: Buffer.byteLength(text) }],
    call: method => method === 'turn.output.read' ? read.promise : undefined });
  await f.viewer.ready; await tick();
  f.streams[0].onEvent(delta(text));
  read.resolve({ ...modelSource, data: delta(text).data }); await tick();
  assert.equal(f.updates.at(-1).blocks[0].text, text); assert.equal(f.updates.at(-1).error, '');
  assert.equal(f.calls.filter(c => c.method === 'turn.output.read').length, 1);
  f.viewer.close();
});

for (const failure of [false, true]) test(`closing a child preview discards an in-flight output ${failure ? 'failure' : 'success'}`, async () => {
  const read = Promise.withResolvers();
  const f = fixture({ positions: [{ ...modelSource, kind: 'model', channel: 'text', end: 3 }], call: method => method === 'turn.output.read' ? read.promise : undefined });
  await f.viewer.ready; await tick(); f.viewer.close(); const count = f.updates.length;
  if (failure) read.reject(new Error('late failure')); else read.resolve({ ...modelSource, data: delta('old').data });
  await tick(); assert.equal(f.updates.length, count);
});

test('explicit preview refresh replaces the old reader and prevents stale snapshot installation', async () => {
  const page = Promise.withResolvers(), f = fixture({ page: page.promise });
  await tick(); const first = f.streams[0];
  const refreshed = f.viewer.refresh(); await tick();
  page.resolve(history([{ kind: 'user', position: 1, turn_id: 'turn', text: 'Native child prompt', source: { kind: 'user' } }]));
  await f.viewer.ready; await refreshed;
  assert.equal(first.ended, true); assert.equal(f.streams.length, 2);
  assert.equal(f.updates.at(-1).blocks[0].text, 'Native child prompt');
  assert.equal(f.calls.filter(c => c.method === 'events.subscribe').length, 2);
  f.viewer.close();
});

test('preview history retains opaque cursor and fixed upper bound across backward pages', async () => {
  const cursor = 'native:opaque/早期', f = fixture({ page: history([], cursor), call: (method, params) => {
    if (method === 'session.history.read' && params.request.cursor) {
      assert.equal(params.request.cursor, cursor); assert.equal(params.request.direction, 'backward');
      return history([{ kind: 'user', position: 1, turn_id: 'old', text: 'Earlier' }]);
    }
  } });
  await f.viewer.ready; assert.equal(f.updates.at(-1).hasEarlier, true);
  assert.equal(await f.viewer.loadOlder(), true); assert.equal(f.updates.at(-1).hasEarlier, false); assert.equal(f.updates.at(-1).blocks[0].text, 'Earlier');
  assert.equal(await f.viewer.loadOlder(), false, 'no cursor means no page was installed');
  f.viewer.close();
});

for (const kind of ['error', 'different source']) test(`failed older history (${kind}) returns false despite live growth`, async () => {
  const pending = Promise.withResolvers(), cursor = 'older:opaque';
  const f = fixture({ page: history([], cursor), call: (method, params) =>
    method === 'session.history.read' && params.request.cursor ? pending.promise : undefined });
  try {
    await f.viewer.ready;
    const older = f.viewer.loadOlder();
    assert.equal(await f.viewer.loadOlder(), false, 'a second concurrent request is not a completed read');
    f.streams[0].onEvent(delta('Live child 中文🙂'));
    if (kind === 'error') pending.reject(new Error('Earlier history unavailable'));
    else pending.resolve({ ...history([{ kind: 'user', position: 1, turn_id: 'wrong-turn', text: 'Wrong child' }]), session_id: 'wrong-child' });
    assert.equal(await older, false);
    assert.match(f.updates.at(-1).error, kind === 'error' ? /Earlier history unavailable/ : /different source/);
    assert.ok(f.updates.at(-1).blocks.some(b => b.text === 'Live child 中文🙂'));
    assert.ok(!f.updates.at(-1).blocks.some(b => b.text === 'Wrong child'));
    assert.equal(f.updates.at(-1).hasEarlier, true, 'a failed page leaves its captured cursor intact');
  } finally { pending.resolve(history()); f.viewer.close(); }
});

test('a history page abandoned by refresh returns false and never installs', async () => {
  const pending = Promise.withResolvers(), cursor = 'older:opaque';
  const f = fixture({ page: history([], cursor), call: (method, params) =>
    method === 'session.history.read' && params.request.cursor ? pending.promise : undefined });
  try {
    await f.viewer.ready; const older = f.viewer.loadOlder();
    await f.viewer.refresh();
    pending.resolve(history([{ kind: 'user', position: 1, turn_id: 'old', text: 'Obsolete page' }]));
    assert.equal(await older, false);
    assert.ok(!f.updates.at(-1).blocks.some(b => b.text === 'Obsolete page'));
  } finally { pending.resolve(history()); f.viewer.close(); }
});

test('released child history and subscription resync stay explicit without polling or business retries', async () => {
  const f = fixture({ call: method => { if (method === 'session.history.read') throw new Error('History released'); } });
  await f.viewer.ready; assert.equal(f.updates.at(-1).error, 'History released');
  const calls = f.calls.length; await tick(); assert.equal(f.calls.length, calls);
  f.streams[0].onResync({ message: 'Native resync required' });
  assert.match(f.updates.at(-1).error, /Native resync required/); assert.equal(f.calls.length, calls);
  f.viewer.close();
});

test('connection replacement abandons a pending preview and unsubscribes its registration', async () => {
  const page = Promise.withResolvers(), f = fixture({ page: page.promise }); await tick();
  f.obsolete(); const count = f.updates.length; page.resolve(history()); await f.viewer.ready;
  assert.equal(f.updates.length, count); assert.equal(f.streams[0].ended, true); f.viewer.close();
});

test('a mismatched child history is a protocol error, not an empty successful preview', async () => {
  const f = fixture({ page: { ...history(), session_id: 'wrong' } }); await f.viewer.ready;
  assert.match(f.updates.at(-1).error, /different source/); f.viewer.close();
});

test('tool state and interaction events during reads coalesce into nonconcurrent follow-ups', async () => {
  const reads = Array.from({ length: 3 }, () => Promise.withResolvers()); let count = 0;
  const f = fixture({ states: [session, toolState(1)], call: method => method === 'toolcall.get' ? reads[count++].promise : undefined });
  try {
    await f.viewer.ready; await tick();
    assert.equal(count, 1);
    f.streams[0].onEvent(toolState(2));
    f.streams[0].onEvent(toolState(3));
    assert.equal(count, 1, 'new events never start concurrent reads for the same native tool');
    reads[0].resolve(toolSnapshot(1, 'old command')); await tick();
    assert.equal(count, 2, 'all events during the first read require one follow-up');
    assert.equal(f.updates.at(-1).blocks.find(b => b.type === 'tool').runner_revision, 3);
    f.streams[0].onEvent(toolState(4));
    f.streams[0].onEvent({ ...toolSource, interaction_id: 'approval', kind: 'interaction.requested', data: {} });
    assert.equal(count, 2, 'interaction and state events coalesce while the follow-up is pending');
    reads[1].resolve(toolSnapshot(3, 'still old')); await tick();
    assert.equal(count, 3, 'an event during the follow-up requests a later snapshot');
    reads[2].resolve(toolSnapshot(4, 'latest command')); await tick();
    const tool = f.updates.at(-1).blocks.find(b => b.type === 'tool');
    assert.equal(tool.runner_revision, 4); assert.equal(tool.arguments.command, 'latest command');
    await tick(); assert.equal(count, 3, 'a satisfied demand does not poll');
  } finally { f.viewer.close(); for (const read of reads) read.resolve(toolSnapshot(4)); }
});

test('an interaction arriving during a matching revision read still gets a later snapshot', async () => {
  const reads = [Promise.withResolvers(), Promise.withResolvers()]; let count = 0;
  const f = fixture({ states: [session, toolState(1)], call: method => method === 'toolcall.get' ? reads[count++].promise : undefined });
  try {
    await f.viewer.ready; await tick();
    f.streams[0].onEvent({ ...toolSource, interaction_id: 'approval', kind: 'interaction.requested', data: {} });
    reads[0].resolve(toolSnapshot(1, 'before interaction')); await tick();
    assert.equal(count, 2, 'an unversioned interaction demands a read started after that event');
    reads[1].resolve(toolSnapshot(1, 'after interaction')); await tick();
    assert.equal(f.updates.at(-1).blocks.find(b => b.type === 'tool').arguments.command, 'after interaction');
    await tick(); assert.equal(count, 2);
  } finally { f.viewer.close(); for (const read of reads) read.resolve(toolSnapshot(1)); }
});

test('a stale tool snapshot without another event reports the unmet revision without polling', async () => {
  let count = 0;
  const f = fixture({ states: [session, toolState(3)], call: method => {
    if (method === 'toolcall.get') { count++; return Promise.resolve(count === 1 ? toolSnapshot(2, 'stale') : toolSnapshot(4, 'fresh')); }
  } });
  try {
    await f.viewer.ready; await tick(); await tick();
    assert.equal(count, 1, 'a stale response alone must not start an unbounded retry loop');
    assert.match(f.updates.at(-1).error, /older|stale/i);
    assert.equal(f.updates.at(-1).blocks.find(b => b.type === 'tool').runner_revision, 3);
    f.streams[0].onEvent(toolState(4)); await tick();
    assert.equal(count, 2, 'a genuinely new state event requests another snapshot');
    assert.equal(f.updates.at(-1).blocks.find(b => b.type === 'tool').arguments.command, 'fresh');
  } finally { f.viewer.close(); }
});

test('a new event delivered while reporting a stale tool read is not lost', async () => {
  const pending = Promise.withResolvers(); let count = 0, sent = false;
  const f = fixture({ states: [session, toolState(3)], call: method => {
    if (method === 'toolcall.get') return ++count === 1 ? pending.promise : Promise.resolve(toolSnapshot(4, 'fresh'));
  } });
  try {
    await f.viewer.ready;
    f.viewer.onChange = update => {
      f.updates.push(update);
      if (update.error && !sent) { sent = true; f.streams[0].onEvent(toolState(4)); }
    };
    pending.resolve(toolSnapshot(2, 'stale')); await tick();
    assert.equal(count, 2);
    assert.equal(f.updates.at(-1).blocks.find(b => b.type === 'tool').arguments.command, 'fresh');
  } finally { pending.resolve(toolSnapshot(3)); f.viewer.close(); }
});

test('a newer event can demand one follow-up after a failed tool read without retrying the failure', async () => {
  const pending = Promise.withResolvers(); let count = 0;
  const f = fixture({ states: [session, toolState(1)], call: method => {
    if (method === 'toolcall.get') return ++count === 1 ? pending.promise : Promise.resolve(toolSnapshot(2, 'fresh'));
  } });
  try {
    await f.viewer.ready; f.streams[0].onEvent(toolState(2));
    pending.reject(new Error('Tool read unavailable')); await tick();
    assert.equal(count, 2, 'the follow-up belongs to the new event, not a timer');
    assert.equal(f.updates.at(-1).blocks.find(b => b.type === 'tool').arguments.command, 'fresh');
    assert.match(f.updates.at(-1).error, /Tool read unavailable/);
    await tick(); assert.equal(count, 2);
  } finally { pending.resolve(toolSnapshot(2)); f.viewer.close(); }
});

test('a tool snapshot from another native tool cannot satisfy the original read', async () => {
  const f = fixture({ states: [session, toolState(1)], call: method => method === 'toolcall.get'
    ? Promise.resolve({ ...toolSnapshot(9, 'wrong tool'), tool_call_id: 'other' }) : undefined });
  try {
    await f.viewer.ready; await tick();
    assert.match(f.updates.at(-1).error, /different source/);
    assert.equal(f.updates.at(-1).blocks.some(b => b.tool_call_id === 'other'), false);
  } finally { f.viewer.close(); }
});

for (const change of ['close', 'refresh']) test(`${change} drops obsolete tool follow-up demand and results`, async () => {
  const reads = [Promise.withResolvers(), Promise.withResolvers()]; let count = 0;
  const f = fixture({ call: method => method === 'toolcall.get' ? reads[count++].promise : undefined });
  try {
    await f.viewer.ready;
    f.streams[0].onEvent(toolState(1)); f.streams[0].onEvent(toolState(2));
    assert.equal(count, 1);
    if (change === 'close') f.viewer.close();
    else {
      await f.viewer.refresh();
      f.streams[1].onEvent(toolState(3)); assert.equal(count, 2);
    }
    const before = f.updates.length;
    reads[0].resolve(toolSnapshot(1, 'obsolete')); await tick();
    assert.equal(f.updates.length, before); assert.equal(count, change === 'close' ? 1 : 2);
    if (change === 'refresh') {
      reads[1].resolve(toolSnapshot(3, 'current')); await tick();
      assert.equal(f.updates.at(-1).blocks.find(b => b.type === 'tool').arguments.command, 'current');
    }
  } finally { f.viewer.close(); for (const read of reads) read.resolve(toolSnapshot(3)); }
});

for (const kind of ['model', 'tool']) test(`${kind} baseline output repairs while history fails, preserving UTF-8 offsets and the fault`, async () => {
  const page = Promise.withResolvers(), first = Promise.withResolvers();
  const source = kind === 'model' ? modelSource : toolSource, channel = kind === 'model' ? 'text' : 'stdout';
  const method = kind === 'model' ? 'turn.output.read' : 'toolcall.output.read', text = '中文🙂', end = Buffer.byteLength(text);
  let count = 0;
  const f = fixture({ states: kind === 'model' ? [session] : [session, toolState(1)], positions: [{ ...source, kind: kind === 'model' ? 'model' : 'toolcall', channel, end }],
    call: (name, params) => {
      if (name === 'session.history.read') return page.promise;
      if (name === 'toolcall.get') return Promise.resolve(toolSnapshot(1));
      if (name === method) {
        count++;
        if (count === 1) return first.promise;
        assert.equal(count, 2); assert.equal(params.request.start, Buffer.byteLength('中文'));
        return Promise.resolve({ ...source, data: { channel, start: Buffer.byteLength('中文'), end, text: '🙂' } });
      }
    } });
  try {
    await tick();
    assert.equal(count, 1, 'the output read starts before pending history settles');
    assert.deepEqual(f.calls.find(c => c.method === method).params.request, { channel, start: 0, end, max_bytes: 65536 });
    page.reject(new Error('History released')); await f.viewer.ready;
    assert.equal(f.updates.at(-1).error, 'History released');
    f.streams[0].onEvent({ ...source, kind: kind === 'model' ? 'model.output.delta' : 'toolcall.output.delta',
      data: { channel, start: 0, end: Buffer.byteLength('中'), text: '中' } });
    assert.equal(count, 1, 'overlapping live output does not start a concurrent repair');
    first.resolve({ ...source, data: { channel, start: 0, end: Buffer.byteLength('中文'), text: '中文' } });
    await tick(); await tick();
    const block = f.updates.at(-1).blocks.find(b => b.type === (kind === 'model' ? 'assistant' : 'tool'));
    assert.equal(kind === 'model' ? block.text : block.output_text, text);
    assert.equal(f.updates.at(-1).blocks.filter(b => b.type === (kind === 'model' ? 'assistant' : 'tool')).length, 1);
    assert.equal(f.updates.at(-1).error, 'History released', 'successful output does not hide the history fault');
    assert.equal(count, 2);
    assert.ok(f.calls.every(c => ['events.subscribe', 'session.get', 'session.history.read', 'toolcall.get', method].includes(c.method)));
  } finally { page.resolve(history()); first.resolve({ ...source, data: { channel, start: 0, end, text } }); f.viewer.close(); await f.viewer.ready; }
});

test('baseline output completing after canonical history does not duplicate the assistant message', async () => {
  const pending = Promise.withResolvers(), text = '历史输出🙂';
  const f = fixture({ positions: [{ ...modelSource, kind: 'model', channel: 'text', end: Buffer.byteLength(text) }],
    page: history([{ kind: 'assistant', position: 1, turn_id: modelSource.turn_id, response_index: modelSource.response_index,
      response: { content: [{ type: 'text', data: text }] } }]),
    call: method => method === 'turn.output.read' ? pending.promise : undefined });
  try {
    await f.viewer.ready;
    pending.resolve({ ...modelSource, data: delta(text).data }); await tick();
    const assistants = f.updates.at(-1).blocks.filter(b => b.type === 'assistant');
    assert.equal(assistants.length, 1); assert.equal(assistants[0].text, text);
  } finally { pending.resolve({ ...modelSource, data: delta(text).data }); f.viewer.close(); }
});

test('history remains available when child metadata fails independently', async () => {
  const f = fixture({ page: history([{ kind: 'user', position: 1, turn_id: 'turn', text: 'Readable history' }]),
    call: method => { if (method === 'session.get') throw new Error('Metadata unavailable'); } });
  try {
    await f.viewer.ready;
    assert.equal(f.updates.at(-1).error, 'Metadata unavailable');
    assert.equal(f.updates.at(-1).historyReady, true, 'metadata failure does not hide successfully installed canonical history');
    assert.ok(f.updates.at(-1).blocks.some(b => b.text === 'Readable history'));
  } finally { f.viewer.close(); }
});

test('a history fault is published without waiting for an unrelated pending metadata read', async () => {
  const info = Promise.withResolvers();
  const f = fixture({ call: method => {
    if (method === 'session.get') return info.promise;
    if (method === 'session.history.read') throw new Error('History released');
  } });
  try {
    await tick();
    assert.match(f.updates.at(-1).error, /History released/);
    info.resolve({ id: identity.session_id, agent_id: identity.agent_id, title: 'Available metadata' });
    await f.viewer.ready;
    assert.equal(f.updates.at(-1).info.title, 'Available metadata');
    assert.match(f.updates.at(-1).error, /History released/);
  } finally { info.resolve({ id: identity.session_id, agent_id: identity.agent_id }); f.viewer.close(); await f.viewer.ready; }
});

test('history and output faults both remain visible when their reads fail independently', async () => {
  const pending = Promise.withResolvers(); pending.promise.catch(() => {});
  const f = fixture({ positions: [{ ...modelSource, kind: 'model', channel: 'text', end: 3 }], call: method => {
    if (method === 'session.history.read') throw new Error('History released');
    if (method === 'turn.output.read') return pending.promise;
  } });
  try {
    await f.viewer.ready; assert.match(f.updates.at(-1).error, /History released/);
    pending.reject(new Error('Output unavailable')); await tick();
    assert.match(f.updates.at(-1).error, /History released/);
    assert.match(f.updates.at(-1).error, /Output unavailable/);
  } finally { pending.resolve({ ...modelSource, data: { channel: 'text', start: 0, end: 3, text: 'old' } }); f.viewer.close(); }
});
