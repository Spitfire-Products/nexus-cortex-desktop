# @nexus-cortex/desktop — the `desktop` tool

Lets an AI agent see a screen and use the mouse and keyboard, for things the browser tools can't reach: native apps, system dialogs,
file pickers, installers, apps inside a virtual machine. It works on a private virtual display (Linux) or on **your own screen** (macOS or
Linux X11). It is **off** until you turn it on, and the real-screen mode needs a typed confirmation at a terminal.

Part of [nexus-cortex](https://www.npmjs.com/package/nexus-cortex). Dual-licensed AGPL-3.0-only or commercial (see License).

## Install

With nexus-cortex (recommended):

```bash
cortex desktop install          # installs this package and asks to turn it on
# or, together with everything else:
cortex update --desktop
```

After that, a plain `cortex update` keeps it up to date along with nexus-cortex.

Manual install (any MCP host): `npm install -g @nexus-cortex/desktop` (Node 20 or newer).

## Turn it on and off

```bash
cortex desktop enable --real      # YOUR screen, mouse and keyboard (macOS, or Linux with an X session). You type "enable real desktop".
cortex desktop enable --virtual   # Linux only: a private virtual display the agent can't escape to your screen
cortex desktop status             # mode, and what this machine still needs
cortex desktop disable            # off for new sessions
```

When it's on, nexus-cortex serves the tool as the `nexus-desktop` MCP server (tool name `desktop`) in every session. The shipped
`desktop` skill teaches the agent how to use it.

### One-time setup

**macOS:** run `nexus-desktop setup-permissions` once, at the keyboard (see [macOS permissions](#macos-permissions) below). It walks the
permissions one dialog at a time. By hand: System Settings › Privacy & Security, then give the app that runs the agent (Terminal, iTerm, your
IDE) **Accessibility** (clicks and keys), **Screen Recording** (otherwise screenshots show only the wallpaper) and **Automation › System Events**
(typing text, window lists). Restart that app afterwards. `cliclick` is optional on macOS 12 and later, where the tool posts CoreGraphics events itself. It's
**required on macOS 11**: get the universal binary from https://github.com/BlueM/cliclick/releases and put it on your PATH.

**Linux:** `xdotool` and ImageMagick (`import`); `Xvfb` for `--virtual`. For example: `sudo apt-get install -y xdotool imagemagick xvfb`.
`cortex desktop status` lists anything still missing.

## macOS permissions

macOS keeps its own permission list and asks the **app that hosts the agent** (iTerm2, Terminal, an IDE; for a scheduled job, whatever
started it) the first time something needs a permission. The dialogs are the problem for scheduled work: nobody is there to click them, and
while one is open the call that raised it fails. This package therefore (1) knows which permission every action needs, (2) reads the state
**without raising a dialog**, (3) lets you grant everything once, on purpose, and (4) in unattended mode **refuses** any action whose
permission is not known to be granted, with the exact fix, instead of attempting it.

| Permission | What it allows | Silent check (no dialog) | Needed for |
|---|---|---|---|
| **Accessibility** | post mouse and keyboard events, read other apps' windows and menus | `AXIsProcessTrusted()` | clicks, drags, scroll, `type`, `key`, `focus_window`, `menu`, `scan` / `press` / `set_value`, `context`, `watch` |
| **Screen Recording** | screenshots that show other apps' windows | `CGPreflightScreenCaptureAccess()` | `screenshot`, `zoom`, `fill_field`, the screenshot returned after an action |
| **Automation**, once per target app | send Apple Events (AppleScript / System Events) to that app | `AEDeterminePermissionToAutomateTarget(…, askUserIfNeeded = false)` | **System Events**: `type`, `key`, `hotkey`, `windows`, `context`, `watch`, `scan`, `menu {list:true}`. Any other app only if an `osa` script or an AppleScript fallback talks to it |
| Input Monitoring | listen to keystrokes | not used | nothing: the tool posts events, it never listens |

Accessibility and Screen Recording answer only yes or no (macOS does not say "denied" or "never asked" without reading its permission
database, which needs Full Disk Access), so those rows read "not granted (denied or never asked)". Automation answers all four states:
granted, denied, not asked yet, cannot tell (the target app is not running).

### Check, without a dialog

```bash
nexus-desktop doctor            # one line per permission, for the app macOS holds responsible; exit 1 if something the tool needs is missing
nexus-desktop doctor --json
nexus-desktop doctor --dialogs  # lists any macOS permission / sign-in dialog on screen right now
```

The first line names the app held responsible (`__CFBundleIdentifier` / `TERM_PROGRAM`): run the
check from the terminal window you will run the agent in. Under tmux, over SSH or from launchd the responsible app is a different one; the
output says so.

### Grant once, at the keyboard

```bash
nexus-desktop setup-permissions         # asks you to type: set up desktop permissions
```

It refuses without a terminal and with `--yes`. For each permission that is not granted it says what dialog will appear and why, waits for
your Enter, triggers that one dialog, re-checks silently, and moves on: Accessibility, Screen Recording, then Automation for System Events
and for each app you choose (Finder, the apps named in your saved macros and app profiles, or any name you add; the list is also read from
`automation-targets.json` in the home folder). It never clicks anything for you. It ends with the status table and records the grants in
`permissions.json` in the home folder, which the tool uses only when the silent check cannot tell.

### Unattended mode

Unattended = `NEXUS_DESKTOP_UNATTENDED=1`, or no terminal on stdin / stdout / stderr (a scheduled turn, an MCP server started by a harness).
`NEXUS_DESKTOP_UNATTENDED=0` forces interactive mode for a person who is watching. In unattended mode:

- an action whose permission is not known-granted is **refused before any call that could raise a dialog**; the result says what is missing
  and what to run: `needs Automation permission for System Events: run `nexus-desktop setup-permissions` (or `cortex desktop setup-permissions`) once at the keyboard …`;
  the audit log gets a `permission_refused` row with the missing permission;
- a `run` script or macro is checked as a whole first, so it never half-runs;
- a missing Screen Recording only drops the screenshot returned after an action (with a note); `screenshot`, `zoom` and `fill_field` refuse;
- AppleScript fallbacks run only where their Automation grant already exists; `macshortcut run` is refused unless
  `NEXUS_DESKTOP_ALLOW_SHORTCUT_RUN=1` (a Shortcut's own actions can raise prompts the tool cannot see);
- `info` reports `unattended`, the policy and the host app.

Paths that need **no** Automation any more (Accessibility only, AX first): the front app name (NSWorkspace), `focus_window` and `launch`'s
verification (AXFrontmost + AXRaise, by app and window title), activating an app, invoking a menu item by name, and reading the screen size
(JavaScript for Automation / `system_profiler`; Finder is asked only where its Automation is already granted). The System Events forms remain as
a fallback for interactive mode. Typing text and key combinations still go through System Events, so Automation for System Events is part of the
one-time setup.

### Dialog watchdog

Before an action the tool looks for a macOS permission or sign-in dialog on screen (windows of `UserNotificationCenter`,
`universalAccessAuthWarn`, `SecurityAgent`, `CoreServicesUIAgent`). If one is open: read-only actions run and say
`a macOS permission dialog is open: <process> — <text>`; mutating actions are **not performed** (a click aimed elsewhere could land on
Allow); an `osascript` call that fails while one is open reports the dialog instead of "exit 1". The tool never clicks Allow or Deny.
`NEXUS_DESKTOP_DIALOG_WATCHDOG=0` turns the look off.

### Risks the tool cannot predict

macOS 15 asks again about Screen Recording from time to time ("continue to allow … to record?"); a target app that was never started shows
"cannot tell" in the check; a Shortcut can contain actions with their own prompts. The watchdog reports the first; `doctor` the second.

### Verifying on a Mac (the macOS calls cannot be tested on Linux)

```bash
nexus-desktop doctor                      # expect: granted lines for what you granted; "cannot tell" only for an app that is not running
nexus-desktop doctor --dialogs            # expect: "no macOS permission / authentication dialog is on screen"
NEXUS_DESKTOP_UNATTENDED=1 nexus-desktop doctor --json | head -30
```

`test/desktop-mac-permcheck.mjs` (in the repository) runs the whole list against TextEdit: the silent probe, the dialog look, AX-first front app / focus by
window title / menu by name, `type` + `press_enter`, `save`, and an unattended `osa` refusal. Expected: every step PASS, no macOS dialog.

## Windows

The host side of this package runs on macOS and Linux X11. Windows appears only as a **guest** (Parallels, VMware, VirtualBox): the optional
PowerShell helper `guest/nexus-guest-uia.ps1` runs inside the VM and answers through a shared folder. What that needs, from what it does today:

- **No per-app permission dialogs like macOS.** Windows has no Accessibility / Screen Recording / Automation grants for a script. Mouse and
  keyboard reach the guest from the Mac (the host's permissions above); the helper only reads UI Automation and calls Invoke / Toggle /
  SetValue patterns plus `SetForegroundWindow`.
- **Execution policy.** Start it with `powershell -ExecutionPolicy Bypass -File …` (per process; no administrator rights, no policy change).
- **UAC and UIPI.** The helper runs at the signed-in user's normal integrity level. Windows (User Interface Privilege Isolation) does not let it
  read or act on an **elevated** window (an installer or app running as administrator): those show up empty or refuse (Microsoft's documented behaviour; not exercised by this package's tests). To drive an elevated
  app, start the helper from an elevated PowerShell; Windows then shows the UAC consent dialog **once when the helper starts**, not per action.
  Nothing here can reach the UAC secure desktop or Ctrl+Alt+Del. `UIAccess` (a signed binary in a trusted folder) would lift the first limit
  without elevation; a PowerShell script cannot carry it, and the package does not ship such a binary.
- **Nothing is installed** (Windows 7 or later, PowerShell 2.0, .NET 3.5). No new Windows code was added for the permission work.

## Stopping it

- **Failsafe:** park the mouse cursor on the failsafe spot to stop the agent at once. On macOS that's the **middle of the top edge**
  of the screen; on Linux, the top-left corner. Change it with `NEXUS_BROWSER_DESKTOP_FAILSAFE=top|bottom|tl|tr|bl|br|off`.
- **What happens:** the tool writes a stop file (`~/.nexus-cortex/browser/DESKTOP_STOP`) and refuses every further action **for the
  rest of that process**, even if the file disappears.
- **To resume:** delete the stop file, move the cursor away from the spot, and restart the agent.
- `cortex desktop disable` turns it off for new sessions.

## What the agent can do

| Group | Actions |
|---|---|
| Look | `info` (screen, scale, permissions, failsafe spot, allowed apps) · `screenshot` · `zoom` (read small text) · `windows` · `cursor_position` · `stats` |
| Read without pixels | `scan` (accessibility elements with refs) · `grab` (text of an element or region) |
| Act on elements | `press` a scanned ref · `set_value` · `fill_field` (click, select all, type, commit, verify) |
| Keyboard first | `hotkey` (catalog of native shortcuts) · `menu` (choose a menu item by name) · `key` · `type` · `shortcut` |
| Mouse | `left_click` · `right_click` · `middle_click` · `double_click` · `triple_click` · `mouse_move` · `left_click_drag` · `scroll` |
| Apps | `launch` (allowed apps only) · `focus_window` |
| Many steps in one call | `run` (a short script of actions; `validate:true` checks it before anything moves) · `macro` (save and replay a validated sequence) |
| macOS native automation (0.11) | `osa` (AppleScript or JXA: `validate:true` compiles only; errors return position, error number and a permission hint) · `macshortcut` (`op:list`, or `op:run` with `name`, `input`, `output_type`: runs your existing Shortcuts) |
| Windows VM guests | `guest_*` actions through the in-guest UI Automation helper in `guest/` (Parallels and similar) |

Coordinates are pixels in the screenshot the tool returned. Screenshots are scaled to `NEXUS_BROWSER_DESKTOP_MAX_WIDTH` (default 1280),
and the tool maps clicks back to the screen, including on Retina displays.

## Native file pickers (open / upload panels)

The flow that works, with one click at the end: `hotkey go_to_folder` (cmd+shift+g) → `type` the folder path → `Return` → click the
panel's **Open** / **Upload** button → a browser confirm sheet ("Upload N files to this site?") may need one more click. `Return` did not
confirm either of those, so budget two clicks. A `file_dialog` script op is not built yet.

**Warning:** a native open panel opens on the **last-used folder** and shows its file names in every screenshot until you navigate away,
which can be personal files. Go to the folder first and treat that first screenshot as sensitive.

## Saving a screenshot

`screenshot` and `zoom` take `save:true` (a name is chosen) or `save:"name.png"` / `path:"name.png"` and write the PNG under
`<home>/screenshots/`, returning the file name; `return_image:false` returns only the name. The file name must end in `.png`, a path outside
`<home>/screenshots` and `NEXUS_DESKTOP_SAVE_DIRS` is refused (symlinks out of those folders too), an existing file is not replaced unless
`overwrite:true`, and the audit log records the file name and size, not the path.

## Version, focus and settling (0.12.2)

- `nexus-desktop --version` prints the version without `NEXUS_DESKTOP` being set.
- `info` and `stats` report `running` (the code this process loaded) and `installed` (the `package.json` on disk, re-read at each call).
  When they differ the result adds: "a newer version is installed — reconnect the MCP server to load it".
- `focus_window` and `launch` verify the front app afterwards (macOS) and return an error, with the reason, when it did not come to the
  front. `focus_window` tries System Events first, then `tell application "<name>" to activate`. A full-screen or Coherence-mode VM window
  has no accessibility window, so keys cannot focus it; use `open -a "Parallels Desktop"` or activate the VM app by name, or click it once
  (a click on a live VM needs the operator's go).
- `settle_until_change:true` on any mutating action polls the front window and a small screenshot hash until the screen differs from
  before the action (up to `settle_ms`, default 1500, at most 5000) and reports `settled: changed` or `settled: timeout`.

## Changes

- **Unreleased (next minor)** — macOS permission model: `doctor`, one-time `setup-permissions`, unattended mode that refuses before any dialog,
  a dialog watchdog, AX-first focus / menu / front-app / activation, no Finder or System Events call just to read the screen size or the front
  app. Field fixes: `focus_window {app, title}` raises the window with that title (iTerm2 / Terminal); `type {press_enter:true}` (or a trailing
  newline on macOS) sends Return as its own key event and says so; `screenshot` / `zoom` accept `save` / `path` (+ `overwrite`, `return_image`);
  `screenshot` with `settle_ms` / `settle_until_change` says whether it waited; arguments outside the schema (`pressEnter`, `title` …) are aliased
  or reported instead of silently dropped. Script: `type enter -- TEXT`, `focus APP | TITLE`.

- **0.13.0** — permissions without surprises on macOS: `nexus-desktop doctor [--json] [--dialogs] [--targets App1,App2]` shows what is granted without ever raising a dialog (Accessibility, Screen Recording, Automation per target app; "cannot tell" when the target app is not running); `nexus-desktop setup-permissions` asks for each missing permission once, one dialog at a time, at the keyboard; a server started without a terminal is UNATTENDED and refuses an operation whose permission is not known instead of raising a dialog (`NEXUS_DESKTOP_UNATTENDED=0|1` overrides); accessibility calls replace AppleScript for the front app, window focus and menus where possible; a watchdog reports a permission / authentication dialog on screen and does not act while it is there (it never answers one); the tool schema passes `title` and `press_enter` through; `screenshot` can save to a path (`save`, folders in `NEXUS_DESKTOP_SAVE_DIRS`). Checked on macOS 11.7 and 15.3.
- **0.12.2** — a refused click now says the pointer was moved (not "Accessibility") once any input has landed in the run; the front-window
  type guard mentions `expect_front`; `--version` works without `NEXUS_DESKTOP`; `info`/`stats` show running vs installed version;
  `focus_window`/`launch` verify the result; the start banner says how to switch modes; `settle_until_change`; file-picker flow documented.
- **0.12.1** — a named `run` renews its lease while it runs, so a long `wait` no longer lapses it.
- **0.12.0** — screen lease (`as:"<agent>"`, `lease` action) so two agents do not drive the screen at once.

## Safety rules the tool enforces

- **Off by default.** Real-screen mode is enabled only by you, at a terminal, with a typed confirmation, and never from a container or script.
- **App allow-list.** `launch` opens only the apps in `NEXUS_BROWSER_DESKTOP_APPS`. The macOS default is Disk Utility, Terminal, Finder,
  System Settings, System Information, Activity Monitor, Console, TextEdit and Safari.
- **Audit log.** Every action goes to `~/.nexus-cortex/browser/desktop-actions.log`; typed text is logged by length only.
- **Permissions:** without Screen Recording and Accessibility, mutating actions refuse and `info` says what to grant. Unattended, any missing
  macOS permission refuses the action before a dialog can appear (see [macOS permissions](#macos-permissions)).
- **No bypass through the shell** (nexus-cortex 4.134.4 and later). Bash commands that capture the screen, inject input or script apps
  always ask you while the desktop tool is off. Enabling the desktop is what grants that power.

## Settings

| Variable | Default | What it does |
|---|---|---|
| `NEXUS_DESKTOP` | off | `virtual` or `real`, set by `cortex desktop enable` |
| `NEXUS_BROWSER_DESKTOP_APPS` | see above | Comma-separated app names `launch` may open |
| `NEXUS_BROWSER_DESKTOP_FAILSAFE` | `top` (macOS), `tl` (Linux) | The stop spot, or `off` |
| `NEXUS_BROWSER_DESKTOP_MAX_WIDTH` | `1280` | Screenshot width the model sees |
| `NEXUS_BROWSER_DESKTOP_DISPLAY` | `:99` | The X display for `virtual` mode |
| `NEXUS_BROWSER_DESKTOP_PROFILES` | built in | Folder of per-app profiles (verified shortcuts and menus) |
| `NEXUS_BROWSER_HOME` | `~/.nexus-cortex/browser` | Where the stop file, audit log and macros live |
| `NEXUS_DESKTOP_UNATTENDED` | no terminal attached | `1` = nobody can answer a macOS dialog: refuse instead of attempting; `0` = a person is watching |
| `NEXUS_DESKTOP_ALLOW_SHORTCUT_RUN` | off | `1` lets unattended mode run a Shortcut (`macshortcut run`) |
| `NEXUS_DESKTOP_SAVE_DIRS` | none | Extra folders (`:`-separated) a screenshot may be saved to, besides `<home>/screenshots` |
| `NEXUS_DESKTOP_DIALOG_WATCHDOG` | on | `0` stops the check for a macOS permission dialog before an action |

## Using it outside nexus-cortex

The package ships a stdio MCP server, `nexus-desktop`. It refuses to start unless desktop control is enabled (`cortex desktop enable`,
or `NEXUS_DESKTOP=real|virtual` in its environment):

```bash
claude mcp add nexus-desktop -e NEXUS_DESKTOP=real -- nexus-desktop     # Claude Code
```

In code:

```js
// NEXUS_DESKTOP=real (or virtual) must be set in the environment; the tool refuses to act while it is off.
import { createDesktopMCP } from '@nexus-cortex/desktop';
const { server } = await createDesktopMCP();   // optional { home }; connect `server` to any MCP transport
```

Peer dependencies: `@modelcontextprotocol/sdk` and `zod`.

## License

Dual-licensed: **GNU AGPL-3.0-only** ([LICENSE](LICENSE)) **or** a **commercial license** from Spitfire Products
([LICENSE-COMMERCIAL.md](LICENSE-COMMERCIAL.md)). Running it unmodified on your own machines, including at work, is free under the AGPL.
Offering a modified version to others over a network requires publishing that version's source under the AGPL, or a commercial license.
Third-party notices: [NOTICE](NOTICE).
