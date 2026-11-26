// Real browser -> authenticated WSS -> stable Host; only provider SSE is controlled.
import assert from 'node:assert/strict';
import test from 'node:test';
import { rename } from 'node:fs/promises';
import { join } from 'node:path';
import { browserFixture, login, bootstrap, send, idle } from '../support/browser.mjs';
import { openWork } from '../support/browser.mjs';
import { initialAgent } from '../support/host.mjs';

for (const mobile of [false, true]) test(`native retry progress and explicit failure-pause recovery remain usable on ${mobile ? 'mobile' : 'desktop'}`, { timeout: 120000 }, async t => {
  const agent = initialAgent();
  agent.config.session_defaults.execution.model_retry_attempts = 2;
  agent.config.session_defaults.execution.model_retry_base_delay_ms = 2000;
  const f = await browserFixture(t, { mobile, agent }), { page } = f;
  let stage = 'bootstrap';
  try {
    await login(page, f.url); await bootstrap(page, f.workspace);
    await send(page, 'Retry this provider request once');
    (await f.provider.next()).error('Controlled transient overload', { status: 503, type: 'server_error' });
    stage = 'native retry waiting';
    await page.locator('#strip').getByText('Waiting to retry · 2/2', { exact: true }).waitFor();
    await f.save('native-retry-waiting-' + (mobile ? 'mobile' : 'desktop'));
    const retried = await f.provider.next();
    await page.locator('#strip').getByText('Retrying model · 2/2', { exact: true }).waitFor();
    retried.finish('Recovered without resending the user message.');
    await idle(page);
    await page.locator('#strip').waitFor({ state: 'hidden' });
    assert.equal(f.requests.filter(request => request.method === 'message.send').length, 1);

    stage = 'permanent failure pauses scheduling';
    await send(page, 'Fail this next request permanently');
    (await f.provider.next()).error('Controlled permanent failure 原因🙂', { status: 400 });
    await page.locator('#strip').getByText('Paused', { exact: true }).waitFor();
    const resume = page.locator('#strip').getByRole('button', { name: 'Resume session', exact: true });
    await resume.waitFor();
    assert.equal(await resume.isEnabled(), true);
    await idle(page);
    const queuedText = 'Keep this queued until I explicitly resume';
    await send(page, queuedText);
    await page.locator('#tray .qt').getByText(queuedText, { exact: true }).waitFor();
    assert.equal(f.requests.filter(request => request.method === 'session.resume').length, 0);
    const observer = await f.connect();
    const sentTarget = f.requests.find(request => request.method === 'message.send').params.target;
    const target = { agent_id: sentTarget.agent_id, session_id: sentTarget.session_id };
    const paused = await observer.call('session.state', { target });
    assert.equal(paused.data.scheduling, 'paused');
    assert.equal(paused.data.active_turn_id, null);
    assert.equal(f.provider.bodies.length, 3, 'queued input has not executed');

    stage = 'explicit resume from native browser controls';
    await page.locator('#moreb').click();
    const menu = page.getByRole('dialog').last();
    const menuResume = menu.getByRole('button', { name: 'Resume session', exact: true });
    await menuResume.waitFor();
    assert.equal(await menuResume.isEnabled(), true);
    await page.keyboard.press('Escape');
    await menu.waitFor({ state: 'detached' });
    await f.save('native-session-paused-' + (mobile ? 'mobile' : 'desktop'));
    await resume.click();
    const next = await f.provider.next();
    const text = message => typeof message.content === 'string' ? message.content : message.content?.map(part => part.text || '').join('');
    assert.ok(next.body.messages.some(message => text(message)?.includes(queuedText)));
    next.finish('The queued message ran after explicit resume.');
    await idle(page);
    await resume.waitFor({ state: 'hidden' });
    assert.equal(f.provider.bodies.length, 4);
    const resumes = f.requests.filter(request => request.method === 'session.resume');
    assert.equal(resumes.length, 1);
    assert.deepEqual(resumes[0].params.target, target);
    assert.equal(f.requests.filter(request => request.method === 'message.send').length, 3, 'resume never resends queued business input');
    assert.deepEqual(f.errors, []);
  } catch (error) {
    error.message += '\nStage: ' + stage + '\nPage errors: ' + JSON.stringify(f.errors);
    try { await f.save('native-controls-failure-' + (mobile ? 'mobile' : 'desktop'), { timeout: 5000 }); }
    catch (captureError) { error.message += '\nFailure screenshot: ' + captureError.message; }
    throw error;
  }
});

