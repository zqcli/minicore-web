import assert from 'node:assert/strict';
import test from 'node:test';
import { createStore } from '../web/core.js';
import { HostApplication } from '../web/host-app.js';
import { SessionObservation } from '../web/host-state.js';
import { sourceKey } from '../web/host.js';

// Scripted RPC/event boundaries exercise observation races, not live Host/provider
// execution or a model retry that replaces previously emitted partial output.
const session = { host_id: 'host', host_incarnation: 'incarnation', agent_id: 'agent', session_id: 'session-a' };
const model = { ...session, load_id: 'load-a', turn_id: 'turn-a', response_index: 0 };
const tool = { ...session, load_id: 'load-a', turn_id: 'turn-a', tool_call_id: 'tool-a' };
const byteLength = text => new TextEncoder().encode(text).length;
const channelOf = source => source.tool_call_id ? 'stdout' : 'text';
const methodOf = source => source.tool_call_id ? 'toolcall.output.read' : 'turn.output.read';
const delta = (source, start, text) => ({ ...source, kind: source.tool_call_id ? 'toolcall.output.delta' : 'model.output.delta',
  data: { channel: channelOf(source), start, end: start + byteLength(text), text } });
const reply = (source, start, text, has_more = false) => ({ ...source,
  data: { channel: channelOf(source), start, end: start + byteLength(text), text, has_more } });
const bufferOf = (observation, source) => observation.outputSources.get(sourceKey(source)).get(channelOf(source));

function observe(source, end) {
  const observation = new SessionObservation(source);
  const initial_states = [{ ...source, kind: 'session.state', data: {
    controller_revision: 1, runner_revision: 1, load_id: source.load_id, active_turn_id: source.turn_id,
    lifecycle: 'open', scheduling: 'auto', residency: 'loaded', pending_interactions: [],
    next_step: [], next_turn: [], compaction: null,
  } }];
  if (source.tool_call_id) initial_states.push({ ...source, kind: 'toolcall.state',
    data: { runner_revision: 1, response_index: 0, name: 'bash', state: 'running', outcome: null, progress: null } });
  observation.baseline({ initial_states, output_positions: [{ ...source, kind: source.tool_call_id ? 'toolcall' : 'model', channel: channelOf(source), end }] });
  return observation;
}

function scriptedClient(source, respond) {
  const calls = [];
  const client = { online: true, info: { host_id: source.host_id, host_incarnation: source.host_incarnation, can_operate: true },
    call(method, params) {
      calls.push({ method, params: structuredClone(params) });
      assert.equal(method, methodOf(source), 'repair must issue only a native output observation read');
      return respond(params, calls.length);
    } };
  return { client, calls };
}

function foreground(app, store, observation) {
  const target = observation.identity;
  app.observation = observation;
  store.sid = target.session_id;
  store.state.host = { host_id: target.host_id, host_incarnation: target.host_incarnation };
  store.state.session = { ...target, id: target.session_id };
  store.state.sessions = [store.state.session];
  app.project();
}

function setup(source, end, respond) {
  const store = createStore(), effects = [];
  store.state = { host: {}, can_operate: true, agents: [], sessions: [], session: null, queue: [], status: {}, background: {} };
  const app = new HostApplication(store, (_, effect) => effects.push(effect));
  const { client, calls } = scriptedClient(source, respond), observation = observe(source, end);
  app.client = client;
  foreground(app, store, observation);
  effects.length = 0;
  return { app, store, client, calls, observation, effects, buffer: bufferOf(observation, source) };
}

function repair(harness) {
  harness.app.repairOutputs(harness.observation);
  assert.equal(harness.app.work.size, 1, 'one observation read should be in flight');
  return [...harness.app.work.values()][0];
}

function assertRead(call, source, start, end) {
  assert.deepEqual(call, { method: methodOf(source), params: {
    target: { agent_id: source.agent_id, session_id: source.session_id },
    ...(source.tool_call_id ? { tool: { turn_id: source.turn_id, tool_call_id: source.tool_call_id } }
      : { turn_id: source.turn_id, response_index: source.response_index }),
    request: { channel: channelOf(source), start, end, max_bytes: 65536 },
  } });
}

