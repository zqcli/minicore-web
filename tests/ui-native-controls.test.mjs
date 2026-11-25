import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import * as MC from '../web/core.js';

// Actual UI constructors and callbacks with DOM/sheet doubles; browser layout
// and Host execution are covered by the integration suites separately.
const section = (name, start, end) => {
  const source = readFileSync(new URL('../web/' + name, import.meta.url), 'utf8');
  const from = source.indexOf(start), to = source.indexOf(end, from);
  assert.ok(from >= 0 && to > from, name + ' section exists');
  return source.slice(from, to).replace(/\bexport /g, '');
};
const h = (tag, props, ...children) => ({ tag, props: typeof props === 'string' ? { class: props } : props || {}, children: children.flat(Infinity).filter(x => x != null && x !== false) });
const nodes = value => Array.isArray(value) ? value.flatMap(nodes) : value && typeof value === 'object' ? [value, ...(value.children || []).flatMap(nodes)] : [];
const words = value => Array.isArray(value) ? value.map(words).join('') : value && typeof value === 'object' ? words(value.children || []) : value == null || value === false ? '' : String(value);
const button = (tree, label) => nodes(tree).find(n => n.tag === 'button' && words(n) === label);
const toolKey = MC.toolKey;
const target = { host_id: 'host', host_incarnation: 'incarnation', agent_id: 'agent', session_id: 'session-a' };

function dock() {
  const strip = { hidden: null, classList: { toggle() {} } }, calls = [], rights = { operating: true, pending: false };
  const S = { state: { host: { ...target }, session: { id: target.session_id, agent_id: target.agent_id }, status: { paused: true, busy: false, compacting: false, loading: false, label: 'Paused', started_ms: null } }, blocks: [] };
  let tree;
  const context = vm.createContext({ S, MC, h, $: () => strip, set: (el, key, value) => { el[key] = value; },
    part: (_el, render) => value => { tree = render(value); }, icon: name => h('svg', { name }), spin: () => h('span', { class: 'spin' }),
    operating: () => rights.operating, pendingKind: kind => kind === 'resume' && rights.pending, turnStatus: () => S.state.status,
    sessionTarget: () => ({ ...target }), canResumeSession: () => rights.operating && !rights.pending, resumeSession: value => calls.push(value), hostNow: () => 0,
  });
  vm.runInContext(section('conversation.js', 'const stripPart =', '// Stop the exact Turn'), context);
  return { context, strip, S, rights, calls, tree: () => tree };
}

test('an idle paused Session displays an explicit Resume control with original target and rights', () => {
  const d = dock(); d.context.renderStrip();
  assert.equal(d.strip.hidden, false, 'paused without a busy Turn still has a strip');
  assert.match(words(d.tree()), /Paused/);
  assert.equal(nodes(d.tree()).some(n => n.props.class === 'spin'), false, 'idle pause is not running work');
  let resume = button(d.tree(), 'Resume session'); assert.ok(resume); assert.equal(resume.props.disabled, false);
  d.S.state.session = { id: 'session-b', agent_id: 'other-agent' };
  resume.props.onclick(); assert.equal(d.calls[0].session_id, 'session-a');
  d.rights.pending = true; d.context.renderStrip(); resume = button(d.tree(), 'Resume session'); assert.equal(resume.props.disabled, true);
  d.rights.pending = false; d.rights.operating = false; d.context.renderStrip(); assert.equal(button(d.tree(), 'Resume session').props.disabled, true);
});

test('paused while active remains visible without suppressing the live status', () => {
  const d = dock(); d.S.state.status = { ...d.S.state.status, busy: true, label: 'Waiting to retry · 2/2' };
  d.context.renderStrip();
  assert.match(words(d.tree()), /Waiting to retry · 2\/2/); assert.match(words(d.tree()), /Paused/);
  assert.ok(button(d.tree(), 'Resume session'));
});

