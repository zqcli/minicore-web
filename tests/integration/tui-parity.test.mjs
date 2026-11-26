// Real native Host owners and WSS; only model/provider replies are controlled.
import assert from 'node:assert/strict';
import test from 'node:test';
import * as MC from '../../web/core.js';
import { HostApplication } from '../../web/host-app.js';
import { TaskObservation } from '../../web/task-observation.js';
import { taskRows } from '../../web/tasks-state.js';
import { deadline, hostFixture, initialAgent } from '../support/host.mjs';

function application() {
  const store = MC.createStore(), waiters = new Set();
  const wake = () => { for (const w of waiters) if (w.predicate()) { waiters.delete(w); w.resolve(); } };
  const app = new HostApplication(store, wake);
  return { store, app, wake,
    async wait(predicate, label) {
      if (predicate()) return;
      const w = { ...Promise.withResolvers(), predicate }; waiters.add(w);
      try { await deadline(w.promise, label); } finally { waiters.delete(w); }
    },
    async execute(spec) {
      const operation = MC.intent(store, spec); assert.ok(operation); operation.navigation = app.navigation;
      try { return await app.execute(operation); } finally { store.intents.delete(operation.id); }
    },
  };
}
async function setup(t) {
  const agent = initialAgent(); agent.config.session_defaults.execution.approval = 'auto';
  const f = await hostFixture({ agent }); t.after(() => f.close());
  const client = await f.connect(), ui = application();
  await ui.app.initialize(client, { initial_agent: agent, templates: [] });
  await ui.execute(MC.intents.newSession(f.workspace, null, agent));
  return { ...f, ...ui, client };
}

test('native delegations retain identity and stream an independently messaged child without leaving the parent', { timeout: 60000 }, async t => {
  const f = await setup(t), parent = MC.captureTarget(f.store, {}), task = 'Inspect original child task 中文🙂';
  await f.execute(MC.intents.submit('Delegate while preserving the parent view'));
  (await f.provider.next()).tools([{ id: 'native-task', name: 'agent', arguments: { action: 'create', resource: 'session', text: task } }]);
  const requests = [await f.provider.next(), await f.provider.next()];
  const continuation = requests.find(r => r.body.messages.some(m => m.role === 'tool' && m.tool_call_id === 'native-task'));
  const childModel = requests.find(r => r !== continuation); assert.ok(continuation && childModel);
  await f.wait(() => taskRows(f.store.state, f.store.blocks).length === 1, 'native task discovery');
  let row = taskRows(f.store.state, f.store.blocks)[0];
  assert.equal(row.title, task); assert.equal(row.status, 'running');
  const nativeTool = await f.client.call('toolcall.get', { target: { agent_id: parent.agent_id, session_id: parent.session_id }, tool: row.association.origin });
  assert.equal(nativeTool.data.delegations[0].task_message_id, row.association.task_message_id);
  const childState = await f.client.call('session.state', { target: row.association.child });
  assert.equal(childState.data.delegation.task_message_id, row.association.task_message_id);
  assert.ok(childState.data.delegation.inputs.length);
  const history = await f.client.call('session.history.read', { target: row.association.parent, request: { cursor: null, limit: 120, direction: 'backward' } });
  assert.ok(history.data.items.some(r => r.kind === 'tool_result' && r.delegations?.some(a => a.task_message_id === row.association.task_message_id)));

  let preview;
  const viewer = new TaskObservation(f.client, row.target, data => { preview = data; f.wake(); }); t.after(() => viewer.close());
  await viewer.ready;
  childModel.delta('Live child output 中文🙂');
  await f.wait(() => preview?.blocks.some(b => b.text === 'Live child output 中文🙂'), 'independent child live output');
  assert.equal(f.store.sid, parent.session_id);
  assert.ok(!f.store.blocks.some(b => b.text === 'Live child output 中文🙂'), 'child output stays out of parent history');
  await f.execute({ ...MC.intents.queue('Additional child follow-up'), target: row.target, taskMessage: true });
  childModel.finish('\nFirst child answer.');
  const secondChild = await f.provider.next();
  assert.ok(JSON.stringify(secondChild.body.messages).includes('Additional child follow-up'));
  secondChild.finish('Final child answer.');
  await f.wait(() => taskRows(f.store.state, f.store.blocks)[0]?.status === 'completed', 'native settled task completion');
  row = taskRows(f.store.state, f.store.blocks)[0];
  assert.ok(row.association.completion); assert.equal(row.association.inputs.length, 2);
  assert.equal(f.store.sid, parent.session_id);
  await f.wait(() => preview?.blocks.some(b => b.text === 'Final child answer.'), 'canonical child answer');

  continuation.finish('Consume the delegated result.');
  (await f.provider.next()).finish('Parent answer.');
  await f.wait(() => !f.store.state.status.busy && f.store.blocks.some(b => b.text === 'Parent answer.'), 'parent completed');
  const result = f.store.blocks.find(b => b.type === 'user' && b.source?.kind === 'agent');
  assert.ok(result.delegations.some(a => a.completion)); assert.ok(result.text.includes('Final child answer.'));
  const exported = MC.exportMd(f.store.state, f.store.blocks); assert.ok(exported.includes(result.text));
  await f.app.openSession(parent);
  assert.equal(taskRows(f.store.state, f.store.blocks)[0].key, row.key, 'reopening retains the native task identity');
  assert.equal(taskRows(f.store.state, f.store.blocks)[0].status, 'completed');
  assert.equal(f.provider.bodies.length, 5, 'observation and navigation do not execute another model request');
});

