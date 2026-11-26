import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import * as MC from '../web/core.js';
import { taskKey, taskRows, taskSummary } from '../web/tasks-state.js';

// Execute the actual Tasks UI and callbacks with small DOM/transport doubles.
// Layout, real focus behavior and native WSS are covered separately in Chromium.
function fixture() {
  let document;
  class Element {
    constructor(tag) {
      this.tag = tag; this.children = []; this.parentNode = null; this.dataset = {}; this.attrs = {}; this.listeners = {};
      this.className = ''; this.hidden = false; this.disabled = false; this.value = ''; this.open = false;
      this.scrollTop = 0; this.scrollHeight = 100; this.clientHeight = 100;
    }
    append(...values) {
      for (const value of values.flat(Infinity).filter(value => value !== false && value != null && value !== '')) {
        if (value instanceof Element) { value.remove(); value.parentNode = this; this.children.push(value); }
        else this.children.push(String(value));
      }
    }
    replaceChildren(...values) { for (const child of this.children) if (child instanceof Element) child.parentNode = null; this.children = []; this.append(...values); }
    get childNodes() { return this.children; }
    get lastChild() { return this.children.at(-1); }
    remove() {
      if (!this.parentNode) return;
      const children = this.parentNode.children, index = children.indexOf(this);
      if (index !== -1) children.splice(index, 1);
      this.parentNode = null;
    }
    insertBefore(node, before) {
      node.remove();
      const index = before == null ? this.children.length : this.children.indexOf(before);
      assert.ok(index >= 0);
      this.insertions = (this.insertions || 0) + 1;
      node.parentNode = this; this.children.splice(index, 0, node);
    }
    set textContent(value) { this.replaceChildren(String(value)); }
    get textContent() { return this.children.map(child => child instanceof Element ? child.textContent : child).join(''); }
    setAttribute(key, value) {
      this.attrs[key] = String(value);
      if (key.startsWith('data-')) this.dataset[key.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase())] = String(value);
    }
    getAttribute(key) { return this.attrs[key] ?? null; }
    addEventListener(type, callback) { (this.listeners[type] ||= []).push(callback); }
    trigger(type, options = {}) {
      let prevented = false;
      const event = { currentTarget: this, target: this, preventDefault() { prevented = true; }, ...options };
      for (const callback of this.listeners[type] || []) callback(event);
      return prevented;
    }
    contains(element) { return this === element || this.children.some(child => child instanceof Element && child.contains(element)); }
    querySelectorAll(selector) {
      const matches = node => selector === '[data-task-key]' ? node.dataset.taskKey != null : selector === '[data-block-key]' ? node.dataset.blockKey != null
        : selector.startsWith('.') && node.className.split(' ').includes(selector.slice(1));
      const nodes = [];
      const walk = node => { for (const child of node.children) if (child instanceof Element) { if (matches(child)) nodes.push(child); walk(child); } };
      walk(this); return nodes;
    }
    querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
    focus() { document.activeElement = this; }
    getBoundingClientRect() { return { top: 0, bottom: 20 }; }
    after(node) { this.afterNode = node; }
  }
  document = { activeElement: null };
  const h = (tag, props, ...children) => {
    const node = new Element(tag);
    if (typeof props === 'string') node.className = props;
    else for (const [key, value] of Object.entries(props || {})) {
      if (value == null || value === false) continue;
      if (key === 'class') node.className = value;
      else if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
      else if (key.startsWith('data-') || key.startsWith('aria-') || key === 'role') node.setAttribute(key, value);
      else node[key] = value;
    }
    node.append(...children); return node;
  };
  const host = { host_id: 'host', host_incarnation: 'incarnation' }, parent = { agent_id: 'agent', session_id: 'parent' };
  const association = (task, child) => ({ parent, child: { agent_id: 'agent', session_id: child }, origin: { turn_id: 'origin-' + task, tool_call_id: 'agent-call' },
    task_message_id: task, accepted_message_ids: [task], inputs: [{ turn: { session_id: child, turn_id: 'turn-' + task }, message_ids: [task], delegated_message_ids: [task] }], completion: null });
  const a = association('task-a', 'child-a'), b = association('task-b', 'child-b');
  const block = (value, title) => ({ ...host, ...parent, type: 'tool', turn_id: value.origin.turn_id, tool_call_id: value.origin.tool_call_id,
    arguments: { text: title }, name: 'agent', state: 'completed', delegations: [value] });
  const S = { state: { host, agents: [{ id: 'agent', name: 'Agent' }], session: { id: 'parent', agent_id: 'agent' },
    sessions: [a, b].map(value => ({ id: value.child.session_id, agent_id: 'agent', state: { delegation: value, lifecycle: 'open', active_turn_id: 'turn-' + value.task_message_id, pending_interactions: [] } })) },
    blocks: [block(a, 'Task Alpha'), block(b, 'Task Beta')], intents: new Map() };
  const rights = { online: true, operating: true }, watchers = [], writes = [], copied = [], errors = [], confirms = [], frames = [], markdownCalls = [];
  let sequence = 0, currentSheet;
  const strip = new Element('div');
  const intent = (spec, own) => {
    const op = { id: 'op-' + ++sequence, spec: structuredClone(spec), target: structuredClone(spec.target), text: spec.text, st: 'pending', own };
    S.intents.set(op.id, op); writes.push(op); return true;
  };
  const ctx = vm.createContext({ MC, S, taskKey, taskRows, taskSummary, h, document, structuredClone,
    $: id => id === 'strip' ? strip : null, fill: (node, ...children) => node.replaceChildren(...children),
    icon: name => h('svg', { name }), spin: cls => h('span', 'spin ' + (cls || '')), prefs: { enter: true, thinking: false }, actions: {},
    online: () => rights.online, operating: () => rights.online && rights.operating, intent,
    watchTask(target, callback) {
      const watcher = { target: structuredClone(target), callback, ready: Promise.resolve(), closed: false,
        close() { this.closed = true; }, loadOlder() { this.readOlder = true; }, refresh() { this.refreshed = true; } };
      watchers.push(watcher); return watcher;
    },
    resend(id) {
      const old = S.intents.get(id);
      if (!old || !ctx.confirm('Resend?')) return;
      S.intents.delete(id); intent(old.spec, old.own);
    },
    discard(id) { if (ctx.confirm('Discard?')) S.intents.delete(id); },
    copyText: text => copied.push(text), showError: error => errors.push(error),
    confirm: text => { confirms.push(text); return true; },
    requestAnimationFrame: callback => { frames.push(callback); return frames.length; }, cancelAnimationFrame() {},
    markdownInto: (node, text) => { markdownCalls.push({ node, text }); node.textContent = text; },
    sheet(options) {
      const modal = { options, body: options.body(), closed: false, close(quiet) { if (this.closed) return; this.closed = true; options.onClose?.(quiet); } };
      currentSheet = modal; return modal;
    },
  });
  const code = readFileSync(new URL('../web/tasks.js', import.meta.url), 'utf8').replace(/^import .*;\s*$/gm, '').replace(/\bexport (?=function)/g, '');
  vm.runInContext(code, ctx, { filename: 'web/tasks.js' });
  const current = () => vm.runInContext('panel', ctx);
  const flush = () => { while (frames.length) frames.shift()(); };
  const data = (task, extra = {}) => ({ blocks: [], state: { lifecycle: 'open', active_turn_id: 'turn-' + task }, status: { busy: true }, loading: false, error: '', interaction: null, hasEarlier: false, ...extra });
  const settle = (op, result) => {
    if (result.unconfirmed) op.st = 'unconfirmed'; else S.intents.delete(op.id);
    op.own?.({ ...op, ...result });
  };
  const buttons = (root, text) => {
    const found = [];
    const walk = node => { if (node instanceof Element) { if (node.tag === 'button' && node.textContent === text) found.push(node); node.children.forEach(walk); } };
    walk(root); return found;
  };
  return { ctx, S, a, b, host, rights, watchers, writes, copied, errors, confirms, markdownCalls, current, flush, data, settle, buttons, sheet: () => currentSheet, strip };
}

