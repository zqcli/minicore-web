import assert from 'node:assert/strict';
import test from 'node:test';
import { SessionObservation, mergeSessionState, statusView } from '../web/host-state.js';

const session = { host_id: 'host', host_incarnation: 'instance', agent_id: 'agent', session_id: 'session' };
const model = { ...session, turn_id: 'turn', load_id: 'load', response_index: 0 };
const delta = (start, text) => ({ ...model, kind: 'model.output.delta', data: { channel: 'text', start, end: start + new TextEncoder().encode(text).length, text } });
const history = (items, next_cursor = null, upper_bound = 10) => ({ ...session, data: { items, next_cursor, upper_bound } });

test('controller and Runner revisions merge independently within their original Load', () => {
  const current = { controller_revision: 10, runner_revision: 20, load_id: 'one', next_turn: ['latest'], pending_interactions: ['old'], compaction: null };
  const runner = mergeSessionState(current, { ...current, controller_revision: 9, runner_revision: 21, next_turn: ['stale'], pending_interactions: ['new'] });
  assert.deepEqual(runner.next_turn, ['latest']); assert.deepEqual(runner.pending_interactions, ['new']);
  const controller = mergeSessionState(runner, { ...current, controller_revision: 11, runner_revision: 19, next_turn: ['newest'], pending_interactions: ['stale'] });
  assert.deepEqual(controller.next_turn, ['newest']); assert.deepEqual(controller.pending_interactions, ['new']);
  const reloaded = mergeSessionState(controller, { ...current, controller_revision: 12, runner_revision: 1, load_id: 'two', pending_interactions: [] });
  const staleLoad = mergeSessionState(reloaded, { ...current, controller_revision: 11, runner_revision: 1000, pending_interactions: ['wrong Load'] });
  assert.equal(staleLoad.load_id, 'two'); assert.deepEqual(staleLoad.pending_interactions, []); assert.equal(staleLoad.runner_revision, 1);
});

test('canonical history replaces live content once and retains original source identities', () => {
  const view = new SessionObservation(session);
  view.event(delta(0, 'Hello ')); view.render();
  view.event({ ...model, kind: 'model.response.finished', data: { history_position: 1, recorded_at: '2026-11-14T00:00:00Z', result: { content: [{ type: 'text', data: 'Hello 世界' }], usage: { input_tokens: 4 } }, output_positions: [{ channel: 'text', end: 12 }] } });
  view.historyPage(history([{ kind: 'user', position: 0, turn_id: 'turn', text: 'Question', message_id: 'message', received_at: '2026-11-14T00:00:00Z' }, { kind: 'assistant', position: 1, turn_id: 'turn', response_index: 0, response: { content: [{ type: 'text', data: 'Hello 世界' }], usage: { input_tokens: 4 } } }]));
  let rendered = view.render();
  assert.equal(rendered.blocks.filter(b => b.type === 'assistant').length, 1);
  const canonical = rendered.blocks.find(b => b.type === 'assistant');
  assert.equal(canonical.turn_id, 'turn'); assert.equal(canonical.response_index, 0); assert.equal(canonical.load_id, undefined);
  view.event(delta(6, '世界')); rendered = view.render();
  assert.equal(rendered.blocks.find(b => b.type === 'assistant'), canonical); assert.equal(canonical.streaming, false);
  assert.equal(view.event({ ...delta(0, 'wrong'), host_incarnation: 'another' }), false);
});

test('backward pages retain their fixed bound, and anonymous historical responses do not collapse', () => {
  const view = new SessionObservation(session);
  view.historyPage(history([{ position: 4, kind: 'assistant', response: { content: [{ type: 'text', data: 'four' }] } }], 'opaque-cursor', 5));
  assert.throws(() => view.historyPage(history([], null, 6), true), /upper bound/);
  view.historyPage(history([{ position: 2, kind: 'assistant', response: { content: [{ type: 'text', data: 'two' }] } }], null, 5), true);
  assert.deepEqual(view.render().blocks.map(b => b.text), ['two', 'four']);
});

