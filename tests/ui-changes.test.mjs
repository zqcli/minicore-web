import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import * as MC from '../web/core.js';

const source = readFileSync(new URL('../web/sessions.js', import.meta.url), 'utf8');
const section = (start, end) => {
  const from = source.indexOf(start), to = source.indexOf(end, from);
  assert.ok(from >= 0 && to > from);
  return source.slice(from, to).replace(/\bexport /g, '');
};
const h = (tag, props, ...children) => ({ tag, props: typeof props === 'string' ? { class: props } : props || {}, children: children.flat(Infinity).filter(x => x != null && x !== false) });
const nodes = value => Array.isArray(value) ? value.flatMap(nodes) : value && typeof value === 'object' ? [value, ...(value.children || []).flatMap(nodes)] : [];
const text = value => Array.isArray(value) ? value.map(text).join('') : value && typeof value === 'object' ? text(value.children || []) : value == null || value === false ? '' : String(value);
const labelled = (tree, label) => nodes(tree).find(node => node.props['aria-label'] === label);
const target = { host_id: 'host', host_incarnation: 'run', agent_id: 'agent', session_id: 'session-a' };
const change = (path, version) => ({ path, status: 'modified', change_ref: { kind: 'workspace', version } });
const page = files => ({ ok: true, data: { files, branch: null } });
const diff = (path, body) => ({ ok: true, data: { lines: ['--- a/' + path, '+++ b/' + path, '@@ -0,0 +1,1 @@', '+' + body], complete: true } });

function fixture() {
  const queries = [], sheets = [], current = { target }, fills = [];
  const body = { scrollTop: 0, addEventListener() {} }, resultList = {};
  const context = vm.createContext({ MC, h, prefs: { wrap: true }, online: () => true,
    sessionTarget: () => current.target, ask: (spec, callback) => queries.push({ spec, callback }),
    icon: () => null, spin: () => null, loading: label => h('p', '', label), errBox: label => h('p', '', label),
    rowText: (name, dir) => h('span', '', name, dir), diffView: files => h('pre', '', JSON.stringify(files)),
    fill: (el, contents) => fills.push([el, contents]),
    sheet: options => { const m = { options, refreshes: 0, refresh() { m.refreshes++; }, el: { querySelector: selector => selector === '.sbody' ? body : resultList } }; sheets.push(m); return m; },
  });
  vm.runInContext(section('export function openChanges(', 'export function openContext('), context);
  context.openChanges();
  return { context, queries, sheets, current, fills, m: sheets[0] };
}
const head = f => f.m.options.head('heading');
const body = f => f.m.options.body();
const refresh = f => { const b = labelled(head(f), 'Refresh'); assert.ok(b); assert.equal(b.props.disabled, false); b.props.onclick(); };
const choose = (f, path) => { const b = labelled(body(f), 'modified ' + path); assert.ok(b, 'file row ' + path); b.props.onclick(); };

test('path search filters the actual loaded change list case-insensitively', () => {
  const f = fixture(); f.queries[0].callback(page([change('src/a.js', 1), change('docs/b.md', 1)]));
  const input = labelled(body(f), 'Filter changed files'); assert.ok(input);
  const refreshes = f.m.refreshes;
  const dependencies = JSON.stringify(f.m.options.deps());
  input.props.oninput({ target: { value: 'SRC/' } });
  assert.equal(f.m.refreshes, refreshes, 'typing does not replace the focused search input');
  assert.equal(JSON.stringify(f.m.options.deps()), dependencies, 'unrelated application renders do not replace the focused input after typing');
  assert.equal(f.fills.length, 1, 'only the result list is updated');
  assert.match(text(body(f)), /a\.js/); assert.doesNotMatch(text(body(f)), /b\.md/);
  input.props.oninput({ target: { value: 'nothing-here' } });
  assert.match(text(body(f)), /No matching/i);
  input.props.oninput({ target: { value: '' } });
  assert.match(text(body(f)), /b\.md/);
});

test('refresh from diff retains its Session and path, and drops obsolete same-path reads', () => {
  const f = fixture(), path = 'src/file.js';
  f.queries[0].callback(page([change(path, 1)]));
  choose(f, path); const old = f.queries[1];
  f.current.target = { ...target, session_id: 'session-b' };
  refresh(f); const listing = f.queries[2]; assert.equal(listing.spec.target.session_id, 'session-a');
  listing.callback(page([change(path, 2)]));
  const latest = f.queries[3]; assert.equal(latest.spec.target.session_id, 'session-a');
  assert.equal(latest.spec.source.change_ref.version, 2);
  latest.callback(diff(path, 'new content'));
  old.callback(diff(path, 'obsolete content'));
  assert.match(text(body(f)), /new content/); assert.doesNotMatch(text(body(f)), /obsolete content/);

  refresh(f); f.queries[4].callback(page([change(path, 2)])); const sameOld = f.queries[5];
  refresh(f); f.queries[6].callback(page([change(path, 2)])); const sameNew = f.queries[7];
  sameNew.callback(diff(path, 'newest content')); sameOld.callback(diff(path, 'stale same-ref'));
  assert.match(text(body(f)), /newest content/); assert.doesNotMatch(text(body(f)), /stale same-ref/);
});

test('refresh returns to the list with an explanation when the selected file disappears', () => {
  const f = fixture(), path = 'src/gone.js';
  f.queries[0].callback(page([change(path, 1)])); choose(f, path); const old = f.queries[1];
  refresh(f); f.queries[2].callback(page([change('other.js', 2)]));
  assert.match(text(body(f)), /no longer/i); assert.match(text(body(f)), /other\.js/);
  old.callback(diff(path, 'late')); assert.doesNotMatch(text(body(f)), /late/);
});

test('closed panels ignore late list and diff replies', () => {
  const f = fixture();
  f.m.options.onClose();
  f.queries[0].callback(page([change('file.js', 1)]));
  assert.equal(f.queries.length, 1);
  assert.equal(f.m.refreshes, 1, 'a closed panel is not repainted');
});

test('returning to the list ignores an in-flight diff and keeps the filter', () => {
  const f = fixture(), path = 'src/file.js';
  f.queries[0].callback(page([change(path, 1), change('docs/other.md', 1)]));
  labelled(body(f), 'Filter changed files').props.oninput({ target: { value: 'src' } });
  choose(f, path); const old = f.queries[1];
  labelled(head(f), 'All changes').props.onclick();
  old.callback(diff(path, 'late diff'));
  assert.match(text(body(f)), /file\.js/);
  assert.doesNotMatch(text(body(f)), /other\.md|late diff/);
  assert.equal(labelled(body(f), 'Filter changed files').props.value, 'src');
});

test('binary, stale and refreshed-version facts are not rendered as an empty ordinary diff', () => {
  const f = fixture(), path = 'asset.bin';
  f.queries[0].callback(page([change(path, 1)])); choose(f, path);
  const response = diff(path, '');
  Object.assign(response.data, { binary: true, stale: true, versions_refreshed: true });
  f.queries[1].callback(response);
  assert.match(text(body(f)), /binary/i);
  assert.match(text(body(f)), /stale/i);
  assert.match(text(body(f)), /versions.+refreshed/i);
});
