import assert from 'node:assert/strict';
import test from 'node:test';
import { SessionObservation } from '../web/host-state.js';

const identity = { host_id: 'host', host_incarnation: 'inc', agent_id: 'agent', session_id: 'parent' };
const source = { ...identity, turn_id: 'parent-turn', load_id: 'load', tool_call_id: 'dispatch' };
const association = { parent: { agent_id: 'agent', session_id: 'parent' }, origin: { turn_id: 'parent-turn', tool_call_id: 'dispatch' },
  child: { agent_id: 'agent', session_id: 'child' }, task_message_id: 'task', accepted_message_ids: ['task'], inputs: [], completion: null };
const result = { outcome: 'success', output: { content: 'accepted' } };

test('native tool state and canonical history retain delegation anchors without parsing output', () => {
  const live = new SessionObservation(identity);
  live.event({ ...source, kind: 'toolcall.state', data: { runner_revision: 1, state: 'running', name: 'agent', delegations: [association] } });
  assert.deepEqual(live.render().blocks[0].delegations, [association]);
  live.event({ ...source, kind: 'toolcall.finished', data: { history_position: 2, result, delegations: [association], output_positions: [] } });
  assert.deepEqual(live.render().blocks[0].delegations, [association]);
  const reopened = new SessionObservation(identity);
  reopened.historyPage({ ...identity, data: { upper_bound: 3, next_cursor: null, items: [
    { kind: 'tool_result', position: 2, turn_id: source.turn_id, tool_call_id: source.tool_call_id, name: 'agent', result, delegations: [association] },
  ] } });
  assert.deepEqual(reopened.render().blocks[0].delegations, [association]);
});

test('bound native task result metadata survives projection with its exact source and body', () => {
  const view = new SessionObservation(identity), text = '{"not":"interpreted by the frontend"}';
  const settled = { ...association, completion: { turns: [{ turn: { session_id: 'child', turn_id: 'child-turn' }, outcome: 'completed', fault: null }], discarded_inputs: [] } };
  view.event({ ...source, message_id: 'completion-message', kind: 'message.bound', data: {
    history_position: 3, text, mode: 'follow_up', source: { kind: 'agent', source: association.child }, delegations: [settled],
  } });
  const block = view.render().blocks[0];
  assert.equal(block.text, text); assert.deepEqual(block.delegations, [settled]);
  assert.deepEqual(block.source, { kind: 'agent', source: association.child });
});

test('a newer live completion is not rolled back by an older canonical dispatch receipt', () => {
  const view = new SessionObservation(identity), settled = { ...association, completion: { turns: [{ outcome: 'completed' }], discarded_inputs: [] } };
  view.historyPage({ ...identity, data: { upper_bound: 3, next_cursor: null, items: [
    { kind: 'tool_result', position: 2, turn_id: source.turn_id, tool_call_id: source.tool_call_id, name: 'agent', result, delegations: [association] },
  ] } });
  view.toolSnapshot({ ...source, data: { runner_revision: 2, state: 'finished', name: 'agent', delegations: [settled], result } });
  assert.deepEqual(view.render().blocks[0].delegations, [settled]);
});

test('a live status-only tool never replaces canonical call arguments with placeholders', () => {
  const view = new SessionObservation(identity), arguments_ = { command: 'printf canonical-tool-detail' };
  view.event({ ...source, kind: 'toolcall.state', data: { runner_revision: 2, response_index: 0, state: 'running', name: 'bash', delegations: [] } });
  view.historyPage({ ...identity, data: { upper_bound: 2, next_cursor: null, items: [
    { kind: 'assistant', position: 1, turn_id: source.turn_id, response_index: 0,
      response: { content: [{ type: 'tool_call', data: { tool_call_id: source.tool_call_id, name: 'bash', arguments: arguments_ } }] } },
  ] } });
  const tool = view.render().blocks.find(block => block.type === 'tool');
  assert.deepEqual(tool.arguments, arguments_); assert.equal(tool.detail, arguments_.command);
  assert.equal(tool.input, arguments_.command); assert.equal(tool.state, 'running', 'actual live state is retained');
  view.event({ ...source, kind: 'toolcall.state', data: { runner_revision: 3, response_index: 0, state: 'cancelling', name: 'bash', delegations: [] } });
  const updated = view.render().blocks.find(block => block.type === 'tool');
  assert.equal(updated.input, arguments_.command, 'fast live updates preserve the canonical arguments too');
  assert.equal(updated.state, 'cancelling');
});
