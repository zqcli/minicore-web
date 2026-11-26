import * as MC from './core.js';
import { S, discard, intent, online, operating, resend, watchTask } from './net.js';
import { markdownInto } from './conversation.js';
import { taskKey, taskRows, taskSummary } from './tasks-state.js';
import { $, actions, copyText, fill, h, icon, prefs, sheet, showError, spin } from './ui.js';

// The inspector owns only local presentation and child drafts. The viewer owns
// its native subscription; it never installs the child into the parent view.
const PAGE = 120;
const priorities = { needs_input: 0, running: 1, failed: 2, pending: 3, completed: 4, cancelled: 5, unavailable: 6 };
const FILTER_TABS = [
  ['all', 'All'],
  ['needs_input', 'Input'],
  ['running', 'Running'],
  ['failed', 'Failed'],
  ['completed', 'Done'],
];
const drafts = new Map();
let panel = null, entry = null;

const identity = target => JSON.stringify([target?.host_id, target?.host_incarnation, target?.agent_id, target?.session_id]);
const sameTarget = (a, b) => identity(a) === identity(b);
const matchesTarget = (block, target) => ['host_id', 'host_incarnation', 'agent_id', 'session_id'].every(field => block[field] == null || block[field] === target[field]);
const errorText = error => typeof error === 'string' ? error : error?.message || error?.fault?.message || 'Observation failed';
const parentTarget = () => {
  const state = S.state, session = state?.session;
  return session && { host_id: state.host?.host_id, host_incarnation: state.host?.host_incarnation, agent_id: session.agent_id, session_id: session.id };
};
const draftFor = target => {
  const key = identity(target);
  if (!drafts.has(key)) drafts.set(key, { text: '', version: 0, warning: false, pending: null, error: '' });
  return drafts.get(key);
};
const active = ctx => panel === ctx && !ctx.closed;
const selectedRow = ctx => ctx.rows.find(row => row.key === ctx.selected) || null;
const matchingIntents = target => [...S.intents.values()].filter(operation => operation.spec?.taskMessage && sameTarget(operation.target, target));
const retainedTasks = () => [...S.intents.values()].filter(operation => operation.spec?.taskMessage && operation.st === 'unconfirmed');
const labelOf = row => {
  const label = row.label || ({ needs_input: 'Needs input', running: 'Running', failed: 'Failed', completed: 'Completed', cancelled: 'Cancelled', pending: 'Pending', unavailable: 'Unavailable' }[row.status] || 'Unknown');
  const preview = MC.boundedPreview(label, { maxLines: 1, maxChars: 160 });
  return preview.text + (preview.truncated ? '…' : '');
};
const growComposer = el => {
  if (!el?.style) return;
  el.style.height = 'auto';
  el.style.height = Math.min(el.scrollHeight || 40, 160) + 'px';
};

function faultNode(ctx, key, text, className = 'tasks-error') {
  const preview = MC.boundedPreview(text, { maxLines: 3, maxChars: 2048 });
  let expanded = preview.truncated && ctx.fullFaults.get(key) === text;
  const message = h('pre', 'tasks-fault-text', expanded ? text : preview.text);
  if (!preview.truncated) return h('div', { class: className, role: 'alert' }, message);
  const marker = h('span', 'tasks-note', 'Preview truncated');
  marker.hidden = expanded;
  const toggle = h('button', { class: 'btn sm', onclick: () => {
    expanded = !expanded;
    if (expanded) ctx.fullFaults.set(key, text); else ctx.fullFaults.delete(key);
    message.textContent = expanded ? text : preview.text;
    marker.hidden = expanded; toggle.textContent = expanded ? 'Show preview' : 'Show full';
  } }, expanded ? 'Show preview' : 'Show full');
  return h('div', { class: className, role: 'alert' }, message, marker, h('div', 'tasks-fault-actions', toggle,
    h('button', { class: 'btn sm', onclick: () => copyText(text) }, 'Copy error')));
}

function orderedRows(rows, filter, statusFilter = 'all') {
  const query = filter.trim().toLocaleLowerCase();
  return rows.map((row, index) => ({ row, index })).filter(({ row }) => {
    if (statusFilter && statusFilter !== 'all' && row.status !== statusFilter) return false;
    if (!query) return true;
    const a = row.association || {}, t = row.target || {};
    return [row.title, row.taskName, row.promptText, row.dispatchedBy, row.agentName, row.status, row.label, t.agent_id, t.session_id, a.parent?.session_id, a.task_message_id, a.origin?.turn_id, a.origin?.tool_call_id]
      .some(value => String(value || '').toLocaleLowerCase().includes(query));
  }).sort((a, b) => (priorities[a.row.status] ?? 7) - (priorities[b.row.status] ?? 7) || a.index - b.index).map(item => item.row);
}

// History and live output for the same native source can differ only by a
// history position. Use the source identity first; LoadId distinguishes two
// explicitly different Loads, while an absent LoadId does not fabricate one.
function mergeIdentity(block, target) {
  const scope = ['host_id', 'host_incarnation', 'agent_id', 'session_id'].map(field => block[field] ?? target?.[field] ?? null);
  let local = null, loadSensitive = true;
  if (block.type === 'assistant' && block.turn_id != null && block.response_index != null) local = ['assistant', block.turn_id, block.response_index];
  else if (block.type === 'tool' && block.turn_id != null && block.tool_call_id != null) local = ['tool', block.turn_id, block.tool_call_id];
  else if (block.type === 'user' && block.message_id != null) { local = ['user', block.message_id]; loadSensitive = false; }
  else if (block.type === 'turn_end' && block.turn_id != null) local = ['turn_end', block.turn_id];
  else if (block.history_position != null) { local = ['history', block.type, block.history_position]; loadSensitive = false; }
  else if (block.type === 'earlier') { local = ['earlier']; loadSensitive = false; }
  return local && { key: JSON.stringify([...scope, ...local]), load: block.load_id ?? null, loadSensitive };
}

