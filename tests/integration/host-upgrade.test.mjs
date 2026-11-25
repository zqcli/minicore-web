// Actual Host 0.12.11 owners and TLS/WSS; only provider replies are controlled.
import assert from 'node:assert/strict';
import test from 'node:test';
import { join } from 'node:path';
import * as MC from '../../web/core.js';
import { newId } from '../../web/host.js';
import { HostApplication } from '../../web/host-app.js';
import { SessionObservation } from '../../web/host-state.js';
import { deadline, hostFixture, initialAgent } from '../support/host.mjs';

async function sessionFixture(t, { agent = initialAgent(), overrides = {} } = {}) {
  const fixture = await hostFixture({ agent });
  t.after(() => fixture.close());
  const connection = await fixture.connect();
  const config = structuredClone(agent.config);
  config.session_defaults.workspace = { path: fixture.workspace };
  const created = await connection.call('agent.create', {
    ...agent, config, operation_id: newId(),
    default_session: { overrides: { workspace: { path: fixture.workspace }, ...overrides } },
  });
  assert.ok(created.agent_id && created.session_id, 'real owners publish the initial Session');
  const target = { agent_id: created.agent_id, session_id: created.session_id };
  const observation = new SessionObservation({ ...connection.info, ...target });
  const events = [], waiters = new Set(), sent = [];
  const call = connection.call.bind(connection);
  connection.call = (method, params, ...options) => {
    if (method === 'message.send') sent.push(structuredClone(params));
    return call(method, params, ...options);
  };
  await connection.subscribe({ scope: { kind: 'session', ...target },
    categories: ['state', 'output', 'completion', 'message', 'interaction'] }, {
    onBaseline: baseline => observation.baseline(baseline),
    onEvent(event) {
      observation.event(event); events.push(event);
      for (const waiter of waiters) if (waiter.predicate(event)) {
        waiters.delete(waiter); waiter.resolve(event);
      }
    },
  });
  return {
    ...fixture, connection, target, observation, events, sent,
    send(text) { return connection.call('message.send', {
      target: { kind: 'session', ...target }, message_id: newId(), mode: 'steer', text,
    }); },
    async wait(predicate, label) {
      const present = events.find(predicate);
      if (present) return present;
      const waiter = { ...Promise.withResolvers(), predicate };
      waiters.add(waiter);
      try { return await deadline(waiter.promise, label); }
      finally { waiters.delete(waiter); }
    },
    async history() {
      return connection.call('session.history.read', {
        target, request: { cursor: null, limit: 100, direction: 'backward' },
      });
    },
    export(blocks) {
      return MC.exportMd({ session: { title: 'Host upgrade', workspace: fixture.workspace, model: 'fixture/chat' } }, blocks);
    },
  };
}

const responseText = record => record.response?.content.filter(part => part.type === 'text').map(part => part.data).join('');
const messageText = message => typeof message.content === 'string' ? message.content : message.content?.map(part => part.text || '').join('');
const toolMessage = (request, id) => {
  const message = request.body.messages.find(message => message.role === 'tool' && message.tool_call_id === id);
  assert.ok(message, `actual model request contains tool result ${id}`);
  return JSON.parse(message.content);
};

