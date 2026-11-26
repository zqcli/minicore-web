# MiniCore Web specification

Design baseline: **0.1.4, 2026-11-26**. This document specifies the independent
browser client. The matching backend is **MiniCore Host 0.12.11 / SPEC 4.11.6**,
fixed source `6badd94e91a8e1ebf6aa04d67dd6e34898ad79cb`.

## 1. Ownership and deployment

- Host owns Agents, Sessions, Turns, input queues, configuration, approvals,
  tools, persistence and operation rights. Web observes native facts and owns
  presentation, local drafts and browser preferences. It uses authenticated
  native WebSocket JSON-RPC (`ws://` or `wss://`) without a proxy protocol or
  a second execution scheduler.
- A separately deployed Host must be upgraded independently of minicore-tui.
  Launch Host with `--config-dir <directory>` containing `host.json`; `agents/`
  and `roles/` may be absent. Web may still explicitly bootstrap a dynamic Agent
  from its public `initial_agent` configuration when the Host is empty.
- Web deployment `config.json` remains separate from the Host configuration
  directory. It contains no credentials. Host rejects unsupported old data
  formats; the client does not migrate storage, negotiate versions, downgrade
  protocols or rewrite configuration on reconnect.
- Preserve native Host/incarnation/Agent/Session/Load/Turn/response/tool
  identities. Capture action and panel targets before asynchronous work.
  Navigation cannot retarget pending actions. Accepted, completed, persisted,
  failed and unknown delivery remain separate facts.
- Connection recovery reads observations; it never retries business writes,
  restores execution or takes operation rights from another connection. Read-only
  users may read and edit local drafts. Native operation guards remain authoritative.
- The current connection's `can_operate` grant is authoritative for action
  guards even while catalog initialization reads are pending. A previous
  connection's rendered permission must not authorize new writes.

## 2. Complete errors and original targets

- Live failures retain the complete native Fault message. Historical failed
  Turns use the native persisted `reason` when no live Fault is available.
  Viewing, reopening, history pagination and export preserve that cause and
  actual outcome. A string reason does not create a fictitious Fault type/code.
- Show optional native upstream `http_status`, `provider_type`, `provider_code`
  and `request_id` only when provided. These are direct Fault `details` fields;
  the browser does not parse them out of the message or invent missing values.
- Keep the most recent error in memory with its original native target and
  operation identifiers, when available. A browser-native details sheet and Copy
  action allow recall after a toast is dismissed. A failure from A still names A
  while B is selected; attribution never uses the current Session as a substitute.
  Clear this local diagnostic on sign out or changing Host. It is not persisted
  in public configuration or the service-worker cache.
- Toasts and collapsed error views use bounded display copies. Expanded details,
  explicit full output/copy and exports retain the complete source message.
  A stale/unknown receipt is not relabelled as a confirmed execution failure.

## 3. Session catalog and native state

- All catalog refresh callers share one in-flight read. A request for another
  refresh during that read is retained and serviced after it; callers can await
  the resulting read. A request from a previous connection cannot install data
  into the new connection or clear that connection's pending work.
- Catalog metadata must not roll back after a rename/update or a newer catalog.
  Installing a directory snapshot reapplies already observed native Session state
  for the same identity instead of replacing newer running, interaction, metadata
  save or deletion facts with an older summary. Reuse native revision/load merge
  rules; introduce no independent execution lifecycle or invented revision clock.
- Deleted/reclaimed Sessions are removed according to owner facts. Refreshes do
  not resurrect them or make navigation cancel unrelated work. Background counts
  and the active view derive from the same observed facts.
- A Session row always includes a stable, separate short ID beside the title.
  The title may truncate on narrow screens; the ID does not shrink away. The full
  identity remains accessible and Copy session id retains the full native ID.
  Equal titles, title changes and reordered rows never change operation targets.

### Paused scheduling and model retries

- A failed Turn may leave scheduling paused; preparation/history faults may
  instead block a Session while scheduling remains auto. Keep either fact visible
  even without active work, and offer an explicit **Resume session** action in
  the status strip and Session menus. It targets the captured native Session, respects operation
  rights and pending actions, and sends one `session.resume` request. Sending a
  new message, navigation or reconnect never implicitly resumes scheduling.