test('tool expansion stays on the original Turn when the provider reuses a ToolCallId', { timeout: 120000 }, async t => {
  const f = await browserFixture(t), { page } = f;
  let stage = 'bootstrap';
  try {
    await login(page, f.url); await bootstrap(page, f.workspace);
    await send(page, 'Run the first controlled command');
    (await f.provider.next()).tools([{ id: 'reused-call', name: 'bash', arguments: { command: 'printf first-output' } }]);
    const approval = page.getByRole('dialog', { name: 'Run command', exact: true });
    await approval.getByRole('button', { name: 'Allow once', exact: true }).click();
    (await f.provider.next()).finish('First command finished.');
    await idle(page);
    await page.locator('#blocks .tr.fold').filter({ hasText: 'Worked' }).first().click();
    const first = page.locator('#blocks .tl').filter({ hasText: 'printf first-output' });
    await first.locator('.tr:not(.fold)').click();
    await first.locator('.tr:not(.fold)[aria-expanded="true"]').waitFor();
    assert.equal(await first.locator('.tr:not(.fold)').getAttribute('aria-expanded'), 'true');

    stage = 'second Turn with reused bare tool id';
    await send(page, 'Run the second controlled command');
    (await f.provider.next()).tools([{ id: 'reused-call', name: 'bash', arguments: { command: 'printf second-output' } }]);
    await approval.getByRole('button', { name: 'Allow once', exact: true }).click();
    const continuation = await f.provider.next();
    await openWork(page);
    const second = page.locator('#blocks .tl').filter({ hasText: 'printf second-output' });
    await second.waitFor();
    assert.equal(await second.locator('.tr:not(.fold)').getAttribute('aria-expanded'), 'false', 'a new Turn must not inherit an old tool expansion');
    assert.notEqual(await first.locator('.tr:not(.fold)').getAttribute('data-k'), await second.locator('.tr:not(.fold)').getAttribute('data-k'));
    await second.locator('.tr:not(.fold)').click();
    await second.locator('.tr:not(.fold)[aria-expanded="true"]').waitFor();
    assert.equal(await second.locator('.tr:not(.fold)').getAttribute('aria-expanded'), 'true');
    await first.locator('.tr:not(.fold)').click();
    await first.locator('.tr:not(.fold)[aria-expanded="false"]').waitFor();
    assert.equal(await first.locator('.tr:not(.fold)').getAttribute('aria-expanded'), 'false');
    assert.equal(await second.locator('.tr:not(.fold)').getAttribute('aria-expanded'), 'true', 'closing the old tool must not close the newer tool');
    await f.save('native-reused-tool-identity-desktop');
    continuation.finish('Second command finished.');
    await idle(page);
    assert.deepEqual(f.errors, []);
  } catch (error) {
    error.message += '\nStage: ' + stage + '\nPage errors: ' + JSON.stringify(f.errors);
    try { await f.save('native-reused-tool-failure', { timeout: 5000 }); }
    catch (captureError) { error.message += '\nFailure screenshot: ' + captureError.message; }
    throw error;
  }
});


test('a repaired workspace blocker with auto scheduling has a usable explicit browser recovery action', { timeout: 120000 }, async t => {
  const f = await browserFixture(t), { page } = f;
  const movedWorkspace = join(f.directory, 'temporarily-moved-workspace');
  let moved = false, stage = 'bootstrap';
  try {
    await login(page, f.url); await bootstrap(page, f.workspace);
    await send(page, 'Create this Session before testing preparation recovery');
    (await f.provider.next()).finish('Session ready.'); await idle(page);
    stage = 'workspace preparation fails before binding the next input';
    await rename(f.workspace, movedWorkspace); moved = true;
    await send(page, 'Keep this input queued until the workspace is repaired');
    await page.locator('#strip b').filter({ hasText: 'workspace binding failed' }).waitFor();
    const resume = page.locator('#strip').getByRole('button', { name: 'Resume session', exact: true });
    await resume.waitFor(); assert.equal(await resume.isEnabled(), true);
    const observer = await f.connect(), sent = f.requests.filter(request => request.method === 'message.send');
    const target = { agent_id: sent[1].params.target.agent_id, session_id: sent[1].params.target.session_id };
    const blocked = await observer.call('session.state', { target });
    assert.equal(blocked.data.scheduling, 'auto');
    assert.equal(blocked.data.active_turn_id, null);
    assert.ok(blocked.data.block_reason);
    assert.equal(f.provider.bodies.length, 1);
    assert.equal(f.requests.filter(request => request.method === 'session.resume').length, 0);
    stage = 'restore dependency and explicitly resume';
    await rename(movedWorkspace, f.workspace); moved = false;
    await f.save('native-auto-scheduling-blocked-desktop');
    await resume.click();
    (await f.provider.next()).finish('Workspace repaired and accepted input consumed.'); await idle(page);
    await page.locator('#strip').waitFor({ state: 'hidden' });
    const recovered = await observer.call('session.state', { target });
    assert.equal(recovered.data.block_reason, null);
    assert.equal(f.provider.bodies.length, 2);
    assert.equal(f.requests.filter(request => request.method === 'message.send').length, 2);
    const resumes = f.requests.filter(request => request.method === 'session.resume');
    assert.equal(resumes.length, 1); assert.deepEqual(resumes[0].params.target, target);
    assert.deepEqual(f.errors, []);
  } catch (error) {
    error.message += '\nStage: ' + stage + '\nPage errors: ' + JSON.stringify(f.errors);
    try { await f.save('native-auto-blocker-failure', { timeout: 5000 }); }
    catch (captureError) { error.message += '\nFailure screenshot: ' + captureError.message; }
    throw error;
  } finally {
    if (moved) await rename(movedWorkspace, f.workspace);
  }
});