test('Host retries a transient 503 within the same response without replaying Web input', { timeout: 60000 }, async t => {
  const agent = initialAgent();
  agent.config.session_defaults.execution.model_retry_attempts = 2;
  agent.config.session_defaults.execution.model_retry_base_delay_ms = 100;
  const f = await sessionFixture(t, { agent });
  const store = MC.createStore(), app = new HostApplication(store, () => {});
  await app.initialize(f.connection, { initial_agent: agent, templates: [] });
  const text = 'Recover this request after a temporary provider outage';
  const operation = MC.intent(store, MC.intents.submit(text));
  assert.ok(operation);
  operation.navigation = app.navigation;
  try { await app.execute(operation); } finally { store.intents.delete(operation.id); }

  const first = await f.provider.next();
  first.error('Temporary provider overload', { status: 503, type: 'server_error', code: 'overloaded', requestId: 'retry-first-attempt' });
  const waiting = await f.wait(event => event.kind === 'turn.state' && event.data.model_retry?.phase === 'waiting', 'native retry waiting');
  const second = await f.provider.next();
  const requesting = await f.wait(event => event.kind === 'turn.state' && event.data.model_retry?.phase === 'requesting', 'native retry requesting');
  assert.equal(requesting.turn_id, waiting.turn_id);
  assert.equal(requesting.load_id, waiting.load_id);
  for (const event of [waiting, requesting]) {
    assert.equal(event.data.model_retry.response_index, 0);
    assert.equal(event.data.model_retry.attempt, 2);
    assert.equal(event.data.model_retry.max_attempts, 2);
    assert.equal(event.data.model_retry.fault.details.http_status, 503);
  }
  assert.ok(Number.isFinite(Date.parse(waiting.data.model_retry.retry_at)));
  assert.deepEqual(second.body.messages, first.body.messages, 'retry retains the exact active model context');
  const answer = 'Recovered once, with the original request. 🙂';
  second.finish(answer);
  const finished = await f.wait(event => event.kind === 'turn.finished', 'retried Turn completion');
  assert.equal(finished.turn_id, waiting.turn_id);
  assert.equal(finished.data.outcome, 'completed');
  assert.deepEqual(finished.data.model_attempts, [2]);
  assert.equal(finished.data.requests, 1, 'two provider attempts are one canonical response');

  const history = await f.history();
  assert.equal(history.data.items.filter(record => record.kind === 'user' && record.text === text).length, 1);
  const answers = history.data.items.filter(record => record.kind === 'assistant' && responseText(record) === answer);
  assert.equal(answers.length, 1);
  assert.equal(answers[0].turn_id, waiting.turn_id);
  assert.equal(answers[0].response_index, waiting.data.model_retry.response_index);
  assert.equal(history.data.items.filter(record => record.kind === 'turn_finished').length, 1);
  assert.equal(f.events.filter(event => event.kind === 'message.accepted' && event.data.text === text).length, 1);
  assert.equal(f.events.filter(event => event.kind === 'message.bound' && event.data.text === text).length, 1);
  assert.equal(f.events.filter(event => event.kind === 'model.response.finished').length, 1);
  assert.equal(f.events.find(event => event.kind === 'model.response.finished').response_index, 0);
  assert.equal(f.sent.length, 1, 'Web sends one business input; only Host retries the provider');
  assert.equal(f.sent[0].text, text);
  assert.equal(f.provider.bodies.length, 2);
});

test('a missing local read is a failed native tool with its complete reason in history and export', { timeout: 60000 }, async t => {
  const f = await sessionFixture(t);
  await f.send('Read a file which does not exist');
  (await f.provider.next()).tools([{ id: 'missing-local-read', name: 'read', arguments: { path: 'missing-file.txt' } }]);
  const follow = await f.provider.next();
  const body = toolMessage(follow, 'missing-local-read');
  assert.equal(body.status, 'failed');
  assert.equal(body.error.code, 'filesystem');
  assert.match(body.error.message, /no such file|not found|cannot find/i);
  const failed = await f.wait(event => event.kind === 'toolcall.finished' && event.tool_call_id === 'missing-local-read', 'failed native read');
  assert.equal(failed.data.result.outcome, 'failed');
  assert.deepEqual(JSON.parse(failed.data.result.output.content), body, 'model and observers retain the same structured reason');
  assert.equal(f.observation.render().blocks.find(block => block.tool_call_id === 'missing-local-read').state, 'failed');
  follow.finish('The read failed because the file does not exist.');
  const finished = await f.wait(event => event.kind === 'turn.finished', 'Turn after failed read');
  assert.equal(finished.data.outcome, 'completed', 'a failed tool does not fabricate a failed Turn');

  const history = await f.history();
  const record = history.data.items.find(record => record.kind === 'tool_result' && record.tool_call_id === 'missing-local-read');
  assert.equal(record.result.outcome, 'failed');
  assert.deepEqual(record.result, failed.data.result);
  const reopened = new SessionObservation({ ...f.connection.info, ...f.target });
  reopened.historyPage(history);
  const blocks = reopened.render().blocks;
  const tool = blocks.find(block => block.tool_call_id === 'missing-local-read');
  assert.equal(tool.state, 'failed');
  assert.ok(tool.output_text.includes(body.error.message));
  assert.ok(f.export(blocks).includes(body.error.message), 'export retains the actual filesystem failure reason');
});