- A resume receipt reports acceptance and actual scheduling/blocking facts, not
  proof of a running Turn. Refresh native observations; retain hard blockers and
  paused/loading states until Host actually changes them. Do not synthesize auto
  scheduling or resend queued messages.
- Project `model_retry` only from the current running Turn and Load. Show native
  waiting/requesting and attempt/max_attempts (including the first attempt).
  Clear it with native state; cancellation, compaction and interaction status
  take precedence. Do not create frontend retry timers or business retries.

## 4. Manual compaction

- An accepted `session.compact` receipt is not a successful completion.
  Observe the actual compaction result. A failed result produces one error for
  that native operation and original Session, including the full fault, whether
  the Session is current or in the background. Repeated observations do not
  repeat the notification. `compacted`, `unchanged` and `cancelled` are not errors.
- Context shows a failed compaction's actual reason even when `block_reason` is
  absent. Historical/latest facts are not described as a new in-progress task.
  An old Load/connection cannot complete a newer operation in the UI.

## 5. Transcript and preview boundaries

- Preserve Host reasoning part/item boundaries exactly. Tokens within one part
  concatenate; real boundaries are supplied by Host. Web does not insert a line
  break per delta, guess boundaries from headings or reconstruct old merged text.
- Exact decoded native output includes an initial U+FEFF when present; text
  decoders must not silently strip source content as a transport BOM.
- A range repair may overlap live deltas received while its read is pending.
  Merge the exact native bytes once and evaluate progress against the captured
  request start, not the buffer position after the await. Duplicate bytes do not
  mean unavailable output. Real stalled/invalid reads still report recovery
  failure. A read abandoned by navigation or connection replacement cannot
  mutate or publish into the replacement observation.
- Explicit observation recovery may retry failed output *reads* after refreshing
  the selected Session snapshot; it never resends a business operation. Persistent
  read failures remain visible and do not spin in an automatic retry loop.
- Rebuilding canonical assistant/tool-call structure reapplies already accepted
  output bytes, without overriding a completed canonical ToolResult. A retained
  completed Turn from a full baseline is not a new live tail item when it lies
  outside the loaded history window. Paging inserts its content in native history
  order once; active model/tool output remains visible while streaming.
- Tool-only empty assistant bodies do not add visible spacers. Whitespace-only
  bodies may be hidden, but actual partial/recovery notices stay visible. Preserve
  canonical block identity and meaningful whitespace inside real text.
- Tool and error previews have both a line budget and a character/byte budget
  before DOM construction. Avoid splitting a complete large result simply to
  select a few preview lines. Do not cut a Unicode scalar in half. Indicate
  truncation accurately and retain full Open/Copy/export access.
- These are UI preview budgets only; they never limit native body, stored
  history, transport frames or tool execution. Explicitly opened full details
  may contain the full text. Preserve incremental Markdown and scroll anchors.
- A full tool-output panel keeps the complete observed text, but mounts at most
  16384 UTF-16 units per reading page to avoid blocking browser layout on a huge
  single line. Page boundaries never split a Unicode scalar, add a newline,
  duplicate text or omit text. Ordinary output remains a single page. Larger
  output starts on its first page with visible page numbers and Previous/Next
  controls; Wrap applies to the displayed page. Copy and export retain the full
  original text, including its final newline. Loading the remaining native
  output rebuilds these local display pages without changing native UTF-8 offsets.

### Native tool identity

- ToolCallId is scoped to its Turn, not globally unique. Tool expansion, grouped
  reads, search opening and accepted-denial decoration use the original Host,
  incarnation, Agent, Session, Turn and ToolCall identities. An approval lookup
  must match its original Turn/Load, never the first tool with the same bare ID.
- Full-output reads require an unambiguous captured source. Cross-Session or
  ambiguous bare-ID requests fail locally rather than selecting an older tool.

### Native input provenance

- Retain native `MessageSource` on queued and bound messages. Only `user`
  inputs enter the editable/removable steer and follow-up tray. Agent-authored
  inputs remain Host-owned facts, counted separately without exposing internal
  result JSON as a user draft. Do not infer provenance from JSON text.
- Agent-authored inputs never reset or split a user work fold, whether bound
  as steer or follow-up. They remain visible with exact text/source; only real
  user instructions split runs.
