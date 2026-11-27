import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import * as MC from '../web/core.js';

const source = readFileSync(new URL('../web/conversation.js', import.meta.url), 'utf8');
function section(start, end) {
  const a = source.indexOf(start), b = source.indexOf(end, a);
  assert.ok(a >= 0 && b > a, start);
  return source.slice(a, b).replace(/\bexport /g, '');
}
const h = (tag, props, ...children) => ({ tag, props: typeof props === 'string' ? { class: props } : props || {},
  children: children.flat(Infinity).filter(x => x != null && x !== false), addEventListener() {} });
const nodes = x => Array.isArray(x) ? x.flatMap(nodes) : x && typeof x === 'object' ? [x, ...nodes(x.children || [])] : [];
const text = x => Array.isArray(x) ? x.map(text).join('') : x && typeof x === 'object' ? text(x.children || []) : String(x ?? '');
const button = (x, label) => nodes(x).find(n => n.tag === 'button' && text(n) === label);
const parent = { agent_id: 'parent-agent', session_id: 'parent-session' };
const association = { parent, origin: { turn_id: 'turn', tool_call_id: 'tool' }, child: { agent_id: 'child', session_id: 'child-session' }, completion: { outcome: 'completed' } };

test('markdownInto retains finished nodes as the unstable Markdown tail streams', () => {
  const host = { children: [], append(node) { node.parent = this; this.children.push(node); } };
  let made = 0;
  const mdToNode = token => ({ token, id: ++made, remove() { this.parent.children.splice(this.parent.children.indexOf(this), 1); } });
  const context = vm.createContext({ MC, prefs: { wrap: true }, mdToNode });
  vm.runInContext(section('function renderMarkdown(', 'function asstNode('), context);
  const initial = '# Heading\n\nFirst paragraph\n\nSecond paragraph\n\n- partial';
  context.markdownInto(host, initial);
  assert.deepEqual(host.children.map(n => n.token), MC.parseMd(initial));
  const saved = host.children[0], oldTail = host.children.at(-1);
  const extended = initial + ' item\n- next';
  context.markdownInto(host, extended);
  assert.equal(host.children[0], saved, 'a complete Markdown block keeps its DOM identity');
  assert.notEqual(host.children.at(-1), oldTail, 'the changing tail is rerendered');
  assert.deepEqual(host.children.map(n => n.token), MC.parseMd(extended));
  const count = made; context.markdownInto(host, extended); assert.equal(made, count, 'unchanged content does no DOM work');
  context.markdownInto(host, 'Replacement'); assert.deepEqual(host.children.map(n => n.token), MC.parseMd('Replacement'));
});

test('closed work mounts no hidden Markdown but leaves projection notices and final answer visible', () => {
  let built = 0, options;
  const node = (tag, props, ...children) => ({ tag, className: typeof props === 'string' ? props : '',
    children: children.flat(Infinity).filter(Boolean), classList: { add() {} }, dataset: {}, hidden: false });
  const f = { key: 'fold', at: 0, last: 0, tail: null, hidden: [0] };
  const context = vm.createContext({ MC, h: node, lo: 0, liveFrom: Infinity, roles: [{ fold: f, sig: 'role' }],
    isOpen: () => false, kids: list => list.flat(Infinity).filter(Boolean),
    part: (host, render) => value => { host.children = [render(value)].filter(Boolean); },
    noteNode: labels => labels.length ? node('div', '', labels.join(' / ')) : null,
    foldRow: () => node('button', '', 'Worked'), foldSig: () => '', groupRow: () => null, icon: () => null,
    blockNode: (_b, _i, opts) => { built++; options = opts; return node('div', 'a', 'final answer'); } });
  vm.runInContext(section('function renderBlock(', 'function foldRow('), context);
  const block = { type: 'assistant', text: 'private', reasoning: 'thought', partial: true };
  let tree = context.renderBlock(block, 0);
  assert.equal(built, 0, 'closed steps do not parse or mount their potentially large bodies');
  assert.match(text(tree), /Partial response/); assert.equal(tree.hidden, false);
  f.hidden = []; f.tail = 0;
  tree = context.renderBlock({ ...block, text: 'final answer' }, 0);
  assert.equal(built, 1); assert.equal(options.hideThinking, true); assert.equal(options.separateNote, true);
  assert.match(text(tree), /final answer/); assert.match(text(tree), /Partial response/);
});

