# MiniCore Web

## Local WS configuration

- Accept `ws://` alongside `wss://` and default to `ws://127.0.0.1:8443/`.
  Keep existing URL and access-key handling; add no whitelist, fallback or retry.
- Verify module checks, unit tests, build and Chromium sign-in/prefill. The actual
  Host port is not listening; authenticated TUI connection awaits `/remote`.

## 0.1.4 TUI parity — local implementation

- 2026-11-26: compare the current TUI 0.12.12–0.12.14 working-tree UI with
  Web `dev` at `2ba2b9b`. Preserve Web's three existing unpushed commits and all
  adjacent dirty TUI/Host work. Keep Host 0.12.11 / SPEC 4.11.6 pinned to
  `6badd94e91a8e1ebf6aa04d67dd6e34898ad79cb`; real WSS confirms its existing
  native associations support this Web-only implementation.
- Add immediate Working/Worked groups; preserve final answer/reasoning semantics,
  incremental Markdown, search, bounded previews and visible recovery notices.
- Retain native delegation metadata and add a searchable responsive Tasks
  workspace with independent child observation/history, stable native selection,
  isolated versioned child drafts, original-target steer/follow-up, approval
  navigation and explicit unknown-acceptance handling. Internal completion text
  is compact only when parent and child/source match; exact original content and
  source remain available through existing actions, Find and export.
- Add distinct original-target pause/load/unload/close controls (not synthetic
  completion or delete), filtered/refreshed Changes, captured Context and native
  parent navigation. Guard likely slash-command typos with arguments locally;
  preserve literal paths and multiline prompts.
- Red/green regressions expose dropped live/canonical delegation metadata,
  placeholder tool arguments overriding canonical calls, closed child recovery
  notices, and native save ownership after an idle Turn. Independent review also
  exercises incarnation changes with unconfirmed task messages, coalesced tool
  reads, failed history alongside readable baseline output and nonempty failed
  refreshes; each is corrected with a regression, not a business replay.
- Three disjoint implementation sessions and an independent review session were
  explicitly requested with `cus-resp/gpt-6.1-terra`, `max` reasoning; these are
  requested settings, not independent runtime attestation. The coordinator
  owns integration, specification, real-Host/browser acceptance and delivery.
- Baseline: 42 module/import checks, 177 unit/UI cases, 12 actual TLS/WSS
  integration tests and 12 Chromium scenarios pass. Final commands, results,
  full feature matrix, screenshot paths and intentional limits are recorded in
  [the TUI/Web parity report](docs/tui-web-parity.md).
- Build/package/About/static-cache metadata is 0.1.4 with no new dependency.
  No push, tag, deployment, production restart or data-root change is performed.
  The controlled model fixture is not an external-provider validation; Safari,
  physical mobile IME and remote CI are not claimed.


## 0.1.3 native controls and identity adaptation — verified local delivery

- 2026-11-26: inspect Web `dev` at local `59d461b`, including its existing
  unpushed 0.1.2 adaptation. Remote Web `dev` remains `d4ae0bf`; remote Host
  `dev` remains `6badd94e91a8e1ebf6aa04d67dd6e34898ad79cb` (0.12.11 /
  SPEC 4.11.6), and remote TUI `dev` is `7d1a70a`. Preserve all adjacent
  uncommitted Host/TUI changes; their 0.12.14 working-tree version changes are
  not a released backend or a new immutable pin.
- Read the native ownership, retry, scheduling and delegation contracts. Keep
  the browser's existing layout and controls rather than transplanting terminal
  run groups. Do not guess a new output attempt from byte-zero replay.
- Confirmed scope: explicit failure-pause recovery through `session.resume`,
  current-Turn native retry progress, complete tool identity in presentation and
  output reads, and Agent-origin inputs that do not split user work folds.
  Native delegation lifecycle cards remain a separate presentation enhancement;
  no child lifecycle is inferred from successful startup tool execution.
- Two independent sessions requested with `cus-resp/gpt-6.1-terra`, `max`
  reasoning audit Host contracts and TUI behavior, then implement disjoint
  state/action and browser UI paths. These are requested tool settings, not
  independent runtime attestation. The coordinator owns specification, pure
  helpers, real-Host/browser regression coverage and combined verification.