test('task selection remains tied to native identity when urgency reorders the list', () => {
  const f = fixture(), parentBlocks = f.S.blocks;
  f.ctx.openTasks(f.a); const p = f.current();
  assert.equal(p.selected, taskKey(f.a, f.host));
  assert.deepEqual(f.watchers[0].target, { ...f.host, ...f.a.child });
  f.watchers[0].callback(f.data('task-a')); f.flush();
  p.composer.value = 'Only for A'; p.composer.trigger('input');
  f.S.state.sessions[1].state.pending_interactions = [{ interaction_id: 'approval' }];
  f.ctx.renderTasks();
  assert.equal(p.selected, taskKey(f.a, f.host), 'sorting never selects a different task');
  assert.equal(p.composer.value, 'Only for A');
  p.send.trigger('click');
  assert.deepEqual(f.writes[0].target, { ...f.host, ...f.a.child });
  assert.equal(f.writes[0].spec.taskMessage, true);
  assert.equal(f.S.blocks, parentBlocks, 'inspecting a child never replaces parent blocks');
});

test('switching children and a delayed acceptance preserve other and newer drafts', () => {
  const f = fixture(); f.ctx.openTasks(f.a); const p = f.current();
  f.watchers[0].callback(f.data('task-a')); f.flush();
  p.composer.value = 'Original A'; p.composer.trigger('input'); p.send.trigger('click');
  const sent = f.writes[0];
  p.composer.value = 'Edited A after send'; p.composer.trigger('input');
  f.ctx.selectTask(p, taskKey(f.b, f.host), true);
  assert.equal(f.watchers[0].closed, true); assert.equal(p.composer.value, '');
  f.watchers[1].callback(f.data('task-b')); f.flush();
  p.composer.value = 'Unsent B'; p.composer.trigger('input');
  f.settle(sent, { ok: true, acceptance: 'accepted' });
  assert.equal(p.composer.value, 'Unsent B');
  f.ctx.selectTask(p, taskKey(f.a, f.host));
  assert.equal(p.composer.value, 'Edited A after send', 'a receipt cannot clear a newer draft version');
  f.ctx.selectTask(p, taskKey(f.b, f.host));
  assert.equal(p.composer.value, 'Unsent B');
  p.modal.close(true); f.ctx.openTasks(f.b);
  assert.equal(f.current().composer.value, 'Unsent B', 'closing the panel does not discard the child draft');
});

