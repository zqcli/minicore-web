import { newId } from './host.js';

// ---- markdown ----
// Markdown as plain token trees, never HTML; the UI builds DOM nodes from them.
const SAFE_URL = /^https?:\/\//i;
function inline(s) {
  const out = [], special = /[\\`*_~[h]/g;
  let buf = '', i = 0, m;
  const flush = () => { if (buf) out.push({ t: 'text', s: buf }); buf = ''; };
  while (i < s.length) {
    special.lastIndex = i;
    const end = special.exec(s)?.index ?? s.length;
    buf += s.slice(i, end);
    if ((i = end) === s.length) break;
    const c = s[i];
    if (c === '\\' && /^[\\`*_{}[\]()#+\-.!|<>~]$/.test(s[i + 1] || '')) { buf += s[i + 1]; i += 2; }
    else if (c === '`') {
      let n = 1;
      while (s[i + n] === '`') n++;
      const e = s.indexOf('`'.repeat(n), i + n);
      if (e < 0) { buf += '`'.repeat(n); i += n; } else { flush(); out.push({ t: 'code', s: s.slice(i + n, e) }); i = e + n; }
    } else if (c === '*' || c === '_' || (c === '~' && s[i + 1] === '~')) {
      const dbl = s[i + 1] === c, w = dbl ? 2 : 1, e = s.indexOf(c.repeat(w), i + w);
      const open = s[i + w] && !/\s/.test(s[i + w]) && (c !== '_' || !/\w/.test(s[i - 1] || ''));
      if (open && e > i + w && !/\s/.test(s[e - 1]) && (c !== '_' || !/\w/.test(s[e + w] || ''))) {
        flush(); out.push({ t: c === '~' ? 's' : dbl ? 'b' : 'i', c: inline(s.slice(i + w, e)) }); i = e + w;
      } else { buf += c; i++; }
    } else if (c === '[' && (m = /^\[([^\]]*)\]\(\s*([^)\s]+)(?:\s+"[^"]*")?\s*\)/.exec(s.slice(i)))) {
      flush();
      out.push(SAFE_URL.test(m[2]) ? { t: 'a', href: m[2], c: inline(m[1]) } : { t: 'text', s: m[1] });
      i += m[0].length;
    } else if (c === 'h' && !/\w/.test(s[i - 1] || '') && (m = /^https?:\/\/[^\s<>]+/i.exec(s.slice(i)))) {
      const u = m[0].replace(/[.,;:!?)\]'"]+$/, '');
      flush(); out.push({ t: 'a', href: u, c: [{ t: 'text', s: u }] }); i += u.length;
    } else { buf += c; i++; }
  }
  flush();
  return out;
}
const cells = l => l.trim().replace(/^\|/, '').replace(/\|$/, '').replace(/\\\|/g, '\0').split('|').map(x => x.trim().replace(/\0/g, '|'));
const TSEP = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;
function nest(items, k, ind) {
  const list = { t: 'list', ord: items[k].ord != null, start: items[k].ord || 1, items: [] };
  while (k < items.length && items[k].ind >= ind) {
    const it = items[k];
    if (it.ind > ind && list.items.length) { const r = nest(items, k, it.ind); list.items[list.items.length - 1].sub.push(r.list); k = r.k; }
    else if ((it.ord != null) !== list.ord) break;
    else { list.items.push({ c: inline(it.text), sub: [] }); k++; }
  }
  return { list, k };
}
function parseLines(lines, cut) {
  const out = [], LI = /^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)/;
  let para = [], i = 0, m;
  const li = k => { const x = LI.exec(lines[k] || ''); return x && (k < lines.length - 1 || x[3].trim()) ? x : null; };
  const flush = () => { if (para.length) out.push({ t: 'p', c: inline(para.join('\n')) }); para = []; };
  while (i < lines.length) {
    const l = lines[i];
    if (cut && !para.length && i > 0 && i + 2 < lines.length) { cut[0] = i; cut[1] = out.length; }
    if ((m = /^ {0,3}(`{3,}|~{3,})\s*([^\s`]*)/.exec(l))) {
      flush();
      const fence = m[1], body = [];
      for (i++; i < lines.length; i++) {
        const t = lines[i].trim();
        if (t.startsWith(fence) && t === fence[0].repeat(t.length)) break;
        body.push(lines[i]);
      }
      out.push({ t: 'code', lang: m[2], text: body.join('\n') });
      i++;
    } else if ((m = /^ {0,3}(#{1,6})\s+(.*?)(?:\s+#+)?\s*$/.exec(l))) {
      flush(); out.push({ t: 'h', n: m[1].length, c: inline(m[2]) }); i++;
    } else if (/^ {0,3}([-*_])( *\1){2,} *$/.test(l)) {
      flush(); out.push({ t: 'hr' }); i++;
    } else if (/^ {0,3}>/.test(l)) {
      flush();
      const q = [];
      for (; i < lines.length && /^ {0,3}>/.test(lines[i]); i++) q.push(lines[i].replace(/^ {0,3}> ?/, ''));
      out.push({ t: 'quote', c: parseMd(q.join('\n')) });
    } else if (li(i)) {
      flush();
      const items = [];
      while (i < lines.length) {
        if ((m = li(i))) { items.push({ ind: m[1].replace(/\t/g, '    ').length, ord: /\d/.test(m[2]) ? parseInt(m[2], 10) : null, text: m[3] }); i++; }
        else if (items.length && /^\s+\S/.test(lines[i])) { items[items.length - 1].text += '\n' + lines[i].trim(); i++; }
        else if (!lines[i].trim() && li(i + 1)) i++;
        else break;
      }
      for (let k = 0; k < items.length;) { const r = nest(items, k, items[k].ind); out.push(r.list); k = r.k; }
    } else if (l.includes('|') && TSEP.test(lines[i + 1] || '') && (lines[i + 1] || '').includes('-')) {
      flush();
      const align = cells(lines[i + 1]).map(x => /^:-+:$/.test(x) ? 'center' : /-:$/.test(x) ? 'right' : '');
      const head = cells(l).map(inline), rows = [];
      for (i += 2; i < lines.length && lines[i].includes('|') && lines[i].trim(); i++) rows.push(cells(lines[i]).map(inline));
      out.push({ t: 'table', align, head, rows });
    } else {
      if (l.trim()) para.push(l); else flush();
      i++;
    }
  }
  flush();
  return out;
}
const norm = src => src.replace(/\r\n?/g, '\n');
const parseMd = src => parseLines(norm(src).split('\n'), null);
// Streaming Markdown: blocks before the last stable checkpoint are kept and only the tail is parsed again.
function mdInc(c, src) {
  src = norm(src);
  if (!c || !src.startsWith(c.src)) c = { src: '', at: 0, head: [] };
  const lines = src.slice(c.at).split('\n'), cut = [], tail = parseLines(lines, cut);
  const next = { src, at: c.at, head: c.head };
  if (cut.length) {
    let off = 0;
    for (let k = 0; k < cut[0]; k++) off += lines[k].length + 1;
    next.at += off;
    next.head = c.head.concat(tail.slice(0, cut[1]));
  }
  return { blocks: c.head.concat(tail), cache: next };
}


// ---- core ----

