import assert from 'node:assert/strict';
import test from 'node:test';
import { SessionObservation } from '../web/host-state.js';

// Native Host 0.12.11 observation shapes, with deterministic module interleavings.
// These do not stand in for a real Host/browser integration run.
const session = { host_id: 'host', host_incarnation: 'incarnation', agent_id: 'agent', session_id: 'session' };
const turn = (id = 'turn') => ({ ...session, load_id: 'load', turn_id: id });
const model = (id = 'turn', response_index = 0) => ({ ...turn(id), response_index });
const tool = (id = 'turn') => ({ ...turn(id), tool_call_id: 'call' });
const when = '2026-11-25T00:00:00Z';
const bytes = text => new TextEncoder().encode(text).length;
const call = { type: 'tool_call', data: { tool_call_id: 'call', name: 'bash', arguments: { command: 'printf output' } } };
const response = content => ({ content, finish_reason: content.some(part => part.type === 'tool_call') ? 'tool_calls' : 'stop', usage: { input_tokens: 2, output_tokens: 1 } });
const assistant = (position, id = 'turn', content = [call]) => ({ kind: 'assistant', position, recorded_at: when, turn_id: id, response_index: 0, response: response(content) });
const finalResult = { outcome: 'failed', output: { content: 'canonical failure reason🙂\n' } };
const resultRecord = (position = 2, id = 'turn') => ({ kind: 'tool_result', position, recorded_at: when, turn_id: id, tool_call_id: 'call', name: 'bash', result: finalResult });
const history = (items, next_cursor = null, upper_bound = 200) => ({ ...session, data: { items, next_cursor, upper_bound } });
const delta = (identity, channel, start, text) => ({ ...identity, kind: identity.tool_call_id ? 'toolcall.output.delta' : 'model.output.delta', data: { channel, start, end: start + bytes(text), text } });
const toolState = (id = 'turn', state = 'running') => ({ ...tool(id), kind: 'toolcall.state', data: { runner_revision: 5, response_index: 0, name: 'bash', state, progress: null, outcome: state === 'finished' ? 'failed' : null } });
function turnState(id, finished = false, history_position) {
  return { ...turn(id), kind: 'turn.state', data: { state: finished ? 'finished' : 'running', runner_revision: 5, config_revision: 1,
    history_position, recorded_at: finished ? when : undefined, finished_at: finished ? when : undefined, outcome: finished ? 'completed' : null,
    persistence: finished ? 'persisted' : 'pending', requests: 1, tool_rounds: finished ? 1 : 0, phase: finished ? null : 'model', model_retry: null,
    model_attempts: [1], fault: null, persistence_fault: null, cleanup_faults: [] } };
}

function runningTool() {
  const view = new SessionObservation(session);
  view.event(toolState());
  view.event({ ...tool(), kind: 'toolcall.started', data: { name: 'bash', arguments: call.data.arguments } });
  view.event({ ...model(), kind: 'model.response.finished', data: { history_position: 1, recorded_at: when, result: response([call]), output_positions: [] } });
  view.render();
  view.event(delta(tool(), 'stdout', 0, '已显示 output🙂\n'));
  return view;
}

test('canonical tool-call reconstruction retains the already displayed live output across history rebuilds', () => {
  const view = runningTool(), shown = view.render().blocks.find(b => b.type === 'tool');
  assert.equal(shown.output_text, '已显示 output🙂\n');
  for (const item of [assistant(1), { kind: 'user', position: 0, message_id: 'message', source: { kind: 'user' }, text: 'prompt' }]) {
    view.historyPage(history([item]));
    const rebuilt = view.render().blocks.filter(b => b.type === 'tool');
    assert.equal(rebuilt.length, 1); assert.equal(rebuilt[0].output_text, shown.output_text);
    assert.equal(rebuilt[0].state, 'running'); assert.equal(rebuilt[0].tool_call_id, 'call');
  }
});

test('a canonical tool result remains authoritative over older live state and late stream output', () => {
  const view = runningTool(); view.render();
  view.historyPage(history([resultRecord()]));
  let block = view.render().blocks.find(b => b.type === 'tool');
  assert.equal(block.output_text, finalResult.output.content); assert.equal(block.state, 'failed');
  view.event(delta(tool(), 'stdout', bytes('已显示 output🙂\n'), 'late stream text'));
  block = view.render().blocks.find(b => b.type === 'tool');
  assert.equal(block.result, finalResult); assert.equal(block.output_text, finalResult.output.content); assert.equal(block.state, 'failed');
  view.historyPage(history([assistant(1)]));
  block = view.render().blocks.find(b => b.type === 'tool');
  assert.equal(block.result, finalResult); assert.equal(block.output_text, finalResult.output.content); assert.equal(block.state, 'failed');
});