test('unknown acceptance stays warned and resend requires an explicit original-target confirmation', () => {
  const f = fixture(); f.ctx.openTasks(f.a); const p = f.current();
  f.watchers[0].callback(f.data('task-a')); f.flush();
  p.composer.value = 'Possibly delivered'; p.composer.trigger('input'); p.send.trigger('click');
  const original = f.writes[0]; f.settle(original, { ok: false, unconfirmed: true, acceptance: 'unknown' });
  assert.equal(f.S.intents.get(original.id).st, 'unconfirmed');
  assert.match(p.warning.textContent, /may already have arrived/);
  assert.equal(p.composer.value, 'Possibly delivered');
  p.send.trigger('click'); assert.equal(f.writes.length, 1, 'normal send cannot bypass retained uncertainty');
  f.buttons(p.warning, 'Send again')[0].trigger('click');
  assert.equal(f.confirms.length, 1); assert.equal(f.writes.length, 2);
  assert.deepEqual(f.writes[1].target, { ...f.host, ...f.a.child });
  f.settle(f.writes[1], { ok: true, acceptance: 'accepted' });
  assert.equal(p.composer.value, ''); assert.doesNotMatch(p.warning.textContent, /may already have arrived/);
});

test('read-only drafts and composing Enter do not send; opening child uses the captured address', () => {
  const f = fixture(); f.rights.operating = false; f.ctx.openTasks(f.a); const p = f.current();
  f.watchers[0].callback(f.data('task-a')); f.flush();
  p.composer.value = 'Local spectator draft'; p.composer.trigger('input');
  assert.equal(p.send.disabled, true); p.send.trigger('click');
  assert.equal(p.composer.trigger('keydown', { key: 'Enter', isComposing: true }), false);
  assert.equal(p.composer.trigger('keydown', { key: 'Enter', keyCode: 229 }), false);
  assert.equal(f.writes.length, 0);
  f.rights.operating = true; f.ctx.renderTasks();
  assert.equal(p.composer.trigger('keydown', { key: 'Enter', ctrlKey: true }), true);
  assert.equal(f.writes.length, 1); assert.deepEqual(f.writes[0].target, { ...f.host, ...f.a.child });
  p.open.trigger('click'); assert.equal(f.sheet().closed, true);
  assert.equal(f.writes[1].spec.kind, 'open_session');
  assert.deepEqual(f.writes[1].target, { ...f.host, ...f.a.child });
});

test('a retired viewer cannot replace the selected child or hide observation failures', () => {
  const f = fixture(); f.ctx.openTasks(f.a); const p = f.current(), first = f.watchers[0];
  first.callback(f.data('task-a')); f.flush();
  f.ctx.selectTask(p, taskKey(f.b, f.host));
  f.watchers[1].callback(f.data('task-b', { error: 'Child history unavailable' })); f.flush();
  first.callback(f.data('task-a', { blocks: [{ type: 'assistant', text: 'Wrong child', turn_id: 'turn-task-a' }] })); f.flush();
  assert.equal(p.selected, taskKey(f.b, f.host)); assert.match(p.errors.textContent, /Child history unavailable/);
  assert.doesNotMatch(p.reading.textContent, /Wrong child/);
  f.ctx.resetTasks(); assert.equal(f.watchers[1].closed, true); assert.equal(f.current(), null);
});

test('welcome reset keeps an open Tasks panel for the same active parent and closes a stale host panel', () => {
  const f = fixture(); f.ctx.openTasks(f.a);
  assert.ok(f.current());
  f.ctx.resetTasks(true);
  assert.ok(f.current(), 'same host and parent panel stays open across welcome');
  assert.equal(f.watchers[0].closed, false);
  f.S.state.host = { ...f.host, host_incarnation: 'next-incarnation' };
  f.ctx.resetTasks(true);
  assert.equal(f.current(), null, 'stale incarnation panel still closes');
  assert.equal(f.watchers[0].closed, true);
});

test('copy includes only assistant answers from this association’s child Turns', () => {
  const f = fixture(); f.ctx.openTasks(f.a); const p = f.current();
  f.watchers[0].callback(f.data('task-a', { blocks: [
    { type: 'assistant', turn_id: 'unrelated', response_index: 0, text: 'Do not copy' },
    { type: 'assistant', turn_id: 'turn-task-a', response_index: 0, text: 'Preliminary' },
    { type: 'assistant', turn_id: 'turn-task-a', response_index: 1, text: 'Scoped answer 🙂' },
  ] })); f.flush();
  assert.equal(p.copy.disabled, false); p.copy.trigger('click');
  assert.deepEqual(f.copied, ['Scoped answer 🙂']);
  f.ctx.selectTask(p, taskKey(f.b, f.host));
  f.watchers[1].callback(f.data('task-b', { blocks: [{ type: 'assistant', turn_id: 'unrelated', text: 'Other answer' }] })); f.flush();
  assert.equal(p.copy.disabled, true);
});

