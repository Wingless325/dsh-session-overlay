# dsh-session-overlay

A floating session overlay for **DSH (DeepSeek Harness)**: a progress chip appears when DSH is minimized, in the tray, or when another app has focus; expand it to see what the current session is doing (thinking, analysis, writes, tool calls, approvals, questions, subagents), send messages, images and files, and answer approvals; drag or resize the window, each mode remembers its own size, pin it to a display, and toggle it with a shortcut. It auto-hides while a fullscreen app covers its display. You can also mute a single session, manage queued messages, scroll back through older history, and paste or drag files into the composer.

**Requires DeepSeek Harness Desktop on Windows.** The first run downloads approximately 150 MB (about 350 MB unpacked) if no compatible Electron runtime is available — see [Why it needs Electron](#why-it-needs-electron-about-150-mb).

> Window and event code is based on [PC2005-cloud/dsh-pet](https://github.com/PC2005-cloud/dsh-pet), under the MIT License.

## The bet

I made a bet with a friend: **if this repo reaches 20 stars within one week starting 2026-12-02, he buys me dinner; otherwise I buy him dinner.**

- Start: 2026-12-02; deadline: **2026-12-09**
- Right now: [![GitHub Repo stars](https://img.shields.io/github/stars/Wingless325/dsh-session-overlay?style=social)](https://github.com/Wingless325/dsh-session-overlay/stargazers)
- If you find it even slightly useful, a Star is enough — **20 is all I need**, one more and I'll never let him forget it.
- Win or lose, the code keeps getting fixed; if I win, I'll put that dinner in the release notes.

## Screenshots

| Compact progress chip | Idle / standby state (redesigned) | Expanded panel |
| --- | --- | --- |
| ![compact](docs/images/card-compact.png) | ![idle](docs/images/card-idle.png) | ![expanded](docs/images/card-expanded.png) |

## What it does

- **Progress chip in the background**: when DSH is minimized, in the tray, or another app is in focus, a compact card stays in the **bottom-left corner** by default (working / elapsed / current task summary / expand / close).
- **Show/hide shortcut**: toggle the overlay even while the main DSH window is open. Default **Ctrl+Alt+Shift+D**, configurable or disabled in *Settings → Session overlay*.
- **Task counters**: the chip separates background runs, pending actions, unread completions, and failures. Select a counter to see its list.
- **Follow a background task**: click **Follow** on any running task in the task list and the chip keeps showing that task's progress while you switch to other sessions in the main DSH window. When the task finishes it returns to following the current session; click **Following** on the chip to unfollow at any time.
- **Windows notifications**: Settings → Session overlay → Windows notifications — Off / Important only (approvals, questions, failures) / Followed tasks only; a test notification button is included.
- **Mute a session**: "Mute 30 min" on the chip pauses notifications for that session only; unmute from the chip, or open **Mute manager** to review every muted session.
- **Queued messages**: the **Queued** dialog lists messages still waiting to be sent in the current session and lets you remove them.
- **Load older messages**: **Load older messages** at the bottom of the transcript pages backwards through history.
- **Expanded panel** (redesigned deep-blue starfield theme: glass session tabs, right-aligned user bubbles, Markdown headings/code/tables, collapsible process cards, glass composer and gradient send button; about 880×460 by default, minimum 620×340, draggable and resizable; the chip and the panel each remember their own size):
  - Process frames: `thinking · …`, analysis/reply, writes (file-writing actions), `tool call · tool name · what it does`, approval requests, subagents;
  - **Question prompt**: when DSH asks via `ask_user_question` / `request_user_input`, an accented `question · content (options…)` row appears and the phase switches to "waiting" — you know what it is waiting for without switching back to the main window;
  - Real-time updates through long polling (`/dsh-session-overlay-7340/card-state`, up to 15s hold);
  - The overlay follows the session currently shown in the main window. Switch sessions in either window and the other follows. You can also archive a session from the overlay, and expand a subagent to see its recent tool calls and results.
  - Runtime `<system-reminder>` blocks are internal context and are not rendered as user bubbles.
- **Chat and attachments**: start a session, send text and attach files. Paste screenshots or drag files in from Explorer, then preview or remove them before sending. Enter sends and Shift+Enter inserts a newline.
- **Local and private**: the overlay talks to DSH only over `127.0.0.1` with a one-shot token generated on each launch; it makes no network requests beyond DSH itself and the local loopback.
- **Unread result reminders**: completion and failure notices survive a DSH restart. Unread completions clear when you reach the latest reply in the main window or in the expanded overlay.
- **Click-through by default, takes over on card hit**: transparent padding no longer blocks DSH; the overlay only receives mouse input while the pointer is on the card and restores click-through on leave; drag/resize uses pointer capture so events are not lost.
- **Pause and automatic display**: pause automatic display for 30 minutes or resume it in *Settings → Session overlay*. With DSH in the background, the overlay can show automatically, only during an active task, or only when a question or approval is pending.
- **Monitors and privacy**: pin the overlay to a display. Fullscreen hides the overlay only on its own monitor. Compact privacy shows the stage, elapsed time, and counts and keeps conversation details in the expanded panel.
- **Pending work**: answer questions from the overlay, or choose "allow once" / "deny" for the tool approval DSH is showing.
- **Task and model**: stop the running turn of the current session, or adjust the current model's thinking effort.


## Why it needs Electron (about 150 MB)

The overlay is a separate window and needs its own window process. On Windows the choices for a transparent, frameless, always-on-top, draggable and resizable window are limited:

| Option | Runtime size | Cost |
| --- | --- | --- |
| **Electron** (current) | ~150 MB compressed, ~350 MB unpacked | Transparent window, rendering and DevTools come ready-made |
| WebView2 + Win32/WPF shell | Essentially 0 (Edge runtime ships with Windows 11) | Window layer, transparent hit-testing and the bridge all need rewriting |
| Pure WPF | .NET (ships with Windows 11) | UI must be redrawn in XAML, no more HTML |
| Tauri | Small (reuses WebView2) | Different stack (Rust shell + WebView bridge) |

The project started from [PC2005-cloud/dsh-pet](https://github.com/PC2005-cloud/dsh-pet) and kept its Electron transparent-window shell, `card.html`/`card.css`, renderer and bridge protocol, so Electron came first: **size was traded for development speed and rendering consistency**. Removing the 350 MB means rewriting the window layer with WebView2 — a refactor, not a configuration change.

And the runtime is not always downloaded. On launch it looks for:

1. `$DSH_HOME/dsh-session-overlay/electron/win32-x64-<version>/` (this plugin's cache)
2. `$DSH_HOME/electron/` (legacy shared cache)
3. an executable named by `DSH_PET_ELECTRON_PATH`

A complete Electron is reused as-is; 45.5.0 is downloaded only when none is found. Machines upgraded from older versions usually hit option 2 and download nothing.

## Install

```bash
dsh plugin --profile desktop add dsh-session-overlay
```

After installing, **quit DSH completely and start it again**. The plugin mounts through `cordis.patch.yml`; both the package name and the bundle entry id are `dsh-session-overlay`.

Version 0.1.27 supports DSH Desktop on Windows. The package manifest declares compatibility for **DSH `0.3.0-rc.1` through `0.3.0-rc.5` and `0.4.0-rc.1` / `0.4.0-rc.2`** under `dsh.compatibility.dshReleases` and supports **DSH `>= 0.3.0-rc.1 < 0.5.0`**. Building requires Node.js `>= 24.22.3` (same as DSH 0.3).

## 0.1.23 changes

- Progress snapshots now carry every pending `waitingQuestionCallIds` entry when several `ask_user_question` calls wait at once; notifications and their dedupe keys are per question, so answering one no longer marks the rest as handled.
- Muted sessions no longer swallow reminders: an unsent notification is not recorded as notified, and it is delivered on the next poll after unmuting. Followed tasks that briefly drop out of the agents list get a 15-second grace period, and a reconnecting run cannot match a new run through an old `startedAt`.
- Subagent labels live in durable card state so the 500-event window cannot drop them; child history is no longer cached to the first page forever; an ended task evicted from the 60-entry memory list still expands through its retained label.
- Desktop viewed-reply tracking only remembers outcomes with a resolved `nativeReplyKey`; unresolved ones retry at most 3 times with exponential backoff, fixing unread markers that could never clear.
- `loadHistory` refreshes the session's `updatedAt`, `readResult` can page up to 200 times, and `snapshot('')` uses the same global-revision semantics as `waitForRevision`.
- Adds `scripts/feed-smoke.mjs`, extends the notification smoke test, and makes regression test source paths resolve from the checkout. `npm run check` is green.

## 0.1.22 changes

- Declares DSH `0.3.0-rc.5` compatibility (`dshReleases` adds rc.5) after checking that the route, workspace and session-list contracts this plugin uses are unchanged.
- Fixes model catalog loading: it now uses `modelController.catalog()` (falling back to `sessionController.modelCatalog()` on older hosts), and the route reads the injected `models.catalog()`.
- Revives the helper after the crash-loop circuit breaker: `onCircuitOpen` lets the plugin drop the dead reference, cool down for 30 seconds and start a fresh helper on the next authenticated heartbeat.
- Fixes repeated `.incomplete-*` Electron cache debris, the log truncation/dispose race, absolute PowerShell invocation, saving clamped bounds after a display change, edge-resize stealing clicks from the open task list, collapsing process rows being counted as viewed replies, non-2xx and partial responses in shortcut settings polling, and widens the approval metadata type.
- Adds `scripts/regression-smoke.mjs` (catalog routing, circuit-open callback, cache replacement, log trimming and source guards).

## 0.1.21 changes

- Fixes a 0.1.20 regression: when a desktop-sync long poll ends with a non-2xx status, a network error or the 25s timeout, `lastSent` still matched the current selection and the idle 1.2s tick's non-forced `sync()` returned early, leaving the overlay stuck on "reconnecting to main window". A failed attempt now sets `retrying`, so the next tick forces a fresh long poll; a success clears it.
- Fixes a throwing `uiWorkspace.openSession()` leaving the navigation target pending without a retry (now marks the same retry flag).
- Declares DSH `0.3.0-rc.4` compatibility (`dshReleases` adds `0.3.0-rc.4: compatible`). Checked against the running rc.4 host: `webServer.getOrigin()`, route `auth: 'required'`, `uiWorkspace.openSession()` and the session-list `retainedBy` field are unchanged.
- Removes the now-unused `connection` from the host plugin's `inject` list.
- Performance: scrolling a conversation no longer re-measures visible replies for every `scroll` event or aborts the in-flight long poll. `publish` is coalesced into one microtask and scroll measurement is throttled to once per 200ms; a same-session `viewedReplies` change waits for the current response and is sent by the chained sync, while only a forced wake (focus/visibility/status change) or a session switch aborts the poll immediately. The 1.2s timer no longer re-computes the selection while a long poll is pending.

## 0.1.20 changes

- Fixes the overlay getting stuck on "reconnecting to main window" and failing session switches/approvals while DSH's main window is minimized or occluded: desktop sync is now a 12s long-poll (25s timeout with explicit abort), so it no longer relies on the 1.2s heartbeat timer that Chromium throttles when hidden; interaction state and new approvals are delivered immediately even while a long-poll is pending.
- Fixes occasional `bridge request timeout` on progress refreshes: the helper's `card-progress` / `card-activity` timeout is raised from 11s to 30s, matching the host's 8s wait + 20s AbortSignal.
- Compatibility declarations add `0.3.0-rc.2` and `0.3.0-rc.3`; `bridge-smoke` gains a desktop long-poll case (stays connected while pending, navigation wakes it immediately).

## 0.1.16 changes

- DSH 0.3 compatibility: 0.3 removed `ctx.connection.requestRejection()` / `authorizeIndex()`; the host now enforces `auth: 'required'` on the routes instead.
- Host verification reads `webServer.getOrigin()`; on 0.2 it falls back to `webServer.port`, and rejects when neither is available instead of skipping the check.
- The desktop signature gate is unchanged: loopback peer + exact Host + exact URL + `Origin` missing or `dsh-app://app` + `X-DSH-Session-Card: desktop-v1`.
- Denials only write 404 when the response is still writable, so `writeHead` never runs twice.

See [CHANGELOG.md](CHANGELOG.md) for the full list.

## Security model

### What this protects against

The overlay needs the desktop side to read sessions, send messages and answer approvals, so it exposes two custom HTTP routes (`…/desktop-sync`, `…/shortcut-settings`).
The threat is a **web page in your browser** (malicious ad, injected content) calling `http://127.0.0.1:<port>` to read session data or send messages on your behalf.

### Four gates, in order

1. **Host admission (DSH 0.3)**: both routes register with `auth: 'required'`, so the host settles session admission before any handler runs.
2. **Desktop signature gate**: loopback peer, `Host` exactly equal to the host from `webServer.getOrigin()`, exact URL, `Origin` missing or `dsh-app://app`, `sec-fetch-site` not `cross-site`, plus `X-DSH-Session-Card: desktop-v1`.
3. **Fail closed**: a signature mismatch answers 404 and never writes headers twice (`headersSent` / `writableEnded` are checked first).
4. **Minimum host version**: since 0.1.18 only hosts that provide `webServer.getOrigin()` (DSH `>= 0.3.0-rc.1`) are accepted; if `getOrigin` is missing the request is rejected, with no 0.2 `webServer.port` fallback.

### What this does not protect against

- Any process already running as you on the same machine (it can read the DSH data directory directly).
- Actions you explicitly approve inside DSH.

### Version matrix

| DSH version | Use | Why |
| --- | --- | --- |
| `>= 0.3.0-rc.1` | **0.1.23** | route `auth` + the signature gate; no `connection` hooks; 0.3.0-rc.1~rc.5 declared |
| `0.2.2-rc.5` ~ `0.2.3-alpha.3` | 0.1.15 | older hosts still use `requestRejection` |

## Build & checks

```bash
npm ci --ignore-scripts
npm run bundle        # lib/index.js (host, ESM) and lib/client.js (browser half, IIFE)
npm run check         # tsdown + static checks (scripts/smoke.mjs)
npm pack --dry-run    # inspect the published contents (prepack bundles automatically)
```

`lib/` is build output and is not committed. CI lives in [`.github/workflows/check.yml`](.github/workflows/check.yml): `npm ci --ignore-scripts` → `npm run check` → `npm pack --dry-run`.

## Layout

| Path | Purpose |
| --- | --- |
| `src/host/card-plugin.ts` | Host entry: wires cardFeed / desktop helper / HTTP routes |
| `src/host/card-feed.ts` | Subscribes to `session/event` and folds it into frames and phases |
| `src/host/routes/card.ts` | `card-state` / `card-sessions` / `card-history` / `card-send` and friends |
| `runtime/electron-helper/card-main.js` | Overlay process entry (card mode) |
| `runtime/electron-helper/main/card.js` | Window creation, dragging, edge resizing, fullscreen hiding, geometry persistence |
| `runtime/electron-helper/main/watch-desktop.ps1` | Detection of minimized, tray-hidden, unfocused, and fullscreen windows (JSON output) |
| `runtime/electron-helper/card.html` + `card-*.js/css` | Overlay page (square corners, dark, no pet) |
| `cordis.patch.yml` | Bundle mount declaration (entry id = package name) |
| `scripts/smoke.mjs` | Static self-checks (no Electron / DSH required) |

## Known limitations

- Questions and approvals share the pending queue with the main DSH UI. Multiple pending requests in one session are handled one after another.
- The overlay is click-through by default and only takes over the mouse while the pointer is on the card; transparent areas outside the card click through to the window below.
- Fullscreen is detected by "the foreground window covers its display", so a few borderless maximized windows may be treated as fullscreen.
- Windows desktop only; a newly downloaded Electron runtime is about 150 MB compressed (about 350 MB unpacked) and lives in `$DSH_HOME/dsh-session-overlay/electron`. An existing complete runtime can still be reused.

## License

MIT. Upstream copyright belongs to the author of [PC2005-cloud/dsh-pet](https://github.com/PC2005-cloud/dsh-pet); this project keeps its MIT license and attribution.
