import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import * as MC from '../web/core.js';
import { HostApplication } from '../web/host-app.js';
import { SessionObservation } from '../web/host-state.js';

const identity = { host_id: 'host', host_incarnation: 'incarnation', agent_id: 'parent-agent', session_id: 'parent-session' };
const source = { kind: 'agent', source: { agent_id: 'child-agent', session_id: 'child-session' } };
const user = { kind: 'user' };
const text = '{"source":{"session_id":"child-session"},"status":"ended","results":[]}\n原始结果🙂\n';
const entry = (id, provenance = source, body = text, queue = 'next-step', order = 0) => ({
  input: { message_id: id, mode: queue === 'next-step' ? 'steer' : 'follow_up', text: body, in_reply_to: 'task-message' }, source: provenance, queue, order,
});
const snapshot = entries => ({ ...identity, controller_revision: 1, next_step: entries.filter(q => q.queue === 'next-step'), next_turn: entries.filter(q => q.queue === 'next-turn') });
const record = (provenance = source, position = 1) => ({ kind: 'user', position, turn_id: 'turn', received_at: '2026-11-25T00:00:00Z', message_id: 'notice', mode: 'steer', source: provenance, in_reply_to: 'task-message', text });

function setup(queue = []) {
  const store = MC.createStore(); store.sid = identity.session_id;
  store.state = { host: identity, can_operate: true, session: { id: identity.session_id, agent_id: identity.agent_id, title: '', workspace: '' }, sessions: [], queue, draft: {} };
  const calls = [], app = new HostApplication(store);
  app.client = { online: true, info: { ...identity, can_operate: true }, async call(method, params) { calls.push({ method, params }); return { kind: method, result: { controller_revision: 2 } }; } };
  return { store, calls, app };
}

test('native queue projection retains provenance and only explicit users enter the editable tray', () => {
  const observation = new SessionObservation(identity), unknown = entry('unknown', source, 'unknown provenance', 'next-turn', 2);
  delete unknown.source;
  observation.queueSnapshot(snapshot([
    entry('agent-result'), entry('user-json', user, text, 'next-step', 1), entry('agent-note', source, 'ordinary peer message', 'next-turn'),
    entry('user-follow', user, 'user follow-up', 'next-turn', 1), unknown,
  ]));
  // An absent provenance is not silently promoted to a user input.
  assert.equal(observation.queue.find(q => q.id === 'unknown').source, undefined);
  assert.deepEqual(observation.queue[0].source, source);
  assert.equal(observation.queue[0].input.in_reply_to, 'task-message');
  const tray = MC.queueView(observation.queue, true);
  assert.deepEqual(tray.items.map(q => [q.id, q.n]), [['user-json', 1], ['user-follow', 1]]);
  assert.equal(tray.items[0].text, text, 'JSON-looking user text remains user-authored');
  assert.deepEqual(MC.queueView(observation.queue, false, 1).hidden, 1);
});

