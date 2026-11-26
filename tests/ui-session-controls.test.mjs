import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import * as MC from '../web/core.js';
import { statusView } from '../web/host-state.js';

// Exercise the real menu and confirmation callbacks with controlled Host facts.
const section = (name, start, end) => {
  const source = readFileSync(new URL('../web/' + name, import.meta.url), 'utf8');
  const from = source.indexOf(start), to = source.indexOf(end, from);
  assert.ok(from >= 0 && to > from, name + ' section exists');
  return source.slice(from, to).replace(/\bexport /g, '');
};
const h = (tag, props, ...children) => ({ tag, props: typeof props === 'string' ? { class: props } : props || {}, children: children.flat(Infinity).filter(x => x != null && x !== false) });
const nodes = value => Array.isArray(value) ? value.flatMap(nodes) : value && typeof value === 'object' ? [value, ...(value.children || []).flatMap(nodes)] : [];
const text = value => Array.isArray(value) ? value.map(text).join('') : value && typeof value === 'object' ? text(value.children || []) : value == null || value === false ? '' : String(value);
const button = (tree, label) => nodes(tree).find(n => n.tag === 'button' && text(n) === label);
const host = { host_id: 'host', host_incarnation: 'incarnation' };
const target = { ...host, agent_id: 'agent-a', session_id: 'session-a' };
const session = (id, agent_id) => ({ id, agent_id, title: 'Title ' + id, workspace: '/work', state: { lifecycle: 'open', residency: 'loaded', scheduling: 'auto', active_turn_id: 'turn', load_id: 'load', pending_interactions: [] } });

function fixture() {
  const a = session('session-a', 'agent-a'), b = session('session-b', 'agent-b');
  const S = { state: { host: { ...host }, session: a, sessions: [a, b], status: {} } };
  const rights = { online: true, operating: true }, pending = new Set(), calls = [], sheets = [], panels = [];
  const context = vm.createContext({ S, MC, h, statusView,
    online: () => rights.online, operating: () => rights.operating, pendingKind: kind => pending.has(kind),
    turnStatus: () => S.state.status,
    intent: (spec, callback) => { calls.push({ spec: structuredClone(spec), callback }); pending.add(spec.kind); return true; },
    sheet: options => { const m = { options, refresh() {}, close() { m.closed = true; } }; sheets.push(m); return m; },
    menuRow: (_m, _icon, label, onclick, options = {}) => h('button', { ...options, onclick }, label),
    icon: () => null, spin: () => null, pinRow: () => null, errBox: message => h('p', '', message),
    rename() {}, openChanges: value => panels.push(['changes', value]), openContext: value => panels.push(['context', value]),
    compactNow() {}, actions: { find() {}, tasks: () => panels.push(['tasks']) }, openInfo() {}, copyText() {}, exportSession() {}, remove() {},
    showError() {}, toast() {},
  });
  vm.runInContext(section('net.js', 'export function targetSession(', 'export const viewed'), context);
  vm.runInContext(section('sessions.js', 'function confirmSheet(', 'const SIZES'), context);
  vm.runInContext(section('sessions.js', 'function sessionTarget(', 'const approvalModes'), context);
  vm.runInContext(section('sessions.js', 'function sessionActions(', 'export function rename('), context);
  vm.runInContext(section('sessions.js', 'export function openSessionMenu(', 'export function openInfo('), context);
  return { context, S, a, b, rights, pending, calls, sheets, panels };
}

const menu = f => { f.context.openSessionMenu(); return f.sheets.at(-1); };
const menuButton = (m, label) => button(m.options.body(m), label);