test('child preview bounds mounted blocks and opens finished answer reasoning only with its work fold', () => {
  const f = fixture(); f.ctx.openTasks(f.a); const p = f.current();
  const records = Array.from({ length: 150 }, (_, i) => ({ type: 'user', source: { kind: 'user' }, turn_id: 'old-' + i, text: 'Message ' + i, history_position: i }));
  const answer = { type: 'assistant', turn_id: 'turn-task-a', response_index: 1, text: 'Final answer', reasoning: 'Private thinking', history_position: 151 };
  records.push({ type: 'user', source: { kind: 'user' }, message_id: 'task-a', turn_id: 'turn-task-a', text: 'Task prompt', history_position: 150 }, answer,
    { type: 'turn_end', turn_id: 'turn-task-a', outcome: 'completed', history_position: 152 });
  f.watchers[0].callback(f.data('task-a', { blocks: records, state: { lifecycle: 'open', active_turn_id: null }, status: { busy: false } })); f.flush();
  assert.ok(p.reading.querySelectorAll('[data-block-key]').length <= 120);
  assert.match(p.reading.textContent, /Final answer/); assert.doesNotMatch(p.reading.textContent, /Private thinking/);
  const folded = p.reading.querySelectorAll('.tasks-run')[0]; assert.ok(folded); folded.trigger('click');
  assert.match(p.reading.textContent, /Private thinking/);
  p.earlier.trigger('click'); assert.ok(p.reading.querySelectorAll('[data-block-key]').length <= 120);
  assert.match(p.reading.textContent, /Message 0/); assert.equal(f.watchers[0].readOlder, undefined, 'already loaded blocks page locally first');
});

test('streaming reuses unrelated records and updates the existing Markdown container', () => {
  const f = fixture(); f.ctx.openTasks(f.a); const p = f.current();
  const earlier = { type: 'assistant', turn_id: 'previous', response_index: 0, text: 'Unchanged' };
  const live = { type: 'assistant', turn_id: 'live', response_index: 0, text: 'A', reasoning: 'thinking' };
  const view = f.data('task-a', { blocks: [earlier, live], state: { lifecycle: 'open', active_turn_id: null } });
  f.watchers[0].callback(view); f.flush();
  const [first, second] = p.reading.querySelectorAll('[data-block-key]');
  const markdown = second.querySelector('.md'), initialCalls = f.markdownCalls.length;
  p.reading.insertions = 0;
  p.composer.value = 'Still editing'; p.composer.trigger('input'); p.composer.focus();
  f.watchers[0].callback({ ...view, blocks: [earlier, { ...live, text: 'A new token', reasoning: 'thinking more' }] }); f.flush();
  const [firstAfter, secondAfter] = p.reading.querySelectorAll('[data-block-key]');
  assert.equal(firstAfter, first); assert.equal(secondAfter, second);
  assert.equal(secondAfter.querySelector('.md'), markdown, 'the shared incremental renderer keeps its host');
  assert.equal(p.reading.insertions, 0, 'unchanged DOM nodes are not moved');
  assert.equal(f.markdownCalls.length, initialCalls + 1);
  assert.equal(f.markdownCalls.at(-1).node, markdown); assert.equal(f.markdownCalls.at(-1).text, 'A new token');
  assert.equal(p.composer.value, 'Still editing');
});

test('unloaded parent history and a failed refresh are explicitly labelled', () => {
  const f = fixture(); f.S.blocks.unshift({ type: 'earlier' }); f.ctx.openTasks(f.a); const p = f.current();
  assert.equal(p.historyHint.hidden, false);
  assert.match(p.historyHint.textContent, /Only loaded parent history/);
  const output = { type: 'assistant', turn_id: 'turn-task-a', response_index: 0, text: 'Previously observed' };
  f.watchers[0].callback(f.data('task-a', { blocks: [output] })); f.flush();
  f.watchers[0].callback(f.data('task-a', { blocks: [], loading: true })); f.flush();
  f.watchers[0].callback(f.data('task-a', { blocks: [], error: 'Cannot refresh' })); f.flush();
  assert.match(p.reading.textContent, /Previously observed/);
  assert.match(p.sessionNote.textContent, /not a fresh canonical history/);
  assert.match(p.errors.textContent, /Cannot refresh/);
  f.S.blocks.shift(); f.ctx.renderTasks(); assert.equal(p.historyHint.hidden, true);
});

test('an unavailable requested task is not silently replaced with another row', () => {
  const f = fixture(), missing = { ...f.a, task_message_id: 'missing', origin: { ...f.a.origin, turn_id: 'other' } };
  f.ctx.openTasks(missing); const p = f.current();
  assert.equal(p.selected, null); assert.equal(f.watchers.length, 0);
  assert.match(p.placeholder.textContent, /requested task is not/);
  f.ctx.renderTasks(); assert.equal(p.selected, null); assert.equal(f.watchers.length, 0);
  f.ctx.selectTask(p, taskKey(f.b, f.host));
  assert.equal(p.selected, taskKey(f.b, f.host), 'explicit selection still works');
});

