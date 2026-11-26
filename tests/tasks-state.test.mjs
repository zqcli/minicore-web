import assert from 'node:assert/strict';
import test from 'node:test';
import { mergeDelegations, taskKey, taskRows, taskSummary } from '../web/tasks-state.js';

const host = { host_id: 'h', host_incarnation: 'i' };
const parent = { agent_id: 'agent', session_id: 'parent' }, child = { agent_id: 'agent', session_id: 'child' };
const association = (task = 'task', extra = {}) => ({ parent, child, origin: { turn_id: 'turn-' + task, tool_call_id: 'same-tool-id' }, task_message_id: task,
  accepted_message_ids: [task], inputs: [], completion: null, ...extra });
const state = (delegation = association(), extra = {}) => ({ host, agents: [{ id: 'agent', name: 'Assistant' }], session: { ...parent, id: 'parent' },
  sessions: [{ ...child, id: 'child', state: { delegation, active_turn_id: 'child-turn', pending_interactions: [], ...extra } }] });
const block = a => ({ ...host, ...parent, type: 'tool', turn_id: a.origin.turn_id, tool_call_id: a.origin.tool_call_id, arguments: { text: 'Task title 中文🙂' }, delegations: [a] });

test('native completion alone settles a task; a successful dispatch or idle child does not', () => {
  const a = association(), b = { ...block(a), state: 'completed', result: { outcome: 'success' } };
  assert.equal(taskRows(state(a), [b])[0].status, 'running');
  assert.equal(taskRows(state(a, { active_turn_id: null }), [b])[0].status, 'pending');
  const complete = association('task', { completion: { turns: [{ outcome: 'completed' }], discarded_inputs: [] } });
  assert.equal(taskRows(state(complete), [b])[0].status, 'completed');
  assert.equal(taskRows(state(complete), [b])[0].title, 'Task title 中文🙂');
});

test('reusing a child and bare ToolCallId keeps distinct task identities and old outcomes', () => {
  const old = association('old', { completion: { turns: [{ outcome: 'failed', fault: { message: 'Full native cause\n原因🙂' } }], discarded_inputs: [] } });
  const current = association('new'), rows = taskRows(state(current), [block(old), block(current)]);
  assert.equal(rows.length, 2); assert.notEqual(rows[0].key, rows[1].key);
  assert.equal(rows.find(r => r.association.task_message_id === 'old').status, 'failed');
  assert.equal(rows.find(r => r.association.task_message_id === 'old').fault, 'Full native cause\n原因🙂');
  assert.equal(rows.find(r => r.association.task_message_id === 'new').status, 'running');
  assert.notEqual(taskKey(old, host), taskKey(old, { ...host, host_incarnation: 'later' }));
  assert.equal(taskRows(state(current), [block(association('unknown-old'))]).find(r => r.association.task_message_id === 'unknown-old').status, 'unavailable');
});

test('task discovery never parses a tool body or links another parent or Host', () => {
  const s = state(); s.sessions = [];
  assert.deepEqual(taskRows(s, [{ ...block(association()), delegations: [], output_text: JSON.stringify(association()) }]), []);
  assert.deepEqual(taskRows(s, [{ ...block(association()), host_incarnation: 'old' }]), []);
  assert.deepEqual(taskRows(s, [block(association('foreign', { parent: { ...parent, session_id: 'elsewhere' } }))]), []);
  assert.deepEqual(taskRows(s, [block(association())], { ...host, ...parent, host_id: 'other' }), []);
});

test('native association merging retains shared inputs and settled facts without mutating snapshots', () => {
  const first = association('task', { inputs: [{ turn: { session_id: 'child', turn_id: 'shared' }, message_ids: ['task'], delegated_message_ids: ['task'] }] });
  const next = association('task', { accepted_message_ids: ['task', 'follow'], inputs: [{ turn: { session_id: 'child', turn_id: 'shared' }, message_ids: ['task', 'other', 'follow'], delegated_message_ids: ['task', 'follow'] }], completion: { turns: [{ outcome: 'cancelled' }], discarded_inputs: [] } });
  const merged = mergeDelegations([first], [next], [first]);
  assert.equal(merged.length, 1); assert.deepEqual(merged[0].inputs[0].message_ids, ['task', 'other', 'follow']);
  assert.equal(merged[0].completion.turns[0].outcome, 'cancelled');
  assert.deepEqual(first.accepted_message_ids, ['task']); assert.equal(first.completion, null);
});

test('urgency uses native current interaction and blockers; cancelled is not failed', () => {
  const a = association(), s = state(a, { pending_interactions: [{ interaction_id: 'approval' }] });
  assert.equal(taskRows(s, [block(a)])[0].status, 'needs_input');
  const cancelled = association('cancelled', { completion: { turns: [], discarded_inputs: ['cancelled'] } });
  const rows = taskRows(s, [block(cancelled), block(a)]);
  assert.equal(rows[0].association.task_message_id, 'task');
  assert.equal(rows[1].status, 'cancelled'); assert.match(taskSummary(rows), /1 need input/); assert.doesNotMatch(taskSummary(rows), /failed/);
});

test('nested grandchild tasks flatten under root with explicit names and dispatcher attribution', () => {
  const grandchild = { agent_id: 'agent', session_id: 'grandchild01' };
  const l1 = association('task-l1', { root: parent, name: 'researcher' });
  const l2 = association('task-l2', {
    parent: child,
    root: parent,
    child: grandchild,
    name: 'git-audit',
    completion: { turns: [{ outcome: 'completed' }], discarded_inputs: [] },
  });
  const s = {
    host,
    agents: [{ id: 'agent', name: 'Assistant' }],
    session: { ...parent, id: 'parent' },
    sessions: [
      { ...child, id: child.session_id, title: 'researcher', state: { delegation: l1, active_turn_id: 'child-turn', pending_interactions: [] } },
    ],
    // Grandchild was ephemeral memory mode and already closed, retained via host-level delegations cache.
    delegations: [l1, l2],
  };
  const rows = taskRows(s, [block(l1)]);
  assert.equal(rows.length, 2);
  const r1 = rows.find(r => r.association.task_message_id === 'task-l1');
  const r2 = rows.find(r => r.association.task_message_id === 'task-l2');
  assert.equal(r1.title, 'researcher');
  assert.equal(r1.isDirect, true);
  assert.equal(r1.dispatchedBy, 'Main');
  assert.equal(r2.title, 'git-audit');
  assert.equal(r2.isDirect, false);
  assert.equal(r2.dispatchedBy, 'researcher (#child)');
  assert.equal(r2.dispatchedByTaskKey, r1.key);
  assert.equal(r2.status, 'completed');
});

test('observed child session state resolves running status before catalog adds the child session', () => {
  const a = association('early-child');
  const s = {
    host,
    agents: [{ id: 'agent', name: 'Assistant' }],
    session: { ...parent, id: 'parent' },
    sessions: [],
    delegations: [a],
    session_states: { 'agent:child': { delegation: a, active_turn_id: 'child-turn', pending_interactions: [] } },
  };
  const rows = taskRows(s, [block(a)]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].status, 'running');
  assert.equal(rows[0].childPresent, true);
});