test('pause captures the original Session and pending and read-only guards reject stale callbacks', () => {
  const f = fixture(), m = menu(f), pause = menuButton(m, 'Pause session');
  assert.ok(pause); assert.equal(pause.props.disabled, false);
  f.S.state.session = f.b;
  pause.props.onclick();
  assert.deepEqual(f.calls[0].spec, { kind: 'pause', target });
  assert.equal(f.a.state.scheduling, 'auto', 'acceptance does not synthesize paused state');
  pause.props.onclick(); assert.equal(f.calls.length, 1, 'pending prevents a duplicate');
  f.pending.clear(); f.rights.operating = false;
  pause.props.onclick(); assert.equal(f.calls.length, 1, 'a stale callback cannot write in read-only mode');
  f.rights.operating = true; f.a.state.scheduling = 'paused';
  pause.props.onclick(); assert.equal(f.calls.length, 1, 'already paused is a native owner fact');
});

test('load and unload use distinct original-target operations and closed Sessions cannot load or resume', () => {
  const f = fixture(), m = menu(f);
  f.a.state.active_turn_id = null;
  for (const [label, kind] of [['Load session', 'load'], ['Unload session', 'unload']]) {
    const action = menuButton(m, label); assert.ok(action); assert.equal(action.props.disabled, false);
    f.S.state.session = f.b; action.props.onclick();
    assert.deepEqual(f.calls.at(-1).spec, { kind, target });
    f.pending.clear();
  }
  f.a.state.lifecycle = 'closed'; f.a.state.scheduling = 'paused';
  assert.equal(menuButton(m, 'Load session').props.disabled, true);
  const resume = menuButton(m, 'Resume session'); assert.ok(resume); assert.equal(resume.props.disabled, true);
  const count = f.calls.length;
  menuButton(m, 'Load session').props.onclick(); resume.props.onclick();
  assert.equal(f.calls.length, count);
  f.a.state.lifecycle = 'open'; f.S.state.host.host_incarnation = 'new-incarnation';
  menuButton(m, 'Unload session').props.onclick(); assert.equal(f.calls.length, count, 'old Host targets cannot write');
});

test('close confirms the exact target, does not delete, and stays guarded while pending', () => {
  const f = fixture(), m = menu(f);
  menuButton(m, 'Close session').props.onclick();
  const confirmation = f.sheets.at(-1), body = text(confirmation.options.body());
  assert.match(body, /session-a/); assert.match(body, /agent-a/);
  assert.match(body, /queue/i); assert.match(body, /Host/i);
  const confirmClose = () => button(confirmation.options.foot(), 'Close session').props.onclick();
  f.S.state.session = f.b; f.rights.operating = false;
  confirmClose(); assert.equal(f.calls.length, 0);
  f.rights.operating = true; confirmClose();
  assert.deepEqual(f.calls[0].spec, { kind: 'close_session', target });
  confirmClose(); assert.equal(f.calls.length, 1);
  assert.equal(f.a.state.lifecycle, 'open', 'the UI cannot invent completed close');
  f.calls[0].callback({ ok: true });
  assert.equal(f.a.state.lifecycle, 'open');
  assert.equal(confirmation.closed, true);
});

test('a rejected close keeps the confirmation and its exact error available', () => {
  const f = fixture(), m = menu(f);
  menuButton(m, 'Close session').props.onclick();
  const confirmation = f.sheets.at(-1), close = () => button(confirmation.options.foot(), 'Close session');
  close().props.onclick(); assert.equal(close().props.disabled, true);
  f.pending.clear(); f.calls[0].callback({ ok: false, error: 'Close rejected: storage fault' });
  assert.notEqual(confirmation.closed, true);
  assert.match(text(confirmation.options.body()), /Close rejected: storage fault/);
  assert.equal(close().props.disabled, false);
});