function mergeObserved(previous, incoming, target) {
  const blocks = previous.slice(), positions = new Map();
  const add = (identity, index) => {
    if (identity) { if (!positions.has(identity.key)) positions.set(identity.key, []); positions.get(identity.key).push(index); }
  };
  blocks.forEach((block, index) => add(mergeIdentity(block, target), index));
  for (const block of incoming) {
    const source = mergeIdentity(block, target), candidates = source && positions.get(source.key) || [];
    let index = -1;
    if (source && candidates.length) {
      if (!source.loadSensitive) index = candidates[0];
      else {
        const exact = candidates.filter(candidate => (blocks[candidate].load_id ?? null) === source.load);
        const unknown = candidates.filter(candidate => blocks[candidate].load_id == null);
        if (exact.length === 1) index = exact[0];
        else if (source.load != null && unknown.length === 1) index = unknown[0];
        else if (source.load == null && candidates.length === 1) index = candidates[0];
      }
    }
    if (index < 0) { add(source, blocks.length); blocks.push(block); continue; }
    const old = blocks[index];
    const canonical = old.history_position != null && !old.partial && block.history_position == null;
    const finishedModel = old.type === 'assistant' && old.streaming === false && !old.partial && block.streaming === true;
    const finishedTool = old.type === 'tool' && ['completed', 'failed', 'cancelled', 'denied', 'finished'].includes(old.state)
      && ['running', 'pending'].includes(block.state);
    if (!canonical && !finishedModel && !finishedTool) blocks[index] = block;
  }
  return blocks;
}

// Only answers from the association's own native Turn membership are results
// of this task. The child Session can also contain unrelated tasks and messages.
function scopedResult(row, blocks) {
  const turns = new Set((row.association?.inputs || []).flatMap(input => {
    const turn = input.turn;
    return turn?.session_id === row.target.session_id && turn.turn_id ? [turn.turn_id] : [];
  }));
  const answers = new Map();
  for (const block of blocks || []) if (block.type === 'assistant' && turns.has(block.turn_id) && MC.meaningfulText(block.text)) answers.set(block.turn_id, block.text);
  return [...answers.values()].join('\n\n');
}

function clearViewer(ctx) {
  ctx.generation++;
  const viewer = ctx.viewer, generation = ctx.generation, selected = ctx.selected;
  ctx.viewer = null;
  if (!viewer) return;
  try {
    Promise.resolve(viewer.close()).catch(error => {
      if (active(ctx) && ctx.generation === generation && ctx.selected === selected && online()) { ctx.actionError = 'Could not close child observation: ' + errorText(error); paintMeta(ctx); }
    });
  } catch (error) {
    if (active(ctx) && online()) { ctx.actionError = 'Could not close child observation: ' + errorText(error); paintMeta(ctx); }
  }
}

function closePanel(ctx) {
  if (ctx.closed) return;
  ctx.closed = true;
  clearViewer(ctx);
  if (ctx.raf) cancelAnimationFrame(ctx.raf);
  if (panel === ctx) panel = null;
}

function queuePaint(ctx) {
  if (!active(ctx) || ctx.raf) return;
  ctx.raf = requestAnimationFrame(() => {
    ctx.raf = 0;
    if (active(ctx)) paint(ctx);
  });
}

function selectTask(ctx, key, showDetail = false) {
  const row = ctx.rows.find(item => item.key === key);
  if (!row) return;
  if (showDetail) { ctx.detailOpen = true; ctx.root.dataset.view = 'detail'; }
  if (ctx.selected === key) { paint(ctx); return; }
  clearViewer(ctx);
  ctx.selected = key;
  ctx.hadSelection = true;
  ctx.placeholder.textContent = 'Select a task to inspect its child Session.';
  ctx.view = { blocks: [], loading: true };
  ctx.viewVersion++;
  ctx.end = null;
  ctx.pageRequest = null;
  ctx.refreshBackup = null;
  ctx.actionError = '';
  ctx.openFolds.clear();
  ctx.records.clear(); ctx.runs.clear(); ctx.fullFaults.clear();
  const generation = ctx.generation, target = { ...row.target };
  const update = data => {
    if (!active(ctx) || ctx.generation !== generation || ctx.selected !== key) return;
    let blocks = (data.blocks || []).slice();
    const wrongSource = blocks.some(block => !matchesTarget(block, target));
    if (wrongSource) {
      blocks = blocks.filter(block => matchesTarget(block, target));
      data = { ...data, error: [data.error && errorText(data.error), 'Child preview contained a different source'].filter(Boolean).join(' · ') };
    }
    const canonicalReady = data.historyReady === true && !wrongSource;
    if (canonicalReady) ctx.refreshBackup = null;
    if (!canonicalReady && !ctx.refreshBackup && data.loading && !ctx.view?.loading && ctx.view?.blocks?.length) ctx.refreshBackup = ctx.view.blocks.slice();
    if (!canonicalReady && !ctx.refreshBackup && data.error && !blocks.length && ctx.view?.blocks?.length) ctx.refreshBackup = ctx.view.blocks.slice();
    const preserved = !!ctx.refreshBackup?.length && !!(data.loading || data.error);
    if (preserved) blocks = mergeObserved(ctx.refreshBackup, blocks, target);
    else if (!data.loading && !data.error) ctx.refreshBackup = null;
    ctx.view = { ...data, blocks, preserved };
    ctx.viewVersion++;
    queuePaint(ctx);
  };
  try {
    const viewer = watchTask(target, update);
    ctx.viewer = viewer;
    Promise.resolve(viewer.ready).catch(error => {
      if (!active(ctx) || ctx.generation !== generation || ctx.selected !== key) return;
      ctx.view = { ...ctx.view, loading: false, error, preserved: !!ctx.refreshBackup?.length || !!ctx.view?.preserved };
      ctx.viewVersion++;
      queuePaint(ctx);
    });
  } catch (error) {
    ctx.view = { ...ctx.view, loading: false, error };
    ctx.viewVersion++;
  }
  ctx.reading.scrollTop = 0;
  paint(ctx);
}

function selectedValid(ctx, row) {
  return active(ctx) && ctx.selected === row.key && sameTarget(parentTarget(), ctx.parent)
    && S.state?.host?.host_id === row.target.host_id && S.state?.host?.host_incarnation === row.target.host_incarnation;
}

function canSend(ctx, row) {
  if (!row || !selectedValid(ctx, row) || !online() || !operating()) return false;
  const draft = draftFor(row.target), state = ctx.view?.state;
  return !!state && state.lifecycle === 'open' && !ctx.view?.loading && !ctx.view?.error && !draft.pending
    && !matchingIntents(row.target).some(operation => operation.st === 'pending' || operation.st === 'unconfirmed') && !!draft.text.trim();
}