- Agent-authored history is labelled as Agent input/result, not "You", in live
  views, reopen, search and export. Keep its exact text and native source identity
  accessible; do not synthesize a delivery outcome or execute its JSON.
- Reject attempts to edit/remove a known non-user queued input in the local
  action boundary, without sending `input.remove`. Never resend an Agent result
  through a user-message action.

## 6. Browser controls

- A Context panel keeps the target captured when opened. Its status, action
  enablement and reload dependencies use that target after the main view moves
  elsewhere. Already-open Session menus update connection, operation rights and
  target state without requiring the user to close and reopen them.
- Composition events (`isComposing` or legacy key code 229) cannot reach global
  Escape/stop/navigation shortcuts. Preserve native textarea/input composition,
  selection, paste and undo behavior.
- Preserve existing keyboard semantics: Ctrl/Cmd+Enter sends or steers;
  Alt/Option+Enter queues a follow-up while busy; Shift+Enter inserts a newline.
  Enter/Alt+Enter with an open completion menu retains its existing completion
  behavior. Do not import terminal ESC sequences, Ctrl+Alt+J, Option-as-Meta
  settings, terminal editor commands or process lifecycle controls.
- Keep layout, mobile drawers, sheet focus, accessibility, permission guards and
  browser-owned local preferences. First-Agent preview includes actual configured
  Agent instructions as well as Role instructions, without synthesizing either.

### TUI parity: work, asynchronous tasks and Session controls

- Fold current work from its first thinking/text/tool step into `Working`, one
  run per user instruction. Agent-origin inputs never split runs. On completion,
  keep only the final answer body outside `Worked`; its reasoning stays inside.
  Keep failures, partial-output and recovery notices accessible, preserve reader
  anchors and search expansion, and do not keep finished thinking spinning.
- `Tasks` is a searchable browser workspace, not an execution registry. Discover
  associations from native `delegations` metadata on tool states/history/inputs
  and the child's native `session.state.delegation`. Never parse a tool result's
  JSON or a message's text to invent a child link. Key each task by Host,
  incarnation, parent, origin, child and first task MessageId. Reusing a child
  Session does not merge two delegations.
- A dispatch receipt is not child completion. Derive urgency from the matching
  child's actual interaction/blocking/running facts; settled outcomes come only
  from native association `completion`. An idle or missing child with no settled
  association is pending/unknown, not successful. Old history without association
  metadata remains unlinked. State for a newer task must not animate an old one.
- Keep parent flow compact. Native delegated completion inputs may be presented
  as a small task link instead of internal result JSON; exact source/body remain
  available through details, Copy, Find and loaded-content export. Other Agent
  messages keep their existing provenance and presentation.
- Tasks preserves the parent view/draft. The selected child uses its own native
  subscription, UTF-8 output repair and fixed-window opaque-cursor history,
  without loading/resuming execution. Close obsolete subscriptions on selection,
  panel close, sign out or connection replacement; late reads never install into
  a replacement preview. Missing/released content stays explicitly unavailable.
  Baseline output repair is independent of history reads; coalesce tool metadata
  demand arriving during an in-flight read rather than dropping newer state.
  A failed refresh retains same-source observed content, explicitly noncanonical,
  including when a partial new baseline is nonempty. Successful canonical history
  replaces that retained view even if independent metadata/output reads fail;
  a failed earlier read cannot treat concurrent live growth as an older page.
- The Tasks composer has isolated per-child drafts. Send/steer and follow-up
  capture the child's full native address, respect operation rights and retain
  uncertain acceptance without automatic resend. Parent navigation cannot
  retarget writes or erase another draft. Unconfirmed task messages from a prior
  incarnation remain inspectable/copyable/discardable at their original address;
  they cannot be silently retargeted or resent. Open child/return to parent use explicit
  navigation. Approval review may open the actual child Session.
- Expose explicit pause/resume, load/unload and close as distinct Session actions;
  cancellation preserves queues and deletion remains separately confirmed.
  Receipts trigger observations, not fabricated completion. Read-only/closed,
  stale-host and pending-action guards apply to captured targets.