function sessionMenu() {
  const a = { id: target.session_id, agent_id: target.agent_id, title: 'A', workspace: '/a' };
  const b = { id: 'session-b', agent_id: 'other-agent', title: 'B', workspace: '/b' };
  const S = { state: { host: { ...target }, sessions: [a, b], session: a } }, sheets = [], calls = [];
  const rights = { online: true, operating: true, pending: false }, statuses = new Map([[a.id, { available: true, paused: true }], [b.id, { available: true, paused: false }]]);
  const targetSession = ref => ref?.host_id === S.state.host.host_id && ref?.host_incarnation === S.state.host.host_incarnation ? S.state.sessions.find(s => s.id === ref.session_id && s.agent_id === ref.agent_id) : null;
  const sessionStatus = ref => targetSession(ref) ? statuses.get(ref.session_id) : { available: false, paused: false };
  const context = vm.createContext({ S, MC, h, online: () => rights.online, operating: () => rights.operating, pendingKind: kind => kind === 'resume' && rights.pending,
    sessionStatus, targetSession, sheet: options => sheets.push(options), intent: spec => { calls.push(structuredClone(spec)); return true; },
    menuRow: (_m, _icon, label, onclick, options = {}) => h('button', { ...options, onclick }, label), pinRow: () => null,
    rename() {}, openChanges() {}, openContext() {}, compactNow() {}, actions: { find() {} }, openInfo() {}, copyText() {}, exportSession() {}, remove() {},
  });
  vm.runInContext(section('sessions.js', 'function sessionTarget(', 'const approvalModes'), context);
  vm.runInContext(section('sessions.js', 'export function openSessionMenu(', 'export function openInfo('), context);
  context.openSessionMenu();
  return { S, a, b, sheets, calls, rights, statuses, context };
}

test('Resume in an open Session menu keeps its captured target and native paused state', () => {
  const m = sessionMenu(), menu = m.sheets[0];
  const resume = button(menu.body(), 'Resume session'); assert.ok(resume); assert.equal(resume.props.disabled, false);
  m.S.state.session = m.b;
  resume.props.onclick(); assert.equal(m.calls.length, 1); assert.deepEqual(m.calls[0], { kind: 'resume', target });
  assert.equal(m.statuses.get(m.a.id).paused, true, 'a receipt does not synthesize resume');
  m.rights.pending = true; assert.equal(button(menu.body(), 'Resume session').props.disabled, true);
  resume.props.onclick(); assert.equal(m.calls.length, 1, 'a stale callback cannot submit a duplicate');
  m.rights.pending = false; m.rights.operating = false;
  assert.equal(button(menu.body(), 'Resume session').props.disabled, true);
  resume.props.onclick(); assert.equal(m.calls.length, 1, 'a stale callback respects current rights');
  m.rights.operating = true; m.statuses.set(m.a.id, { available: true, paused: false });
  resume.props.onclick(); assert.equal(m.calls.length, 1, 'a stale callback respects current owner state');
  m.statuses.set(m.a.id, { available: true, paused: true }); m.a.state = { lifecycle: 'closed' };
  resume.props.onclick(); assert.equal(m.calls.length, 1, 'a closed Session cannot be resumed');
  m.a.state.lifecycle = 'open'; m.S.state.host.host_incarnation = 'new-incarnation';
  resume.props.onclick(); assert.equal(m.calls.length, 1, 'a captured target cannot cross Host incarnations');
});

test('a paused background Session can be resumed from its own row menu', () => {
  const m = sessionMenu();
  m.context.openLive = () => {};
  vm.runInContext(section('sessions.js', 'function sessionActions(', 'export function rename('), m.context);
  m.statuses.set(m.b.id, { available: true, paused: true });
  m.context.sessionActions(m.b.id);
  const resume = button(m.sheets.at(-1).body(), 'Resume session'); assert.ok(resume);
  resume.props.onclick();
  assert.deepEqual(m.calls, [{ kind: 'resume', target: { ...target, agent_id: m.b.agent_id, session_id: m.b.id } }]);
  assert.equal(m.S.state.session.id, m.a.id, 'opening a row menu need not navigate');
});