function submitTask(ctx, kind) {
  const row = selectedRow(ctx);
  if (!canSend(ctx, row)) return;
  const target = { ...row.target }, draft = draftFor(target), text = draft.text, version = draft.version;
  if (draft.warning && !confirm('This draft may already have arrived. Send it again, possibly creating a duplicate?')) return;
  draft.pending = { version }; draft.error = '';
  const spec = { ...(kind === 'queue' ? MC.intents.queue(text) : MC.intents.submit(text)), target, taskMessage: true, taskDraftVersion: version };
  const accepted = intent(spec, ack => {
    if (draft.pending?.version === version) draft.pending = null;
    if (ack.unconfirmed || ack.acceptance === 'unknown') draft.warning = true;
    if (ack.ok && draft.version === version) { draft.text = ''; draft.version++; draft.warning = false; }
    if (!ack.ok && !ack.unconfirmed) draft.error = ack.error || 'The message was not accepted';
    if ((ack.error || ack.start_error) && ack.errorRecord) showError(ack.errorRecord);
    if (active(ctx)) renderTasks();
  });
  if (!accepted) { draft.pending = null; draft.error = 'The message could not be submitted'; }
  paint(ctx);
}

function invokeViewer(ctx, method) {
  const viewer = ctx.viewer, key = ctx.selected, generation = ctx.generation;
  if (!viewer || typeof viewer[method] !== 'function') return;
  if (method === 'loadOlder') {
    const length = ctx.view?.blocks?.length || 0;
    ctx.pageRequest = { length, end: ctx.end ?? length };
  }
  ctx.actionError = '';
  if (method === 'refresh') {
    ctx.pageRequest = null;
    const backup = ctx.view?.blocks?.slice() || [];
    ctx.refreshBackup = backup.length ? backup : null;
    ctx.view = { ...ctx.view, loading: true, error: '', preserved: !!ctx.refreshBackup };
    ctx.viewVersion++; paint(ctx);
  }
  const failed = error => {
    if (!active(ctx) || ctx.generation !== generation || ctx.selected !== key) return;
    if (method === 'refresh') {
      ctx.view = { ...ctx.view, loading: false, error, preserved: !!ctx.refreshBackup?.length };
      ctx.viewVersion++; paint(ctx);
    } else { ctx.pageRequest = null; ctx.actionError = errorText(error); paintMeta(ctx); }
  };
  try {
    Promise.resolve(viewer[method]()).then(result => {
      if (!active(ctx) || ctx.generation !== generation || ctx.selected !== key) return;
      if (method === 'loadOlder' && ctx.pageRequest) {
        const request = ctx.pageRequest, length = ctx.view?.blocks?.length || 0, added = length - request.length;
        if (result !== false && added > 0) ctx.end = Math.min(length, Math.max(PAGE, request.end + added - PAGE));
        ctx.pageRequest = null; ctx.viewVersion++; paint(ctx);
      } else paintMeta(ctx);
    }, failed);
  } catch (error) { failed(error); }
}

function showEarlier(ctx) {
  const length = ctx.view?.blocks?.length || 0, end = ctx.end ?? length;
  if (end > PAGE) { ctx.end = Math.max(PAGE, end - PAGE); ctx.viewVersion++; paintPreview(ctx); }
  else if (ctx.view?.hasEarlier) invokeViewer(ctx, 'loadOlder');
}
function showNewer(ctx) {
  const length = ctx.view?.blocks?.length || 0;
  if (ctx.end == null) return;
  const end = Math.min(length, ctx.end + PAGE);
  ctx.end = end === length ? null : end;
  ctx.viewVersion++; paintPreview(ctx);
}

function blockIdentity(block, index) {
  const stable = block.history_position != null || block.type === 'assistant' && block.turn_id != null && block.response_index != null
    || block.type === 'tool' && block.turn_id != null && block.tool_call_id != null
    || block.type === 'user' && block.message_id != null || block.type === 'turn_end' && block.turn_id != null;
  return JSON.stringify([block.history_position ?? null, block.type, block.turn_id ?? null, block.response_index ?? null, block.tool_call_id ?? null, block.message_id ?? null,
    stable ? null : index]);
}

function previewBlock(ctx, block, index, row) {
  const note = MC.projectionLabels(block), key = blockIdentity(block, index);
  const notes = note.length ? h('div', { class: 'tasks-note', role: 'note' }, note.map(text => h('div', '', text))) : null;
  let content = null;
  if (block.type === 'user') {
    const sender = block.source?.kind === 'agent' ? 'Task prompt' : 'You';
    const text = block.text || '';
    const duplicatesTitle = index === 0 && block.source?.kind === 'agent' && row?.title && text.trim() === row.title.trim();
    if (duplicatesTitle) {
      const foldKey = 'prompt:' + key, expanded = !!ctx.openFolds.get(foldKey);
      content = h('details', { class: 'tasks-prompt-fold', open: expanded, ontoggle: event => ctx.openFolds.set(foldKey, event.currentTarget.open) },
        h('summary', '', icon('info', 'xs'), h('span', 'tasks-prompt-lbl', 'Task prompt'), icon('chev', 'xs cv')),
        h('div', 'tasks-user-text', text));
    } else {
      content = h('div', 'tasks-message' + (block.source?.kind === 'agent' ? ' agent' : ' you'),
        h('div', 'tasks-who', sender), h('div', 'tasks-user-text', text));
    }
  } else if (block.type === 'tool') {
    const toolKey = 'tool:' + key, expanded = ctx.openFolds.has(toolKey) ? ctx.openFolds.get(toolKey) : block.state === 'failed';
    const output = MC.toolOutput(block), preview = MC.boundedPreview(output, { maxLines: 40, maxChars: 8192, tail: true });
    const input = block.input || '', inputPreview = MC.boundedPreview(input, { maxLines: 40, maxChars: 8192 });
    const state = block.state || '';
    const stateClass = state === 'failed' ? 'er' : state === 'running' || state === 'pending' ? 'run' : state === 'completed' ? 'ok' : '';
    content = h('details', { class: 'tasks-tool ' + stateClass, open: expanded, ontoggle: event => ctx.openFolds.set(toolKey, event.currentTarget.open) },
      h('summary', '',
        h('span', 'tasks-tool-ic ' + stateClass, state === 'failed' ? icon('alert', 'xs') : state === 'completed' ? icon('check', 'xs') : icon('tool', 'xs')),
        h('span', 'tasks-tool-name', block.name || 'Tool'),
        block.detail && h('span', 'tasks-tool-detail', block.detail),
        state && h('span', 'tasks-tool-state ' + stateClass, state),
        icon('chev', 'xs cv')),
      h('div', 'tasks-tool-body',
        input && h('pre', 'tasks-pre', inputPreview.text), inputPreview.truncated && h('div', 'tasks-note', 'Arguments preview truncated'),
        inputPreview.truncated && h('button', { class: 'btn sm', onclick: () => copyText(input) }, 'Copy arguments'),
        output && h('pre', 'tasks-pre', preview.text),
        preview.truncated && h('div', 'tasks-note', 'Output preview truncated'),
        block.truncated && h('div', 'tasks-note', 'Observed output is incomplete'),
        output && h('div', 'tasks-tool-actions', h('button', { class: 'btn sm', onclick: () => copyText(output) }, icon('copy', 'xs'), 'Copy output'))));
  } else if (block.type === 'turn_end') {
    const fault = block.failure?.message || block.reason;
    const ok = block.outcome !== 'failed' && block.outcome !== 'cancelled';
    content = h('div', { class: 'tasks-end' + (block.outcome === 'failed' ? ' failed' : '') },
      icon(ok ? 'check' : 'warn', 'xs'), h('span', '', block.outcome || 'Turn ended'), fault && faultNode(ctx, 'turn:' + key, errorText(fault)));
  } else if (block.type === 'compaction') {
    content = h('div', 'tasks-note', 'Context compacted', block.summary && h('pre', 'tasks-pre', block.summary));
  }
  if (!content && !notes) return null;
  return h('div', { class: 'tasks-record', 'data-block-key': key }, notes, content);
}