test('an Agent dispatch has a separate Inspect task action without hijacking its tool fold', () => {
  const calls = [], context = vm.createContext({ MC, h, actions: { tasks: a => calls.push(a) }, decided: new Set(), isOpen: () => false,
    stateIcon: () => null, toolMeta: () => null, icon: () => null, toolBody: () => null });
  vm.runInContext(section('function toolNode(', 'function thinkNode('), context);
  const block = { type: 'tool', ...parent, turn_id: 'turn', tool_call_id: 'tool', name: 'agent', detail: 'work', state: 'completed', delegations: [association] };
  const tree = context.toolNode(block), inspect = button(tree, 'Inspect task');
  assert.ok(inspect); assert.equal(tree.children[0].props['aria-expanded'], 'false');
  assert.equal(tree.children[0].props.onclick, undefined, 'the normal fold is not replaced by Tasks');
  inspect.props.onclick(); assert.equal(calls[0], association);
  assert.equal(button(context.toolNode({ ...block, delegations: [] }), 'Inspect task'), undefined);
});

test('only a matching parent completion becomes compact and its full original remains accessible', () => {
  const calls = [], messages = [], opened = new Map();
  const context = vm.createContext({ MC, h, actions: { tasks: a => calls.push(a) }, icon: () => null, stampAt: () => '',
    isOpen: key => !!opened.get(key), userActions: b => messages.push(b), hover: { matches: true } });
  vm.runInContext(section('function taskResult(', 'function userActions('), context);
  const body = 'Actual child result 中🙂\n{"answer":"private body"}';
  const original = { type: 'user', ...parent, text: body, kind: 'steering', source: { kind: 'agent', source: { agent_id: 'child', session_id: 'child-session' } }, delegations: [association] };
  let tree = context.userNode(original, 7);
  assert.match(text(tree), /Task result received/); assert.ok(!text(tree).includes(body));
  button(tree, 'Tasks').props.onclick(); assert.equal(calls[0], association);
  nodes(tree).find(n => n.props['aria-label'] === 'Message actions').props.onclick(); assert.equal(messages[0], original);
  opened.set('u7', true); tree = context.userNode(original, 7); assert.ok(text(tree).includes(body));
  assert.deepEqual(MC.findBlocks([original], 'private body', 0, 1), [0]);
  assert.ok(MC.exportMd({ session: { title: 'T', workspace: '' } }, [original]).includes(body));
  for (const changed of [
    { delegations: [{ ...association, completion: null }] },
    { delegations: [{ ...association, parent: { ...parent, session_id: 'other' } }] },
    { delegations: [{ ...association, child: { ...association.child, agent_id: 'other' } }] },
    { delegations: [{ ...association, child: { ...association.child, session_id: 'other' } }] },
    { source: { kind: 'agent', source: { agent_id: 'child' } } },
    { source: { kind: 'user' } }, { agent_id: undefined },
  ]) {
    opened.clear(); const ordinary = context.userNode({ ...original, ...changed }, 7);
    assert.ok(text(ordinary).includes(body)); assert.equal(button(ordinary, 'Tasks'), undefined);
  }
});

test('the Tasks command takes built-in precedence without a duplicate alias', () => {
  const seen = [], context = vm.createContext({ S: { state: { session: null } }, actions: { tasks: (...args) => seen.push(args) } });
  vm.runInContext(section('function builtin(', "ta.addEventListener('input'"), context);
  const parsed = MC.parseSlash('/tasks', [{ name: 'tasks', description: 'conflicting template' }]);
  assert.deepEqual(parsed, { builtin: 'tasks', arg: '' });
  context.builtin(parsed);
  assert.deepEqual(seen, [[]]);
  assert.ok(MC.commandList([]).some(x => x.name === 'tasks' && x.builtin));
  assert.equal(MC.parseSlash('/children', []).unknown, 'children');
});