- Baseline checks completed against the clean ignored `.cache/host` checkout
  at the fixed Host revision: 39 module/import checks, 145 unit/UI cases, 10
  real TLS/WSS integration tests and 8 desktop/mobile Chromium scenarios pass.
  Model replies are explicitly controlled; Host owners and tools are real.
- Implementation adds explicit original-target recovery for both paused and
  blocked Sessions, native retry phase/budget projection, complete tool UI/read
  identity, and Agent-result fold boundaries. About/package/static-cache metadata
  is 0.1.3; Host remains pinned to the same stable source.
- Red/green checks first expose both Agent message modes resetting/splitting a
  work fold, missing native retry projection and missing pause controls. Real
  Host verifies permanent failure leaves queued input unconsumed until explicit
  resume, including an action captured before navigation away.
- Cross-review finds a second recoverable case: preparation/history can block
  a Session while scheduling remains auto. Extend the same explicit control
  rather than inventing a new lifecycle. Unit checks fail before this fix; real
  WSS and Chromium verify a missing fixture workspace, accepted/unbound queued
  input, restored workspace and exactly one explicit resume/model execution.
  The second cross-review finds no substantive state/action/source regression;
  canonical history without Load and mismatched live Load receive durable tests.
- The first combined browser run exposes an old hard-coded `tlarge-preview`
  selector after tool identities become fully scoped. Update this directly
  affected locator to the actual tool row, preserving every bounded-preview,
  complete-paging and exact-copy assertion. Early new browser tests also correct
  the actual Run command accessible name, mobile unmounted navigation lookup
  and animation-frame completion waits; none of those fixture corrections
  weaken content or control assertions.
- One concurrent final integration run catches an observation synchronization
  assumption: a failure pause can precede clearing the active Turn, and separate
  subscriptions need not deliver their frames together. Gate the assertion on
  actual idle-pause native state and the application's own projected status,
  not a sleep. Also supply the newly imported pending action helper to the
  pre-existing menu DOM double. Full applicable suites pass after these fixes.

### Final combined validation

Node 24.15.0 / npm 11.12.1. The ignored `.cache/host` checkout is clean at
`6badd94e91a8e1ebf6aa04d67dd6e34898ad79cb`; its actual executable is used
below. All finite commands complete. Model SSE replies/errors are controlled;
Host owners, authenticated TLS/WSS, local filesystem/tools and browser events
are real. Fixtures close their own processes and remove temporary data.

| Command | Actual result |
| --- | --- |
| `npm ci` | Clean lockfile installation; zero vulnerabilities. |
| `npm run check` | 42 JavaScript modules and relative imports pass. |
| `npm test` | 177 pass; 0 fail, skipped or cancelled. |
| `npm run build` | Static `dist/` built for Web 0.1.3. |
| `npm audit` | Zero vulnerabilities. |
| `MINICORE_HOST_BIN="$PWD/.cache/host/target/debug/minicore-host" npm run test:integration` | 12 real TLS/WSS tests pass; 0 fail, skipped or cancelled. |
| `MINICORE_HOST_BIN="$PWD/.cache/host/target/debug/minicore-host" npm run test:browser` | 12 Chromium scenarios pass; 0 fail, skipped or cancelled. |
| `git diff --check` | Passes. |

- New browser evidence includes `native-retry-waiting-{desktop,mobile}.png`,
  `native-session-paused-{desktop,mobile}.png`,
  `native-reused-tool-identity-desktop.png` and
  `native-auto-scheduling-blocked-desktop.png` under ignored `test-results/`.
  They accompany actual control/content assertions, not a claim of independent
  pixel-by-pixel visual review.
- New pure checks cover user/Agent fold boundaries, selector-safe scoped keys,
  search and accepted-denial attribution, captured menu actions, read-only/
  pending/closed/stale-host guards, native retry baselines and clearing, and
  ambiguous/mismatched/canonical output sources. Synthetic stale-Load tests are
  client contract checks, not claims that stable Host emits those interleavings.
- Browser fixtures serve `web/`; the separate static build succeeds. This run
  does not certify production deployment, offline/subdirectory PWA operation,
  physical Safari/IME, a live external model provider, or every storage failure.