test('a confirmed resend never clears a draft edited while the original was uncertain', () => {
  const f = fixture(); f.ctx.openTasks(f.a); const p = f.current();
  f.watchers[0].callback(f.data('task-a')); f.flush();
  p.composer.value = 'Original'; p.composer.trigger('input'); p.send.trigger('click');
  f.settle(f.writes[0], { ok: false, unconfirmed: true, acceptance: 'unknown' });
  p.composer.value = 'A newer draft'; p.composer.trigger('input');
  f.buttons(p.warning, 'Send again')[0].trigger('click');
  f.settle(f.writes[1], { ok: true, acceptance: 'accepted' });
  assert.equal(p.composer.value, 'A newer draft');
  assert.equal(p.send.disabled, false, 'the completed resend releases the child send guard');
  assert.match(p.warning.textContent, /may already have arrived/, 'the edited copy stays warned');
});

test('old-incarnation unconfirmed task messages remain visible, copyable and discardable without task rows', () => {
  const f = fixture(); f.ctx.openTasks(f.a); let p = f.current();
  f.watchers[0].callback(f.data('task-a')); f.flush();
  p.composer.value = 'Original retained message 中文🙂'; p.composer.trigger('input'); p.send.trigger('click');
  const original = f.writes[0]; f.settle(original, { ok: false, unconfirmed: true, acceptance: 'unknown' });
  original.endpoint = 'wss://old.example/socket';
  p.modal.close(true);
  f.S.state.host = { ...f.host, host_incarnation: 'replacement-incarnation' };
  f.S.state.sessions = []; f.S.blocks = [];
  const other = { id: 'other-host', spec: { taskMessage: true }, st: 'unconfirmed', text: 'Other Host message', endpoint: 'wss://other.example/socket',
    target: { host_id: 'other-host-id', host_incarnation: 'other-incarnation', agent_id: 'other-agent', session_id: 'other-child' } };
  f.S.intents.set(other.id, other);
  f.ctx.renderTasks();
  assert.equal(f.strip.afterNode.hidden, false, 'retained messages keep the Tasks entry visible even without rows');
  assert.match(f.strip.afterNode.textContent, /2 unconfirmed/i);
  assert.equal(f.strip.afterNode.dataset.unconfirmed, 'true');
  f.ctx.openTasks(); p = f.current();
  assert.match(p.root.textContent, /Unconfirmed task messages/i);
  assert.match(p.root.textContent, /Original retained message 中文🙂/);
  assert.match(p.root.textContent, /Other Host message/);
  for (const field of ['host', 'incarnation', 'agent', 'child-a', 'wss://old.example/socket', 'other-host-id', 'other-incarnation', 'other-agent', 'other-child', 'wss://other.example/socket'])
    assert.ok(p.root.textContent.includes(field), 'shows original target ' + field);
  assert.equal(f.buttons(p.root, 'Send again').length, 0, 'an old incarnation never offers resend');
  f.buttons(p.root, 'Copy message')[0].trigger('click');
  assert.deepEqual(f.copied, ['Original retained message 中文🙂']);
  f.buttons(p.root, 'Copy target')[0].trigger('click');
  assert.deepEqual(JSON.parse(f.copied[1]), { endpoint: original.endpoint, ...original.target });
  f.buttons(p.root, 'Discard retained message')[0].trigger('click');
  assert.equal(f.S.intents.has(original.id), false);
  assert.equal(f.S.intents.has(other.id), true, 'discard removes only the explicitly chosen retained message');
  assert.match(f.strip.afterNode.textContent, /1 unconfirmed/i);
  assert.equal(f.writes.length, 1, 'copy and discard never send or retarget the original');
});

test('a stale resend control cannot send after the Host incarnation changes', () => {
  const f = fixture(); f.ctx.openTasks(f.a); const p = f.current();
  f.watchers[0].callback(f.data('task-a')); f.flush();
  p.composer.value = 'Do not retarget'; p.composer.trigger('input'); p.send.trigger('click');
  const original = f.writes[0]; f.settle(original, { ok: false, unconfirmed: true, acceptance: 'unknown' });
  const stale = f.buttons(p.warning, 'Send again')[0];
  f.S.state.host = { ...f.host, host_incarnation: 'replacement-incarnation' };
  stale.trigger('click');
  assert.equal(f.writes.length, 1); assert.equal(f.S.intents.get(original.id).st, 'unconfirmed');
});

test('retained-only Tasks remains usable without a selected parent Session', () => {
  const f = fixture(); f.S.state.session = null; f.S.state.sessions = []; f.S.blocks = [];
  const old = { id: 'orphaned', st: 'unconfirmed', spec: { taskMessage: true }, text: 'Orphaned child message',
    target: { ...f.host, agent_id: 'deleted-agent', session_id: 'deleted-child' } };
  f.S.intents.set(old.id, old); f.ctx.renderTasks();
  assert.equal(f.strip.afterNode.hidden, false); assert.match(f.strip.afterNode.textContent, /1 unconfirmed/i);
  f.buttons(f.strip.afterNode, 'Tasks · 1 unconfirmed')[0].trigger('click');
  const p = f.current(); assert.ok(p); assert.equal(f.watchers.length, 0);
  assert.match(p.root.textContent, /Orphaned child message/);
  f.buttons(p.root, 'Copy message')[0].trigger('click');
  assert.deepEqual(f.copied, ['Orphaned child message']);
  f.buttons(p.root, 'Discard retained message')[0].trigger('click');
  assert.equal(f.S.intents.has(old.id), false);
});

