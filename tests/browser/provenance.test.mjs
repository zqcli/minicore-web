// Real Chromium -> authenticated WSS -> Host agent owners; model SSE is controlled.
import assert from 'node:assert/strict';
import test from 'node:test';
import { browserFixture, login, bootstrap, send, idle } from '../support/browser.mjs';
import { initialAgent } from '../support/host.mjs';

const messageText = message => typeof message.content === 'string' ? message.content : message.content?.map(part => part.text || '').join('');

async function checkAgentMessage(f, notification, screenshot) {
  const { page } = f, source = notification.source;
  const row = page.locator('#blocks .u[data-source="agent"]');
  await row.waitFor({ state: 'visible' });
  assert.equal(await row.count(), 1);
  assert.equal(await row.locator('.bubble').textContent(), 'Task result received');
  await row.getByRole('button', { name: 'Show message', exact: true }).click();
  await row.locator('.bubble').getByText(notification.input.text, { exact: true }).waitFor();
  assert.equal(await row.locator('.bubble').textContent(), notification.input.text, 'display keeps the exact native child result');
  assert.equal(await row.locator('.ulbl').textContent(), 'Agent input · ' + source.source.session_id.slice(0, 8));
  assert.equal(await row.locator('.ulbl').getAttribute('title'), 'Agent ' + source.source.agent_id + ' · Session ' + source.source.session_id);

  await row.getByRole('button', { name: 'Message actions', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: /^Agent input(?:\s|$)/ });
  await dialog.waitFor({ state: 'visible' });
  assert.equal(await dialog.getByRole('button', { name: 'Edit in composer', exact: true }).count(), 0);
  assert.equal(await dialog.getByRole('button', { name: 'Send again', exact: true }).count(), 0);
  await dialog.getByRole('button', { name: 'Copy', exact: true }).waitFor();
  await dialog.getByRole('button', { name: 'Copy source', exact: true }).waitFor();
  assert.ok((await dialog.innerText()).includes(source.source.agent_id));
  assert.ok((await dialog.innerText()).includes(source.source.session_id));
  if (screenshot) await f.save(screenshot);
  await dialog.getByRole('button', { name: 'Copy source', exact: true }).click();
  await dialog.waitFor({ state: 'detached' });
  await page.waitForFunction(expected => navigator.clipboard.readText().then(text => text === expected), JSON.stringify(source, null, 2));
  assert.deepEqual(JSON.parse(await page.evaluate(() => navigator.clipboard.readText())), source);

  await row.getByRole('button', { name: 'Message actions', exact: true }).click();
  await dialog.getByRole('button', { name: 'Copy', exact: true }).click();
  await dialog.waitFor({ state: 'detached' });
  await page.waitForFunction(expected => navigator.clipboard.readText().then(text => text === expected), notification.input.text);
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), notification.input.text);
}