function assistantRecord(ctx, key) {
  const notes = h('div', { class: 'tasks-note', role: 'note' }), thinkingKey = 'thinking:' + key;
  const reasoning = h('pre', 'tasks-pre');
  const expanded = ctx.openFolds.has(thinkingKey) ? ctx.openFolds.get(thinkingKey) : prefs.thinking;
  const thinking = h('details', { class: 'tasks-think', open: expanded, ontoggle: event => ctx.openFolds.set(thinkingKey, event.currentTarget.open) },
    h('summary', '', icon('sparkle', 'xs'), h('span', '', 'Thinking'), icon('chev', 'xs cv')), reasoning);
  const markdown = h('div', 'md'), partial = h('div', 'tasks-note', 'Partial response');
  const node = h('div', { class: 'tasks-record', 'data-block-key': key }, notes,
    h('div', 'tasks-assistant', thinking, markdown, partial));
  return { key, node, notes, thinking, reasoning, markdown, partial, text: null, thought: null, labels: null };
}

function updateAssistant(ctx, record, block, hideThinking) {
  const labels = MC.projectionLabels(block).join('\n'), thought = hideThinking ? '' : block.reasoning || '', text = MC.meaningfulText(block.text) ? block.text : '';
  if (record.labels !== labels) { record.labels = labels; fill(record.notes, labels && faultNode(ctx, 'projection:' + record.key, labels, 'tasks-note')); }
  record.notes.hidden = !labels;
  record.thinking.hidden = !thought;
  if (record.thought !== thought) { record.thought = thought; record.reasoning.textContent = thought; }
  if (record.text !== text) { record.text = text; markdownInto(record.markdown, text); }
  record.markdown.hidden = !text;
  record.partial.hidden = !block.partial;
}

function cachedBlock(ctx, block, index, hideThinking, row) {
  const key = blockIdentity(block, index);
  let cached = ctx.records.get(key);
  if (!cached || cached.type !== block.type) {
    if (block.type === 'assistant') cached = { ...assistantRecord(ctx, key), type: block.type };
    else cached = { node: previewBlock(ctx, block, index, row), type: block.type };
    ctx.records.set(key, cached);
  } else if (block.type !== 'assistant' && cached.block !== block) {
    cached.node = previewBlock(ctx, block, index, row);
  }
  if (block.type === 'assistant' && (cached.block !== block || cached.hideThinking !== hideThinking || cached.text !== (block.text || '') || cached.thought !== (hideThinking ? '' : block.reasoning || ''))) {
    updateAssistant(ctx, cached, block, hideThinking);
  }
  cached.block = block; cached.hideThinking = hideThinking;
  return [key, cached.node];
}

// Retain stable record and work-fold nodes. Appending a token should update only
// its Markdown container, not detach unrelated child content or the composer.
function reconcileChildren(host, nodes) {
  for (let index = 0; index < nodes.length; index++) {
    const current = host.childNodes[index] || null;
    if (current !== nodes[index]) host.insertBefore(nodes[index], current);
  }
  while (host.childNodes.length > nodes.length) host.lastChild.remove();
}

function runNode(ctx, fold) {
  const key = 'run:' + fold.key, expanded = !!ctx.openFolds.get(key);
  let node = ctx.runs.get(key);
  if (!node) {
    node = h('button', { class: 'tasks-run', onclick: () => {
      ctx.openFolds.set(key, !ctx.openFolds.get(key)); ctx.viewVersion++; paintPreview(ctx);
    } });
    ctx.runs.set(key, node);
  }
  const summary = MC.foldText(fold);
  const meta = [fold.tools ? MC.plural(fold.tools, 'tool') : '', fold.failed ? fold.failed + ' failed' : '', !expanded && fold.latest?.text || ''].filter(Boolean).join(' · ');
  const signature = JSON.stringify([summary, meta, !!fold.latest?.run, expanded]);
  if (node._signature !== signature) {
    fill(node,
      fold.latest?.run ? h('span', 'tasks-run-ic run', spin('sm')) : h('span', 'tasks-run-ic', icon('layers', 'xs')),
      h('span', 'tasks-run-vb', summary),
      meta && h('span', 'tasks-run-tg', meta),
      icon('chev', 'xs cv'));
    node._signature = signature;
  }
  if (node.getAttribute('aria-expanded') !== String(expanded)) node.setAttribute('aria-expanded', String(expanded));
  return [key, node];
}

// A folded body must not hide native partial/recovery notices. This lightweight
// record mounts no answer Markdown and still keeps a bounded, copyable reason.
function projectionNote(ctx, block, index) {
  const text = MC.projectionLabels(block).join('\n');
  if (!text) return null;
  const key = 'projection:' + blockIdentity(block, index);
  let cached = ctx.records.get(key);
  if (!cached || cached.text !== text) {
    cached = { text, node: h('div', { class: 'tasks-record tasks-projection', 'data-block-key': key }, faultNode(ctx, key, text, 'tasks-note')) };
    ctx.records.set(key, cached);
  }
  return [key, cached.node];
}

