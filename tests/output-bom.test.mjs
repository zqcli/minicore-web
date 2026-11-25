import assert from 'node:assert/strict';
import test from 'node:test';
import { createStore } from '../web/core.js';
import { OutputBuffer } from '../web/host.js';
import { HostApplication } from '../web/host-app.js';

const source = { host_id: 'host', host_incarnation: 'incarnation', agent_id: 'agent', session_id: 'session', load_id: 'load', turn_id: 'turn', response_index: 0 };
const length = text => new TextEncoder().encode(text).length;
const full = '\uFEFF原文🙂\n';
const range = (start, text) => ({ channel: 'text', start, end: start + length(text), text });

for (const emptyFirst of [false, true]) {
  test(`exact streaming output retains a leading U+FEFF after an empty range: ${emptyFirst}`, () => {
    const buffer = new OutputBuffer(source, 'text', length(full));
    if (emptyFirst) buffer.add(source, range(0, ''));
    buffer.add(source, range(0, full)); buffer.finish(length(full));
    assert.equal(buffer.text, full);
    assert.equal(buffer.position, length(full));
    assert.equal(length(buffer.text), buffer.position);
    assert.equal(buffer.complete, true);
    buffer.add(source, range(0, full));
    assert.equal(buffer.text, full, 'duplicate observation does not strip or duplicate the first scalar');
  });
}

test('out-of-order range repair and overlap retain the original leading scalar exactly once', () => {
  const prefix = '\uFEFF原文', suffix = '🙂\n', buffer = new OutputBuffer(source, 'text', length(full));
  buffer.add(source, range(length(prefix), suffix));
  assert.equal(buffer.position, 0);
  buffer.add(source, range(0, prefix));
  buffer.add(source, range(length('\uFEFF'), '原文🙂\n'));
  assert.equal(buffer.text, full);
  assert.equal(buffer.position, length(full));
});

for (const offset of [0, length('\uFEFF')]) {
  test(`complete canonical tool output preserves exact content at byte offset ${offset}`, async () => {
    const tool = { ...source, tool_call_id: 'tool' }, store = createStore(), calls = [];
    const app = new HostApplication(store);
    app.client = { online: true, info: { ...source, can_operate: true }, async call(method, params) {
      calls.push({ method, params });
      assert.equal(method, 'toolcall.get');
      return { ...tool, data: { result: { outcome: 'success', output: { content: full } } } };
    } };
    const result = await app.query({ kind: 'tool_output', tool_call_id: tool.tool_call_id, source: tool, offset }, tool);
    assert.equal(result.text, offset ? full.slice(1) : full);
    assert.equal(result.next_offset, length(full));
    assert.equal(result.eof, true);
    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0].params.target, { agent_id: source.agent_id, session_id: source.session_id });
  });
}
