import assert from 'node:assert/strict';
import test from 'node:test';
import * as MC from '../web/core.js';

const user = (message_id, extra = {}) => ({ type: 'user', turn_id: 'turn', message_id, kind: 'steering', text: message_id, source: { kind: 'user' }, ...extra });
const assistant = (response_index, text = '', reasoning = '', streaming = false, extra = {}) => ({ type: 'assistant', turn_id: 'turn', response_index, text, reasoning, streaming, ...extra });
const tool = (tool_call_id, extra = {}) => ({ type: 'tool', turn_id: 'turn', tool_call_id, name: 'read', detail: 'file', state: 'completed', ...extra });
const end = (outcome = 'completed', extra = {}) => ({ type: 'turn_end', turn_id: 'turn', outcome, ...extra });
const fold = (blocks, active = 'turn') => MC.foldTurns(blocks, 0, blocks.length, active);

test('the first meaningful step folds only for the actual active Turn', () => {
  for (const step of [assistant(0, '', 'Think', true), assistant(0, 'In progress', '', true), tool('a', { state: 'running' })]) {
    const blocks = [user('start', { kind: 'message' }), step];
    const [f] = fold(blocks);
    assert.equal(f.live, true); assert.deepEqual(f.hidden, [1]); assert.equal(MC.foldText(f), 'Working');
    assert.deepEqual(fold(blocks, null), []);
    assert.deepEqual(fold(blocks, 'another-turn'), []);
  }
  assert.deepEqual(fold([user('start'), assistant(0, '  ', '\n', true)]), []);
  const mixed = [user('start'), assistant(0, 'old turn text', '', false, { turn_id: 'old-turn' }), tool('new', { state: 'running' })];
  assert.deepEqual(fold(mixed)[0].hidden, [2], 'a stale unrelated Turn is never absorbed into active work');
});

test('a steer closes the preceding run, Agent inputs do not, and each run keeps only its final answer outside', () => {
  const agent = user('child', { source: { kind: 'agent', source: { agent_id: 'child', session_id: 'child-session' } }, kind: 'message' });
  const blocks = [user('start', { kind: 'message', at: 1000 }), assistant(0, 'initial note', 'first thought'), tool('a'),
    agent, assistant(1, 'first answer', 'first final thought'), user('steer', { at: 6000 }),
    assistant(2, '', 'new thought', true), tool('b', { state: 'running' })];
  const [previous, current] = fold(blocks);
  assert.equal(previous.live, false); assert.equal(current.live, true);
  assert.deepEqual(previous.hidden, [1, 2]); assert.equal(previous.tail, 4); assert.equal(previous.ms, 5000);
  assert.deepEqual(current.hidden, [6, 7]); assert.equal(current.tail, null);
  assert.equal(previous.tools, 1); assert.equal(current.tools, 1);
  assert.ok(![...previous.hidden, ...current.hidden].includes(3), 'Agent input remains visible');
  assert.notEqual(previous.key, current.key);
  const keys = [previous.key, current.key];
  blocks.push(assistant(3, 'final answer', 'final reasoning'), end());
  const done = fold(blocks);
  assert.deepEqual(done.map(f => f.key), keys, 'manual group state survives completion');
  assert.deepEqual(done[1].hidden, [6, 7]); assert.equal(done[1].tail, 8);
  assert.ok(done.every(f => !f.live));
});

test('a steer closes work immediately even before the new run has a step', () => {
  const blocks = [user('start', { at: 100 }), tool('a'), user('first-steer', { at: 200 }), user('second-steer', { at: 300 })];
  const [previous] = fold(blocks);
  assert.equal(previous.live, false); assert.equal(previous.ms, 100);
  assert.deepEqual(previous.hidden, [1]); assert.equal(fold(blocks).length, 1);
  blocks.push(assistant(1, '', 'new thought', true));
  assert.deepEqual(fold(blocks).map(f => f.live), [false, true]);
});