const WINDOW = 300;
const backoff = n => Math.min(15000, 1000 * 2 ** n);
const basename = p => (p || '').split(/[\\/]/).filter(Boolean).pop() || p || '';
const plural = (n, one, many) => n + ' ' + (n === 1 ? one : many || one + 's');
const cap = s => s ? s[0].toUpperCase() + s.slice(1) : s;
const titled = title => title || 'Untitled session';
// "gpt-6-…-preview": long names keep both ends.
const midTrunc = (s, n = 17) => s.length <= n ? s : s.slice(0, (n - 1) >> 1) + '…' + s.slice(-((n - 1) >> 1));

const mergeReturned = (cur, text) => cur ? cur + '\n' + text : text;
function deviceName(ua, touchPoints = 0) {
  const os = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) || (/Macintosh/.test(ua) && touchPoints > 1) ? 'iPad'
    : /Android/.test(ua) ? 'Android' : /Macintosh/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows'
    : /CrOS/.test(ua) ? 'Chromebook' : /Linux/.test(ua) ? 'Linux' : 'Device';
  const br = /EdgiOS|EdgA|Edg\//.test(ua) ? 'Edge' : /OPR\/|OPiOS/.test(ua) ? 'Opera' : /SamsungBrowser/.test(ua) ? 'Samsung Internet'
    : /FxiOS|Firefox/.test(ua) ? 'Firefox' : /CriOS|Chrome/.test(ua) ? 'Chrome' : /Safari/.test(ua) ? 'Safari' : 'Browser';
  return Array.from(os + ' ' + br).slice(0, 64).join('');
}

// Local user actions. These descriptors never cross the Host wire.
const intents = {
  submit: text => ({ kind: 'submit', text }), queue: text => ({ kind: 'queue', text }),
  cancel: (turn_id, operation_id) => ({ kind: 'cancel', turn_id, operation_id }),
  answer: (turn_id, interaction_id, choice, load_id) => ({ kind: 'answer', turn_id, interaction_id, choice, load_id }),
  resume: () => ({ kind: 'resume' }),
  compact: () => ({ kind: 'compact' }), unqueue: (input_id, edit) => ({ kind: 'unqueue', input_id, edit }),
  loadOlder: () => ({ kind: 'load_older' }), openSession: session_id => ({ kind: 'open_session', session_id }),
  newSession: (workspace, agent_id, bootstrap) => ({ kind: 'new_session', workspace, agent_id, bootstrap }),
  createAgent: bootstrap => ({ kind: 'create_agent', bootstrap }),
  selectAgent: agent_id => ({ kind: 'select_agent', agent_id }),
  updateAgent: (agent_id, changes) => ({ kind: 'update_agent', agent_id, changes }),
  updateSession: (session_id, changes) => ({ kind: 'update_session', session_id, changes }),
  setModel: model => ({ kind: 'set_model', model }), setReasoning: level => ({ kind: 'set_reasoning', level }),
  renameSession: (session_id, title) => ({ kind: 'rename_session', session_id, title }),
  deleteSession: session_id => ({ kind: 'delete_session', session_id }),
};
const queries = {
  context: () => ({ kind: 'context' }), changes: () => ({ kind: 'changes' }),
  diff: (path, source) => ({ kind: 'diff', path, source }),
  toolOutput: (tool_call_id, offset, source) => ({ kind: 'tool_output', tool_call_id, offset, source }),
  files: query => ({ kind: 'files', query }),
};
const installOffer = (standalone, prompt, device, dismissed) => standalone ? null : prompt ? 'prompt' : /^(iPhone|iPad) /.test(device) && !dismissed ? 'ios' : null;
const fs = {
  roots: () => ({ kind: 'roots' }),
  list: (path, hidden, cursor) => ({ kind: 'list', path, hidden: !!hidden, cursor }),
  mkdir: (parent, name) => ({ kind: 'mkdir', parent, name }),
};
const createStore = () => ({ state: null, blocks: [], intents: new Map(), sid: undefined, nid: 0, skew: 0, version: '', reply: { key: null, text: '' } });
const newDraftVersion = () => 'draft_' + newId();
const MAX_INTENTS = 64, MAX_INTENT_TEXT_BYTES = 16 * 1024 * 1024;
function captureTarget(s, spec) {
  const current = s.state?.session, session_id = spec.session_id ?? current?.id;
  const session = session_id === current?.id ? current : s.state?.sessions.find(x => x.id === session_id);
  return { host_id: s.state?.host?.host_id, host_incarnation: s.state?.host?.host_incarnation,
    agent_id: spec.agent_id ?? session?.agent_id ?? s.state?.draft?.agent_id,
    ...(session_id && { session_id }), ...(session_id === current?.id && current?.load_id && { load_id: current.load_id }) };
}
function intent(s, spec, own, draft, captured) {
  const textBytes = new TextEncoder().encode(spec.text || '').length;
  if (s.intents.size >= MAX_INTENTS || [...s.intents.values()].reduce((n, it) => n + it.textBytes, textBytes) > MAX_INTENT_TEXT_BYTES) return null;
  const id = newId(), target = captured || spec.target || captureTarget(s, spec);
  const operation = { id, spec: structuredClone(spec), own, draft, textBytes, target: { ...target }, kind: spec.kind,
    text: /^(submit|queue)$/.test(spec.kind) ? spec.text : undefined, st: 'pending', draftConfig: structuredClone(s.state?.draft) };
  s.intents.set(id, operation); return operation;
}
const pending = (s, kind) => [...s.intents.values()].find(it => it.st === 'pending' && (!kind || it.kind === kind));
const interactionKey = state => state?.session && state.interaction ? JSON.stringify([state.host.host_incarnation, state.session.agent_id, state.session.id, state.interaction.load_id, state.interaction.turn_id, state.interaction.id]) : null;
function syncReply(s) { const key = interactionKey(s.state); if (s.reply.key !== key) s.reply = { key, text: '' }; }
const answerPending = s => {
  const a = s.state?.interaction, session = s.state?.session;
  return a && session && [...s.intents.values()].find(it => it.st === 'pending' && it.kind === 'answer' && it.target.session_id === session.id && it.target.agent_id === session.agent_id && it.target.load_id === a.load_id && it.spec.turn_id === a.turn_id && it.spec.interaction_id === a.id);
};
const ANSWER_TEXT_BYTES = 8192;
const validAnswerText = text => text.length > 0 && new TextEncoder().encode(text).length <= ANSWER_TEXT_BYTES && !/[\u0000-\u001f\u007f-\u009f]/.test(text);
const textAnswer = s => s.state?.interaction?.kind === 'text' && s.reply.key === interactionKey(s.state) && validAnswerText(s.reply.text) && !answerPending(s)
  ? intents.answer(s.state.interaction.turn_id, s.state.interaction.id, { text: s.reply.text }) : null;
function disconnect(s) {
  for (const it of [...s.intents.values()]) if (it.st === 'pending') {
    if (it.text != null) it.st = 'unconfirmed'; else s.intents.delete(it.id);
  }
}
function sendAgain(s, id) {
  const old = s.intents.get(id);
  if (old?.st !== 'unconfirmed') return null;
  const next = intent(s, old.spec, old.own, old.draft, old.target);
  if (next) { next.draftConfig = structuredClone(old.draftConfig); s.intents.delete(id); }
  return next;
}
const discardUnconfirmed = (s, id) => s.intents.get(id)?.st === 'unconfirmed' && s.intents.delete(id);
const unconfirmed = s => [...s.intents.values()].filter(it => it.st === 'unconfirmed');
const unreachable = host => "Can't reach MiniCore at " + host;
const fsError = r => r.message || errorText(r.error);
const errorText = error => typeof error === 'string' ? error : error?.message || 'Request failed';

