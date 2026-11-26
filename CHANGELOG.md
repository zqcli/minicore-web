# Changelog

## 0.12.16 — 2026-11-26

- Hide automatically delegated child/grandchild Sessions from the sidebar (access
  them through Async Tasks above the composer, `/tasks` or `Cmd/Ctrl+B`) and
  remove the redundant topbar Tasks button and desktop New Session icon.
- Flatten Async Tasks across the full root delegation scope (direct L1 children
  and nested L2 grandchildren), retaining observed associations across ephemeral
  `memory` child lifecycles, displaying explicit task names (`name` + `#id`) and
  showing dispatcher attribution (`from Main` / clickable `from <name> (#id)`).
- Unify global Web UI/UX: replace the green `Auto` pill with a borderless ghost
  control matching all composer actions, give the desktop composer a taller, more
  balanced height, harmonize the editor-top Tasks strip and `Task result received`
  timeline strips, and converge radii to a 3-tier token scale (`8`/`12`/`16px`).
- Redesign the Async Tasks workspace into a full-canvas desktop split view and
  edge-to-edge mobile Master → Detail flow with status filter chips, compact task
  cards, keyboard `↑`/`↓` switching, inline header toolbar, deduplicated
  collapsible task prompt, unified work/tool/thinking styling, single-line
  auto-growing composer, parent-delivered result fallback, and null-state guards.
- Accept both `ws://` and `wss://` Host URLs, retaining existing credential/query/
  fragment validation. Set the local default to `ws://127.0.0.1:8443/`.
- Align package, About display and Service Worker static cache version to
  `0.12.16` alongside `minicore-host` and `minicore-tui`.

## 0.12.15 — 2026-11-26

- Add an editable `Host URL` (`wss://...`) input on the sign-in screen so a
  single static deployment can connect to standalone MiniCore Host 0.12.15 or
  on-demand `minicore-tui` `/remote` sessions (including reverse-proxied /
  Cloudflare-proxied WSS endpoints). Pre-fill from `?host=wss://...` or the
  tab's `sessionStorage` while strictly rejecting insecure `ws://` URLs and
  never accepting access keys in URLs.
- Align package, About display and Service Worker static cache version to
  `0.12.15` alongside `minicore-host` and `minicore-tui`.

## 0.1.4 — Unreleased

- Align live Working/settled Worked groups with TUI user-run boundaries, including
  final reasoning, bounded latest-step previews and search expansion.
- Add a searchable desktop/mobile Async Tasks workspace backed by native
  delegation associations, independently observed child conversations and
  isolated child drafts with explicit steer/follow-up and uncertain-send review.
- Preserve association metadata through live state and canonical history; expose
  task dispatch/navigation links and compact only reliably linked completion
  notices while retaining exact source, Copy, Find and export content.
- Expose distinct native pause/load/unload/close controls with original-target,
  read-only and save-work guards; keep close separate from confirmed deletion.
- Filter workspace changes and refresh both lists and diffs without accepting
  obsolete asynchronous results or retargeting an open panel.
- Guard likely single-line slash typos with arguments without clearing drafts
  or auto-correcting; preserve literal paths and multi-line prompts.
- Keep unconfirmed child messages out of the parent composer, retain old-instance
  messages for inspection and recover baseline output independently of history
  failures; coalesce in-flight tool reads and preserve failed-refresh content.
- Keep Host pinned to 0.12.11; no adjacent TUI/Host changes or unpublished
  byte-zero retry protocol assumptions are imported.

## 0.1.3 — Unreleased

- Expose paused scheduling after a failed Turn with an explicit original-Session
  Resume action in the status strip and Session menus. Also expose recovery for
  preparation/history blockers with auto scheduling. Read actual Host state
  after acceptance; never resume implicitly or resend queued input.
- Show the active native model retry phase and attempt budget, clearing stale
  Turn/Load state without adding frontend execution retries.
- Scope tool expansion, grouped-read keys, search opening and accepted-denial
  markers to complete native ownership and Turn identity. Reject ambiguous or
  mismatched full-output sources instead of selecting a reused bare ToolCallId.
- Keep Agent-origin messages visible and exact without treating them as user
  instructions that reset or split work folds. Preserve real user-steer grouping.
- Normalize answered-tool completion consistently and retain the fixed Host
  0.12.11 / SPEC 4.11.6 baseline. Advance static cache metadata to 0.1.3.

## 0.1.2 — 2026-11-25

- Validate against fixed MiniCore Host 0.12.11 / SPEC 4.11.6 at revision
  `6badd94e91a8e1ebf6aa04d67dd6e34898ad79cb`; update deployment guidance,
  CI and static cache metadata without changing the native WSS protocol.
- Preserve queued and historical message provenance. Only user-authored queued
  inputs offer edit/delete controls; Agent inputs are counted separately and
  never recalled or resent as user drafts. Live, reopened and exported messages
  label Agent provenance rather than attributing internal results to You.
- Accept overlapping output repair reads when live deltas have already filled
  the gap; retain real stalled-read failures and ignore abandoned read results.
- Preserve buffered tool output across history rebuilds and keep retained completed
  Turns outside the loaded history window from appearing as live tail content.
- Use the current connection's operation grant during reconnect initialization;
  preserve leading U+FEFF in exact output and permit explicit failed-read recovery.
- Canonicalize temporary test paths before configuring Host so real WSS and
  browser directory tests use the same native paths on macOS and Linux.
- Update the test-only `ws` dependency to 8.23.0 to remove reported memory
  disclosure and memory-exhaustion advisories. Browser WSS remains native.

## 0.1.1 — 2026-11-16

- Validate against fixed MiniCore Host 0.12.5 / SPEC 4.11.4; update deployment
  guidance and real-Host fixtures to `--config-dir` with separate storage.
- Preserve historical failure reasons, native upstream diagnostics and full
  copies/exports; add browser-native last-error recall with original targets.
- Coordinate Session catalog reads, retain refresh demand and preserve newer
  observed state across late summaries, rename and deletion.
- Report asynchronous manual compaction failures once for their original Session
  and expose their actual cause in Context.
- Keep stable short Session IDs visible and bound tool/error preview text while
  retaining explicit access to complete results.
- Page large full tool output without altering its text, and keep Copy/export
  complete so a huge wrapped line cannot block the reading panel's layout.
- Keep Context panels bound to their original target, refresh open menu state and
  protect global keyboard shortcuts during IME composition.
- Preserve browser-specific send/steer/follow-up keys, native editing, reasoning
  line boundaries, incremental rendering and desktop/mobile interactions.

## 0.1.0 — 2026-11-14

- Extract the original minicore-tui 0.9.9 webpage into an independent static application;
  retain its CSS, rendering, keyboard controls and mobile layout.
- Replace the removed Phone wire protocol with authenticated MiniCore Host WSS JSON-RPC,
  native subscriptions, source identities, history pagination and UTF-8 output recovery.
- Migrate conversations, streaming, tool cards, approvals, input queues, cancellation,
  workspace files and diffs, session controls, model/reasoning changes and compaction.
- Add minimal Agent selection and explicit first-Agent bootstrap, using deployed defaults
  and the user-selected workspace.
- Integrate Host 0.11.1 `workspace.roots`, `workspace.list` and `workspace.mkdir`.
- Preserve read-only connection semantics and captured action targets; never automatically
  retry business writes after uncertain delivery.
- Keep credentials scoped to a browser tab and endpoint; cache only application assets.
- Add deterministic protocol/projection tests, actual-Host WSS integration, desktop/mobile
  Chromium scenarios, static builds and CI.