function anchorIn(reading) {
  const top = reading.getBoundingClientRect().top;
  const element = [...reading.querySelectorAll('[data-block-key]')].find(node => node.getBoundingClientRect().bottom > top);
  return element && { key: element.dataset.blockKey, offset: element.getBoundingClientRect().top - top };
}

function parentDeliveredResult(row) {
  if (!row?.association || !row.target) return null;
  const taskId = row.association.task_message_id, childId = row.target.session_id, agentId = row.target.agent_id;
  for (let i = S.blocks.length - 1; i >= 0; i--) {
    const b = S.blocks[i];
    if (b.type !== 'user' || b.source?.kind !== 'agent' || !b.text) continue;
    const byDelegation = (b.delegations || []).some(d => d.task_message_id === taskId && d.child?.session_id === childId && d.child?.agent_id === agentId);
    const bySource = b.source?.source?.session_id === childId && b.source?.source?.agent_id === agentId;
    if (byDelegation || bySource) return b.text;
  }
  return null;
}

function formatDeliveredText(raw) {
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed?.results)) {
      const parts = parsed.results.flatMap(r => Array.isArray(r?.output) ? r.output : typeof r?.output === 'string' ? [r.output] : []).filter(s => typeof s === 'string' && s.trim());
      if (parts.length) return { markdown: true, text: parts.join('\n\n') };
    }
    const text = parsed?.result?.text || parsed?.result?.summary || parsed?.text || parsed?.output;
    if (typeof text === 'string' && text.trim()) return { markdown: true, text };
  } catch {}
  return { markdown: false, text: raw };
}

function paintPreview(ctx) {
  const row = selectedRow(ctx), view = ctx.view;
  if (!row || !view) { fill(ctx.reading, h('p', 'hint', 'Select a task to inspect its child Session.')); return; }
  const blocks = view.blocks || [], end = Math.min(ctx.end ?? blocks.length, blocks.length), from = Math.max(0, end - PAGE);
  const wasBottom = ctx.reading.scrollHeight - ctx.reading.scrollTop - ctx.reading.clientHeight < 40;
  const anchor = !wasBottom && anchorIn(ctx.reading);
  const folds = MC.foldTurns(blocks, from, end, view.state?.active_turn_id);
  const byFirst = new Map(folds.map(fold => [fold.at, fold])), byMember = new Map(), byTail = new Map();
  for (const fold of folds) for (const index of fold.hidden) byMember.set(index, fold);
  for (const fold of folds) if (fold.tail != null) byTail.set(fold.tail, fold);
  const nodes = [], usedRecords = new Set(), usedRuns = new Set();
  for (let index = from; index < end; index++) {
    const fold = byFirst.get(index);
    if (fold) {
      const [key, node] = runNode(ctx, fold); usedRuns.add(key); nodes.push(node);
    }
    const member = byMember.get(index);
    if (member && !ctx.openFolds.get('run:' + member.key)) {
      const notice = projectionNote(ctx, blocks[index], index);
      if (notice) { usedRecords.add(notice[0]); nodes.push(notice[1]); }
      continue;
    }
    const tail = byTail.get(index);
    const [key, node] = cachedBlock(ctx, blocks[index], index, !!tail && !ctx.openFolds.get('run:' + tail.key), row);
    usedRecords.add(key);
    if (node) nodes.push(node);
  }
  if (!nodes.length && !view.loading) {
    const delivered = view.error ? parentDeliveredResult(row) : null;
    if (delivered) {
      const formatted = formatDeliveredText(delivered);
      const body = formatted.markdown ? h('div', 'md') : h('pre', 'tasks-pre', formatted.text);
      if (formatted.markdown) markdownInto(body, formatted.text);
      nodes.push(h('div', 'tasks-delivered',
        h('div', 'tasks-delivered-head',
          icon('check', 'xs'),
          h('span', '', 'Child Session closed · Result delivered to parent conversation'),
          h('button', { class: 'btn sm', onclick: () => copyText(formatted.text) }, icon('copy', 'xs'), 'Copy result')),
        h('div', 'tasks-delivered-body', body)));
    } else {
      nodes.push(h('p', 'hint', view.error ? 'No child content is currently available.' : 'No messages in this child Session.'));
    }
  }
  for (const key of ctx.records.keys()) if (!usedRecords.has(key)) ctx.records.delete(key);
  for (const key of ctx.runs.keys()) if (!usedRuns.has(key)) ctx.runs.delete(key);
  reconcileChildren(ctx.reading, nodes);
  if (anchor) {
    const node = [...ctx.reading.querySelectorAll('[data-block-key]')].find(candidate => candidate.dataset.blockKey === anchor.key);
    if (node) ctx.reading.scrollTop += node.getBoundingClientRect().top - ctx.reading.getBoundingClientRect().top - anchor.offset;
  } else if (wasBottom) ctx.reading.scrollTop = ctx.reading.scrollHeight;
  ctx.paintedView = ctx.viewVersion;
}

function paintFilters(ctx) {
  if (!ctx.filters) return;
  const counts = {};
  for (const row of ctx.rows) counts[row.status] = (counts[row.status] || 0) + 1;
  const tabs = FILTER_TABS.filter(([status]) => status === 'all' || counts[status] > 0 || ctx.statusFilter === status);
  ctx.filters.hidden = ctx.rows.length < 2;
  const sig = JSON.stringify([ctx.statusFilter, tabs.map(([status]) => [status, status === 'all' ? ctx.rows.length : counts[status] || 0])]);
  if (ctx.filterSig === sig) return;
  ctx.filterSig = sig;
  fill(ctx.filters, tabs.map(([status, label]) => {
    const n = status === 'all' ? ctx.rows.length : counts[status] || 0;
    return h('button', {
      class: 'tasks-chip ' + status + (ctx.statusFilter === status ? ' on' : ''),
      'aria-pressed': String(ctx.statusFilter === status),
      onclick: () => { ctx.statusFilter = status; paintList(ctx); },
    }, status !== 'all' && h('i', 'tasks-dot ' + status), h('span', '', label), h('b', '', String(n)));
  }));
}