test('streaming updates reuse stable canonical blocks without walking history', () => {
  const view = new SessionObservation(session);
  view.historyPage(history(Array.from({ length: 500 }, (_, position) => ({ kind: 'assistant', position, turn_id: 'old-' + position, response_index: 0, response: { content: [{ type: 'text', data: 'Saved response ' + position }] } }))));
  view.event(delta(0, 'a')); const initial = view.render(); const stable = initial.blocks[0];
  // Any canonical traversal during a steady output delta would now fail this test.
  view.history.values = () => { throw new Error('Streaming traversed canonical history'); };
  for (let i = 1; i < 100; i++) { view.event(delta(i, 'b')); const update = view.render(); assert.deepEqual(update.dirty, [500]); assert.equal(update.blocks[0], stable); }
  assert.equal(view.blocks[500].text.length, 100);
});

test('tool channels use native ToolCall identity even with a response index in state', () => {
  const view = new SessionObservation(session), tool = { ...session, turn_id: 'turn', load_id: 'load', tool_call_id: 'tool' };
  view.event({ ...tool, kind: 'toolcall.state', data: { response_index: 2, name: 'bash', state: 'running', runner_revision: 4 } }); view.render();
  view.event({ ...tool, kind: 'toolcall.output.delta', data: { channel: 'stdout', start: 0, end: 5, text: 'hi🙂'.slice(1) } });
  const block = view.render().blocks[0]; assert.equal(block.output_text, 'i🙂'); assert.equal(block.output_lines, 1); assert.equal(block.tool_call_id, 'tool'); assert.equal(block.response_index, 2);
  assert.equal(statusView({ compaction: { state: { phase: 'finished' } } }).compacting, false);
});

test('status exposes the active native retry and pause facts without obscuring higher-priority state', () => {
  const retry = { response_index: 0, phase: 'waiting', attempt: 2, max_attempts: 4,
    fault: { type: 'TURN_MODEL_UPSTREAM_OVERLOADED', code: 4202, message: 'Try later' }, retry_at: '2026-11-25T00:00:10Z' };
  const turn = { ...model, state: 'running', phase: 'model', model_retry: retry };
  const state = { active_turn_id: model.turn_id, load_id: model.load_id, scheduling: 'paused', pause_reasons: ['execution_failure'], pending_interactions: [] };
  let status = statusView(state, turn);
  assert.equal(status.paused, true); assert.deepEqual(status.pause_reasons, ['execution_failure']);
  assert.equal(status.model_retry, retry); assert.equal(status.label, 'Waiting to retry · 2/4');
  status = statusView(state, { ...turn, model_retry: { ...retry, phase: 'requesting' } });
  assert.equal(status.label, 'Retrying model · 2/4');
  assert.equal(statusView({ ...state, block_reason: { message: 'Storage blocked' } }, turn).label, 'Storage blocked');
  assert.equal(statusView({ ...state, pending_interactions: [{}] }, turn).label, 'Needs your answer');
  assert.equal(statusView({ ...state, compaction: { state: { phase: 'summarizing' } } }, turn).label, 'Compacting context');
  assert.equal(statusView({ ...state, preparing: true }, turn).label, 'Preparing');
  assert.equal(statusView({ ...state, lifecycle: 'closed' }, turn).label, 'closed');
  assert.equal(statusView({ scheduling: 'auto', pause_reasons: [] }).paused, false);
});