test('refresh retains old history beside nonempty live baseline until canonical history succeeds', () => {
  const f = fixture(); f.ctx.openTasks(f.a); const p = f.current(), watcher = f.watchers[0];
  const source = { ...f.host, ...f.a.child };
  const history = { ...source, type: 'user', message_id: 'old-message', history_position: 2, turn_id: 'old-turn', text: 'Old history' };
  const oldAnswer = { ...source, type: 'assistant', turn_id: 'same-turn', response_index: 0, history_position: 3, text: 'Canonical answer', streaming: false };
  const newAnswer = { ...source, type: 'assistant', turn_id: 'same-turn', response_index: 0, text: 'Older live replay', streaming: true };
  const oldLive = { ...source, type: 'assistant', turn_id: 'live-turn', response_index: 0, load_id: 'load-one', text: 'Short live text', streaming: true };
  const newLive = { ...oldLive, text: 'Longer live text' };
  const otherLoad = { ...newLive, load_id: 'load-two', text: 'Other load' };
  const newInput = { ...source, type: 'user', message_id: 'new-message', turn_id: 'new-turn', text: 'New live input' };
  const view = { state: { lifecycle: 'open', active_turn_id: null }, status: { busy: false } };
  watcher.callback(f.data('task-a', { ...view, blocks: [history, oldAnswer, oldLive] })); f.flush();
  watcher.refresh = () => { watcher.callback(f.data('task-a', { ...view, loading: true, blocks: [newAnswer, newLive, otherLoad, newInput] })); };
  p.refresh.trigger('click'); f.flush();
  assert.deepEqual([...p.view.blocks].map(block => block.text), ['Old history', 'Canonical answer', 'Longer live text', 'Other load', 'New live input']);
  assert.match(p.sessionNote.textContent, /not a fresh canonical history/);
  watcher.callback(f.data('task-a', { ...view, error: 'Child history failed', blocks: [newAnswer, newLive, otherLoad, newInput] })); f.flush();
  assert.deepEqual([...p.view.blocks].map(block => block.text), ['Old history', 'Canonical answer', 'Longer live text', 'Other load', 'New live input']);
  assert.match(p.sessionNote.textContent, /not a fresh canonical history/); assert.match(p.errors.textContent, /Child history failed/);
  p.refresh.trigger('click'); f.flush();
  watcher.callback(f.data('task-a', { ...view, blocks: [{ ...source, type: 'user', message_id: 'canonical', history_position: 7, text: 'Fresh canonical' }] })); f.flush();
  assert.deepEqual([...p.view.blocks].map(block => block.text), ['Fresh canonical']);
  assert.doesNotMatch(p.sessionNote.textContent, /not a fresh canonical history/);
});

test('successful canonical history replaces retained content even if independent metadata fails', () => {
  const f = fixture(); f.ctx.openTasks(f.a); const p = f.current(), watcher = f.watchers[0];
  const old = { ...f.host, ...f.a.child, type: 'user', message_id: 'old', history_position: 1, text: 'Old snapshot' };
  const live = { ...f.host, ...f.a.child, type: 'user', message_id: 'live', text: 'Baseline live' };
  const canonical = { ...f.host, ...f.a.child, type: 'user', message_id: 'current', history_position: 7, text: 'Canonical history' };
  watcher.callback(f.data('task-a', { blocks: [old], historyReady: true })); f.flush();
  watcher.refresh = () => { watcher.callback(f.data('task-a', { loading: true, blocks: [live], historyReady: false })); };
  p.refresh.trigger('click'); f.flush();
  watcher.callback(f.data('task-a', { error: 'Metadata unavailable', blocks: [live], historyReady: false })); f.flush();
  assert.match(p.reading.textContent, /Old snapshot/);
  watcher.callback(f.data('task-a', { error: 'Metadata unavailable', blocks: [canonical], historyReady: true })); f.flush();
  assert.deepEqual([...p.view.blocks].map(block => block.text), ['Canonical history']);
  assert.doesNotMatch(p.sessionNote.textContent, /not a fresh canonical history/);
  assert.match(p.errors.textContent, /Metadata unavailable/, 'an unrelated error is not hidden');
  p.refresh.trigger('click'); f.flush();
  watcher.callback(f.data('task-a', { error: 'Metadata unavailable', blocks: [], historyReady: true })); f.flush();
  assert.equal(p.view.blocks.length, 0, 'an explicitly successful empty history also replaces retained data');
  assert.doesNotMatch(p.sessionNote.textContent, /not a fresh canonical history/);
  assert.match(p.errors.textContent, /Metadata unavailable/);
});