- Only Web files are changed and locally committed. No push, tag, release,
  production restart, external write or existing data-root mutation is included;
  adjacent Host/TUI changes and the earlier unpushed Web commits are preserved.


## 0.1.2 Host adaptation — verified local delivery

- 2026-11-25: clone Web `dev` at `d4ae0bff62c1f3ef2692f962ad5705eafc36f7c2`
  into a sibling of minicore-tui. Preserve all pre-existing uncommitted TUI and
  Host changes; implementation is limited to this Web repository.
- Companion backend: Host 0.12.11 / SPEC 4.11.6, exact revision
  `6badd94e91a8e1ebf6aa04d67dd6e34898ad79cb`. A read-only remote `dev` lookup
  confirmed that revision. Build a separate clean checkout at `.cache/host`
  with `cargo +1.90.0 build --package minicore-host --locked`; do not validate
  against the adjacent Host's modified sources or its pre-existing binary.
- Scope: update the documented/CI Host pin and Web patch/cache metadata, retain
  native queued/history message provenance, and prevent internal Agent messages
  from entering user edit/delete/resend flows. Keep the existing Web layout,
  native WSS, incremental rendering, browser keys and mobile behavior.
- The specification was updated before the provenance implementation. The
  requested `gpt-6.1-terra` / `max` workers could not start because the model is
  not configured. Independent workers instead inherit the available model with
  requested `max` reasoning; effective runtime parameters are not independently
  attested. Workers own disjoint implementation and verification paths.
- Baseline: Node 24.15.0 / npm 11.12.1; 107 unit/UI cases pass. The first real
  integration run passes 6/7 and all seven browser cases fail during directory
  selection because macOS maps temporary `/var/...` paths to `/private/var/...`.
  Canonicalize the fixture directory before configuring Host, retaining the
  exact assertions and actual native paths. After that repair, all seven
  existing WSS and seven existing Chromium scenarios pass on the fixed Host.
- Install the matching Playwright 1.62.1 Chromium revision 1234 locally. These
  browser checks run successfully here; the older 0.1.1 socket restriction below
  is historical, not a blocker in this run. Screenshots remain local under the
  ignored `test-results/` directory.
- `npm ci` initially reports `ws` advisories GHSA-58qx-3vcg-4xpx and
  GHSA-96hv-2xvq-fx4p. Update only the test client's `ws` to exact 8.23.0;
  `npm audit` then reports zero vulnerabilities. Production browser WSS remains
  the browser's native implementation.
- Do not copy the adjacent unpublished Host/TUI partial-output retry behavior:
  fixed Host 0.12.11 retries transient model failures only before visible output
  or usage. A byte-zero range alone does not identify a new attempt and must
  continue to support ordinary replay/repair without clearing accepted content.
- Additional confirmed Web boundaries: overlapping output reads incorrectly
  install a permanent recovery fault; old asynchronous reads project after
  navigation; canonical tool-call rebuilds discard accepted live output; a full
  retained baseline can append completed off-window models as live tail rows;
  reconnect initialization temporarily consults the previous rendered operation
  grant; default UTF-8 decoding strips a leading U+FEFF from exact text.
  These are presentation/observation defects, not missing Host execution features.
- The output-race regression first fails 7/10 cases; the captured-request-start
  check and current-connection/observation guards make all ten pass. A further
  four cases expose that a healthy subscription cannot explicitly recover a
  timed-out read. Preserve genuine faults, provide Refresh view, and retry only
  observation reads after an explicit fresh Session snapshot.
- Local commit `3bf20a1` contains the independently validated canonical fixture
  repair. Remaining implementation and documentation are committed only after
  combined final validation. No remote push or release tag is part of this task.
- The service-worker version update initially exposes an obsolete 0.1.1 cache
  expectation; update the owned-cache fixture for 0.1.2 without weakening cache
  isolation. The first new delegation test incorrectly assumes provider content
  is a bare string; read actual text parts and verify native task/source history.
  The initial browser Agent-dialog locator omits its accessible timestamp suffix;
  match the real accessible name while retaining exact source/body assertions.