for (const [name, source] of [['model', model], ['tool', tool]]) {
  test(`${name} output accepts a late read fully consumed by a live Unicode delta`, async () => {
    const pending = Promise.withResolvers();
    const h = setup(source, 6, () => pending.promise);
    const work = repair(h);
    await Promise.resolve();
    assertRead(h.calls[0], source, 0, 6);

    h.app.event(delta(source, 0, '你好'));
    assert.equal(h.buffer.text, '你好');
    assert.equal(h.buffer.position, 6);
    pending.resolve(reply(source, 0, '你好'));
    await work;

    assert.equal(h.buffer.fault, null, 'a successful overlapping read is not an unavailable source');
    assert.equal(h.buffer.text, '你好', 'overlap must neither duplicate nor replace live content');
    assert.equal(h.buffer.position, byteLength('你好'));
    assert.equal(h.buffer.nextRead(), null);
    assert.equal(h.store.blocks.some(block => block.recovery), false);
    assert.equal(h.calls.length, 1, 'already observed bytes do not need another read');
    assert.equal(h.app.work.size, 0);
  });

  test(`${name} output accepts an already consumed partial page and reads the remaining UTF-8 gap`, async () => {
    const pending = Promise.withResolvers();
    // The real Host's 65536-byte page stops before the next three-byte scalar.
    const page = '你'.repeat(Math.floor(65536 / byteLength('你'))), livePrefix = page + '好';
    const remainingStart = byteLength(livePrefix), end = remainingStart + byteLength('🙂');
    assert.equal(byteLength(page), 65535);
    const h = setup(source, end, (_params, count) => {
      if (count === 1) return pending.promise;
      assert.equal(count, 2, 'only the remaining gap should be read');
      return Promise.resolve(reply(source, remainingStart, '🙂'));
    });
    const work = repair(h);
    await Promise.resolve();
    assertRead(h.calls[0], source, 0, end);

    h.app.event(delta(source, 0, livePrefix));
    // This valid short page ends behind the live watermark. Its has_more does
    // not require replaying the prefix already consumed from the event stream.
    pending.resolve(reply(source, 0, page, true));
    await work;

    assert.equal(h.buffer.fault, null, 'a consumed partial page must not prevent subsequent gap reads');
    assert.equal(h.calls.length, 2);
    assertRead(h.calls[1], source, remainingStart, end);
    assert.equal(h.buffer.text, livePrefix + '🙂');
    assert.equal(h.buffer.position, end);
    assert.equal(h.buffer.nextRead(), null);
    assert.equal(h.app.work.size, 0);
  });

  test(`${name} output still reports a truly non-advancing read without retrying it`, async () => {
    const pending = Promise.withResolvers();
    const h = setup(source, 6, (_params, count) => {
      assert.equal(count, 1, 'a stalled source must not cause an unbounded read loop');
      return pending.promise;
    });
    const work = repair(h);
    await Promise.resolve();
    assertRead(h.calls[0], source, 0, 6);
    // Deliberately stalled server response: no event supplied the missing bytes.
    pending.resolve(reply(source, 0, ''));
    await work;

    assert.match(h.buffer.fault?.message || '', /Host output read did not advance/);
    assert.ok(h.store.blocks.some(block => block.recovery?.reason === h.buffer.fault.message), 'a real recovery fault is visible after incremental projection');
    assert.equal(h.buffer.text, '');
    assert.equal(h.buffer.position, 0);
    assert.equal(h.calls.length, 1);
    assert.equal(h.buffer.nextRead(), null);
    assert.equal(h.app.work.size, 0);
  });
}