test('completed baseline sources outside the latest 120 history records stay out of the live tail and page in once', () => {
  const view = new SessionObservation(session), initial_states = [], output_positions = [], records = [];
  for (let index = 0; index <= 60; index++) {
    const id = 'saved-' + index, position = records.length;
    records.push(assistant(position, id, index ? [{ type: 'text', data: 'saved response ' + index }] : [call]));
    if (!index) records.push(resultRecord(records.length, id));
    const end = records.length;
    records.push({ kind: 'turn_finished', position: end, recorded_at: when, finished_at: when, turn_id: id, outcome: 'completed', reason: null });
    initial_states.push(turnState(id, true, end));
    output_positions.push({ ...model(id), kind: 'model', channel: 'text', end: bytes('retained response ' + index) });
  }
  initial_states.push(toolState('saved-0', 'finished'));
  output_positions.push({ ...tool('saved-0'), kind: 'toolcall', channel: 'stdout', end: bytes('retained stdout') });
  view.baseline({ initial_states, output_positions });
  for (const position of output_positions) view.buffer(position, position.channel).add(position, { channel: position.channel, start: 0, end: position.end,
    text: position.tool_call_id ? 'retained stdout' : 'retained response ' + position.turn_id.slice('saved-'.length) });
  view.toolSnapshot({ ...tool('saved-0'), data: { ...toolState('saved-0', 'finished').data, arguments: call.data.arguments, result: finalResult } });
  view.historyPage(history(records.slice(-120), 'opaque-older', records.length));
  let blocks = view.render().blocks;
  assert.equal(blocks.some(b => b.turn_id === 'saved-0'), false, 'retained old models, tools and terminal facts are not live rows');
  assert.equal(blocks.some(b => b.streaming), false);
  assert.equal(blocks.length, 121, 'only the captured 120 records and pagination marker are visible');
  view.historyPage(history(records.slice(0, -120), null, records.length), true);
  blocks = view.render().blocks;
  const old = blocks.filter(b => b.turn_id === 'saved-0');
  assert.deepEqual(old.map(b => b.type), ['assistant', 'tool', 'turn_end']);
  assert.equal(old[0].streaming, false); assert.equal(old[1].output_text, finalResult.output.content);
  assert.deepEqual(blocks.slice(0, 3), old, 'older content appears in its canonical position, not at the end');
});

test('an actually active baseline model and running tool keep their live output and streaming status', () => {
  const view = new SessionObservation(session), modelPosition = { ...model(), kind: 'model', channel: 'text', end: bytes('active🙂') },
    toolPosition = { ...tool(), kind: 'toolcall', channel: 'stdout', end: bytes('stdout🙂') };
  view.baseline({ initial_states: [turnState('turn'), toolState()], output_positions: [modelPosition, toolPosition] });
  for (const [position, text] of [[modelPosition, 'active🙂'], [toolPosition, 'stdout🙂']]) {
    view.buffer(position, position.channel).add(position, { channel: position.channel, start: 0, end: position.end, text });
  }
  view.historyPage(history([]));
  let blocks = view.render().blocks;
  assert.equal(blocks.find(b => b.type === 'assistant').text, 'active🙂');
  assert.equal(blocks.find(b => b.type === 'assistant').streaming, true);
  assert.equal(blocks.find(b => b.type === 'tool').output_text, 'stdout🙂');
  assert.equal(blocks.find(b => b.type === 'tool').state, 'running');
  view.event(delta(model(), 'text', bytes('active🙂'), ' next'));
  blocks = view.render().blocks; assert.equal(blocks.find(b => b.type === 'assistant').text, 'active🙂 next');
  assert.equal(blocks.find(b => b.type === 'assistant').streaming, true);
});

test('a partial model observed live remains readable when its Turn later fails', () => {
  const view = new SessionObservation(session);
  view.event(turnState('turn'));
  view.event(delta(model(), 'text', 0, 'partial answer🙂')); view.render();
  view.event({ ...turn(), kind: 'turn.finished', data: { ...turnState('turn', true).data, outcome: 'failed', fault: { message: 'stream failed' } } });
  const blocks = view.render().blocks;
  assert.equal(blocks.find(b => b.type === 'assistant').text, 'partial answer🙂');
  assert.equal(blocks.find(b => b.type === 'assistant').streaming, false);
  assert.equal(blocks.find(b => b.type === 'turn_end').outcome, 'failed');
});

test('same-view baseline recovery preserves a live failed partial before canonical history is available', () => {
  const view = new SessionObservation(session), text = 'already observed partial🙂';
  view.event(turnState('turn')); view.event(delta(model(), 'text', 0, text)); view.render();
  const terminal = turnState('turn', true, 100); terminal.data.outcome = 'failed'; terminal.data.fault = { message: 'stream failed' };
  view.event({ ...terminal, kind: 'turn.finished' });
  const partial = view.render().blocks.find(b => b.type === 'assistant'); assert.equal(partial.text, text);
  view.baseline({ initial_states: [terminal], output_positions: [{ ...model(), kind: 'model', channel: 'text', end: bytes(text) }] });
  view.historyPage(history([]));
  const recovered = view.render().blocks.find(b => b.type === 'assistant');
  assert.equal(recovered?.text, text, 'a rebaseline does not silently hide previously observed partial output');
  assert.equal(recovered.streaming, false);
});

test('a finished baseline without a native history position preserves retained model and tool text', () => {
  const view = new SessionObservation(session), terminal = turnState('turn', true), text = 'unsaved partial🙂', stdout = 'retained tool output🙂';
  terminal.data.outcome = 'failed'; terminal.data.persistence = 'failed'; terminal.data.persistence_fault = { message: 'history save failed' };
  view.baseline({ initial_states: [terminal, toolState('turn', 'finished')], output_positions: [
    { ...model(), kind: 'model', channel: 'text', end: bytes(text) }, { ...tool(), kind: 'toolcall', channel: 'stdout', end: bytes(stdout) },
  ] });
  for (const [identity, channel, body] of [[model(), 'text', text], [tool(), 'stdout', stdout]]) {
    view.buffer(identity, channel).add(identity, { channel, start: 0, end: bytes(body), text: body });
  }
  view.historyPage(history([]));
  const blocks = view.render().blocks;
  assert.equal(blocks.find(b => b.type === 'assistant')?.text, text);
  assert.equal(blocks.find(b => b.type === 'assistant').streaming, false);
  assert.equal(blocks.find(b => b.type === 'tool')?.output_text, stdout);
  assert.equal(blocks.find(b => b.type === 'turn_end')?.outcome, 'failed');
});
