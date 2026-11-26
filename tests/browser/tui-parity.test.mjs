// Actual Chromium and native WSS owners. Model output alone is controlled.
import assert from 'node:assert/strict';
import test from 'node:test';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { browserFixture, login, bootstrap, send, idle, menu } from '../support/browser.mjs';
import { initialAgent } from '../support/host.mjs';

const textOf = message => typeof message.content === 'string' ? message.content : message.content?.map(part => part.text || '').join('');

for (const mobile of [false, true]) test(`Tasks preserves parent and child drafts, stable selection and native targets on ${mobile ? 'mobile' : 'desktop'}`, { timeout: 120000 }, async t => {
  const agent = initialAgent(); agent.config.session_defaults.execution.approval = 'auto';
  const f = await browserFixture(t, { mobile, agent }), { page } = f;
  let stage = 'bootstrap';
  try {
    await login(page, f.url); await bootstrap(page, f.workspace);
    await send(page, 'Run two independent tasks');
    const parentTarget = f.requests.find(r => r.method === 'message.send').params.target;
    (await f.provider.next()).tools([
      { id: 'task-a', name: 'agent', arguments: { action: 'create', resource: 'session', mode: 'persistent', text: 'Task A 中文🙂' } },
      { id: 'task-b', name: 'agent', arguments: { action: 'create', resource: 'session', mode: 'persistent', text: 'Task B independent' } },
    ]);
    const requests = [await f.provider.next(), await f.provider.next(), await f.provider.next()];
    const parent = requests.find(r => r.body.messages.some(m => m.role === 'tool' && m.tool_call_id === 'task-a'));
    const childA = requests.find(r => r !== parent && r.body.messages.some(m => m.role === 'user' && textOf(m).includes('Task A 中文🙂')));
    const childB = requests.find(r => r !== parent && r !== childA); assert.ok(parent && childA && childB);
    const childTarget = JSON.parse(parent.body.messages.find(m => m.role === 'tool' && m.tool_call_id === 'task-a').content);
    childA.delta('Child A is thinking', 'reasoning_content'); childB.delta('Live child B');
    await page.getByRole('textbox', { name: 'Message', exact: true }).fill('Preserve the parent draft');
    stage = 'Tasks live preview and isolated drafts';
    await page.locator('.tasks-entry-button').click();
    const tasks = page.getByRole('dialog', { name: 'Async Tasks', exact: true });
    const choose = async title => {
      if (mobile && await tasks.getByRole('button', { name: 'Back to tasks', exact: true }).isVisible()) await tasks.getByRole('button', { name: 'Back to tasks', exact: true }).click();
      await tasks.locator('.tasks-row').filter({ hasText: title }).click();
      await tasks.locator('.tasks-title').getByText(title, { exact: true }).waitFor();
    };
    await choose('Task A 中文🙂');
    const composer = tasks.getByRole('textbox', { name: 'Message child Session', exact: true });
    await tasks.locator('.tasks-run .spin').waitFor();
    childA.delta('Live child A 中文🙂');
    await tasks.locator('.tasks-run').filter({ hasText: 'Working' }).click();
    await tasks.locator('.tasks-reading').getByText('Live child A 中文🙂', { exact: true }).waitFor();
    assert.equal(await tasks.locator('.tasks-run .spin').count(), 0, 'streamed text does not keep the finished thinking spinner');
    await composer.fill('Draft for A');
    await choose('Task B independent'); await composer.fill('Draft for B');
    await choose('Task A 中文🙂'); assert.equal(await composer.inputValue(), 'Draft for A');
    childB.finish('\nFinal B result.');
    await tasks.locator('.tasks-subtitle').getByText(/Running/).waitFor();
    assert.equal(await tasks.locator('.tasks-title').textContent(), 'Task A 中文🙂', 'urgency reordering never changes the selected task');
    await composer.fill('Only child A receives this follow-up');
    await tasks.getByRole('button', { name: 'Follow-up', exact: true }).click();
    await page.waitForFunction(() => document.querySelector('.tasks-composer')?.value === '');
    const follow = f.requests.filter(r => r.method === 'message.send' && r.params.text === 'Only child A receives this follow-up');
    assert.equal(follow.length, 1); assert.equal(follow[0].params.target.session_id, childTarget.session_id);
    assert.equal(follow[0].params.target.agent_id, childTarget.agent_id); assert.equal(follow[0].params.mode, 'follow_up');
    assert.notEqual(follow[0].params.target.session_id, parentTarget.session_id);
    assert.equal(await page.locator('#ta').inputValue(), 'Preserve the parent draft');
    childA.finish('\nFirst A result.');
    const nextA = await f.provider.next(); assert.ok(JSON.stringify(nextA.body.messages).includes('Only child A receives this follow-up'));
    nextA.finish('Final A result.');
    await tasks.locator('.tasks-subtitle').getByText(/Completed/).waitFor();
    await tasks.locator('.tasks-reading').getByText('Final A result.', { exact: true }).waitFor();
    await f.context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await tasks.getByRole('button', { name: 'Copy task result', exact: true }).click();
    await page.waitForFunction(() => navigator.clipboard.readText().then(text => text.includes('Final A result.')));
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    assert.ok(copied.includes('First A result.')); assert.ok(!copied.includes('Final B result.'));
    await f.save('tui-parity-tasks-' + (mobile ? 'mobile' : 'desktop'));

    stage = 'Open child and return to native parent';
    await tasks.getByRole('button', { name: 'Open child Session', exact: true }).click();
    await tasks.waitFor({ state: 'detached' });
    await page.locator('#blocks').getByText('Final A result.', { exact: true }).waitFor();
    await menu(page, 'Parent session');
    await page.locator('#blocks .tasks-result, #blocks .u').first().waitFor({ state: 'attached' });
    await page.waitForFunction(() => document.querySelector('#ta')?.value === 'Preserve the parent draft');
    assert.equal(await page.locator('#ta').inputValue(), 'Preserve the parent draft');
    await page.locator('.tasks-entry-button').waitFor();

    stage = 'Read-only task preview';
    const context = await f.browser.newContext({ ignoreHTTPSErrors: true, reducedMotion: 'reduce', viewport: mobile ? { width: 390, height: 844 } : { width: 1280, height: 900 }, isMobile: mobile, hasTouch: mobile });
    const observer = await context.newPage(); observer.setDefaultTimeout(15000);
    await login(observer, f.url); await observer.locator('.tasks-entry-button').click();
    const readTasks = observer.getByRole('dialog', { name: 'Async Tasks', exact: true });
    await readTasks.locator('.tasks-row').filter({ hasText: 'Task A 中文🙂' }).click();
    await readTasks.locator('.tasks-reading').getByText('Final A result.', { exact: true }).waitFor();
    await readTasks.getByRole('textbox', { name: 'Message child Session', exact: true }).fill('Local read-only child draft');
    assert.equal(await readTasks.getByRole('button', { name: 'Send', exact: true }).isDisabled(), true);
    await context.close();
    assert.equal(f.requests.filter(r => r.method === 'message.send').length, 2, 'reads, task navigation and drafts never resend messages');
    assert.deepEqual(f.errors, []);
  } catch (error) {
    error.message += '\nStage: ' + stage + '\nPage errors: ' + JSON.stringify(f.errors) + '\nRPC: ' + JSON.stringify(f.methods.slice(-30));
    try { await f.save('tui-parity-tasks-failure-' + (mobile ? 'mobile' : 'desktop'), { timeout: 5000 }); } catch {}
    throw error;
  }
});

