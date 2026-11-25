import assert from 'node:assert/strict';
import test from 'node:test';
import { createStore } from '../web/core.js';
import { HostApplication } from '../web/host-app.js';

const identity = { host_id: 'host', host_incarnation: 'incarnation' };

// Pause catalog initialization after the real initialize handshake grant. These
// are deterministic client boundary tests, not a Host authorization bypass.
for (const can_operate of [false, true]) {
  test(`reconnect uses its current operation grant while catalog reads wait: ${can_operate}`, async () => {
    const store = createStore(), hostRead = Promise.withResolvers(), calls = [];
    store.state = { host: identity, can_operate: !can_operate, sessions: [], session: null };
    const client = { online: true, info: { ...identity, can_operate },
      async call(method, params) {
        calls.push({ method, params });
        if (method === 'host.info') return hostRead.promise;
        if (method === 'agent.list') return { items: [] };
        if (method === 'model.list' || method === 'tool.list') return [];
        if (method === 'workspace.mkdir') return { result: { status: 'created', path: '/workspace/created' } };
        throw new Error('Unexpected call: ' + method);
      },
      async subscribe() { return { ended: false, async close() {} }; },
    };
    const app = new HostApplication(store);
    app.client = { online: false, info: { ...identity, can_operate: !can_operate } };
    const ready = app.initialize(client, { templates: [] });
    try {
      assert.equal(app.operating, can_operate, 'the prior rendered state is not an operation grant');
      assert.equal(store.state.can_operate, can_operate, 'the displayed grant updates before catalog reads finish');
      const request = { kind: 'mkdir', parent: '/workspace', name: 'created' };
      if (can_operate) assert.equal((await app.files(request)).created, '/workspace/created');
      else await assert.rejects(app.files(request), /read-only/);
      assert.equal(calls.filter(call => call.method === 'workspace.mkdir').length, Number(can_operate));
    } finally {
      hostRead.resolve({ ...identity, version: '0.12.11' });
      await ready;
    }
    assert.equal(store.state.can_operate, can_operate);
    assert.equal(app.operating, can_operate);
  });
}

test('a missing current grant or offline connection never inherits rendered write permission', async () => {
  const store = createStore(); store.state = { can_operate: true };
  const app = new HostApplication(store), calls = [];
  app.client = { online: true, info: identity, call: method => calls.push(method) };
  assert.equal(app.operating, false);
  await assert.rejects(app.files({ kind: 'mkdir', parent: '/workspace', name: 'created' }), /read-only/);
  app.client.info = { ...identity, can_operate: true }; app.client.online = false;
  assert.equal(app.operating, false);
  assert.deepEqual(calls, []);
});