test('a preserved failed refresh cannot leak into the next selected child', () => {
  const f = fixture(); f.ctx.openTasks(f.a); const p = f.current(), first = f.watchers[0];
  first.callback(f.data('task-a', { blocks: [{ type: 'user', message_id: 'old-a', text: 'Private history A' }] })); f.flush();
  first.refresh = () => { first.callback(f.data('task-a', { loading: true, blocks: [{ type: 'user', message_id: 'new-a', text: 'Live A' }] })); };
  p.refresh.trigger('click'); f.flush();
  first.callback(f.data('task-a', { error: 'Failed A', blocks: [{ type: 'user', message_id: 'new-a', text: 'Live A' }] })); f.flush();
  assert.match(p.reading.textContent, /Private history A/);
  f.ctx.selectTask(p, taskKey(f.b, f.host));
  f.watchers[1].callback(f.data('task-b', { blocks: [{ type: 'user', message_id: 'b', text: 'Only child B' }] })); f.flush();
  first.callback(f.data('task-a', { loading: true, blocks: [{ type: 'user', message_id: 'late', text: 'Late A' }] })); f.flush();
  assert.match(p.reading.textContent, /Only child B/);
  assert.doesNotMatch(p.reading.textContent, /Private history A|Live A|Late A/);
  assert.doesNotMatch(p.sessionNote.textContent, /not a fresh canonical history/);
});

test('a mismatched source in a child refresh is rejected rather than mixed into retained history', () => {
  const f = fixture(); f.ctx.openTasks(f.a); const p = f.current(), viewer = f.watchers[0];
  const original = { ...f.host, ...f.a.child, type: 'user', message_id: 'a', text: 'History A' };
  const foreign = { ...f.host, ...f.b.child, type: 'user', message_id: 'b', text: 'Foreign child B' };
  viewer.callback(f.data('task-a', { blocks: [original] })); f.flush();
  viewer.refresh = () => { viewer.callback(f.data('task-a', { loading: true, blocks: [foreign] })); };
  p.refresh.trigger('click'); f.flush();
  assert.deepEqual([...p.view.blocks].map(block => block.text), ['History A']);
  assert.match(p.errors.textContent, /different source/i);
  assert.doesNotMatch(p.reading.textContent, /Foreign child B/);
});

test('a refresh rejection before baseline keeps the prior view marked noncanonical', async () => {
  const f = fixture(); f.ctx.openTasks(f.a); const p = f.current(), viewer = f.watchers[0];
  viewer.callback(f.data('task-a', { blocks: [{ type: 'user', message_id: 'old', text: 'Previously observed' }] })); f.flush();
  viewer.refresh = () => Promise.reject(new Error('Cannot subscribe'));
  p.refresh.trigger('click'); await new Promise(resolve => setImmediate(resolve)); f.flush();
  assert.match(p.reading.textContent, /Previously observed/);
  assert.match(p.sessionNote.textContent, /not a fresh canonical history/);
  assert.match(p.errors.textContent, /Cannot subscribe/);
  p.composer.value = 'Draft still safe'; p.composer.trigger('input');
  assert.equal(p.send.disabled, true, 'failed observation cannot authorize a new send');
});

test('refresh merging matches user and tool native identities without downgrading completed tools', () => {
  const f = fixture(), source = { ...f.host, ...f.a.child };
  const message = { ...source, type: 'user', message_id: 'message', history_position: 1, text: 'Canonical input' };
  const tool = { ...source, type: 'tool', turn_id: 'turn', tool_call_id: 'tool', load_id: 'load-one', history_position: 2, state: 'completed', output_text: 'Done' };
  const liveMessage = { ...message, history_position: undefined, text: 'Duplicate input' };
  const liveTool = { ...tool, history_position: undefined, state: 'running', output_text: 'Partial replay' };
  const differentLoad = { ...liveTool, load_id: 'load-two', output_text: 'Distinct load' };
  const merged = f.ctx.mergeObserved([message, tool], [liveMessage, liveTool, differentLoad], source);
  assert.equal(merged.length, 3); assert.equal(merged[0], message); assert.equal(merged[1], tool);
  assert.equal(merged[1].state, 'completed'); assert.equal(merged[2], differentLoad);
});

test('long task and Turn failures are bounded by default but retain the exact error', () => {
  const f = fixture(), error = 'Failure ' + '字🙂'.repeat(2000) + '\nThe end';
  f.S.state.sessions[0].state.block_reason = { message: error };
  f.ctx.openTasks(f.a); const p = f.current();
  const turnEnd = { type: 'turn_end', turn_id: 'finished', outcome: 'failed', failure: { message: error } };
  f.watchers[0].callback(f.data('task-a', { blocks: [turnEnd], state: { lifecycle: 'open', active_turn_id: null } })); f.flush();
  assert.ok(p.errors.textContent.length < 2200, 'task fault initially renders a bounded preview');
  assert.ok(p.subheading.textContent.length < 300, 'blocker status does not render an unbounded error');
  assert.ok(p.reading.textContent.length < 2200, 'Turn fault initially renders a bounded preview');
  f.buttons(p.errors, 'Copy error')[0].trigger('click');
  f.buttons(p.reading, 'Copy error')[0].trigger('click');
  assert.deepEqual(f.copied, [error, error]);
  f.buttons(p.errors, 'Show full')[0].trigger('click');
  f.buttons(p.reading, 'Show full')[0].trigger('click');
  assert.match(p.errors.textContent, /The end/); assert.match(p.reading.textContent, /The end/);
  f.ctx.renderTasks(); assert.match(p.errors.textContent, /The end/, 'explicit expansion survives UI refreshes');
  f.buttons(p.errors, 'Show preview')[0].trigger('click');
  assert.ok(p.errors.textContent.length < 2200);
});