function cards() {
  const opened = new Map(), decided = new Set();
  const context = vm.createContext({ MC, h, decided, isOpen: key => !!opened.get(key), stateIcon: () => null, toolMeta: () => null, icon: () => null, toolBody: b => b.output_text });
  vm.runInContext(section('conversation.js', 'function toolNode(', 'function thinkNode('), context);
  const block = (turn, session = 'session-a') => ({ ...target, type: 'tool', session_id: session, turn_id: turn, tool_call_id: 'same-id', name: 'read', state: 'denied', detail: turn, output_text: turn });
  return { context, opened, decided, a: block('turn-a'), b: block('turn-b'), other: block('turn-b', 'session-b') };
}

test('tool folds and denial labels use full native identities and safe DOM keys', () => {
  const c = cards(), row = b => c.context.toolNode(b), key = b => row(b).children[0].props['data-k'];
  assert.notEqual(key(c.a), key(c.b)); assert.notEqual(key(c.b), key(c.other));
  assert.ok(!key(c.a).includes('"'), 'DOM key must be safe in existing attribute selectors');
  c.opened.set(key(c.a), true); assert.equal(row(c.a).children[0].props['aria-expanded'], 'true');
  assert.equal(row(c.b).children[0].props['aria-expanded'], 'false');
  c.decided.add(toolKey(c.b));
  assert.doesNotMatch(words(row(c.a)), /Denied by this connection/);
  assert.match(words(row(c.b)), /Denied by this connection/);
  assert.doesNotMatch(words(row(c.other)), /Denied by this connection/);
});

test('same-id read groups have independent selector-safe DOM identities', () => {
  const c = cards(), nextA = { ...c.a, tool_call_id: 'next-a' }, nextB = { ...c.b, tool_call_id: 'next-b' };
  const blocks = [c.a, nextA, { type: 'turn_end' }, c.b, nextB];
  const groups = MC.groupTools(blocks, 0, blocks.length);
  assert.equal(groups.length, 2); assert.notEqual(groups[0].key, groups[1].key);
  for (const group of groups) assert.ok(!group.key.includes('"'), 'existing data-k selectors must remain valid');
});

test('finding tool output opens only the matching same-id Turn', () => {
  const c = cards(), opened = new Map(), dirty = new Set(), draws = [];
  c.a.output_text = 'old result'; c.b.output_text = 'specific match';
  const context = vm.createContext({ MC, S: { blocks: [c.a, c.b] }, finder: { q: 'specific match' }, lo: 0, hi: 2,
    roles: [], opened, dirty, isOpen: key => !!opened.get(key),
    flush: () => { draws.push([...dirty]); dirty.clear(); }, paintFind() {}, box: {}, NodeFilter: { SHOW_TEXT: 4 },
    document: { createTreeWalker: () => ({ nextNode: () => false }) },
  });
  vm.runInContext(section('conversation.js', 'function runFind(', 'function findStep('), context);
  context.runFind();
  assert.deepEqual([...opened], [['t' + encodeURIComponent(toolKey(c.b)), true]]);
  assert.deepEqual(draws, [[1]]);
});

test('approval captures its Turn and cannot dirty or mark a same-id tool after navigation', () => {
  const a = { ...target, type: 'tool', turn_id: 'turn-a', tool_call_id: 'same-id', state: 'denied' };
  const b = { ...target, type: 'tool', turn_id: 'turn-b', tool_call_id: 'same-id', state: 'running' };
  const other = { ...b, session_id: 'session-b', state: 'denied' }, dirty = [], operations = [];
  const S = { sid: 'session-a', blocks: [a, b], intents: new Map(), state: { host: target, session: { id: target.session_id, agent_id: target.agent_id }, interaction: { kind: 'approval', id: 'interaction-b', turn_id: 'turn-b', load_id: 'load-b', tool_call_id: 'same-id' } } };
  const context = vm.createContext({ S, MC, markDirty: value => dirty.push(value), findSheet: () => ({ close() {} }), announce() {}, notify() {}, renderApprBar() {},
    operating: () => true, intent: (spec, callback) => operations.push({ spec, callback }), showError() {},
  });
  vm.runInContext(section('conversation.js', '// Record only denials', '// Find in the loaded transcript'), context);
  vm.runInContext(section('conversation.js', 'let apprId =', 'function openApproval('), context);
  vm.runInContext(section('conversation.js', 'function answer(choice)', 'const apprPart ='), context);
  context.syncApproval(); context.answer('deny');
  assert.equal(operations.length, 1); assert.equal(operations[0].spec.turn_id, 'turn-b');
  S.sid = 'session-b'; S.blocks = [other]; S.state.session = { id: 'session-b', agent_id: target.agent_id }; S.state.interaction = null;
  context.syncApproval(); operations[0].callback({ ok: true });
  assert.deepEqual(dirty, [], 'late receipt does not mark the newly displayed Session');
  context.expectedA = toolKey(a); context.expectedB = toolKey(b); context.expectedOther = toolKey(other);
  assert.equal(vm.runInContext('decided.has(expectedA)', context), false);
  assert.equal(vm.runInContext('decided.has(expectedB)', context), true);
  assert.equal(vm.runInContext('decided.has(expectedOther)', context), false);
});