test('thinking-only, final reasoning, lone tools, and plain answers retain their distinct behavior', () => {
  let blocks = [user('start'), assistant(0, '', 'Only thinking', false), end()];
  let [f] = fold(blocks); assert.deepEqual(f.hidden, [1]); assert.equal(f.tail, null);
  blocks = [user('start'), assistant(0, 'Answer', 'Private reasoning'), end()];
  [f] = fold(blocks); assert.deepEqual(f.hidden, []); assert.equal(f.tail, 1); assert.equal(f.at, 1);
  blocks = [user('start'), tool('one'), assistant(0, 'Answer'), end()];
  [f] = fold(blocks); assert.deepEqual(f.hidden, [1]); assert.equal(f.tail, null);
  assert.deepEqual(fold([user('start'), assistant(0, 'Answer'), end()]), []);
});

test('preview is bounded Unicode and tracks actual current thinking and tool state', () => {
  const blocks = [user('start'), assistant(0, '', '🙂'.repeat(50000), true)];
  let [f] = fold(blocks);
  assert.equal(f.latest.kind, 'thinking'); assert.equal(f.latest.run, true);
  assert.ok(f.latest.text.length <= 181); assert.equal(f.latest.text.isWellFormed(), true);
  blocks[1] = { ...blocks[1], streaming: false };
  [f] = fold(blocks); assert.equal(f.latest.run, false, 'finished thinking must not retain the spinner');
  blocks.push(tool('t', { state: 'running', detail: 'x'.repeat(200000) }));
  [f] = fold(blocks); assert.equal(f.latest.kind, 'tool'); assert.equal(f.latest.run, true); assert.ok(f.latest.text.length <= 246);
  blocks[2] = { ...blocks[2], state: 'completed' };
  [f] = fold(blocks); assert.equal(f.latest.run, false);
  blocks.push(assistant(1, 'answer ' + '中'.repeat(1000), '', true));
  [f] = fold(blocks); assert.equal(f.latest.kind, 'text'); assert.equal(f.latest.run, false); assert.ok(f.latest.text.length <= 181);
});

test('mounted window boundaries preserve run identity, final answer and live status', () => {
  const blocks = [user('start', { kind: 'message' }), tool('a'), assistant(0, 'old answer', 'old thought'),
    user('steer'), tool('b'), assistant(1, 'streaming', '', true)];
  const full = fold(blocks), window = MC.foldTurns(blocks, 1, 3, 'turn');
  assert.equal(window.length, 1); assert.equal(window[0].key, full[0].key);
  assert.equal(window[0].live, false, 'an unmounted later steer closes the earlier run');
  assert.deepEqual(window[0].hidden, [1]); assert.equal(window[0].tail, 2);
  const mid = MC.foldTurns(blocks, 4, 6, 'turn');
  assert.equal(mid[0].key, full[1].key); assert.equal(mid[0].live, true);
  blocks.push(end());
  const earlierWindow = MC.foldTurns(blocks, 4, 5, 'turn');
  assert.equal(earlierWindow[0].live, false, 'an unmounted TurnEnd wins over stale active status');
  const prepended = [{ type: 'earlier' }, ...blocks];
  assert.equal(fold(prepended)[0].key, full[0].key, 'native message identity survives paging');
});

test('partial, recovery and failed/cancelled turns retain their original block and error information', () => {
  for (const outcome of ['failed', 'cancelled', 'interrupted']) {
    const blocks = [user('start'), assistant(0, 'partial body', 'partial reasoning', false, { partial: true, recovery: { status: 'unavailable', reason: 'actual fault' } }), end(outcome, { reason: 'actual end reason' })];
    const [f] = fold(blocks); assert.equal(f.tail, 1); assert.equal(f.live, false);
    assert.deepEqual(MC.projectionLabels(blocks[1]), ['Partial response', 'Body unavailable · actual fault']);
    assert.equal(blocks[2].outcome, outcome); assert.equal(blocks[2].reason, 'actual end reason');
  }
});
