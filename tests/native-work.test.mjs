import assert from 'node:assert/strict';
import test from 'node:test';
import * as MC from '../web/core.js';
import { SessionObservation } from '../web/host-state.js';

const identity = { host_id: 'host', host_incarnation: 'incarnation', agent_id: 'agent', session_id: 'session' };
const tool = (turn_id, tool_call_id, name = 'read') => ({ ...identity, type: 'tool', turn_id, tool_call_id, name, detail: 'file', state: 'completed', output_text: '' });

test('tool presentation keys include original ownership and Turn but not transient Load or response metadata', () => {
  const original = tool('turn-a', 'same');
  const key = MC.toolKey(original);
  for (const field of ['host_id', 'host_incarnation', 'agent_id', 'session_id', 'turn_id', 'tool_call_id']) {
    assert.notEqual(MC.toolKey({ ...original, [field]: 'other' }), key, field);
  }
  assert.equal(MC.toolKey({ ...original, load_id: 'loaded', response_index: 3 }), key);
  assert.deepEqual(JSON.parse(key), ['host', 'incarnation', 'agent', 'session', 'turn-a', 'same']);
});

test('read groups with reused bare ToolCallIds keep independent original-Turn expansion keys', () => {
  const blocks = [tool('turn-a', 'same'), tool('turn-a', 'second'), { type: 'user', text: 'next' }, tool('turn-b', 'same'), tool('turn-b', 'second')];
  const groups = MC.groupTools(blocks, 0, blocks.length);
  assert.equal(groups.length, 2);
  assert.notEqual(groups[0].key, groups[1].key);
  assert.equal(groups[0].key, 'g' + encodeURIComponent(MC.toolKey(blocks[0])));
  assert.deepEqual(groups.map(g => g.members), [[0, 1], [3, 4]]);
});

for (const mode of ['steer', 'follow_up']) test(`canonical Agent ${mode} input never splits or resets a user work fold`, () => {
  const source = { kind: 'agent', source: { agent_id: 'child-agent', session_id: 'child-session' } };
  const text = 'Original child result 中🙂\n{"outcome":"completed"}';
  const items = [
    { kind: 'user', position: 0, turn_id: 'turn', source: { kind: 'user' }, text: 'Do the work', mode: 'steer', message_id: 'user' },
    { kind: 'tool_result', position: 1, turn_id: 'turn', tool_call_id: 'first', name: 'read', result: { outcome: 'success', output: { content: 'first body' } } },
    { kind: 'user', position: 2, turn_id: 'turn', source, text, mode, message_id: 'child' },
    { kind: 'tool_result', position: 3, turn_id: 'turn', tool_call_id: 'second', name: 'read', result: { outcome: 'success', output: { content: 'second body' } } },
    { kind: 'assistant', position: 4, turn_id: 'turn', response_index: 2, response: { content: [{ type: 'text', data: 'Final answer' }] } },
    { kind: 'turn_finished', position: 5, turn_id: 'turn', outcome: 'completed' },
  ];
  const view = new SessionObservation(identity);
  view.historyPage({ ...identity, data: { items, next_cursor: null, upper_bound: 6 } });
  const blocks = view.render().blocks, folds = MC.foldTurns(blocks, 0, blocks.length);
  assert.equal(folds.length, 1);
  assert.deepEqual(folds[0].hidden, [1, 3]);
  assert.equal(folds[0].tools, 2);
  assert.deepEqual(blocks[2].source, source);
  assert.equal(blocks[2].text, text);
  assert.deepEqual(MC.findBlocks(blocks, 'Original child result', 0, blocks.length), [2]);
  assert.ok(MC.exportMd({ session: { title: 'Test', workspace: '' } }, blocks).includes(text));
  // User steers still split work; unknown-source old fixtures retain their behavior.
  for (const userSource of [{ kind: 'user' }, undefined]) {
    blocks[2] = { ...blocks[2], source: userSource, kind: 'steering' };
    assert.deepEqual(MC.foldTurns(blocks, 0, blocks.length).map(f => f.hidden), [[1], [3]]);
  }
});