test('pause, load, unload, resume and close remain distinct native controls with queue preservation', { timeout: 60000 }, async t => {
  const f = await setup(t), target = MC.captureTarget(f.store, {});
  await f.execute(MC.intents.submit('Finish this active Turn while paused'));
  const model = await f.provider.next();
  await f.execute({ kind: 'pause', target });
  await f.wait(() => f.store.state.status.paused, 'native pause');
  assert.equal(f.store.state.status.busy, true, 'pause does not cancel the current Turn');
  const queued = await f.execute(MC.intents.queue('Run exactly once after resume'));
  model.finish('Active Turn finished.');
  await f.wait(() => !f.store.state.status.busy && f.store.state.queue.some(q => q.id === queued.input_id), 'idle paused queue');
  assert.equal(f.provider.bodies.length, 1);
  await f.wait(() => { const s = f.store.state.session; return !s.saving && !s.metadata_saving && !Object.values(s.owned_work || {}).some(value => Array.isArray(value) ? value.length : value); }, 'native execution and save ownership settled');
  await f.execute({ kind: 'unload', target });
  await f.wait(() => f.store.state.session.residency === 'unloaded', 'native unloaded');
  assert.equal(f.store.state.status.paused, true); assert.equal(f.store.state.queue.length, 1);
  await f.execute({ kind: 'load', target });
  await f.wait(() => f.store.state.session.residency === 'loaded', 'native loaded');
  assert.equal(f.store.state.status.paused, true, 'load is not resume'); assert.equal(f.provider.bodies.length, 1);
  await f.execute({ kind: 'resume', target });
  (await f.provider.next()).finish('Queued input ran once.');
  await f.wait(() => !f.store.state.status.busy && f.store.blocks.some(b => b.text === 'Queued input ran once.'), 'resumed queued Turn');
  await f.execute({ kind: 'close_session', target });
  await f.wait(() => f.store.state.session.lifecycle === 'closed', 'closed native Session');
  assert.ok(f.store.state.sessions.some(s => s.id === target.session_id), 'close does not delete history');
  const page = await f.client.call('session.history.read', { target: { agent_id: target.agent_id, session_id: target.session_id }, request: { cursor: null, limit: 120, direction: 'backward' } });
  assert.ok(page.data.items.some(r => r.kind === 'assistant'));
  assert.equal(f.provider.bodies.length, 2);
});