function paintList(ctx) {
  paintFilters(ctx);
  const rows = orderedRows(ctx.rows, ctx.filter, ctx.statusFilter), selected = ctx.selected;
  ctx.historyHint.hidden = !S.blocks.some(block => block.type === 'earlier');
  const focused = ctx.list.contains(document.activeElement) ? document.activeElement?.dataset?.taskKey : null;
  const scroll = ctx.listBody.scrollTop;
  fill(ctx.list, rows.length ? rows.map(row => h('button', {
    class: 'tasks-row' + (row.key === selected ? ' selected' : ''), 'data-task-key': row.key, 'data-status': row.status,
    'aria-pressed': String(row.key === selected), onclick: () => selectTask(ctx, row.key, true),
  },
  h('span', { class: 'tasks-dot ' + row.status, 'aria-hidden': 'true' }),
  h('span', 'tasks-row-text',
    h('strong', '', row.title || 'Delegated task'),
    h('span', 'tasks-row-meta',
      h('span', 'tasks-pill ' + row.status, labelOf(row)),
      h('small', '', [row.dispatchedBy ? 'from ' + row.dispatchedBy : '', '#' + row.target.session_id?.slice(0, 8)].filter(Boolean).join(' · ')))),
  icon('chev', 'xs tasks-row-chev')))
    : h('p', 'tasks-empty', ctx.filter.trim() || ctx.statusFilter !== 'all' ? 'No matching tasks.' : 'No tasks in the loaded conversation.'));
  ctx.listBody.scrollTop = scroll;
  if (focused) [...ctx.list.querySelectorAll('[data-task-key]')].find(node => node.dataset.taskKey === focused)?.focus({ preventScroll: true });
}

// Retained messages belong to the tab, not the selected parent or the current
// Host. Inspecting or discarding one never sends it to the current connection.
function paintRetained(ctx) {
  const retained = retainedTasks(), host = S.state?.host;
  const signature = JSON.stringify([host?.host_id, host?.host_incarnation, ...retained.map(operation => operation.id)]);
  if (ctx.retainedSignature === signature) return;
  ctx.retainedSignature = signature; ctx.retained.hidden = !retained.length;
  const valid = operation => active(ctx) && S.intents.get(operation.id) === operation && operation.st === 'unconfirmed' && operation.spec?.taskMessage;
  fill(ctx.retained, retained.length && h('h3', 'tasks-retained-title', 'Unconfirmed task messages (' + retained.length + ')'),
    retained.map(operation => {
      const address = { ...(operation.endpoint ? { endpoint: operation.endpoint } : {}), ...operation.target };
      const text = operation.text || '', preview = MC.boundedPreview(text, { maxLines: 3, maxChars: 2048 });
      const sameHost = !!host && operation.target?.host_id === host.host_id && operation.target?.host_incarnation === host.host_incarnation;
      return h('div', 'tasks-retained-item',
        h('div', 'tasks-retained-status', sameHost ? 'May have arrived · original target' : 'May have arrived · different Host or incarnation; resend unavailable'),
        h('pre', 'tasks-retained-address', JSON.stringify(address, null, 2)),
        h('pre', 'tasks-retained-text', preview.text), preview.truncated && h('div', 'tasks-note', 'Message preview truncated; copy retains the full text.'),
        h('div', 'tasks-retained-actions',
          h('button', { class: 'btn sm', onclick: () => { if (valid(operation)) copyText(text); } }, 'Copy message'),
          h('button', { class: 'btn sm', onclick: () => { if (valid(operation)) copyText(JSON.stringify(address, null, 2)); } }, 'Copy target'),
          h('button', { class: 'btn sm', onclick: () => { if (valid(operation)) { discard(operation.id); renderTasks(); } } }, 'Discard retained message')));
    }));
}

function paintMeta(ctx) {
  const row = selectedRow(ctx), view = ctx.view || {}, blocks = view.blocks || [], length = blocks.length, end = Math.min(ctx.end ?? length, length);
  ctx.detail.hidden = !row;
  ctx.placeholder.hidden = !!row;
  if (!row) return;
  const titleText = row.title || 'Delegated task';
  ctx.heading.textContent = titleText;
  ctx.heading.title = titleText;
  const subParts = [labelOf(row), row.agentName || row.target.agent_id, '#' + row.target.session_id.slice(0, 8)].filter(Boolean);
  if (row.dispatchedBy && !row.isDirect && row.dispatchedByTaskKey) {
    fill(ctx.subheading, subParts.join(' · ') + ' · ',
      h('button', { class: 'tasks-from-link', title: 'Inspect dispatcher task', onclick: () => selectTask(ctx, row.dispatchedByTaskKey, true) }, 'from ' + row.dispatchedBy));
  } else {
    ctx.subheading.textContent = [...subParts, row.dispatchedBy ? 'from ' + row.dispatchedBy : ''].filter(Boolean).join(' · ');
  }
  ctx.subheading.setAttribute('data-status', row.status);
  const noteParts = [];
  if (row.isCurrent === false && row.childPresent !== false) noteParts.push('Full child Session; its current activity may belong to another task.');
  if (view.preserved) noteParts.push('Previously observed content is retained; it is not a fresh canonical history.');
  ctx.sessionNote.textContent = noteParts.join(' ');
  ctx.sessionNote.hidden = !noteParts.length;
  const issues = [['action', ctx.actionError], ['observation', view.error], ['task', row.fault]].filter(([, error]) => error);
  fill(ctx.errors, issues.map(([key, error]) => faultNode(ctx, 'issue:' + key, errorText(error))));
  ctx.loading.hidden = !view.loading;
  ctx.earlier.hidden = !(end > PAGE || view.hasEarlier);
  ctx.earlier.disabled = !!ctx.pageRequest || !!view.loading;
  ctx.newer.hidden = end >= length;
  ctx.refresh.disabled = !ctx.viewer || !online();
  ctx.origin.disabled = row.isDirect === false || !row.association?.origin || typeof actions.gotoTaskOrigin !== 'function';
  ctx.open.disabled = !online() || (row.childPresent === false && !!view.error);
  ctx.approval.hidden = !view.interaction;
  ctx.approvalText.textContent = row.isCurrent === false ? 'This child Session needs input; it may belong to another task.' : 'This child Session needs input.';
  const result = scopedResult(row, blocks);
  ctx.copy.disabled = !result;
  const draft = draftFor(row.target);
  if (ctx.composer.value !== draft.text) { ctx.composer.value = draft.text; growComposer(ctx.composer); }
  const pending = matchingIntents(row.target).filter(operation => operation.st === 'unconfirmed');
  fill(ctx.warning, draft.warning && h('div', { class: 'tasks-warning', role: 'alert' }, 'This draft may already have arrived. Sending again can create a duplicate.'),
    draft.error && faultNode(ctx, 'draft', errorText(draft.error)),
    pending.map(operation => h('div', 'tasks-uncertain', h('span', '', 'Unconfirmed message · may have arrived'),
      h('pre', 'tasks-pre', operation.text || ''),
      h('button', { class: 'btn sm', disabled: !operating(), onclick: () => {
        if (!selectedValid(ctx, row) || !sameTarget(operation.target, row.target) || S.intents.get(operation.id) !== operation || operation.st !== 'unconfirmed' || !operating()) return;
        resend(operation.id);
        if (!S.intents.has(operation.id)) draft.pending = { version: operation.spec.taskDraftVersion };
        renderTasks();
      } }, 'Send again'),
      h('button', { class: 'btn sm', onclick: () => { discard(operation.id); paint(ctx); } }, 'Discard retained message'))),
    draft.warning && h('button', { class: 'btn sm', onclick: () => {
      if (!confirm('Discard this local draft? Any retained unconfirmed message may already have arrived.')) return;
      draft.text = ''; draft.version++; draft.warning = false; draft.error = ''; paintMeta(ctx);
    } }, 'Discard draft'));
  ctx.composer.placeholder = !operating() && online() ? 'Read-only · draft locally' : 'Message child…';
  const busy = !!view.status?.busy;
  ctx.send.textContent = busy ? 'Steer' : 'Send';
  ctx.send.disabled = !canSend(ctx, row);
  ctx.follow.hidden = !busy;
  ctx.follow.disabled = !canSend(ctx, row);
  ctx.composer.disabled = false;
}