test('browser exposes distinct lifecycle controls and refreshes a filtered same-file diff', { timeout: 90000 }, async t => {
  const f = await browserFixture(t), { page } = f;
  try {
    await login(page, f.url); await bootstrap(page, f.workspace);
    await page.getByRole('textbox', { name: 'Message', exact: true }).fill('/reanme New title');
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    await page.locator('.toast').getByText('Unknown command /reanme · Did you mean /rename?', { exact: true }).waitFor();
    assert.equal(await page.locator('#ta').inputValue(), '/reanme New title');
    assert.equal(f.requests.filter(r => r.method === 'message.send').length, 0);
    await page.locator('.toast').getByRole('button', { name: 'Dismiss', exact: true }).click();
    await send(page, 'Keep the current Turn active while pausing scheduling');
    const model = await f.provider.next();
    await menu(page, 'Pause session');
    await page.locator('#strip').getByText('· Paused', { exact: true }).waitFor();
    assert.equal(f.requests.filter(r => r.method === 'turn.cancel').length, 0);
    model.finish('Current Turn continued while paused.'); await idle(page);
    await menu(page, 'Load session');
    await page.locator('#strip').getByText('Paused', { exact: true }).waitFor();
    assert.equal(f.requests.filter(r => r.method === 'session.resume').length, 0, 'load never silently resumes');
    await page.locator('#strip').getByRole('button', { name: 'Resume session', exact: true }).click();
    await page.locator('#strip').waitFor({ state: 'hidden' });

    await writeFile(join(f.workspace, 'README.md'), '# Revised\n\nVersion one diff.\n');
    await writeFile(join(f.workspace, 'other.txt'), 'Other change\n');
    await menu(page, 'Changes');
    const changes = page.getByRole('dialog').last();
    const filter = changes.getByRole('searchbox', { name: /Filter|Search/ });
    await filter.fill('README');
    await changes.getByRole('button', { name: /README\.md/ }).click();
    await changes.getByText(/Version one diff/).waitFor();
    await writeFile(join(f.workspace, 'README.md'), '# Revised\n\nVersion two diff.\n');
    await changes.getByRole('button', { name: 'Refresh', exact: true }).click();
    await changes.getByText(/Version two diff/).waitFor();
    assert.equal(await changes.getByText(/Version one diff/).count(), 0);
    await changes.getByRole('button', { name: 'Close', exact: true }).click();
    await menu(page, 'Close session');
    const confirm = page.getByRole('dialog').last();
    assert.match(await confirm.innerText(), /not deletion/);
    await confirm.getByRole('button', { name: 'Close session', exact: true }).click();
    await confirm.waitFor({ state: 'detached' });
    assert.equal(f.requests.filter(r => r.method === 'session.close').length, 1);
    assert.equal(f.requests.filter(r => r.method === 'session.delete').length, 0);
    assert.deepEqual(f.errors, []);
    await f.save('tui-parity-controls-diff-desktop');
  } catch (error) {
    error.message += '\nPage errors: ' + JSON.stringify(f.errors) + '\nRPC: ' + JSON.stringify(f.methods.slice(-30));
    try { await f.save('tui-parity-controls-failure', { timeout: 5000 }); } catch {}
    throw error;
  }
});