test('native agent creation defaults and inherited caller settings preserve child message provenance', { timeout: 90000 }, async t => {
  const execution = { ...initialAgent().config.session_defaults.execution, approval: 'auto' };
  const f = await sessionFixture(t, { overrides: { reasoning: 'high', execution } });
  // Bind the caller to a real subdirectory, distinct from the Agent default.
  const current = await f.connection.call('session.get', { target: f.target });
  await f.connection.call('session.update', {
    target: f.target, operation_id: newId(), expected_config_revision: current.config_revision,
    changes: { config: { workspace: { path: join(f.workspace, 'subdirectory') } } },
  });
  await f.send('Create an Agent and delegate a task using the caller defaults');
  (await f.provider.next()).tools([{ id: 'default-agent', name: 'agent', arguments: {
    action: 'create', resource: 'agent', name: 'Inherited Agent', mode: 'persistent',
  } }]);
  const continuation = await f.provider.next();
  const createdAgent = toolMessage(continuation, 'default-agent');
  assert.equal(createdAgent.host_id, f.connection.info.host_id);
  assert.ok(createdAgent.agent_id && createdAgent.session_id);
  assert.notEqual(createdAgent.agent_id, f.target.agent_id);
  const inheritedAgentSession = await f.connection.call('session.get', { target: {
    agent_id: createdAgent.agent_id, session_id: createdAgent.session_id,
  } });
  assert.equal(inheritedAgentSession.config.model, 'fixture/chat');
  assert.equal(inheritedAgentSession.config.reasoning, 'high');
  assert.equal(inheritedAgentSession.config.execution.approval, 'auto');
  assert.equal(inheritedAgentSession.config.workspace.path, join(f.workspace, 'subdirectory'));

  const task = 'Return one controlled child result';
  continuation.tools([{ id: 'default-session', name: 'agent', arguments: {
    action: 'create', resource: 'session', text: task,
  } }]);
  // Child execution and the parent's next request are independent; never assume arrival order.
  const pending = [await f.provider.next(), await f.provider.next()];
  const parent = pending.find(request => request.body.messages.some(message => message.role === 'tool' && message.tool_call_id === 'default-session'));
  const child = pending.find(request => request !== parent);
  assert.ok(parent && child);
  const createdSession = toolMessage(parent, 'default-session');
  assert.equal(createdSession.agent_id, f.target.agent_id, 'omitted target uses the calling Agent');
  assert.notEqual(createdSession.session_id, f.target.session_id);
  const childTarget = { agent_id: createdSession.agent_id, session_id: createdSession.session_id };
  const childInfo = await f.connection.call('session.get', { target: childTarget });
  assert.equal(childInfo.config.reasoning, 'high');
  assert.equal(childInfo.config.execution.approval, 'auto');
  assert.equal(childInfo.config.workspace.path, join(f.workspace, 'subdirectory'));
  assert.equal(childInfo.config.model, 'fixture/chat');
  assert.equal(childInfo.title, task);
  assert.ok(child.body.messages.some(message => message.role === 'user' && messageText(message)?.includes(task)), JSON.stringify(child.body.messages));
  const childHistory = await f.connection.call('session.history.read', {
    target: childTarget, request: { cursor: null, limit: 100, direction: 'backward' },
  });
  const taskInput = childHistory.data.items.find(record => record.kind === 'user' && record.message_id === createdSession.message_id);
  assert.equal(taskInput.text, task);
  assert.deepEqual(taskInput.source, { kind: 'agent', source: f.target });
  const childAnswer = 'Original child result 🙂';
  child.finish(childAnswer);

  const accepted = await f.wait(event => event.kind === 'message.accepted' && event.data.source.kind === 'agent', 'actual child completion message');
  assert.deepEqual(accepted.data.source, { kind: 'agent', source: childTarget });
  assert.ok(accepted.data.text.includes(childAnswer));
  const queued = await f.connection.call('input.list', { target: f.target });
  const notification = [...queued.next_step, ...queued.next_turn].find(entry => entry.input.message_id === accepted.message_id);
  assert.ok(notification, 'gated parent model keeps the actual child result queued');
  assert.deepEqual(notification.source, accepted.data.source);
  const busy = await f.connection.call('session.state', { target: f.target });
  assert.ok(busy.data.active_turn_id, 'the parent is still busy while provenance is read');

  parent.finish('Continue with the delegated result.');
  const result = await f.provider.next();
  assert.ok(result.body.messages.some(message => message.role === 'user' && messageText(message)?.includes(accepted.data.text)));
  result.finish('The delegated result has been handled.');
  await f.wait(event => event.kind === 'turn.finished', 'parent consumes child result');
  const history = await f.history();
  const nativeInput = history.data.items.find(record => record.kind === 'user' && record.message_id === accepted.message_id);
  assert.ok(nativeInput);
  assert.deepEqual(nativeInput.source, accepted.data.source);
  assert.equal(nativeInput.text, accepted.data.text);
  const liveBlock = f.observation.render().blocks.find(block => block.message_id === accepted.message_id);
  assert.deepEqual(liveBlock.source, accepted.data.source);
  const reopened = new SessionObservation({ ...f.connection.info, ...f.target });
  reopened.historyPage(history);
  const notificationBlock = reopened.render().blocks.find(block => block.message_id === accepted.message_id);
  assert.ok(notificationBlock);
  assert.deepEqual(notificationBlock.source, accepted.data.source);
  const exported = f.export([notificationBlock]);
  assert.ok(exported.includes(childAnswer));
  assert.doesNotMatch(exported, /(?:## You\b|\*\*You(?: \(steer\))?:\*\*)/, 'agent-originated content must not be labelled as the user');
});