- The readiness/BOM worker later fails with `InvalidProviderResponse` before
  creating files. The coordinator takes over those edits and their red/green
  regressions instead of claiming the delegated work succeeded. An independent
  provenance review reports no substantive defect; the coordinator additionally
  checks the baseline repair does not hide previously live partial output or
  retained output lacking a native history position.

### Final combined validation

All commands below complete against the combined 0.1.2 source tree. Independent
Host fixtures use separate temporary configuration/storage/workspaces and close
their processes; only model/provider replies are controlled.

| Command | Actual result |
| --- | --- |
| `npm ci` | Clean lockfile installation succeeds; zero vulnerabilities. |
| `npm run check` | 39 JavaScript modules and relative imports pass. |
| `npm test` | 145 pass; 0 fail, skipped or cancelled. |
| `npm run build` | Static `dist/` built for Web 0.1.2. |
| `npm audit` | Zero vulnerabilities. |
| `MINICORE_HOST_BIN="$PWD/.cache/host/target/debug/minicore-host" npm run test:integration` | 10 real TLS/WSS tests pass; 0 fail, skipped or cancelled. |
| `MINICORE_HOST_BIN="$PWD/.cache/host/target/debug/minicore-host" npm run test:browser` | 8 desktop/mobile Chromium scenarios pass; 0 fail, skipped or cancelled. |
| `git diff --check` | Passes. |

- New WSS checks exercise native automatic 503 retry in the original Turn/Load/
  response (one Web input), a failed local read with its real reason, and default
  Agent/Session creation with inherited configuration and child provenance.
- The new browser case gates the real parent while a real child finishes,
  verifies the Agent-only pending count, live source label and absence of user
  edit/delete/resend actions, then checks exact clipboard text/source after
  Session navigation and a page reload. Successful local screenshots include
  `provenance-agent-{queued,actions,history}-desktop.png` in `test-results/`.
  Existing desktop/mobile behavior scenarios also pass; screenshots are artifacts,
  not a claim of pixel-by-pixel visual comparison.
- New deterministic module checks expose legal overlapping range-read races,
  stale navigation/reconnect results, explicit observation-only recovery and persistent
  faults, 120-record history windows, canonical ToolResult precedence, current
  connection permissions, leading U+FEFF, and native input provenance. These
  synthesize exact client interleavings; they do not assert arbitrary Host order.
- Browser fixtures serve `web/`; the independent static build passes, but this run
  does not establish production deployment, subdirectory/offline PWA operation,
  process-restart durability, every compaction/tool boundary, or live external
  provider behavior. Physical Safari/IME and OS keyboards remain unverified.
- No remote push, release tag, deployment, production Host restart or existing
  data-root change occurs. Adjacent Host/TUI work remains untouched. The clean
  `.cache/host` checkout and generated build/test artifacts remain ignored.


## 0.1.1 upgrade — delivered and verified

- 2026-11-16: user authorized the Web upgrade following the read-only TUI/Web
  review. `SPEC.md` records the behavior before implementation. Release:
  0.1.1; companion Host 0.12.5 / SPEC 4.11.4, fixed revision
  `355d4b8bac4a3a634cd83a49fbf33fea7b67a262`.
- Scope: Host launch/CI baseline, complete historical and recalled errors with
  original targets, coordinated Session catalog, asynchronous compaction failure,
  stable short Session IDs, bounded previews, captured Context/menu state and
  global IME guards. Preserve browser keyboard, native editing and WSS ownership.
- Three workers requested with `gpt-6-astra`, `max` reasoning own disjoint state,
  rendering and browser UI paths. Effective runtime settings are not independently
  attested. The coordinator owns specification, deployment, test fixtures and
  combined real-Host/browser validation.
- Design-first checkpoint: local `31c74198304c89a1787425ff3134f3c7dc21e711`,
  published Git object `8937fce4daae5525a84c81a866a37ad0b2a08ff2`, identical tree
  `f03b6cf653ccbaf0fc84d1de7be7031987ecd690`. The implementation follows it; no
  published history is rewritten and `main` is unchanged.
- Implemented all scoped changes. Tool preview is limited to 20 lines / 4096
  UTF-16 units, collapsed failure preview to 3 lines / 2048 units, without
  splitting Unicode scalar values. Full output retains final newlines; explicit
  Open/Copy/export includes complete observed text, with partial data labelled.
  Native partial/recovery notices remain visible outside automatic work folds.