function paint(ctx) {
  if (!active(ctx)) return;
  paintList(ctx); paintRetained(ctx); paintMeta(ctx);
  if (ctx.paintedView !== ctx.viewVersion) paintPreview(ctx);
}

function buildPanel(ctx) {
  ctx.filters = h('div', { class: 'tasks-filters', role: 'group', 'aria-label': 'Filter by status' });
  ctx.filterInput = h('input', { class: 'tf tasks-search', type: 'search', placeholder: 'Search tasks…', 'aria-label': 'Search tasks', autocomplete: 'off', 'data-focus': true,
    oninput: event => { ctx.filter = event.currentTarget.value; paintList(ctx); } });
  ctx.list = h('div', { class: 'tasks-list', role: 'group', 'aria-label': 'Tasks' });
  ctx.retained = h('section', { class: 'tasks-retained', 'aria-label': 'Unconfirmed task messages' });
  ctx.listBody = h('div', 'tasks-list-body', ctx.list, ctx.retained);
  ctx.historyHint = h('p', { class: 'tasks-note', role: 'note' }, 'Only loaded parent history is included. Load earlier history in the parent to see more tasks.');
  ctx.heading = h('h3', 'tasks-title');
  ctx.subheading = h('div', 'tasks-subtitle');
  ctx.sessionNote = h('p', 'tasks-note');
  ctx.errors = h('div', 'tasks-errors');
  ctx.loading = h('div', { class: 'tasks-loading', role: 'status' }, spin('sm'), h('span', '', 'Loading child Session…'));
  ctx.reading = h('div', { class: 'tasks-reading', tabindex: '0', 'aria-label': 'Child Session conversation' });
  ctx.earlier = h('button', { class: 'tasks-act', title: 'Load earlier messages', onclick: () => showEarlier(ctx) }, icon('history', 'xs'), h('span', 'tasks-act-lbl', 'Earlier'));
  ctx.newer = h('button', { class: 'tasks-act', title: 'Show newer messages', onclick: () => showNewer(ctx) }, icon('down', 'xs'), h('span', 'tasks-act-lbl', 'Newer'));
  ctx.refresh = h('button', { class: 'tasks-act', title: 'Refresh', onclick: () => invokeViewer(ctx, 'refresh') }, icon('retry', 'xs'), h('span', 'tasks-act-lbl', 'Refresh'));
  ctx.origin = h('button', { class: 'tasks-act', title: 'Go to dispatch', onclick: () => {
    const row = selectedRow(ctx);
    if (!row || !selectedValid(ctx, row) || typeof actions.gotoTaskOrigin !== 'function') return;
    const association = structuredClone(row.association); ctx.modal.close(); actions.gotoTaskOrigin(association);
  } }, icon('at', 'xs'), h('span', 'tasks-act-lbl', 'Go to dispatch'));
  const openChild = () => {
    const row = selectedRow(ctx);
    if (!row || !selectedValid(ctx, row) || !online()) return;
    const target = { ...row.target }; ctx.modal.close();
    intent({ ...MC.intents.openSession(target.session_id), target });
  };
  ctx.open = h('button', { class: 'tasks-act primary', title: 'Open child Session', onclick: openChild }, icon('open', 'xs'), h('span', 'tasks-act-lbl', 'Open child Session'));
  ctx.copy = h('button', { class: 'tasks-act', title: 'Copy task result', onclick: () => {
    const row = selectedRow(ctx), text = row && scopedResult(row, ctx.view?.blocks);
    if (row && selectedValid(ctx, row) && text) copyText(text);
  } }, icon('copy', 'xs'), h('span', 'tasks-act-lbl', 'Copy task result'));
  ctx.approvalText = h('span');
  ctx.approval = h('div', { class: 'tasks-approval', role: 'status' }, icon('hand', 'sm'), ctx.approvalText,
    h('button', { class: 'btn sm', onclick: openChild }, 'Review in child Session'));
  ctx.warning = h('div', 'tasks-warnings');
  ctx.composer = h('textarea', { class: 'tasks-composer', rows: 1, 'aria-label': 'Message child Session',
    oninput: event => {
      const row = selectedRow(ctx);
      if (!row || !selectedValid(ctx, row)) return;
      const draft = draftFor(row.target); draft.text = event.currentTarget.value; draft.version++; draft.error = '';
      growComposer(event.currentTarget);
      paintMeta(ctx);
    },
    onkeydown: event => {
      if (event.isComposing || event.keyCode === 229) return;
      const row = selectedRow(ctx);
      if (!row) return;
      const action = MC.composerKey({ key: event.key, shift: event.shiftKey, alt: event.altKey, mod: event.metaKey || event.ctrlKey },
        { busy: !!ctx.view?.status?.busy, text: draftFor(row.target).text, popup: false, enter: prefs.enter });
      if (action) { event.preventDefault(); submitTask(ctx, action === 'queue' ? 'queue' : 'submit'); }
    },
  });
  ctx.send = h('button', { class: 'btn primary sm tasks-send-btn', onclick: () => submitTask(ctx, 'submit') }, 'Send');
  ctx.follow = h('button', { class: 'btn sm tasks-follow-btn', onclick: () => submitTask(ctx, 'queue') }, 'Follow-up');
  ctx.placeholder = h('div', 'tasks-placeholder', icon('layers', 'lg'), h('span', '', 'Select a task to inspect its child Session.'));
  const backBtn = h('button', { class: 'ib s tasks-back', title: 'Back to tasks', onclick: () => { ctx.detailOpen = false; ctx.root.dataset.view = 'list'; ctx.filterInput.focus({ preventScroll: true }); } },
    icon('chev', 'sm flip'), h('span', 'sr', 'Back to tasks'));
  ctx.detail = h('section', { class: 'tasks-detail', 'aria-label': 'Selected task' },
    h('div', 'tasks-detail-top',
      backBtn,
      h('div', 'tasks-detail-head', ctx.heading, ctx.subheading),
      h('div', 'tasks-tools', ctx.earlier, ctx.newer, ctx.refresh, ctx.origin, ctx.copy, ctx.open)),
    ctx.sessionNote, ctx.errors, ctx.loading, ctx.approval,
    ctx.reading,
    h('div', 'tasks-compose', ctx.warning,
      h('div', 'tasks-compose-box', ctx.composer, h('div', 'tasks-send', ctx.follow, ctx.send))));
  ctx.root = h('div', { class: 'tasks-workspace', 'data-view': 'list', onkeydown: event => {
    if (event.target === ctx.composer || event.target === ctx.filterInput) return;
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
    const rows = orderedRows(ctx.rows, ctx.filter, ctx.statusFilter);
    if (!rows.length) return;
    event.preventDefault();
    const currentIndex = rows.findIndex(r => r.key === ctx.selected);
    const nextIndex = currentIndex < 0 ? 0 : (currentIndex + (event.key === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length;
    selectTask(ctx, rows[nextIndex].key, false);
  } },
    h('section', { class: 'tasks-list-pane', 'aria-label': 'Task list' },
      h('div', 'tasks-list-head', ctx.filterInput, ctx.filters),
      ctx.historyHint, ctx.listBody),
    ctx.placeholder, ctx.detail);
  return ctx.root;
}

export function isTasksOpen() { return !!panel && !panel.closed; }
export function toggleTasks() { if (isTasksOpen()) panel.modal.close(); else openTasks(); }

export function openTasks(association) {
  const parent = parentTarget(), host = S.state?.host;
  if ((!parent || !host) && !retainedTasks().length) return;
  if (panel) panel.modal.close(true);
  const requested = association && host && taskKey(association, host);
  const ctx = { parent, rows: parent && host ? taskRows(S.state, S.blocks, parent) : [], selected: null, filter: '', statusFilter: 'all', filterSig: '', viewer: null, view: null,
    generation: 0, viewVersion: 0, paintedView: -1, end: null, pageRequest: null, actionError: '', openFolds: new Map(), records: new Map(), runs: new Map(), fullFaults: new Map(), closed: false, raf: 0, detailOpen: false, hadSelection: false, requested };
  panel = ctx;
  const content = buildPanel(ctx);
  ctx.modal = sheet({ key: 'tasks', cls: 'full tasks-sheet', title: 'Async Tasks', body: () => content, onClose: () => closePanel(ctx) });
  const first = requested ? ctx.rows.find(row => row.key === requested) : orderedRows(ctx.rows, '')[0];
  if (first) selectTask(ctx, first.key, !!requested);
  else {
    if (requested) ctx.placeholder.textContent = 'The requested task is not in the loaded conversation.';
    paint(ctx);
  }
}

export function renderTasks() {
  const parent = parentTarget(), rows = parent && S.state?.host ? taskRows(S.state, S.blocks, parent) : [], retained = retainedTasks().length;
  const needsInput = rows.filter(r => r.status === 'needs_input').length;
  const running = rows.filter(r => r.status === 'running').length;
  const failed = rows.filter(r => r.status === 'failed').length;
  const tone = needsInput || retained ? 'warn' : running ? 'live' : failed ? 'err' : 'done';
  const summaryText = 'Tasks' + (retained ? ' · ' + retained + ' unconfirmed' : '') + (rows.length ? ' · ' + taskSummary(rows) : '');
  if (!entry) {
    const strip = $('strip');
    if (strip) {
      entry = h('div', { class: 'tasks-entry', hidden: true }, h('button', { class: 'tasks-entry-button', onclick: () => openTasks() },
        h('span', 'tasks-entry-dot'),
        icon('layers', 'xs'),
        h('span', 'tasks-entry-text'),
        h('span', { class: 'tasks-entry-kbd', 'data-kbd': '⌘B', 'aria-hidden': 'true' }),
        icon('chev', 'xs tasks-entry-chev')));
      strip.after(entry);
    }
  }
  if (entry) {
    entry.hidden = !rows.length && !retained;
    entry.setAttribute('data-unconfirmed', String(!!retained));
    entry.setAttribute('data-tone', tone);
    const text = entry.querySelector('.tasks-entry-text');
    if (text) text.textContent = summaryText;
  }
  const ctx = panel;
  if (!ctx) return;
  if (!sameTarget(parent, ctx.parent)) { ctx.modal.close(true); return; }
  ctx.rows = rows;
  if (ctx.selected && !selectedRow(ctx)) {
    clearViewer(ctx); ctx.selected = null; ctx.view = null; ctx.viewVersion++;
    ctx.detailOpen = false; ctx.root.dataset.view = 'list';
    ctx.placeholder.textContent = 'The selected task is no longer in the loaded conversation.';
  }
  const candidate = ctx.requested ? rows.find(row => row.key === ctx.requested) : orderedRows(rows, ctx.filter, ctx.statusFilter)[0] || orderedRows(rows, '')[0];
  if (!ctx.selected && !ctx.hadSelection && candidate) selectTask(ctx, candidate.key, !!ctx.requested);
  else paint(ctx);
}

export function resetTasks(keepCurrent = false) {
  for (const draft of drafts.values()) if (draft.pending) { draft.pending = null; draft.warning = true; }
  if (keepCurrent && panel && sameTarget(parentTarget(), panel.parent)) return;
  if (panel) panel.modal.close(true);
  if (entry) entry.hidden = true;
}
