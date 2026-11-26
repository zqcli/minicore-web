import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import * as MC from '../web/core.js';

const commands = [{ name: 'review', description: 'Project template' }];
test('likely slash typos with arguments are caught without interpreting paths or multi-line prompts', () => {
  assert.deepEqual(MC.parseSlash('/reanme minicore-web修改', commands), { unknown: 'reanme', suggestion: 'rename' });
  assert.deepEqual(MC.parseSlash('/modle my-model', commands), { unknown: 'modle', suggestion: 'model' });
  assert.deepEqual(MC.parseSlash('/reviwe "my file"', commands), { unknown: 'reviwe', suggestion: 'review' });
  assert.deepEqual(MC.parseSlash('/review "my file"', commands), { template: 'review', arg: '"my file"' });
  for (const text of ['/usr/bin/env foo', '/etc is where config lives', '/reanme line1\nline2', '/reanme line1\rline2', '/nope ordinary text', '/Users/model/config', '/ hello']) {
    assert.equal(MC.parseSlash(text, commands), null, text);
  }
  assert.deepEqual(MC.parseSlash('/nope', commands), { unknown: 'nope' });
  assert.equal(MC.parseSlash('/' + 'x'.repeat(100000) + ' arg', commands), null, 'long noncommands do not incur a full distance matrix');
});

test('the composer preserves a misspelled command draft and performs no write', () => {
  const source = readFileSync(new URL('../web/conversation.js', import.meta.url), 'utf8');
  const from = source.indexOf('function submit('), to = source.indexOf('function builtin(', from);
  assert.ok(from >= 0 && to > from);
  const notices = [], writes = [], ta = { value: '/reanme New title' };
  const context = vm.createContext({ MC, ta, S: { state: { commands } }, sending: () => false, operating: () => true,
    draftOrigins: [], intent: spec => writes.push(spec), toast: (...args) => notices.push(args), composerInput: () => assert.fail('a typo must not clear the draft'),
  });
  vm.runInContext(source.slice(from, to), context); context.submit('submit');
  assert.equal(ta.value, '/reanme New title'); assert.deepEqual(writes, []);
  assert.deepEqual(notices, [['Unknown command /reanme · Did you mean /rename?', 'error']]);
});

test('CJK bold punctuation stays formatted while inline and fenced code stay literal', () => {
  const blocks = MC.parseMd('**提示：**另有 **结果！**正确 `**代码**`\n\n```text\n**代码：**另有\n```');
  assert.equal(blocks[0].c[0].t, 'b'); assert.equal(blocks[0].c[0].c[0].s, '提示：');
  assert.ok(blocks[0].c.some(token => token.t === 'b' && token.c[0].s === '结果！'));
  assert.ok(blocks[0].c.some(token => token.t === 'code' && token.s === '**代码**'));
  assert.equal(blocks[1].t, 'code'); assert.ok(JSON.stringify(blocks[1]).includes('**代码：**另有'));
});
