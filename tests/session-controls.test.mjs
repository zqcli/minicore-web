import assert from 'node:assert/strict';
import test from 'node:test';
import * as MC from '../web/core.js';
import { HostApplication } from '../web/host-app.js';

const identity = { host_id: 'host', host_incarnation: 'inc', agent_id: 'agent', session_id: 'original' };
for (const [kind, method] of [['pause', 'session.pause'], ['load', 'session.load'], ['unload', 'session.unload'], ['close_session', 'session.close']]) {
  test(`${method} uses its original target and reads native state rather than installing receipt fields`, async () => {
    const store = MC.createStore(), calls = [], read = Promise.withResolvers();
    store.state = { host: identity, sessions: [], session: null, agents: [] };
    const app = new HostApplication(store), receipt = { kind: method, ...identity, result: { lifecycle: 'closing', residency: 'unloading' } };
    app.client = { online: true, info: { ...identity, can_operate: true }, async call(name, params) {
      calls.push({ name, params });
      if (name === method) return receipt;
      assert.equal(name, 'session.state'); return read.promise;
    } };
    const action = MC.intent(store, { kind, target: identity });
    const pending = app.execute(action);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(app.sessionStates.size, 0, 'a receipt alone is not a Session state snapshot');
    store.state.session = { agent_id: 'other-agent', id: 'other' };
    read.resolve({ ...identity, data: { controller_revision: 1, runner_revision: 1, load_id: 'load', lifecycle: 'open', scheduling: 'paused', pending_interactions: [], compaction: null } });
    // Prevent a missing catalog row from scheduling an unrelated fixture catalog read.
    store.state.sessions.push({ agent_id: 'agent', id: 'original' });
    assert.equal((await pending).receipt, receipt);
    assert.deepEqual(calls.map(c => c.params.target), [{ agent_id: 'agent', session_id: 'original' }, { agent_id: 'agent', session_id: 'original' }]);
    assert.equal(app.sessionStates.values().next().value.lifecycle, 'open');
    assert.equal(store.state.session.id, 'other');
    app.client.info.can_operate = false;
    await assert.rejects(app.execute(action), /read-only/);
    app.client.info.can_operate = true;
    await assert.rejects(app.execute({ ...action, target: { ...identity, host_incarnation: 'old' } }), /original Host/);
    assert.equal(calls.length, 2, 'rights and stale-host failures do not issue more controls');
  });
}