// ---- time ----
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const pad = n => String(n).padStart(2, '0');
// tz is Date#getTimezoneOffset() in minutes.
const localDay = (ms, tz) => Math.floor((ms - tz * 60000) / 86400000);
const clock = (ms, tz) => { const d = new Date(ms - tz * 60000); return pad(d.getUTCHours()) + ':' + pad(d.getUTCMinutes()); };
function relTime(ms, now, tz) {
  const m = Math.floor((now - ms) / 60000);
  if (m < 1) return 'now';
  if (m < 60) return m + 'm';
  if (m < 1440) return Math.floor(m / 60) + 'h';
  const days = localDay(now, tz) - localDay(ms, tz);
  if (days < 7) return days + 'd';
  const d = new Date(ms - tz * 60000), same = new Date(now - tz * 60000).getUTCFullYear() === d.getUTCFullYear();
  return MON[d.getUTCMonth()] + ' ' + d.getUTCDate() + (same ? '' : ', ' + d.getUTCFullYear());
}
// "14:02" today, "Yesterday 14:02", else "Oct 3, 14:02".
function stamp(ms, now, tz) {
  const days = localDay(now, tz) - localDay(ms, tz);
  if (days <= 0) return clock(ms, tz);
  if (days === 1) return 'Yesterday ' + clock(ms, tz);
  const d = new Date(ms - tz * 60000);
  return MON[d.getUTCMonth()] + ' ' + d.getUTCDate() + ', ' + clock(ms, tz);
}
const busyStatus = st => st === 'running' || st === 'approval' || st === 'compacting';
const PINNED_KEY = '*pinned', CATALOG_MAX = 50, RECENT_MS = 30 * 60000;
// The drawer: Needs you (longest waiting first), the reader's Pinned sessions (newest pin first), Running (oldest first), then
// one group per workspace, the one with the newest session first and each group's sessions newest first. `pins` lists the pinned
// ids, newest pin first. `frozen` is the order captured on open: rows keep their place (and group), and new sessions go to the
// top of their group. Runs on every state while the list shows, so each date parses once.
function sessionLayout(sessions, query, frozen, pins = []) {
  const pinAt = new Map(pins.map((id, k) => [id, k]));
  const rows = sessions.map((x, index) => ({ x, index, level: x.live && x.status === 'approval' ? 0 : pinAt.has(x.id) ? 1 : x.live && busyStatus(x.status) ? 2 : 3, at: Date.parse(x.updated_at) }));
  const wsRows = new Map();
  for (const r of rows.filter(r => r.level === 3).sort((a, b) => b.at - a.at || a.index - b.index)) {
    if (!wsRows.has(r.x.workspace)) wsRows.set(r.x.workspace, []);
    wsRows.get(r.x.workspace).push(r);
  }
  let rank = 0;
  for (const list of wsRows.values()) for (const r of list) r.rank = rank++;
  for (const r of rows) {
    const f = frozen && frozen.get(r.x.id);
    // A session that starts waiting on the user leaves its held place for the top of Needs you, which never folds, and stays there.
    if (f && r.level === 0 && f[0] !== 0) frozen.set(r.x.id, [0, r.order = r.index - 1e9]);
    else if (f) { r.level = f[0]; r.order = f[1]; } else r.order = frozen ? r.index - 1e9 : r.level === 1 ? pinAt.get(r.x.id) : r.level < 3 ? (r.x.started_ms == null ? Infinity : r.x.started_ms) : r.rank;
  }
  rows.sort((a, b) => a.level - b.level || a.order - b.order || a.index - b.index);
  const all = [], byWs = new Map(), levels = new Map();
  for (const r of rows) {
    levels.set(r.x.id, r.level);
    let g = r.level < 3 ? all.find(y => y.level === r.level) : byWs.get(r.x.workspace);
    if (!g) {
      g = r.level === 1 ? { label: LEVELS[1], level: 1, ws: PINNED_KEY, items: [] } : r.level < 3 ? { label: LEVELS[r.level], level: r.level, items: [] } : { label: basename(r.x.workspace), level: 3, ws: r.x.workspace, items: [] };
      all.push(g);
      if (r.level === 3) byWs.set(r.x.workspace, g);
    }
    g.items.push(r.x);
  }
  const order = new Map(all.flatMap(g => g.items).map((x, k) => [x.id, [levels.get(x.id), k]]));
  const q = (query || '').trim().toLowerCase();
  const groups = !q ? all : all.map(g => ({ ...g, items: g.items.filter(x => ((x.title || '') + '\n' + x.workspace).toLowerCase().includes(q)) })).filter(g => g.items.length);
  return { groups, order: frozen || order };
}
const LEVELS = ['Needs you', 'Pinned', 'Running'], GROUP_ROWS = 5;
// A session that is resident, idle and finished a turn within the last half hour; `now` is the host clock.
const recent = (x, now) => x.live && x.status === 'idle' && now - Date.parse(x.updated_at) < RECENT_MS;
const finishedText = rel => 'finished ' + (rel === 'now' ? 'just now' : rel + ' ago');
// The pins that are still in the catalog. A catalog at its cap may not list every session, so then nothing is dropped.
const prunePins = (pins, sessions) => {
  if (sessions.length >= CATALOG_MAX) return pins;
  const known = new Set(sessions.map(x => x.id)), kept = pins.filter(id => known.has(id));
  return kept.length === pins.length ? pins : kept;
};
// A workspace group shows its newest rows until opened with "Show N more"; a search shows every match.
const groupRows = (items, open) => open ? { shown: items, hidden: 0 } : { shown: items.slice(0, GROUP_ROWS), hidden: Math.max(0, items.length - GROUP_ROWS) };
function fmtElapsed(ms) {
  const s = Math.max(0, Math.floor(ms / 1000)), m = Math.floor(s / 60);
  if (m < 1) return s + 's';
  return m < 60 ? m + 'm ' + pad(s % 60) + 's' : Math.floor(m / 60) + 'h ' + pad(m % 60) + 'm';
}
const fmtDur = ms => ms < 1000 ? ms + ' ms' : ms < 60000 ? (ms / 1000).toFixed(1) + ' s' : fmtElapsed(ms);
const fmtTok = n => n == null ? '?' : n >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : n >= 1000 ? (n / 1000).toFixed(1) + 'k' : String(n);
const fmtNum = n => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');