test('an approval arriving before its tool card still marks the original tool when it appears', () => {
  const block = { ...target, type: 'tool', turn_id: 'turn-b', tool_call_id: 'same-id', state: 'denied' }, dirty = [], operations = [];
  const S = { sid: target.session_id, blocks: [], intents: new Map(), state: { host: target, session: { id: target.session_id, agent_id: target.agent_id },
    interaction: { kind: 'approval', id: 'interaction-b', turn_id: block.turn_id, load_id: 'load-b', tool_call_id: block.tool_call_id } } };
  const context = vm.createContext({ S, MC, markDirty: value => dirty.push(value), findSheet: () => ({ close() {} }), announce() {}, notify() {}, renderApprBar() {},
    operating: () => true, intent: (spec, callback) => operations.push({ spec, callback }), showError() {},
  });
  vm.runInContext(section('conversation.js', '// Record only denials', '// Find in the loaded transcript'), context);
  vm.runInContext(section('conversation.js', 'let apprId =', 'function openApproval('), context);
  vm.runInContext(section('conversation.js', 'function answer(choice)', 'const apprPart ='), context);
  context.syncApproval(); context.answer('deny');
  S.blocks.push(block); operations[0].callback({ ok: true });
  assert.deepEqual(dirty.map(value => [...value]), [[0]]);
  context.expected = toolKey(block);
  assert.equal(vm.runInContext('decided.has(expected)', context), true);
});

test('a native blocker offers explicit Resume even when scheduling is still auto', () => {
  const d = dock();
  d.S.state.status = { ...d.S.state.status, paused: false, label: 'Workspace binding failed', block_reason: { message: 'Workspace binding failed' } };
  d.context.renderStrip();
  assert.equal(d.strip.hidden, false);
  assert.match(words(d.tree()), /Workspace binding failed/);
  assert.doesNotMatch(words(d.tree()), /Paused/);
  const resume = button(d.tree(), 'Resume session');
  assert.ok(resume); assert.equal(resume.props.disabled, false);
  resume.props.onclick(); assert.equal(d.calls[0].session_id, target.session_id);
});

test('blocked auto scheduling can be resumed from captured foreground and background Session menus', () => {
  const m = sessionMenu(), blocked = { available: true, paused: false, block_reason: { message: 'Correct the workspace before resuming' } };
  m.statuses.set(m.a.id, blocked);
  let resume = button(m.sheets[0].body(), 'Resume session');
  assert.ok(resume); assert.equal(resume.props.disabled, false);
  resume.props.onclick(); assert.deepEqual(m.calls[0], { kind: 'resume', target });
  m.context.openLive = () => {};
  vm.runInContext(section('sessions.js', 'function sessionActions(', 'export function rename('), m.context);
  m.statuses.set(m.b.id, blocked); m.context.sessionActions(m.b.id);
  resume = button(m.sheets.at(-1).body(), 'Resume session');
  assert.ok(resume); assert.equal(resume.props.disabled, false);
  resume.props.onclick(); assert.equal(m.calls[1].target.session_id, m.b.id);
  m.statuses.set(m.b.id, { ...blocked, block_reason: null });
  resume.props.onclick(); assert.equal(m.calls.length, 2, 'a stale callback must respect a cleared blocker');
});