test('task-message uncertainty cannot enter or mutate the parent composer tray', () => {
  const handlers = {}, called = [], tray = { addEventListener: (name, fn) => { handlers[name] = fn; } };
  const normal = { id: 'normal', st: 'unconfirmed', text: 'parent text', spec: {} };
  const task = { id: 'task', st: 'unconfirmed', text: 'child text', spec: { taskMessage: true } };
  const S = { state: { queue: [] }, intents: new Map([[normal.id, normal], [task.id, task]]) };
  const context = vm.createContext({ S, MC, $: () => tray, trayPart: value => { context.shown = value; },
    operating: () => true, intent() {}, repaint() {}, discard: id => called.push(['discard', id]), resend: id => called.push(['resend', id]),
    fillComposer: (...args) => called.push(['fill', ...args]), newDraftVersion: () => 'version', ta: { value: '' }, draftOrigins: [] });
  vm.runInContext(section('let qAll = false;', '// The bottom row of the composer'), context);
  context.renderTray();
  assert.deepEqual(JSON.parse(JSON.stringify(context.shown.lost)), [['normal', 'parent text']]);
  const click = key => handlers.click({ target: { closest: () => ({ dataset: { k: key } }) } });
  for (const key of ['edittask', 'againtask', 'discardMessagetask']) click(key);
  assert.deepEqual(called, []); assert.equal(task.editToken, undefined);
  click('againnormal'); assert.deepEqual(called, [['resend', 'normal']]);
  const retired = [];
  context.retireSubmission = x => retired.push(x.id);
  vm.runInContext(section('export function unconfirmedHome()', '// ---- transcript ----'), context);
  context.unconfirmedHome(); assert.deepEqual(retired, ['normal']);
});

test('origin navigation matches the parent and full tool identity, opens both groups and never fabricates a history cursor', () => {
  const tools = [{ type: 'tool', ...parent, turn_id: 'old-turn', tool_call_id: 'tool' },
    { type: 'tool', ...parent, turn_id: 'turn', tool_call_id: 'tool' }];
  const calls = [], opened = new Map(), dirty = new Set(), nodes_ = [{ scrollIntoView: x => calls.push(x) }, { scrollIntoView: x => calls.push(x) }];
  const context = vm.createContext({ S: { state: { session: { id: parent.session_id, agent_id: parent.agent_id } }, blocks: tools }, MC, opened, dirty,
    nodes: nodes_, roles: [{}, { fold: { key: 'fold' }, group: { key: 'group' } }], lo: 0, hi: 2, pinned: true, win: 120, anchor: null, stick: true,
    flush: () => calls.push('flush'), toast: x => calls.push(x) });
  vm.runInContext(section('export function gotoTaskOrigin(', 'const topPart ='), context);
  assert.equal(context.gotoTaskOrigin(association), true);
  assert.deepEqual([...opened], [['fold', true], ['group', true]]); assert.ok(dirty.has(1));
  assert.equal(calls.filter(x => x === 'flush').length, 2); assert.equal(calls.at(-1).block, 'center');
  calls.length = 0; opened.clear();
  assert.equal(context.gotoTaskOrigin({ ...association, parent: { ...parent, session_id: 'other' } }), false);
  assert.deepEqual(calls, ['Load earlier history to find this dispatch']); assert.equal(opened.size, 0);
  calls.length = 0;
  assert.equal(context.gotoTaskOrigin({ ...association, origin: { ...association.origin, turn_id: 'missing' } }), false);
  assert.deepEqual(calls, ['Load earlier history to find this dispatch']);
});

test('moving the mounted window to a distant older origin safely unmounts every newer node', () => {
  let removed = 0;
  const context = vm.createContext({ lo: 630, hi: 750, nodes: Array.from({ length: 120 }, () => ({ remove: () => removed++ })),
    S: { blocks: [] }, dirty: new Set(), box: {}, document: {} });
  vm.runInContext(section('function mountWindow(', 'function flush('), context);
  context.mountWindow(0, 61);
  assert.equal(removed, 120); assert.equal(context.nodes.length, 0);
  assert.equal(context.lo, 0); assert.equal(context.hi, 61);
});