// ---- transcript text ----
// A preview is a display copy. Bound the slice before looking for lines, and
// never leave half a UTF-16 surrogate pair at either edge.
function boundedPreview(text, { maxLines = 20, maxChars = 4096, tail = false } = {}) {
  if (!text) return { text: '', truncated: false };
  if (maxLines < 1 || maxChars < 1) return { text: '', truncated: true };
  let start = tail ? Math.max(0, text.length - maxChars) : 0, end = tail ? text.length : Math.min(text.length, maxChars);
  const high = code => code >= 0xd800 && code <= 0xdbff, low = code => code >= 0xdc00 && code <= 0xdfff;
  if (start > 0 && low(text.charCodeAt(start)) && high(text.charCodeAt(start - 1))) start++;
  if (end < text.length && high(text.charCodeAt(end - 1)) && low(text.charCodeAt(end))) end--;
  let preview = text.slice(start, end), lines = 1;
  if (tail) {
    for (let i = preview.length - 1; i >= 0; i--) if (preview[i] === '\n' && lines++ === maxLines) { start += i + 1; preview = preview.slice(i + 1); break; }
  } else {
    for (let i = 0; i < preview.length; i++) if (preview[i] === '\n' && lines++ === maxLines) { end = start + i; preview = preview.slice(0, i); break; }
  }
  return { text: preview, truncated: start > 0 || end < text.length };
}
// Full-output pages retain only indices into the original string. The reader
// slices one page at a time; Copy and export continue to use the original text.
function textPageRanges(text, maxChars = 16384) {
  if (!Number.isInteger(maxChars) || maxChars < 2) throw new RangeError('A text page must hold at least two UTF-16 units');
  const ranges = [];
  for (let start = 0; start < text.length;) {
    let end = Math.min(start + maxChars, text.length);
    const before = text.charCodeAt(end - 1), after = text.charCodeAt(end);
    if (end < text.length && before >= 0xd800 && before <= 0xdbff && after >= 0xdc00 && after <= 0xdfff) end--;
    ranges.push({ start, end }); start = end;
  }
  return ranges.length ? ranges : [{ start: 0, end: 0 }];
}
const toolKey = b => JSON.stringify([b.host_id, b.host_incarnation, b.agent_id, b.session_id, b.turn_id, b.tool_call_id]);
const toolOutput = b => b.output_text || '';
const meaningfulText = text => /\S/.test(text || '');
function toolKind(name) {
  if (/^(bash|shell|sh|exec|run|terminal|command)$/.test(name)) return 'cmd';
  if (/^(write|create)/.test(name)) return 'write';
  if (/^(edit|multi_edit|apply_patch|patch|str_replace)/.test(name)) return 'edit';
  if (/^(read|view|cat|open)/.test(name)) return 'read';
  if (/^(grep|glob|find|search|ls|list)/.test(name)) return 'search';
  if (/^(web|fetch|http|browse)/.test(name)) return 'web';
  if (/^ask/.test(name)) return 'ask';
  return 'other';
}
const VERB = { cmd: ['Ran', 'Running'], edit: ['Edited', 'Editing'], write: ['Wrote', 'Writing'], read: ['Read', 'Reading'], search: ['Searched', 'Searching'], web: ['Fetched', 'Fetching'], ask: ['Asked', 'Asking'] };
function toolInfo(b) {
  const k = toolKind(b.name), run = b.state === 'running' || b.state === 'pending', v = VERB[k];
  const d = k === 'edit' && b.input ? diffStats(b.input) : k === 'write' && b.input_lines ? { added: b.input_lines, removed: 0 } : null;
  return {
    kind: k, run, verb: v ? v[run ? 1 : 0] : b.name, target: (v ? b.detail || b.name : b.detail) || '',
    dur: b.duration_ms >= 100 ? fmtDur(b.duration_ms) : '', exit: b.state === 'failed' && b.exit_code != null ? 'exit ' + b.exit_code : '',
    added: d ? d.added : null, removed: d ? d.removed : null,
    note: b.state === 'denied' ? 'denied' : b.state === 'cancelled' ? 'cancelled' : b.state === 'failed' && b.exit_code == null ? 'failed' : '',
  };
}
// Unified diffs and apply_patch envelopes as files of hunks of lines {t: add|del|ctx, s, a: old line, b: new line}; null numbers when absent.
function parseDiff(text) {
  const files = [];
  let f = null, h = null, a = 0, b = 0, left = null, m;
  const file = path => { f = { path, op: '', hunks: [], added: 0, removed: 0 }; files.push(f); h = null; };
  const hunk = head => { if (!f) file(''); h = { head, lines: [] }; f.hunks.push(h); };
  for (const l of text.split('\n')) {
    if ((m = /^\*\*\* (Update|Add|Delete) File: (.+)/.exec(l))) { file(m[2].trim()); f.op = m[1].toLowerCase(); left = null; continue; }
    if ((m = /^\*\*\* Move to: (.+)/.exec(l)) && f) { f.path += ' → ' + m[1].trim(); continue; }
    if (/^\*\*\* (Begin Patch|End Patch|End of File)/.test(l)) continue;
    if ((m = /^diff --git a\/.+ b\/(.+)$/.exec(l))) { file(m[1]); continue; }
    if ((m = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(l))) {
      hunk(l); a = +m[1]; b = +m[3]; left = [m[2] == null ? 1 : +m[2], m[4] == null ? 1 : +m[4]];
      continue;
    }
    if (l.startsWith('@@')) { if (!f) file(''); hunk(l.slice(2).trim()); left = null; continue; }
    const counted = left && h;
    if (!h || (counted && left[0] <= 0 && left[1] <= 0)) {
      if ((m = /^\+\+\+ (?:b\/)?(.+)$/.exec(l))) { if (!f || f.hunks.length) file(m[1]); else if (m[1] !== '/dev/null') f.path = m[1]; h = null; continue; }
      if ((m = /^--- (?:a\/)?(.+)$/.exec(l))) { if (!f || f.hunks.length) file(m[1]); h = null; continue; }
      if (f && f.op === 'add' && l[0] === '+') hunk(''); else continue;
    }
    const c = l[0], s = l.slice(1);
    if (c === '+') { h.lines.push({ t: 'add', s, a: null, b: counted ? b++ : null }); f.added++; if (counted) left[1]--; }
    else if (c === '-') { h.lines.push({ t: 'del', s, a: counted ? a++ : null, b: null }); f.removed++; if (counted) left[0]--; }
    else if (c === ' ' || l === '') { h.lines.push({ t: 'ctx', s, a: counted ? a++ : null, b: counted ? b++ : null }); if (counted) { left[0]--; left[1]--; } }
  }
  return files;
}
function diffStats(text) {
  let added = 0, removed = 0;
  for (const f of parseDiff(text)) { added += f.added; removed += f.removed; }
  return { added, removed };
}
const quiet = b => b.type === 'assistant' && !meaningfulText(b.text) && !meaningfulText(b.reasoning) && !projectionLabels(b).length;
// Consecutive reads and searches (empty assistant blocks between them do not count) group into one row.
function groupTools(blocks, from, to) {
  const out = [];
  let run = [];
  const end = () => {
    if (run.length > 1) {
      let reads = 0, live = false;
      for (const i of run) { if (toolKind(blocks[i].name) === 'read') reads++; if (blocks[i].state === 'running' || blocks[i].state === 'pending') live = true; }
      const searches = run.length - reads;
      out.push({
        key: 'g' + encodeURIComponent(toolKey(blocks[run[0]])), head: run[0], members: run, run: live,
        label: !searches ? (live ? 'Reading ' : 'Read ') + plural(reads, 'file') : !reads ? (live ? 'Searching · ' : 'Searched ') + plural(searches, 'time')
          : (live ? 'Exploring ' : 'Explored ') + plural(reads, 'file') + ' · ' + plural(searches, 'search', 'searches'),
      });
    }
    run = [];
  };
  for (let i = from; i < to; i++) {
    const b = blocks[i];
    if (b.type === 'tool' && /^(read|search)$/.test(toolKind(b.name))) run.push(i);
    else if (!quiet(b)) end();
  }
  end();
  return out;
}
// Keep the live preview bounded before normalizing it; complete source stays in the block.
function workPreview(b, index, blocks) {
  const tool = b.type === 'tool', text = tool ? b.detail : meaningfulText(b.text) ? b.text : b.reasoning;
  const clipped = boundedPreview(text || '', { maxLines: 2, maxChars: 180, tail: !tool });
  const preview = clipped.text.replace(/\s+/g, ' ').trim();
  return { kind: tool ? 'tool' : meaningfulText(b.text) ? 'text' : 'thinking',
    text: (tool ? boundedPreview(b.name || '', { maxLines: 1, maxChars: 64 }).text + (preview ? ' ' : '') : clipped.truncated ? '…' : '')
      + preview + (clipped.truncated && tool ? '…' : ''),
    run: tool ? b.state === 'running' || b.state === 'pending' : index === liveBlock(blocks, true) && !meaningfulText(b.text) && !!b.streaming };
}
// Runs end at user inputs, never Agent inputs. Only the real active Turn may
// have a live final run; missing TurnEnd alone is not evidence of execution.
function foldTurns(blocks, from, to, activeTurn = null) {
  const out = [];
  const user = b => b.type === 'user' && b.source?.kind !== 'agent';
  let first = from, limit = to;
  // Include adjacent pieces of an edge Turn so an unmounted answer or steer
  // cannot change the meaning, identity or live state of its visible run.
  while (first > 0) {
    const b = blocks[first - 1];
    if (b.type === 'turn_end' || b.type === 'earlier') break;
    first--;
    if (user(b) && b.kind !== 'steering') break;
  }
  while (limit < blocks.length) {
    const b = blocks[limit];
    if (b.type === 'earlier' || (user(b) && b.kind !== 'steering')) break;
    limit++;
    if (b.type === 'turn_end') break;
  }
  let runs = [], run = { start: first, prompt: null, steps: [] };
  const pushRun = () => { if (run.prompt || run.steps.length) runs.push(run); };
  const finish = end => {
    pushRun();
    const turn = end?.turn_id || activeTurn;
    const matchingActive = !end && !!activeTurn && runs.some(r => r.steps.some(i => blocks[i].turn_id === activeTurn));
    if (turn && (end || matchingActive)) for (let n = 0; n < runs.length; n++) {
      const r = runs[n], live = matchingActive && n === runs.length - 1;
      const steps = matchingActive ? r.steps.filter(i => blocks[i].turn_id === activeTurn) : r.steps;
      const lastTool = steps.findLastIndex(i => blocks[i].type === 'tool');
      const answer = !live ? steps.findLastIndex(i => blocks[i].type === 'assistant' && meaningfulText(blocks[i].text)) : -1;
      const answerIndex = answer > lastTool ? steps[answer] : -1;
      const allHidden = steps.filter(i => i !== answerIndex);
      const tailIndex = answerIndex >= 0 && meaningfulText(blocks[answerIndex].reasoning) ? answerIndex : null;
      if (!allHidden.length && tailIndex == null) continue;
      const hidden = allHidden.filter(i => i >= from && i < to);
      const tail = tailIndex != null && tailIndex >= from && tailIndex < to ? tailIndex : null;
      const members = tail == null ? hidden : [...hidden, tail];
      if (!members.length) continue;
      const tools = steps.filter(i => blocks[i].type === 'tool').length;
      const failed = steps.filter(i => blocks[i].type === 'tool' && blocks[i].state === 'failed').length;
      const openedAt = r.prompt?.at;
      const finishedAt = typeof end?.finished_at === 'string' ? Date.parse(end.finished_at) : end?.finished_at;
      const until = n + 1 < runs.length ? runs[n + 1].prompt?.at : finishedAt;
      const ms = live ? null : runs.length === 1 && end?.duration_ms != null ? end.duration_ms
        : Number.isFinite(openedAt) && Number.isFinite(until) && until >= openedAt ? until - openedAt : null;
      const identity = r.prompt?.message_id != null ? 'm' + r.prompt.message_id
        : r.prompt?.history_position != null ? 'p' + r.prompt.history_position : 'i' + r.start;
      const changes = n === runs.length - 1 && end?.changes;
      out.push({ key: 'f' + encodeURIComponent(turn) + ':' + encodeURIComponent(identity), at: members[0], last: members[members.length - 1],
        hidden, tail, tools, failed, live, ms, added: changes?.files ? changes.added : null, removed: changes?.files ? changes.removed : null,
        latest: live ? workPreview(blocks[steps[steps.length - 1]], steps[steps.length - 1], blocks) : null });
    }
    runs = []; run = { start: 0, prompt: null, steps: [] };
  };
  for (let i = first; i < limit; i++) {
    const b = blocks[i];
    if (b.type === 'turn_end') { finish(b); run.start = i + 1; }
    else if (b.type === 'earlier') { runs = []; run = { start: i + 1, prompt: null, steps: [] }; }
    else if (user(b)) {
      if (b.kind !== 'steering' && (run.steps.length || runs.length)) finish(null);
      else pushRun();
      run = { start: i + 1, prompt: b, steps: [] };
    } else if (b.type === 'tool' || (b.type === 'assistant' && (meaningfulText(b.text) || meaningfulText(b.reasoning)))) run.steps.push(i);
  }
  finish(null);
  return out;
}