- Local verification: Node 24.22.1; 32 JS modules/imports checked, 107 unit/UI
  cases passed, static build passed, seven real Host TLS/WSS integration cases
  passed, no failures or skipped cases. The upgrade adds 43 unit/UI regressions
  and three real-WSS cases to the original suites.
- WSS acceptance additionally exercises native upstream HTTP failure through
  live state/fresh history/export, Responses reasoning part/item boundaries,
  and original-target manual compaction failure while another Session is viewed.
  The Host executable was built with Rust 1.90.0 from the exact fixed source
  above. Model responses/errors come only from explicitly controlled local
  fixtures; no real provider credentials or live-provider result are involved.
- Seven browser scenarios are committed (two retained, five new). They exercise
  desktop/mobile behavior, complete error history, same-title and renamed
  Sessions, captured Context, live menu state/focus, read-only/disconnect,
  composition guards and send/steer/follow-up keys, a 1.4 MB Unicode tool result,
  and background compaction error recall/Copy. Local Chromium launch is blocked
  by `socket() failed: Operation not permitted`; actual browser execution was
  verified in CI. Synthetic composition flags do not certify a physical keyboard,
  macOS/Safari or a specific system IME.
- Real Chromium exposed a full-output layout issue beyond the bounded card:
  opening one 1.4 MB Unicode line blocked the click for more than 15 seconds.
  Specification commit `49e9e1b4ef37c2e9b7f866312a99c0de7751aea2` precedes
  the fix in `126955a3dce94cc8ba48cd34679cab9f10c718e9`. Full tool output now
  uses exact reading pages of at most 16384 UTF-16 units, without splitting a
  Unicode scalar or inserting whitespace; Copy/export retain the whole text.
  Native UTF-8 repair offsets remain unchanged. The browser walks all 37 pages,
  reconstructs the exact native tool JSON, verifies full clipboard text, changes
  Wrap, uses Previous/Next on desktop and mobile, and resumes composer editing.
- Initial CI failures are retained as evidence: run 43775108405 exposed a drawer
  measurement without waiting for its opening transition and an automatic compaction
  request mistaken for a normal model request; the assertions remain intact after
  correcting these test prerequisites. Runs 43775781148 and 43776176171 isolated
  the actual full-output issue. Run 43776950937 passed full-output acceptance but
  failed a focus assertion without synchronizing with the sheet's initial
  animation-frame focus; controlled callbacks reproduced that competing focus.
  The test now waits for initial dialog focus before exercising refresh preservation;
  it still requires Rename focus to survive the running-to-idle update.
