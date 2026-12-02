# dsh-session-overlay

A floating session overlay for **DSH (DeepSeek Harness)**: a progress chip appears when DSH is minimized, in the tray, or when another app has focus; expand it to see what the current session is doing (thinking, analysis, writes, tool calls, approvals, questions, subagents), send messages, images and files, and answer approvals; drag or resize the window, each mode remembers its own size, pin it to a display, and toggle it with a shortcut. It auto-hides while a fullscreen app covers its display. You can also mute a single session, manage queued messages, and scroll back through older history.

> Built on code from [PC2005-cloud/dsh-pet](https://github.com/PC2005-cloud/dsh-pet) (MIT License).
> Straight up: its feature set is **basically useless** here — sprite animations, pet menu, bubbles, voice, balance, interactions, asset generation, none of it is used.
> Even the "transparent window + helper process" shell would have been cleaner to write from scratch. The upstream code is kept purely to save time.
> This fork maintains none of its pet features; only the window shell and the event pipeline are used.

## The bet

I made a bet with a friend: **if this repo reaches 20 stars within one week starting 2026-12-02, he buys me dinner; otherwise I buy him dinner.**

- Start: 2026-12-02; deadline: **2026-12-09**
- Right now: [![GitHub Repo stars](https://img.shields.io/github/stars/Wingless325/dsh-session-overlay?style=social)](https://github.com/Wingless325/dsh-session-overlay/stargazers)
- If you find it even slightly useful, a Star is enough — **20 is all I need**, one more and I'll never let him forget it.
- Win or lose, the code keeps getting fixed; if I win, I'll put that dinner in the release notes.

## Screenshots

| Compact progress chip | Expanded panel |
| --- | --- |
| ![compact](docs/images/card-compact.png) | ![expanded](docs/images/card-expanded.png) |

## What it does

- **Progress chip in the background**: when DSH is minimized, in the tray, or another app is in focus, a compact card stays in the **bottom-left corner** by default (working / elapsed / current task summary / expand / close). The bottom-right is left for `dsh-pet`, so both can be installed without covering each other.
- **Show/hide shortcut**: toggle the overlay even while the main DSH window is open. Default **Ctrl+Alt+Shift+D**, configurable or disabled in *Settings → Session overlay*.
- **Task counters**: the chip separates background runs, pending actions, unread completions, and failures. Select a counter to see its list.
- **Follow a background task**: click **Follow** on any running task in the task list and the chip keeps showing that task's progress while you switch to other sessions in the main DSH window. When the task finishes it returns to following the current session; click **Following** on the chip to unfollow at any time.
- **Windows notifications**: Settings → Session overlay → Windows notifications — Off / Important only (approvals, questions, failures) / Followed tasks only; a test notification button is included.
- **Mute a session**: "Mute 30 min" on the chip pauses notifications for that session only; unmute from the chip, or open **Mute manager** to review every muted session.
- **Queued messages**: the **Queued** dialog lists messages still waiting to be sent in the current session and lets you remove them.
- **Load older messages**: **Load older messages** at the bottom of the transcript pages backwards through history.
- **Expanded panel** (about 880×460 by default, minimum 620×340, draggable and resizable; the chip and the panel each remember their own size):
  - Process frames: `thinking · …`, analysis/reply, writes (file-writing actions), `tool call · tool name · what it does`, approval requests, subagents;
  - **Question prompt**: when DSH asks via `ask_user_question` / `request_user_input`, an accented `question · content (options…)` row appears and the phase switches to "waiting" — you know what it is waiting for without switching back to the main window;
  - Real-time updates through long polling (`/dsh-session-overlay-7340/card-state`, up to 15s hold);
  - The overlay follows the session currently shown in the main window. Switch sessions in either window and the other follows. You can also archive a session from the overlay, and expand a subagent to see its recent tool calls and results.
- **Chat and attachments**: start a new session from the overlay, send text, images and files; past images can be opened in a preview. Enter sends, Shift+Enter inserts a newline.
- **Unread result reminders**: completion and failure notices survive a DSH restart. Unread completions clear when you reach the latest reply in the main window or in the expanded overlay.
- **Fully interactive**: drag the title bar to move, drag window edges to resize. An early version tried click-through, but it conflicts with drag/resize (once the pointer leaves, no events arrive and resizing only moves a few pixels), so it was removed — the overlay now always receives mouse input.
- **Pause and automatic display**: pause automatic display for 30 minutes or resume it in *Settings → Session overlay*. With DSH in the background, the overlay can show automatically, only during an active task, or only when a question or approval is pending.
- **Monitors and privacy**: pin the overlay to a display. Fullscreen hides the overlay only on its own monitor. Compact privacy shows the stage, elapsed time, and counts and keeps conversation details in the expanded panel.
- **Pending work**: answer questions from the overlay, or choose "allow once" / "deny" for the tool approval DSH is showing.
- **Task and model**: stop the running turn of the current session, or adjust the current model's thinking effort.

## Install

```bash
dsh plugin --profile desktop add dsh-session-overlay
```

After installing, **quit DSH completely and start it again**. The plugin mounts through `cordis.patch.yml`; both the package name and the bundle entry id are `dsh-session-overlay`.

Requirements: DSH `>=0.2.1-rc.3` (compat declares 0.2.1-rc.3 ~ 0.2.2-rc.5), Node `>=22.12`, Windows (the helper relies on PowerShell and Electron).

## Build & checks

```bash
pnpm install
npm run bundle        # lib/index.js (host, ESM) and lib/client.js (browser half, IIFE)
npm run check         # tsdown + static checks (scripts/smoke.mjs)
npm pack --dry-run    # inspect the published contents (prepack bundles automatically)
```

`lib/` is build output and is not committed. CI lives in [`.github/workflows/check.yml`](.github/workflows/check.yml): `npm install --ignore-scripts` → `npx tsdown` → `node scripts/smoke.mjs` → `npm pack --dry-run`.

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
- The overlay always receives mouse input: the desktop area it covers cannot be clicked through to the window below (the price of reliable dragging/resizing).
- Fullscreen is detected by "the foreground window covers its display", so a few borderless maximized windows may be treated as fullscreen.
- It can coexist with upstream `dsh-pet`: bundle entry id, plugin name, HTTP route prefix, bridge prefix and the helper's Electron userData directory are all different (checked one by one, zero overlap); the overlay defaults to the **bottom-left** corner, leaving the bottom-right to the pet, and each remembers its own position.

## License

MIT. Upstream copyright belongs to the author of [PC2005-cloud/dsh-pet](https://github.com/PC2005-cloud/dsh-pet); this project keeps its MIT license and attribution.