function findBlocks(blocks, q, from, to) {
  const n = q.toLowerCase(), out = [];
  for (let i = from; i < to && n; i++) {
    const b = blocks[i];
    const t = b.type === 'tool' ? b.detail + '\n' + toolOutput(b) : b.type === 'user' ? b.text : b.type === 'assistant' ? b.text + '\n' + b.reasoning : '';
    if (t.toLowerCase().includes(n)) out.push(i);
  }
  return out;
}
const foldText = f => f.live ? 'Working' : 'Worked' + (f.ms != null ? ' ' + fmtDur(f.ms) : '');
const OUTCOME = { completed: 'Completed', cancelled: 'Stopped', interrupted: 'Stopped', failed: 'Failed' };
// Keep native Fault identifiers separate from optional upstream diagnostics.
// Historical reasons use this same view without inventing a Fault identity.
function failureView(f) {
  const name = f.code != null && f.type ? f.code + '/' + f.type : f.code ?? f.type;
  const message = f.message || '', preview = boundedPreview(message, { maxLines: 3, maxChars: 2048 });
  const diagnostics = [['HTTP status', f.details?.http_status], ['Provider type', f.details?.provider_type], ['Provider code', f.details?.provider_code], ['Request id', f.details?.request_id], ['Diagnostic id', f.diagnostic_id]]
    .filter(([, value]) => value != null).map(([label, value]) => [label, String(value)]);
  return {
    ...f, title: cap(f.title || 'Failed'), ids: [f.status, name].filter(x => x != null && x !== '').join(' · '), hint: f.hint || '', message,
    preview: preview.text, truncated: preview.truncated, multiline: preview.truncated, diagnostics, action: f.action || null,
  };
}
function turnEnd(b, at, tz) {
  const u = b.usage, tok = u && u.input + u.output;
  const cause = b.failure || (b.outcome === 'failed' && b.reason != null ? { message: b.reason } : null), failure = cause && failureView(cause);
  return {
    ok: b.outcome === 'completed',
    parts: [OUTCOME[b.outcome] || cap(String(b.outcome).replace(/_/g, ' ')), b.duration_ms != null && fmtDur(b.duration_ms),
      at != null && clock(at, tz), tok > 0 && fmtTok(tok) + ' tokens'].filter(Boolean),
    changes: b.changes && b.changes.files > 0 ? b.changes : null,
    failure,
  };
}
const changesText = c => plural(c.files, 'file') + (c.added != null ? ' +' + c.added : '') + (c.removed != null ? ' −' + c.removed : '');
const compactionText = b => 'Context compacted' + (b.before != null || b.after != null ? ' · ' + fmtTok(b.before) + ' → ' + fmtTok(b.after) + ' tokens' : '');
function statusLine(state, blocks) {
  const st = state.status, last = blocks[blocks.length - 1];
  if (st.block_reason) return { label: st.label, detail: '' };
  const label = st.loading ? 'Opening session…' : st.interrupting ? 'Stopping…' : st.compacting ? 'Compacting context' : st.label || 'Working';
  const tool = !st.interrupting && last && last.type === 'tool' && last.state === 'running' ? last : null;
  return {
    label, detail: !tool ? '' : label.includes(tool.name) ? tool.detail || '' : [tool.name, tool.detail].filter(Boolean).join(' · '),
  };
}
// What the composer says before anything is typed; `keys` names Enter and Alt on a device with a keyboard.
const placeholder = (busy, session, keys) => !busy ? (session ? 'Message MiniCore · / for commands' : 'Describe a task to start')
  : keys ? keys.send + ' steers · ' + keys.alt + 'Enter queues a follow-up' : 'Type to steer or queue a follow-up';