test('unload waits for actual native work and save ownership, not just an idle Turn', () => {
  const cases = [
    [{ saving: true }, /saving/i],
    [{ metadata_saving: true }, /saving/i],
    [{ owned_work: { history_save: true } }, /saving/i],
    [{ owned_work: { metadata_save: true } }, /saving/i],
    [{ owned_work: { result_handoff: true } }, /work/i],
    [{ owned_work: { tool_cleanup: ['tool'] } }, /work/i],
    [{ owned_work: { model: true } }, /work/i],
    [{ preparing: true }, /work/i],
    [{ pending_interactions: [{ interaction_id: 'approval' }] }, /work/i],
    [{ compaction: { state: { phase: 'committing' } } }, /work/i],
    [{ active_turn_id: 'turn' }, /work/i],
  ];
  for (const [patch, message] of cases) {
    const f = fixture(); f.a.state = { ...f.a.state, active_turn_id: null, ...patch };
    const m = menu(f), unload = menuButton(m, 'Unload session');
    assert.equal(unload.props.disabled, true, JSON.stringify(patch));
    assert.match(unload.props.sub, message);
    unload.props.onclick(); assert.equal(f.calls.length, 0, 'a stale callback cannot unload active work');
    f.a.state = { ...f.a.state, active_turn_id: null, saving: false, metadata_saving: false, preparing: false,
      pending_interactions: [], compaction: null, owned_work: { history_save: false, tool_cleanup: [] } };
    assert.equal(menuButton(m, 'Unload session').props.disabled, false, 'the action enables when owner facts settle');
  }
});

test('background controls and open menu panels use the captured Session', () => {
  const f = fixture();
  f.context.sessionActions(f.b.id);
  const background = f.sheets.at(-1);
  menuButton(background, 'Pause session').props.onclick();
  assert.equal(f.calls[0].spec.target.session_id, f.b.id);
  assert.equal(f.S.state.session.id, f.a.id);
  f.pending.clear();
  const current = menu(f); f.S.state.session = f.b;
  menuButton(current, 'Changes').props.onclick();
  menuButton(current, 'Context').props.onclick();
  menuButton(current, 'Tasks').props.onclick();
  assert.deepEqual(f.panels.map(([kind, value]) => [kind, value?.session_id]), [['changes', 'session-a'], ['context', 'session-a'], ['tasks', undefined]]);
});

test('Context accepts an explicit original target and direct browser click events', () => {
  const f = fixture(), reads = [];
  f.context.ask = (spec, callback) => reads.push({ spec, callback });
  f.context.loading = label => h('p', '', label);
  vm.runInContext(section('sessions.js', 'export function openContext(', 'export function openOutput('), f.context);
  f.S.state.session = f.b;
  f.context.openContext(target);
  assert.equal(reads[0].spec.target.session_id, f.a.id);
  f.context.openContext({ preventDefault() {} });
  assert.equal(reads[1].spec.target.session_id, f.b.id);
});

test('parent navigation uses only native delegation and keeps the captured Host and parent', () => {
  const f = fixture(), m = menu(f), originalDeps = JSON.stringify(m.options.deps());
  assert.equal(menuButton(m, 'Parent session'), undefined);
  for (const parent of [null, { agent_id: 'parent-agent' }, { agent_id: f.a.agent_id, session_id: f.a.id }]) {
    f.a.state.delegation = { parent };
    assert.equal(menuButton(m, 'Parent session'), undefined, 'invalid or self parent is not a navigation target');
  }
  f.a.state.delegation = { parent: { agent_id: 'parent-agent', session_id: 'parent-session' } };
  assert.notEqual(JSON.stringify(m.options.deps()), originalDeps, 'late native delegation refreshes the menu');
  const parent = menuButton(m, 'Parent session'); assert.ok(parent);
  f.rights.operating = false; f.S.state.session = f.b;
  parent.props.onclick();
  assert.deepEqual(f.calls[0].spec, { kind: 'open_session', session_id: 'parent-session', target: { ...host, agent_id: 'parent-agent', session_id: 'parent-session' } });
  parent.props.onclick(); assert.equal(f.calls.length, 1, 'pending navigation cannot be repeated');
  f.pending.clear(); f.a.state.delegation.parent = { agent_id: 'other-agent', session_id: 'other-parent' };
  parent.props.onclick(); assert.equal(f.calls.length, 1, 'an obsolete delegation does not navigate to its old parent');
  f.a.state.delegation.parent = { agent_id: 'parent-agent', session_id: 'parent-session' };
  f.S.state.host.host_incarnation = 'other-incarnation';
  parent.props.onclick(); assert.equal(f.calls.length, 1, 'the original child cannot cross Host incarnations');
});