test('retry projection excludes stale identities, inactive phases and completed attempts', () => {
  const retry = { response_index: 0, phase: 'waiting', attempt: 2, max_attempts: 2, fault: { message: 'temporary' } };
  const state = { active_turn_id: model.turn_id, load_id: model.load_id, scheduling: 'auto', pending_interactions: [] };
  const turn = { ...model, state: 'running', phase: 'model', model_retry: retry };
  const stale = [
    [state, { ...turn, load_id: 'old-load' }],
    [state, { ...turn, turn_id: 'old-turn' }],
    [{ ...state, active_turn_id: null }, turn],
    [{ ...state, load_id: null }, turn],
    ...['cancelling', 'finalizing', 'finished'].map(value => [state, { ...turn, state: value }]),
    [state, { ...turn, phase: 'tools' }],
    [state, { ...turn, phase: null }],
    [state, { ...turn, model_retry: null }],
  ];
  for (const [snapshot, old] of stale) {
    const actual = statusView(snapshot, old);
    assert.equal(actual.model_retry, null, JSON.stringify({ snapshot, old }));
    assert.doesNotMatch(actual.label, /retry/i);
  }
});

test('native baseline and later Turn revisions clear retries without showing stale Loads or Turns', () => {
  const view = new SessionObservation(session), retry = { phase: 'waiting', response_index: 0, attempt: 2, max_attempts: 2, fault: { message: 'overloaded' } };
  const snapshot = (patch = {}) => ({ ...session, kind: 'session.state', data: { controller_revision: 1, runner_revision: 1,
    load_id: 'load', active_turn_id: 'turn', scheduling: 'auto', pause_reasons: [], pending_interactions: [], ...patch } });
  const turn = (patch = {}, identity = model) => ({ ...identity, kind: 'turn.state', data: { runner_revision: 1, state: 'running', phase: 'model', model_retry: retry, ...patch } });
  const status = () => statusView(view.state, view.turns.get(view.state.active_turn_id));
  view.baseline({ initial_states: [snapshot(), turn()], output_positions: [] });
  assert.equal(status().label, 'Waiting to retry · 2/2');
  view.event(turn({ runner_revision: 2, model_retry: null }));
  assert.equal(status().model_retry, null); assert.equal(status().label, 'Working');
  view.event(turn({ runner_revision: 1 }));
  assert.equal(status().model_retry, null, 'an older turn revision cannot restore retry state');
  view.event(snapshot({ controller_revision: 2, runner_revision: 1, load_id: 'new-load', active_turn_id: 'new-turn' }));
  view.event(turn({ runner_revision: 3 }));
  assert.equal(status().model_retry, null, 'an old Turn cannot leak into a new active Turn');
  view.event(turn({ runner_revision: 1 }, { ...model, turn_id: 'new-turn', load_id: 'old-load' }));
  assert.equal(status().model_retry, null, 'an event from an old Load cannot be shown for the new Load');
  view.event(turn({ runner_revision: 2, model_retry: { ...retry, phase: 'requesting' } }, { ...model, turn_id: 'new-turn', load_id: 'new-load' }));
  assert.equal(status().label, 'Retrying model · 2/2');
  view.event(turn({ runner_revision: 99 }, { ...model, turn_id: 'new-turn', load_id: 'old-load' }));
  assert.equal(status().label, 'Retrying model · 2/2', 'a late old Load cannot replace the current Turn snapshot');
  view.event(turn({ runner_revision: 3, state: 'finalizing' }, { ...model, turn_id: 'new-turn', load_id: 'new-load' }));
  assert.equal(status().model_retry, null);
});

test('a finished tool state with a provided answer is projected as completed', () => {
  const view = new SessionObservation(session), tool = { ...session, turn_id: 'turn', load_id: 'load', tool_call_id: 'ask' };
  view.event({ ...tool, kind: 'toolcall.state', data: { response_index: 0, name: 'ask', state: 'finished', outcome: 'input_provided', runner_revision: 1 } });
  assert.equal(view.render().blocks[0].state, 'completed');
});

test('statusView tolerates null state for idle or unloaded child Sessions', () => {
  const s = statusView(null, null);
  assert.equal(s.busy, false);
  assert.equal(s.compacting, false);
  assert.equal(s.kind, 'idle');
  assert.equal(s.label, 'Ready');
});