const allowedText = allowed => allowed && allowed.length ? 'Allowed for this session: ' + allowed.join(', ') : 'Every tool asks first';
// Stop shows while a turn runs or a compaction is under way, and stays until the host confirms it stopped.
const canStop = st => !!(st.busy || st.compacting);
// The composer's primary button changes face, never place: send when idle, stop while a turn or compaction runs with
// nothing typed, steer with text typed during a turn. c = { busy, compacting, text, stopping }.
const primaryKind = c => c.stopping ? 'stopping' : c.text.trim() ? (c.busy ? 'steer' : 'send') : c.busy || c.compacting ? 'stop' : 'send';
// What a tap on it does. The kind comes from the live text, so typing then tapping never stops. A tap within STOP_GUARD of
// the button becoming Stop (a double tap on Send as the composer empties) or from a pointer that travelled over TAP_SLOP px
// (a scroll) does nothing. c adds stopAt: when the button became Stop. Returns 'send' | 'steer' | 'stop' | null.
const STOP_GUARD = 600, TAP_SLOP = 10;
function primaryTap(c, now, moved) {
  const kind = primaryKind(c);
  if (moved > TAP_SLOP || kind === 'stopping' || (kind === 'send' && !c.text.trim())) return null;
  return kind === 'stop' && now - c.stopAt < STOP_GUARD ? null : kind;
}
// The block being written: the last block when it is a streaming assistant in a busy session.
const liveBlock = (blocks, busy) => {
  const i = blocks.length - 1, b = blocks[i];
  return busy && b && b.type === 'assistant' && b.streaming ? i : -1;
};

// ---- approvals ----
function approvalTitle(a) {
  const k = toolKind(a.tool), files = k === 'edit' && a.input ? parseDiff(a.input) : [];
  if (k === 'cmd') return { text: 'Run command' };
  if (files.length > 1) return { text: 'Edit ' + files.length + ' files' };
  if (k === 'edit' || k === 'write') return { text: k === 'edit' ? 'Edit' : 'Write', code: files.length ? files[0].path : a.detail };
  if (k === 'read') return { text: 'Read', code: a.detail };
  if (k === 'web') return { text: 'Fetch', code: a.detail };
  return { text: 'Use', code: a.tool };
}
// The approval as one line: "Run command", "Edit `src/x.rs`".
function approvalLine(a) {
  const t = approvalTitle(a);
  return t.text + (t.code ? ' ' + t.code : '');
}
// The host's labels come in the order [allow, deny, allow for session]; allow shows first and deny last.
const APPROVAL_CHOICES = ['allow_once', 'deny'];
function approvalOptions(a) {
  if (a.kind === 'text') return [];
  if (a.kind !== 'approval') return a.options.map((label, choice) => ({ choice, label, n: choice + 1 }));
  const o = a.options.map((label, k) => ({ choice: APPROVAL_CHOICES[k], label }));
  return o;
}
// What the sheet shows first: the command, a diff, the content to write, or the raw input.
function approvalBody(a) {
  const k = toolKind(a.tool), input = a.input || '';
  if (k === 'cmd') return { cmd: input || a.detail };
  const diff = k === 'edit' ? parseDiff(input) : [];
  if (diff.length) return { diff };
  if (k === 'write' && input) {
    const lines = input.split('\n');
    return { diff: [{ path: a.detail, op: 'add', added: lines.length, removed: 0, hunks: [{ head: '', lines: lines.map((s, i) => ({ t: 'add', s, a: null, b: i + 1 })) }] }] };
  }
  return { text: input && input !== a.detail ? input : '' };
}
// Keys answer only after 600 ms without typing since the sheet appeared, never from a text field or with a modifier.
const ARM_MS = 600, APPROVAL_KEYS = { y: 'allow_once', n: 'deny' };
function approvalKey(interaction, key, mods, armedFrom, now, inField) {
  if (inField || mods || now - armedFrom < ARM_MS) return null;
  if (interaction.kind === 'text') return null;
  if (interaction.kind === 'approval') return APPROVAL_KEYS[key.toLowerCase()] || null;
  const k = /^[1-9]$/.test(key) ? +key - 1 : -1;
  return k >= 0 && k < interaction.options.length ? k : null;
}