test('an in-flight earlier page waits for history even if live output arrives first', async () => {
  const f = fixture(); f.ctx.openTasks(f.a); const p = f.current(), watcher = f.watchers[0];
  let settleHistory;
  watcher.loadOlder = () => new Promise(resolve => { settleHistory = resolve; });
  const record = (i, text = 'Existing ' + i) => ({ type: 'user', turn_id: 'turn-' + i, history_position: i, source: { kind: 'user' }, text });
  const existing = Array.from({ length: 25 }, (_, i) => record(i + 200));
  watcher.callback(f.data('task-a', { blocks: existing, hasEarlier: true })); f.flush();
  p.earlier.trigger('click');
  const live = [...existing, record(250, 'New live input')];
  watcher.callback(f.data('task-a', { blocks: live, hasEarlier: true })); f.flush();
  assert.equal(p.end, null, 'a live callback is not mistaken for the history page');
  const older = Array.from({ length: 120 }, (_, i) => record(i, 'Older ' + i));
  watcher.callback(f.data('task-a', { blocks: [...older, ...live], hasEarlier: false }));
  settleHistory(); await new Promise(resolve => setImmediate(resolve)); f.flush();
  assert.equal(p.end, 120);
  assert.match(p.reading.textContent, /Older 0/); assert.match(p.reading.textContent, /Older 119/);
  assert.doesNotMatch(p.reading.textContent, /New live input/);
  p.newer.trigger('click');
  assert.match(p.reading.textContent, /New live input/);
});

test('a failed earlier read does not treat a concurrent live record as an older page', async () => {
  const f = fixture(); f.ctx.openTasks(f.a); const p = f.current(), watcher = f.watchers[0];
  let finish;
  watcher.loadOlder = () => new Promise(resolve => { finish = resolve; });
  const record = i => ({ type: 'user', turn_id: 'turn-' + i, history_position: i, source: { kind: 'user' }, text: 'Message ' + i });
  const original = Array.from({ length: 25 }, (_, i) => record(i));
  watcher.callback(f.data('task-a', { blocks: original, hasEarlier: true })); f.flush();
  p.earlier.trigger('click');
  const latest = [...original, record(25)];
  watcher.callback(f.data('task-a', { blocks: latest, hasEarlier: true })); f.flush();
  watcher.callback(f.data('task-a', { blocks: latest, hasEarlier: true, error: 'Earlier history failed' }));
  finish(false); await new Promise(resolve => setImmediate(resolve)); f.flush();
  assert.equal(p.end, null, 'a failed read does not advance the history window');
  assert.match(p.errors.textContent, /Earlier history failed/);
  assert.match(p.reading.textContent, /Message 25/);
});


test('closed child work retains partial and recovery notices and only actual current work spins', () => {
  const f = fixture(); f.ctx.openTasks(f.a); const p = f.current();
  const thinking = { type: 'assistant', turn_id: 'turn-task-a', response_index: 0, text: '', reasoning: 'Thinking', streaming: true,
    partial: true, recovery: { status: 'unavailable', reason: 'Native repair fault' } };
  const view = f.data('task-a', { blocks: [thinking] });
  f.watchers[0].callback(view); f.flush();
  assert.equal(p.reading.querySelectorAll('.spin').length, 1);
  assert.match(p.reading.textContent, /Partial response/); assert.match(p.reading.textContent, /Body unavailable.*Native repair fault/);
  assert.equal(p.reading.querySelectorAll('.md').length, 0, 'closed work does not mount hidden answer Markdown');
  f.watchers[0].callback({ ...view, blocks: [{ ...thinking, text: 'Hidden partial body', streaming: false }] }); f.flush();
  assert.equal(p.reading.querySelectorAll('.spin').length, 0, 'finished thinking never keeps spinning');
  assert.match(p.reading.textContent, /Native repair fault/);
  p.reading.querySelector('.tasks-run').trigger('click');
  assert.match(p.reading.textContent, /Hidden partial body/);
});

test('unavailable ephemeral child still surfaces native fault alongside parent-delivered result', () => {
  const f = fixture();
  f.S.state.sessions = [];
  f.S.blocks.push({
    ...f.host, agent_id: 'agent', session_id: 'parent', type: 'user',
    source: { kind: 'agent', source: f.a.child },
    delegations: [{ ...f.a, completion: { turns: [{ outcome: 'completed' }] } }],
    text: JSON.stringify({ status: 'ended', results: [{ outcome: 'completed', output: ['Delivered summary from parent'] }] }),
  });
  f.ctx.openTasks(f.a); const p = f.current();
  f.watchers[0].callback(f.data('task-a', { blocks: [], state: null, error: 'Session does not belong to this Agent' })); f.flush();
  assert.match(p.errors.textContent, /Session does not belong to this Agent/);
  assert.match(p.reading.textContent, /Delivered summary from parent/);
  assert.equal(p.sessionNote.hidden, true);
  assert.equal(p.open.disabled, true);
});