for (const path of ['live', 'history']) {
  test(`${path} bound Agent inputs retain their source, reply association and exact body`, () => {
    const observation = new SessionObservation(identity), item = record();
    if (path === 'live') observation.event({ ...identity, turn_id: 'turn', message_id: 'notice', kind: 'message.bound', data: { ...item, history_position: 1, queue: 'next-step', order: 0, controller_revision: 2 } });
    else observation.historyPage({ ...identity, data: { items: [item], next_cursor: 'older', upper_bound: 2 } });
    const first = observation.render().blocks.find(b => b.type === 'user');
    assert.deepEqual(first.source, source); assert.equal(first.in_reply_to, 'task-message'); assert.equal(first.text, text);
    assert.deepEqual(MC.findBlocks(observation.blocks, '原始结果', 0, observation.blocks.length), [path === 'history' ? 1 : 0]);
    const state = { session: { title: '', workspace: '' } }, exported = MC.exportMd(state, [first]);
    assert.match(exported, /Agent input/); assert.doesNotMatch(exported, /## You|\*\*You/);
    assert.ok(exported.includes(text)); assert.ok(exported.includes('child-agent')); assert.ok(exported.includes('child-session'));
    observation.historyPage({ ...identity, data: { items: [record(user, 0)], next_cursor: null, upper_bound: 2 } }, path === 'history');
    const reopened = observation.render().blocks.filter(b => b.type === 'user');
    assert.deepEqual(reopened.map(b => b.source), [user, source]);
    assert.match(MC.exportMd(state, [reopened[0]]), /You \(steer\)/, 'a user can author the same JSON');
  });
}

test('known Agent queue removal is rejected before any Host call, including a captured source after navigation', async () => {
  for (const edit of [false, true]) {
    const observation = new SessionObservation(identity); observation.queueSnapshot(snapshot([entry('agent-result')]));
    const { app, store, calls } = setup(observation.queue);
    let operation = MC.intent(store, MC.intents.unqueue('agent-result', edit));
    await assert.rejects(app.execute(operation), /user-authored/i); assert.deepEqual(calls, []);
    operation = MC.intent(store, MC.intents.unqueue('agent-result', edit)); operation.queuedSource = source;
    store.state.session = { id: 'other-session', agent_id: 'other-agent' }; store.state.queue = [];
    await assert.rejects(app.execute(operation), /user-authored/i); assert.deepEqual(calls, []);
  }
});

test('user-authored JSON queue removal retains its actual target and draft text', async () => {
  const observation = new SessionObservation(identity); observation.queueSnapshot(snapshot([entry('user-json', user)]));
  const { app, store, calls } = setup(observation.queue), operation = MC.intent(store, MC.intents.unqueue('user-json', true));
  operation.queuedSource = user; operation.queuedText = text;
  const result = await app.execute(operation);
  assert.equal(calls.length, 1); assert.equal(calls[0].method, 'input.remove');
  assert.deepEqual(calls[0].params.target, { agent_id: identity.agent_id, session_id: identity.session_id });
  assert.equal(result.text, text);
});

test('the native action dispatcher captures source before work and never copies an Agent result into a user draft', async () => {
  for (const provenance of [source, user]) {
    const observation = new SessionObservation(identity); observation.queueSnapshot(snapshot([entry('notice', provenance)]));
    const { app, store, calls } = setup(observation.queue), settled = Promise.withResolvers();
    const context = vm.createContext({ MC, S: store, app, structuredClone, authSession: 1, HOST: 'wss://host.example', repaint() {}, toast() {},
      finish: (_operation, result) => settled.resolve(result),
    });
    vm.runInContext(section('net.js', 'function run(', 'function finish('), context);
    const operation = MC.intent(store, MC.intents.unqueue('notice', true));
    context.run(operation);
    assert.deepEqual(operation.queuedSource, provenance); assert.notEqual(operation.queuedSource, provenance);
    assert.equal(operation.queuedText, provenance.kind === 'user' ? text : undefined);
    const result = await settled.promise;
    if (provenance.kind === 'agent') { assert.equal(result.ok, false); assert.deepEqual(calls, []); }
    else { assert.equal(result.ok, true); assert.equal(calls[0].method, 'input.remove'); assert.equal(result.text, text); }
  }
});

// These execute actual renderer callbacks with DOM/sheet doubles; they do not
// claim browser layout, focus or real Host integration coverage.
function section(name, start, end) {
  const body = readFileSync(new URL('../web/' + name, import.meta.url), 'utf8'), from = body.indexOf(start), to = body.indexOf(end, from);
  assert.ok(from >= 0 && to > from); return body.slice(from, to).replace(/\bexport /g, '');
}
const h = (tag, props, ...children) => ({ tag, props: typeof props === 'string' ? { class: props } : props || {}, children: children.flat(Infinity).filter(v => v !== false && v != null), addEventListener() {} });
const textOf = node => Array.isArray(node) ? node.map(textOf).join('') : node && typeof node === 'object' ? textOf(node.children || []) : node == null || node === false ? '' : String(node);
const nodes = node => Array.isArray(node) ? node.flatMap(nodes) : node && typeof node === 'object' ? [node, ...(node.children || []).flatMap(nodes)] : [];
function renderer() {
  const sheets = [], copied = [], sent = [], drafts = [];
  const context = vm.createContext({ MC, h, isOpen: () => false, stampAt: () => '', icon: () => '', hover: { matches: true },
    sheet: options => sheets.push(options), copyText: value => copied.push(value), fillComposer: value => drafts.push(value),
    menuRow: (_menu, key, label, onclick, props) => h('button', { ...props, onclick, 'data-k': key }, label),
    sending: () => false, operating: () => true, intent: value => sent.push(value), turnStatus: () => ({ busy: false }),
  });
  vm.runInContext(section('conversation.js', 'function taskResult(', 'function turnClock('), context);
  return { context, sheets, copied, sent, drafts };
}

test('Agent transcript labels and details expose original text/source without edit or user resend', () => {
  const r = renderer(), block = { ...record(), type: 'user', kind: 'steering' };
  const row = r.context.userNode(block, 0); assert.match(textOf(row), /Agent input/); assert.doesNotMatch(textOf(row), /Steer/);
  r.context.userActions(block);
  const body = r.sheets.at(-1).body({}), labels = nodes(body).filter(n => n.tag === 'button').map(textOf);
  assert.ok(labels.includes('Copy')); assert.ok(labels.includes('Copy source'));
  assert.ok(!labels.includes('Edit in composer') && !labels.includes('Send again'));
  assert.ok(textOf(body).includes('child-agent') && textOf(body).includes('child-session'));
  nodes(body).find(n => n.tag === 'button' && textOf(n) === 'Copy').props.onclick();
  nodes(body).find(n => n.tag === 'button' && textOf(n) === 'Copy source').props.onclick();
  assert.equal(r.copied[0], text); assert.deepEqual(JSON.parse(r.copied[1]), source);
  assert.deepEqual(r.sent, []); assert.deepEqual(r.drafts, []);
});

test('explicit user JSON retains the existing composer and resend actions', () => {
  const r = renderer(); r.context.userActions({ ...record(user), type: 'user', kind: 'steering' });
  const body = r.sheets.at(-1).body({});
  nodes(body).find(n => n.tag === 'button' && textOf(n) === 'Edit in composer').props.onclick();
  nodes(body).find(n => n.tag === 'button' && textOf(n) === 'Send again').props.onclick();
  assert.deepEqual(r.drafts, [text]); assert.equal(r.sent[0].text, text); assert.equal(r.sent[0].kind, 'submit');
});

test('the tray shows an Agent input count without rendering its JSON or editable controls', () => {
  const tray = { addEventListener() {} }, observation = new SessionObservation(identity);
  observation.queueSnapshot(snapshot([entry('agent-result'), entry('agent-note', source, 'peer note', 'next-turn')]));
  let latest;
  const context = vm.createContext({ MC, h, icon: () => '', spin: () => '', $: () => tray, part: (_node, render) => value => { latest = render(value); },
    S: { state: { queue: observation.queue }, intents: new Map() }, draftOrigins: [], operating: () => true,
  });
  vm.runInContext(section('conversation.js', 'const trayPart =', '// The bottom row of the composer'), context);
  context.renderTray();
  assert.match(textOf(latest), /2 Agent inputs/); assert.ok(!textOf(latest).includes(text));
  assert.equal(nodes(latest).filter(n => ['qedit', 'qdelete'].includes(n.props['data-k'])).length, 0);
});