// ---- paths ----
// Windows paths (drive letters, UNC) take `\` or `/` and compare without case.
const WIN = /^([A-Za-z]:([\\/]|$)|\\\\)/;
const verbatim = p => p.startsWith('\\\\?\\');
const canon = p => WIN.test(p) && !verbatim(p) ? p.replace(/\//g, '\\') : p;
// Compare ordinary and verbatim spellings of the same drive/UNC root without
// changing the path sent back to Host (trailing-dot/space names need their prefix).
const pkey = p => WIN.test(p) ? canon(p).replace(/^\\\\\?\\UNC\\/i, '\\\\').replace(/^\\\\\?\\(?=[A-Za-z]:\\)/, '').toLowerCase().replace(/\\+$/, '') : p;
const isDrive = p => /^[A-Za-z]:$/.test(pkey(p));
function splitPath(path) {
  const p = canon(path), win = WIN.test(p), sep = win ? '\\' : '/', parts = p.split(sep).filter(Boolean);
  const out = parts.map((name, k) => {
    let q = (p.startsWith('\\\\') ? '\\\\' : p.startsWith(sep) ? sep : '') + parts.slice(0, k + 1).join(sep);
    if (/^[A-Za-z]:$/.test(q) || /^\\\\\?\\[^\\]+$/.test(q)) q += sep;
    return { name, path: q };
  });
  if (p.startsWith('/')) out.unshift({ name: '/', path: '/' });
  // A network share or verbatim prefix is one root, never a navigable "\\?" or server-only crumb.
  const skip = /^\\\\\?\\UNC\\/i.test(p) ? 3 : p.startsWith('\\\\') ? 1 : 0;
  return out.slice(skip);
}
function within(p, root) {
  if (!WIN.test(root)) return p === root || p.startsWith(root.endsWith('/') ? root : root + '/');
  const a = pkey(p), b = pkey(root);
  return a === b || a.startsWith(b + '\\');
}
function crumbs(path, roots) {
  const all = splitPath(path), root = roots.filter(r => within(path, r.path)).sort((a, b) => b.path.length - a.path.length)[0];
  if (!root) return all;
  const k = all.findIndex(c => pkey(c.path) === pkey(root.path));
  return k < 0 ? all : [{ name: root.name, path: root.path }, ...all.slice(k + 1)];
}
// "~/Develops/app" (Windows: "~\work") for a home directory path.
const tilde = p => (p || '').replace(/^(?:\/(?:Users|home)\/[^/]+|[A-Za-z]:[\\/]Users[\\/][^\\/]+)(?=[\\/]|$)/i, '~');

// ---- attention ----
function sessionTransitions(prev, next) {
  const out = [], before = new Map(prev.map(x => [x.id, x]));
  for (const x of next) {
    const p = before.get(x.id);
    if (!x.live || x.current || !p || !p.live) continue;
    if (x.status === 'approval' && p.status !== 'approval') out.push({ kind: 'approval', id: x.id, title: x.title });
    else if (x.status === 'idle' && x.unseen && !(p.status === 'idle' && p.unseen)) out.push({ kind: 'finished', id: x.id, title: x.title });
  }
  return out;
}
function noticeEvent(text) {
  const m = /^"(.+)" (needs approval|finished|failed|interrupted|cancelled|stopped)\b/.exec(text);
  return m ? { label: m[1], kind: m[2] === 'needs approval' ? 'approval' : m[2] === 'failed' ? 'failed' : 'finished' } : null;
}
const attentionCount = state => state.background.approval + (state.interaction ? 1 : 0);

// ---- composer ----
const BUILTINS = [
  ['new', 'Start a new session'], ['model', 'Choose the model and reasoning'], ['rename', 'Rename this session', '[title]'],
  ['compact', 'Compact the context now'], ['context', 'Show what fills the context'], ['changes', 'Show the changed files'],
  ['export', 'Share the transcript as Markdown'], ['find', 'Find in this session'], ['session', 'Show session details'],
  ['sessions', 'Open the session list'], ['tasks', 'Open async tasks'], ['children', 'Open async tasks'],
  ['copy', 'Copy the last answer'], ['settings', 'Open settings'], ['help', 'Keyboard shortcuts'],
].map(([name, description, hint]) => ({ name, description, hint: hint || '', builtin: true }));
const ALIAS = { diff: 'changes', resume: 'sessions', reasoning: 'model' };
// Every command the composer offers: the host's templates, then the built-ins the client runs itself.
const commandList = commands => commands.map(c => ({ ...c, builtin: false })).concat(BUILTINS);
// The command list while the composer holds only "/word": prefix matches first, templates before built-ins.
function slashMenu(text, commands) {
  const m = /^\/(\S*)$/.exec(text);
  if (!m) return null;
  const q = m[1].toLowerCase(), all = commandList(commands);
  const hit = all.filter(c => c.name.toLowerCase().includes(q));
  return hit.filter(c => c.name.toLowerCase().startsWith(q)).concat(hit.filter(c => !c.name.toLowerCase().startsWith(q)));
}
// The TUI guards likely command typos, including those with arguments. Paths,
// multi-line prompts and ordinary slash-led sentences remain literal text.
function commandSuggestion(name, commands) {
  const allowed = name.length <= 4 ? 1 : 2;
  let nearest = null, distance = allowed + 1;
  for (const candidate of new Set([...commandList(commands).map(c => c.name), ...Object.keys(ALIAS)])) {
    if (Math.abs(name.length - candidate.length) > allowed) continue;
    const row = Array.from({ length: candidate.length + 1 }, (_, i) => i);
    for (let i = 0; i < name.length; i++) {
      let diagonal = row[0]; row[0] = i + 1;
      for (let j = 0; j < candidate.length; j++) {
        const above = row[j + 1];
        row[j + 1] = Math.min(diagonal + (name[i] !== candidate[j]), above + 1, row[j] + 1);
        diagonal = above;
      }
    }
    if (row[candidate.length] < distance) { nearest = candidate; distance = row[candidate.length]; }
  }
  return nearest;
}
// A built-in runs here, a template is sent, likely typos and bare unknown
// identifiers are refused without clearing the local draft; other text is sent.
function parseSlash(text, commands) {
  const m = /^\/(\S+)(?:\s+([\s\S]*))?$/.exec(text.trim());
  if (!m) return null;
  const name = ALIAS[m[1]] || m[1], arg = (m[2] || '').trim();
  if (BUILTINS.some(c => c.name === name)) return { builtin: name, arg };
  if (commands.some(c => c.name === m[1])) return { template: m[1], arg };
  const suggestion = !/[\r\n]/.test(text) && /^[a-z][a-z0-9_-]*$/i.test(m[1]) ? commandSuggestion(m[1], commands) : null;
  if (suggestion) return { unknown: m[1], suggestion };
  return !arg && /^[\w-]+$/.test(m[1]) ? { unknown: m[1] } : null;
}
function atToken(text, caret) {
  const m = /(^|\s)@([^\s@]*)$/.exec(text.slice(0, caret));
  if (!m) return null;
  const tail = /^[^\s@]*/.exec(text.slice(caret))[0];
  return { start: caret - m[2].length - 1, end: caret + tail.length, query: m[2] };
}
function insertMention(text, tok, path) {
  const ins = '@' + path + ' ', rest = text.slice(tok.end).replace(/^ /, '');
  return { text: text.slice(0, tok.start) + ins + rest, caret: tok.start + ins.length };
}
const pushRecent = (list, text, max = 50) => [text, ...list.filter(x => x !== text)].slice(0, max);
// Commands and paths are not prose: no autocorrect while the text starts with one.
const literal = text => /^[/@]/.test(text);
// Enter (when "Enter sends" is on) or ⌘/Ctrl+Enter steers a running turn and sends when idle; Alt/Option+Enter queues a
// follow-up. An open list keeps Enter. null leaves the key to the browser.
function composerKey(k, c) {
  const typed = c.text.trim() !== '';
  if (c.popup && !k.mod) return null;
  if (k.key !== 'Enter') return null;
  if (k.alt && !k.mod) return c.busy && typed ? 'queue' : null;
  return k.mod || (c.enter && !k.shift && !k.alt) ? (c.busy ? 'steer' : 'send') : null;
}
const isUserInput = input => input?.source?.kind === 'user';
// Rows are identified by the input's own id; the ordinal only labels user inputs.
function queueView(queue, all, max = 3) {
  const counts = { steer: 0, follow: 0 };
  const items = queue.filter(isUserInput).map(q => ({ ...q, n: ++counts[q.kind] }));
  return { items: all ? items : items.slice(0, max), hidden: all ? 0 : Math.max(0, items.length - max), long: items.length > max };
}

// The newest sentence of the reasoning text, Markdown stripped; only the tail is read.
function thinkingPreview(text) {
  const lines = norm(text.slice(-1200)).split('\n').map(l => l.replace(/^\s*(?:#{1,6}\s+|>\s*|[-*+]\s+|\d{1,9}[.)]\s+)+/, '').replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[`*~]+|__/g, '').trim()).filter(Boolean);
  const sentences = (lines.pop() || '').split(/(?<=[.!?。！？])\s+|(?<=[。！？])/).filter(Boolean);
  return sentences.pop() || '';
}

// ---- changes, context, export ----
const STATUS = { added: ['A', 'ok'], modified: ['M', ''], deleted: ['D', 'er'], renamed: ['R', ''], conflict: ['!', 'er'], unknown: ['?', ''] };
const changeStatus = s => STATUS[s] || STATUS.unknown;
// The context reply as a bar and rows; the reply's optional parts show only when present.
function contextView(d) {
  const n = d.native;
  if (n) {
    const usage = n.history?.latest_response?.usage;
    const rows = [
      ['History', n.history_loaded ? 'Loaded for execution' : 'Not loaded for execution'],
      ['Model', n.model], ['Configuration revision', String(n.config_revision)],
      n.active_turn && ['Active model window', fmtTok(n.active_turn.model.context_window) + ' tokens'],
      n.history && ['Native history', plural(n.history.raw_items, 'item') + ' · ' + n.history.effective_items + ' effective'],
      n.queued_inputs && ['Queued inputs', n.queued_inputs.next_step + ' steering · ' + n.queued_inputs.next_turn + ' follow-up'],
      usage && ['Last response usage', [usage.input_tokens != null && fmtTok(usage.input_tokens) + ' input', usage.output_tokens != null && fmtTok(usage.output_tokens) + ' output'].filter(Boolean).join(' · ') || 'Provider did not report token counts'],
      n.compaction && ['Compaction', n.compaction.state.phase],
      ['Automatic compaction', n.compaction_settings.enabled ? n.compaction_settings.trigger_percent + '% trigger · ' + n.compaction_settings.target_percent + '% target' : 'Disabled'],
    ].filter(Boolean);
    const compaction = n.compaction;
    const compactFailure = compaction?.source?.kind === 'manual' && compaction.state?.phase === 'finished' && compaction.state.result?.outcome === 'failed' ? compaction.state.result.fault?.message : '';
    return { percent: null, used: 'Current context token count is not reported', rows, failure: n.block_reason?.message || n.history_save?.fault?.message || compactFailure || '', compacting: d.compacting };
  }
  return { percent: d.percent, used: d.tokens == null ? 'Current context token count is not reported' : fmtTok(d.tokens) + ' of ' + fmtTok(d.window) + ' tokens', rows: [], failure: d.failure || '', compacting: !!d.compacting };
}
function projectionLabels(b) {
  const labels = [];
  if (b.partial) labels.push('Partial response');
  if (b.recovery) labels.push((b.saving === 'saved' ? 'Saved record; body ' : 'Body ')
    + b.recovery.status.replace(/_/g, ' ') + (b.recovery.reason ? ' · ' + b.recovery.reason : ''));
  if (b.preserved || (b.preserved_channels && b.preserved_channels.length)) {
    labels.push('Kept from this session\'s live view'
      + (!b.preserved ? ' (' + b.preserved_channels.join(', ') + ')' : '') + ' · not canonical');
  }
  return labels;
}
function fencedText(text) {
  let longest = 2, run = 0;
  for (let i = 0; i < text.length; i++) { run = text[i] === '`' ? run + 1 : 0; longest = Math.max(longest, run); }
  const fence = '`'.repeat(longest + 1);
  return fence + '\n' + text + (text.endsWith('\n') ? '' : '\n') + fence;
}
function exportMd(state, blocks) {
  const s = state.session, out = ['# ' + titled(s.title), '', '`' + s.workspace + '`' + (s.model ? ' · ' + s.model : ''), ''];
  for (const b of blocks) {
    for (const label of projectionLabels(b)) out.push('_' + label + '_', '');
    if (b.type === 'user') {
      if (b.source?.kind === 'agent') out.push('## Agent input', '', 'Source: `' + JSON.stringify(b.source) + '`', ...(b.in_reply_to ? ['In reply to: `' + b.in_reply_to + '`'] : []), '', fencedText(b.text), '');
      else out.push(b.kind === 'steering' ? '**You (steer):** ' + b.text : '## You\n\n' + b.text, '');
    }
    else if (b.type === 'assistant' && b.text) out.push(b.text, '');
    else if (b.type === 'tool') {
      const f = toolInfo(b), text = toolOutput(b);
      out.push('- ' + f.verb + ' `' + f.target + '`' + (f.exit ? ' (' + f.exit + ')' : f.note ? ' (' + f.note + ')' : ''), '');
      if (b.truncated || b.output_dropped) out.push('_Output is incomplete; only the observed text is included._', '');
      if (text) out.push(fencedText(text), '');
    }
    else if (b.type === 'turn_end') {
      const t = turnEnd(b, null, 0), f = t.failure, parts = f && f.ids ? [t.parts[0], f.ids, ...t.parts.slice(1)] : t.parts;
      out.push('_' + parts.join(' · ') + '_', '');
      if (f && f.message) out.push(f.message.split('\n').map(l => '> ' + l).join('\n'), '');
      if (f?.diagnostics.length) out.push(...f.diagnostics.map(([label, value]) => '- ' + label + ': ' + value), '');
    }
    else if (b.type === 'compaction') out.push('_' + compactionText(b) + '_', '');
  }
  return out.join('\n');
}

function recentWorkspaces(sessions, max = 6) {
  const out = [];
  for (const x of sessions) if (!out.includes(x.workspace) && out.push(x.workspace) >= max) break;
  return out;
}

export {
  WINDOW, inline, parseMd, mdInc, backoff, basename, plural, titled, quiet, midTrunc, mergeReturned, deviceName,
  installOffer, intents, queries, fs, createStore, intent, newDraftVersion, captureTarget, syncReply, pending, disconnect,
  sendAgain, discardUnconfirmed, MAX_INTENTS, MAX_INTENT_TEXT_BYTES, unconfirmed, unreachable, fsError, errorText, stamp, relTime, sessionLayout, groupRows, PINNED_KEY, recent, finishedText, prunePins,
  fmtElapsed, fmtTok, fmtNum, groupTools, foldTurns, findBlocks, foldText, toolInfo, toolKey, toolOutput, boundedPreview, textPageRanges, meaningfulText, parseDiff, diffStats, liveBlock, failureView, turnEnd,
  changesText, compactionText, statusLine, placeholder, allowedText, canStop, primaryKind, primaryTap, TAP_SLOP, approvalKey, approvalTitle, interactionKey, answerPending, validAnswerText, ANSWER_TEXT_BYTES, textAnswer,
  approvalOptions, approvalBody, approvalLine, changeStatus, contextView, projectionLabels, exportMd, slashMenu, parseSlash, atToken,
  insertMention, pushRecent, literal, composerKey, commandList, isUserInput, queueView, thinkingPreview, splitPath, within, crumbs, tilde, isDrive,
  recentWorkspaces, sessionTransitions, noticeEvent, attentionCount,
};