test('real child results keep Agent provenance in the queued tray, live actions and reopened history', { timeout: 120000 }, async t => {
  const agent = initialAgent();
  agent.config.session_defaults.execution.approval = 'auto';
  const f = await browserFixture(t, { agent }), { page } = f;
  let stage = 'bootstrap';
  try {
    await login(page, f.url); await bootstrap(page, f.workspace);
    await f.context.grantPermissions(['clipboard-read', 'clipboard-write']);
    const parentId = await page.locator('.srow.cur .sid').getAttribute('title');
    await send(page, 'Delegate a task and preserve the original child source');
    const task = 'Return a real controlled child result';
    (await f.provider.next()).tools([{ id: 'browser-child-create', name: 'agent', arguments: {
      action: 'create', resource: 'session', mode: 'persistent', text: task,
    } }]);
    // The child request and the parent's continuation can arrive in either order.
    const pending = [await f.provider.next(), await f.provider.next()];
    const parent = pending.find(request => request.body.messages.some(message => message.role === 'tool' && message.tool_call_id === 'browser-child-create'));
    const child = pending.find(request => request !== parent);
    assert.ok(parent && child);
    const receipt = JSON.parse(parent.body.messages.find(message => message.role === 'tool' && message.tool_call_id === 'browser-child-create').content);
    const childTarget = { agent_id: receipt.agent_id, session_id: receipt.session_id };
    const parentTarget = { agent_id: receipt.agent_id, session_id: parentId };
    assert.ok(childTarget.agent_id && childTarget.session_id);
    assert.notEqual(childTarget.session_id, parentId);
    assert.ok(child.body.messages.some(message => message.role === 'user' && messageText(message)?.includes(task)));
    const childAnswer = 'Original delegated result 原始子结果🙂';
    child.finish(childAnswer);

    stage = 'native child result queued while parent model is gated';
    const tray = page.locator('#tray');
    await tray.getByText('1 Agent input pending', { exact: true }).waitFor();
    const observer = await f.connect();
    assert.equal(observer.info.can_operate, false);
    const queued = await observer.call('input.list', { target: parentTarget });
    const notification = [...queued.next_step, ...queued.next_turn].find(entry => entry.source.kind === 'agent');
    assert.ok(notification, 'real child completion is still queued behind the gated parent request');
    assert.deepEqual(notification.source, { kind: 'agent', source: childTarget });
    assert.ok(notification.input.text.includes(childAnswer));
    assert.ok((await observer.call('session.state', { target: parentTarget })).data.active_turn_id);
    assert.equal(await tray.locator('[data-k="qedit"], [data-k="qdelete"]').count(), 0);
    assert.equal(await tray.locator('.qp').count(), 0, 'Agent JSON never becomes an editable user queue row');
    assert.ok(!(await tray.innerText()).includes(childAnswer));
    assert.ok(!(await tray.innerText()).includes(notification.input.text));
    await f.save('provenance-agent-queued-desktop');

    stage = 'parent consumes actual child notification';
    parent.finish('Continue with the original delegated result.');
    const resumed = await f.provider.next();
    assert.ok(resumed.body.messages.some(message => message.role === 'user' && messageText(message)?.includes(notification.input.text)));
    await page.locator('#blocks .u[data-source="agent"] .ulbl').getByText('Agent input · ' + childTarget.session_id.slice(0, 8), { exact: true }).waitFor();
    resumed.finish('The original child result has been consumed.');
    await idle(page);
    await tray.getByText('1 Agent input pending', { exact: true }).waitFor({ state: 'hidden' });
    await checkAgentMessage(f, notification, 'provenance-agent-actions-desktop');

    stage = 'switch Session and reopen canonical history';
    assert.equal(await page.locator('[data-k="s' + childTarget.session_id + '"]').count(), 0, 'delegated child Sessions stay out of the sidebar');
    await page.locator('.tasks-entry-button').click();
    const tasksDialog = page.getByRole('dialog', { name: 'Async Tasks', exact: true });
    await tasksDialog.getByRole('button', { name: 'Open child Session', exact: true }).click();
    await tasksDialog.waitFor({ state: 'detached' });
    await page.locator('#blocks').getByText(childAnswer, { exact: true }).waitFor();
    await page.locator('[data-k="s' + parentId + '"]').click();
    await page.locator('.srow.cur .sid[title="' + parentId + '"]').waitFor();
    await page.locator('#blocks .u[data-source="agent"]').waitFor();
    // A page reload also discards the old projection and reads native history anew.
    await page.reload();
    await page.locator('#app').waitFor({ state: 'visible' });
    await page.locator('#blocks').getByText('The original child result has been consumed.', { exact: true }).waitFor();
    await checkAgentMessage(f, notification, 'provenance-agent-history-desktop');
    assert.equal(f.provider.bodies.length, 4, 'Session navigation and history reload never execute the task again');
    assert.equal(f.requests.filter(request => request.method === 'message.send').length, 1, 'child notification is never resent as a user message');
    assert.equal(f.requests.filter(request => request.method === 'input.remove').length, 0);
    assert.deepEqual(f.errors, []);
  } catch (error) {
    error.message += '\nStage: ' + stage + '\nPage errors: ' + JSON.stringify(f.errors) + '\nRecent RPC methods: ' + JSON.stringify(f.methods.slice(-30));
    try { await f.save('provenance-agent-failure', { timeout: 5000 }); }
    catch (captureError) { error.message += '\nFailure screenshot: ' + captureError.message; }
    throw error;
  }
});