- Likely misspelled single-line slash commands, including arguments, are refused
  locally with a candidate suggestion and the draft retained. Do not silently
  correct or execute them; paths, nonmatching sentences and multiline prompts
  retain literal submission behavior.
- Changes supports path filtering and explicit refresh from both list and diff.
  A captured panel keeps its original Session across navigation. Replace obsolete
  async diff reads only by request identity, not by filename equality alone.
- Retain browser/mobile controls rather than terminal escape sequences. Keep the
  stable Host 0.12.11 pin: unpublished TUI byte-zero stream-reset behavior is not
  a versioned Web transport contract and is not inferred from a replayed range.

## 7. Authentication and caches

Host access keys stay in endpoint-scoped tab session storage and are cleared on
sign out. Only static application assets enter the PWA cache. No credentials,
Host configuration, WSS messages, conversation bodies or error history are cached.
The cache version changes with the Web release. Closing a tab does not stop Host.

## 8. Required verification

| Area | Acceptance |
| --- | --- |
| Startup | Fixed Host 0.12.11 starts with a real config directory, TLS/WSS and empty-Host bootstrap; no old `--config` flag. |
| Error continuity | Multi-line Unicode cause survives live output, reopen/history and export; optional fields stay native; delayed A errors remain attributed to A; recall and Copy retain full text. |
| Catalog | Deferred old read/new rename, unknown Session during pending read, running/approval before an older summary, deletion, reconnect and foreground/background navigation. |
| Compaction | Real acceptance followed by failed result, repeat observation, background target, Context cause, and successful/nonfailed results. |
| Identity | Same titles, long prefixes, rename, running/idle and narrow mobile rows keep visible stable IDs and full native targets. |
| Preview | Very large single-line Unicode and many-line output remain bounded in cards, signal truncation and preserve full data; full-output pages reconstruct the exact original text and Copy remains complete; normal tool cards and empty assistant spacing remain usable. |
| Browser behavior | Captured Context target, menus across disconnect/read-only changes, composing Enter/Escape, existing send/steer/follow-up keys, native paste, focus and desktop/mobile flows. |
| Native input provenance | Real Agent delegation results retain their source in queues and canonical history; user-only edit/delete, Agent count and labels, no user resend, exact source text in search/export. |
| Output recovery | UTF-8 overlap during deferred reads does not become a permanent fault; old results do not refresh a new view; explicit snapshot recovery retries reads only; real stalls stay visible. |
| History rebuild | Buffered tool output survives structural rebuilds; canonical results win; positioned completed baseline Turns outside a 120-record window page into native order rather than the live tail. |
| Reconnect permission | Current native operation grant, not the previous rendered grant, guards writes during delayed initialization. |
| Native controls | Failure-paused and auto-scheduling blocked Sessions queue without executing, then an explicit original-target resume rechecks repaired dependencies and consumes once; read-only/hard blockers remain honest; current-Turn retry progress appears and clears. |
| Tool identity | Repeated ToolCallId in distinct Turns retains independent expansion, search opening, approval lookup and denial decoration; output reads reject ambiguous or mismatched sources. |
| Live work | First thinking/text/tool step, user steer boundaries, Agent input continuity, final reasoning, thinking-only Turns, failures/recovery, incremental Markdown and reader anchors. |
| Tasks | Native state/tool/history anchors, stable task keys for reused children, actual completion, independent child observation and opaque-cursor paging, original-target messages and isolated versioned drafts, read-only/uncertain actions, desktop/mobile navigation and unavailable history. |
| Session controls and changes | Pause is not cancel, load is not resume, unload waits for execution/save ownership, close retains history; captured menus, path filtering and refreshed same-path diffs reject obsolete reads. |
| Existing contracts | Static build, unit regressions, real Host WSS owners, storage/local tools, approvals, queues, cancellation, configuration, history, read-only/recovery and static-only PWA caching. |

Use controllable model/tool boundaries only where explicitly labelled. Prefer
real Host owners and actual browser events for integration. Synthetic module
interleavings prove specific client behavior, not arbitrary Host event ordering;
crossed Controller/Runner revision tuples that the current Host cannot emit are
contract checks, not reported production failures. Distinguish automated Chromium
from physical macOS/Safari/IME or live-provider validation. Record commands,
counts, screenshots, fixed revisions and any blocked checks in PROJECT.md.