- Final functional checkpoint:
  `6397f01c2aef56681e3123790cc4ac2dfa87d897`, tree
  `3aa13d28a3e66c759faa8e2f5461d2e0fef5844c`.
  [CI run 43777406539](https://github.com/zqcli/minicore-web/actions/runs/43777406539)
  passed on Ubuntu 24.04 / Node 22.23.4: the
  [static job](https://github.com/zqcli/minicore-web/actions/runs/43777406539/job/133006725106)
  and [real Host plus Chromium job](https://github.com/zqcli/minicore-web/actions/runs/43777406539/job/133006724886)
  passed all 107 unit/UI, seven real TLS/WSS integration and seven browser cases,
  with zero failures and zero skipped cases. Static checks and build also passed.
- [Screenshot artifact 14187146259](https://github.com/zqcli/minicore-web/actions/runs/43777406539/artifacts/14187146259)
  contains 14 PNGs. Desktop/mobile Session identities, disconnected menu, reasoning
  boundaries, complete original-target error details and desktop/mobile paged
  output were visually checked. Finite animations are disabled for stable captures.
  The artifact SHA-256 is
  `622865b25f92ef48f11933d58bf538d97297bf60b402a439d69e3ccfda4d7018`.
- Web release metadata, About display and static cache are 0.1.1. Changes are
  published to `dev`; `main` remains `59febf234b2c37b1358963513b24e94824bcbbb6`.
  Deployment guidance requires the separately upgraded Host and its configuration
  directory. No production Host restart or external static-site deployment is
  part of this repository delivery.

## 0.1.0 delivery record

## Goal

Migrate the existing MiniCore webpage into an independent static browser client,
preserving its UI while using MiniCore Host WSS and native owner contracts.

## Baselines

- Web UI: minicore-tui 0.9.9; source `2451d7289214385e3d21b46174b36f32a41dce45`.
- Initial Host: 0.11.0, `32f074c57868533af81b0c6491440bae24b872c8`, SPEC 4.10.2.
- Authorized Host extension: SPEC first, then `workspace.roots/list/mkdir`.
- Work branch: `dev`. First Web release: 0.1.0.

## Implemented

- Preserved the original CSS byte-for-byte, along with incremental Markdown,
  tool cards, desktop controls, mobile sheets, keyboard behavior and scroll anchors.
- Replaced the Phone wire layer with native authenticated WSS JSON-RPC,
  subscriptions, source-aware projection, backward history and UTF-8 range repair.
- Migrated Session actions, Agent selection/first bootstrap, approvals, queues,
  cancellation, workspace files/diffs, model/reasoning and manual compaction.
- Added the three Host directory methods through SPEC-first Host work. The
  companion Host source is `a0b560ee59c9b04057361ede2757e99f21295613`
  (0.11.1, SPEC 4.10.3); CI checks out this fixed source.
- Preserved original action targets and connection identities across navigation
  and reconnect. A later observation failure does not erase an accepted receipt.
  Partial first-Agent creation reuses the published Agent on the next explicit Start.
- Ported 28 applicable renderer regressions and added native transport/projection,
  lifecycle, directory, Windows-path and service-worker coverage.

## Validation and publication

- 2026-11-14: local syntax/import checks, static build and 64 unit/UI cases pass.
- Four integration cases pass against a real Host subprocess, trusted TLS/WSS,
  storage, Git workspace and local tools. They cover the application workflow,
  approvals and real writes, queues/removal/cancellation, compaction, new-Session
  lifecycle/deletion, read-only connections and canonical history.
- The model SSE endpoint is a controlled local fixture, not a live external
  provider. No live-provider result is claimed.
- Desktop/mobile Chromium scenarios and fixed-source Host integration pass in
  CI. The local desktop Chromium launch remains blocked by the runtime's
  process/socket restrictions; browser execution was verified remotely.
- Real Chromium first-bootstrap scenarios exposed a missing-Session access in
  operation dispatch. [The Session guard fix](https://github.com/zqcli/minicore-web/commit/452e9d5dbd3af571f9f7d4d4a700b8566db478b2)
  preserves the captured native target. [The mobile drawer test](https://github.com/zqcli/minicore-web/commit/42014d87c39418f42dc0c5d283a9db69d58730f3)
  now waits for the drawer to become hidden and checks that `main.inert` is false.
- Verified functional checkpoint:
  `42014d87c39418f42dc0c5d283a9db69d58730f3`, tree
  `2cc0a4b138081687b5c6109a844c96d2b535a5db`.
  [CI run 43555928972](https://github.com/zqcli/minicore-web/actions/runs/43555928972)
  completed successfully: the [static job](https://github.com/zqcli/minicore-web/actions/runs/43555928972/job/132328646121)
  and [real Host plus Chromium job](https://github.com/zqcli/minicore-web/actions/runs/43555928972/job/132328646511)
  passed all 64 unit/UI, four real Host TLS/WSS integration and two desktop/mobile
  Chromium cases, with no skipped cases. The Host pin remains
  `a0b560ee59c9b04057361ede2757e99f21295613` (0.11.1, SPEC 4.10.3).
- [Screenshot artifact 14098740699](https://github.com/zqcli/minicore-web/actions/runs/43555928972/artifacts/14098740699)
  contains four PNGs. Desktop streaming/restored views and mobile
  conversation/drawer views were visually checked. The original CSS remains
  byte-identical; the frontend migration scope is unchanged.
- The GitHub connector publishes the locally checked trees in their original
  logical order. Commit metadata can differ from local preparation; tree hashes
  are checked before moving `dev`, with no force update or published-history rewrite.
- Backend and frontend workers were explicitly requested with `gpt-6-astra`,
  `max` reasoning, in parallel. Runtime settings are not independently attested.