for (const change of ['navigation', 'reconnect']) for (const outcome of ['success', 'failure']) {
  test(`${change} discards an obsolete output read ${outcome} without projecting it onto the new target`, async () => {
    const pending = Promise.withResolvers();
    const h = setup(model, 6, () => pending.promise);
    const work = repair(h);
    await Promise.resolve();
    assertRead(h.calls[0], model, 0, 6);

    const nextSource = change === 'navigation' ? { ...model, session_id: 'session-b', load_id: 'load-b', turn_id: 'turn-b' }
      : { ...model, host_incarnation: 'new-incarnation', load_id: 'new-load', turn_id: 'new-turn' };
    const nextObservation = observe(nextSource, 0);
    nextObservation.event(delta(nextSource, 0, '保留🙂'));
    let replacement;
    if (change === 'reconnect') {
      replacement = scriptedClient(nextSource, () => { throw new Error('Old repair retargeted to the replacement connection'); });
      h.app.client = replacement.client;
    }
    // Select the new observation directly to isolate the async read boundary,
    // rather than mocking the separate navigation/initialization RPC workflow.
    foreground(h.app, h.store, nextObservation);
    const visible = structuredClone(h.store.blocks);
    h.effects.length = 0;
    if (outcome === 'success') pending.resolve(reply(model, 0, '你好'));
    else pending.reject(new Error('Obsolete output read failed'));
    await work;

    assert.equal(bufferOf(nextObservation, nextSource).text, '保留🙂');
    assert.equal(bufferOf(nextObservation, nextSource).fault, null);
    assert.deepEqual(h.store.blocks, visible);
    assert.equal(h.buffer.text, '', 'obsolete responses should not be installed after leaving their observation');
    assert.equal(h.buffer.fault, null, 'an obsolete failure must not be installed after leaving its observation');
    assert.equal(h.effects.length, 0, 'an obsolete read must not refresh the replacement view');
    assertRead(h.calls[0], model, 0, 6);
    assert.equal(h.calls.length, 1);
    if (replacement) assert.equal(replacement.calls.length, 0);
    assert.equal(h.app.work.size, 0);
  });
}

for (const [name, source] of [['model', model], ['tool', tool]]) for (const outcome of ['success', 'failure']) {
  test(`${name} explicit recovery retries a failed observation read once: ${outcome}`, async () => {
    const timeout = Object.assign(new Error('Output observation timed out'), { kind: 'timeout' });
    const h = setup(source, 6, (_params, count) => {
      if (count === 1 || outcome === 'failure') return Promise.reject(timeout);
      assert.equal(count, 2, 'explicit recovery issues one new read, never a business write');
      return Promise.resolve(reply(source, 0, '你好'));
    });
    h.app.stream = { ended: false };
    await repair(h);
    assert.equal(h.buffer.fault.message, timeout.message);
    assert.ok(h.store.state.observation_error, 'the user gets a Refresh view recovery entry');
    assert.equal(h.calls.length, 1, 'a failed read is not automatically retried');
    let snapshots = 0;
    // Isolate the recovery decision from the separately integrated native
    // subscribe/history/snapshot workflow. The subscription is still healthy.
    h.app.openSession = async target => {
      assert.equal(target.session_id, source.session_id);
      assert.equal(target.agent_id, source.agent_id);
      snapshots++;
      // A native re-subscription baseline resets read faults for retained sources;
      // openSession then runs normal range repair after its snapshot reads.
      h.observation.baseline({ initial_states: [], output_positions: [{ ...source,
        kind: source.tool_call_id ? 'toolcall' : 'model', channel: channelOf(source), end: 6 }] });
      h.app.repairOutputs(h.observation);
    };
    await h.app.recover();
    await Promise.all([...h.app.work.values()]);
    assert.equal(snapshots, 1, 'refresh the original Session before resuming failed reads');
    assert.equal(h.calls.length, 2);
    assertRead(h.calls[1], source, 0, 6);
    if (outcome === 'success') {
      assert.equal(h.buffer.text, '你好');
      assert.equal(h.buffer.fault, null);
      assert.equal(h.store.state.observation_error, null);
      assert.equal(h.store.blocks.some(block => block.recovery), false);
    } else {
      assert.equal(h.buffer.text, '');
      assert.equal(h.buffer.fault.message, timeout.message);
      assert.ok(h.store.state.observation_error, 'persistent native read failures stay recoverable');
    }
    assert.equal(h.app.work.size, 0);
  });
}
