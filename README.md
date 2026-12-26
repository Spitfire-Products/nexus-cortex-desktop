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
(typing text; `context` and `watch`). The window list needs Accessibility only. Restart that app afterwards. `cliclick` is optional on macOS 12 and later, where the tool posts CoreGraphics events itself. It's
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
| **Accessibility** | post mouse and keyboard events, read other apps' windows and menus | `AXIsProcessTrusted()` | clicks, drags, scroll, `type`, `key`, `windows` (the window list), `focus_window`, `menu`, `scan` / `press` / `set_value`, `context`, `watch` |
| **Screen Recording** | screenshots that show other apps' windows | `CGPreflightScreenCaptureAccess()` | `screenshot`, `zoom`, `fill_field`, the screenshot returned after an action |
| **Automation**, once per target app | send Apple Events (AppleScript / System Events) to that app | `AEDeterminePermissionToAutomateTarget(…, askUserIfNeeded = false)` | **System Events**: `type`, `key`, `hotkey`, `context`, `watch`, `scan`, `menu {list:true}`. (Not `windows`: the window list is read through Accessibility.) Any other app only if an `osa` script or an AppleScript fallback talks to it |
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

```bash
nexus-desktop doctor --front    # read-only: the front window as the keys-and-text rule reads it (see "Keys and text go to the window you aimed at")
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
- a `run` script or macro is checked as a whole first, so it never half-runs (a `wait_until` / `if` on `window` or `no_window` counts: it reads the window list);
- the window list (`windows`, and `nexus-desktop windows`) needs Accessibility only; when Accessibility is not known to be granted it is refused and answers `windows: not permitted — …` with the setup command, never an empty list (see "The window list" below);
- a missing Screen Recording only drops the screenshot returned after an action (with a note); `screenshot`, `zoom` and `fill_field` refuse;
- AppleScript fallbacks run only where their Automation grant already exists; `macshortcut run` is refused unless
  `NEXUS_DESKTOP_ALLOW_SHORTCUT_RUN=1` (a Shortcut's own actions can raise prompts the tool cannot see);
- `info` reports `unattended`, the policy and the host app.

Paths that need **no** Automation any more (Accessibility only, AX first): the front app name (NSWorkspace), `focus_window` and `launch`'s
verification (AXFrontmost + AXRaise, by app and window title), activating an app, invoking a menu item by name, and reading the screen size
(JavaScript for Automation / `system_profiler`; Finder is asked only where its Automation is already granted). The System Events forms remain as
a fallback for interactive mode. Typing text and key combinations still go through System Events, so Automation for System Events is part of the
one-time setup.

### The window list

`windows` (and `nexus-desktop windows`, and the window checks inside `run` scripts, the cleanup ledger and the window-creation budget) read the open windows through the
Accessibility API: the title of every window of every regular app (apps that appear in the Dock). Before 0.14.0 rc4 the list came from System Events, and on macOS 15.3.1
it came back EMPTY while windows were open (the per-app answer was an error that the code ignored); a clean-up that read that empty list believed nothing was left and left
two TextEdit windows open. So a window list is now never quietly empty:

- every app answered and none has a window: `(no windows — the Accessibility API answered for all N apps)`, the only time the tool says "no windows";
- Accessibility refused every app, or the listing could not run: an error that names the AX error code and the apps (for example `AX error -25211 (API disabled: Accessibility is not granted to this process) for "TextEdit", "Finder"`). It is not "no windows";
- some apps answered and some did not: the windows that were read, then one `WINDOW LIST INCOMPLETE: app "Name": AX error -25204 (...)` line per app that did not answer. A script that waits for a window to be gone (`wait_until no_window`) fails on such a list, because it cannot show the window is gone; `cleanup` and the window-creation budget leave out the apps that could not be read and say so;
- a window with no title is listed with an empty title (that is not an error).

Each row is `app`, tab, `title`, tab, `x,y WxH`. The position and size come from the AXPosition / AXSize values; if they cannot be decoded the column reads `?,? ?x?`. A tab or a line break inside a title is shown as a space.
System Events is used for the list only in interactive mode (a person can answer its dialog) and only when the Accessibility list raised an error; never while unattended.

`context` and `watch` still read their snapshot through System Events. If System Events cannot list an app's windows (the same macOS 15.3.1 failure), `context` says `windows: UNREADABLE — …` and `watch` records no window events from that snapshot instead of reporting "no windows"; `windows` still works.

To see exactly what the Accessibility API answers on a Mac, run the read-only probe (it makes no window, sends no input and raises no dialog):

```bash
node node_modules/@nexus-cortex/desktop/test/probe-ax-windows.mjs          # add --raw to see how a window position and size are written
```

It prints one JSON line about who is asking (the app macOS holds responsible, unattended or not), one line per app (window count, titles, the AX error code if any) and a summary with what the `windows` action returns. A title that looks like a path or an email address is cut to its first three characters.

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

**Windows backend: tested on hosted Windows Server 2022 / 2025 runners (elevated console session, Windows PowerShell 5.1, one 1920x1080 monitor)** with the field kit below: on both, 27 checks passed, none failed, and the one manual check (lock screen / UAC prompt) was not run.

What `CAPABILITY_TABLE.windows` says, with that qualification:

- **`yes`** (a check there passed): `capture`, `region_capture`, `cheap_hash`, `input_mouse`, `input_keys`, `type_unicode`, `paste`, `windows_list`, `window_focus`, `state_snapshot`, `element_scan`, `element_press`, `element_set_value` (single-line text boxes), `dpi_aware` (at the runners' display settings; see below).
- **`untested`** (implemented, not exercised on Windows): `front_sig`, `scroll`, `drag`, `system_dialog_detect` (the blocked states), `window_stack`.
- **`no`**: `menu_by_name`.

**Not covered:** a normal (non-elevated) user session; Windows 10 and Windows 11; more than one monitor; display scaling above 100 %; an elevated front window (UIPI), the UAC / secure desktop and a locked or disconnected session (their detection is tested against a protocol fake only); the NexusSense verbs.

What exists (0.14.0): on a Windows 10 / 11 x64 host, or inside a Windows VM, `NEXUS_DESKTOP=real` starts one long-lived PowerShell process (`guest/nexus-desktop-win.ps1`; Windows PowerShell 5.1 first, `pwsh` as the fallback, `NEXUS_DESKTOP_WIN_POWERSHELL` to choose) that compiles a small C# class with `Add-Type` (no native build toolchain, no npm dependency) and answers line-delimited JSON on stdin / stdout:

| area | how |
|---|---|
| mouse, keys, typing | `SendInput`: absolute mouse move (verified with `GetCursorPos`, corrected with `SetCursorPos` if off by more than 1 px), click / double / triple, drag, wheel; keys by virtual-key code + scan code with the extended-key flag where Windows needs it; text as Unicode packets (`KEYEVENTF_UNICODE`, layout independent; newline = Return, tab = Tab); `type_via:"paste"` through the clipboard (text clipboards are restored, a non-text clipboard is reported lost) |
| screen | GDI `BitBlt` (`SRCCOPY \| CAPTUREBLT`, so layered windows are included) of the primary monitor (default) or the whole virtual desktop (`NEXUS_DESKTOP_WIN_SCREEN=virtual`) or a region, PNG out; a raw-buffer hash (FNV-1a over the pixels, no PNG) for the settle and `wait_change` |
| DPI | per-monitor-v2 awareness is set before any metric is read, so every coordinate is a PHYSICAL pixel; the tool scales to the screenshot width as everywhere else. `doctor` says if awareness could not be set. |
| windows | `EnumWindows` (visible, titled, not cloaked), foreground window, `focus_window` with the `AttachThreadInput` workaround, an ALT-key retry and an honest error when Windows still refuses; only a minimised window is restored, and a focused window is never left hidden |
| elements | UI Automation (`System.Windows.Automation`): `scan` (path-addressed elements, depth + time budget), `press` (Invoke, Toggle, SelectionItem, ExpandCollapse), `set_value` (Value pattern, read-back; a multi-line text box has no Value pattern: its text is read through the Text pattern, and it is filled with `fill_field`), by ref or by role + label; the `if element` / `wait_until element` conditions |
| blocked states | the secure desktop (UAC prompt, lock screen) is detected with `OpenInputDesktop`; a locked or disconnected session by session state; input and capture refuse with the reason and the tool never tries to get past it. An **elevated** front window cannot be driven from a normal process (UIPI): detected from the process token and reported, input is not sent into the void. To drive an elevated app start the agent from an elevated shell (Windows then shows the UAC consent dialog once, at start). `UIAccess` (a signed binary in a trusted folder) would lift the UIPI limit without elevation; a PowerShell script cannot carry it and the package ships no such binary; nothing here can reach the UAC secure desktop or Ctrl+Alt+Del |
| safety | unchanged and identical to the other backends, because they wrap the backend: lease, failsafe (default: the TOP-LEFT corner of the PRIMARY monitor; Windows has no hot corners; with `virtual` screen set `NEXUS_BROWSER_DESKTOP_FAILSAFE` yourself, the virtual desktop's corner may be unreachable), stop file in the home folder (`%USERPROFILE%\.nexus-cortex\browser`), launch allow-list (default `notepad.exe calc.exe mspaint.exe explorer.exe snippingtool.exe`), audit log, typed text by length only |

Capability table (`CAPABILITY_TABLE` in `src/backend.ts`, asserted by `test/windows.mjs` (repository only); `untested` = implemented, never run on that OS; a Windows `yes` is from hosted Windows Server 2022 / 2025 runners in an elevated console session, see above; macOS `cheap_hash` is new in 0.14 and unverified on a Mac):

| capability | macOS | Linux X11 | Windows |
|---|---|---|---|
| capture | yes | yes | yes |
| cheap_hash | untested | yes | yes |
| front_sig | no | yes | untested |
| input_mouse | yes | yes | yes |
| input_keys | yes | yes | yes |
| type_unicode | yes | yes | yes |
| paste | yes | no | yes |
| scroll | yes | yes | untested |
| drag | yes | yes | untested |
| windows_list | yes | yes | yes |
| window_focus | yes | yes | yes |
| state_snapshot | yes | yes | yes |
| element_scan | yes | no | yes |
| element_press | yes | no | yes |
| element_set_value | yes | no | yes |
| menu_by_name | yes | no | no |
| region_capture | yes | yes | yes |
| system_dialog_detect | yes | no | untested |
| dpi_aware | yes | no | yes |
| window_stack | untested | yes | untested |

Keys: `cmd` means **ctrl** on Windows (agents write the macOS spelling: `cmd+c` is copy; `NEXUS_DESKTOP_WIN_CMD=win` makes it the Windows key); `win`, `super`, `meta` are the Windows key. The key-name table is US-layout for punctuation (layout-dependent: the helper asks `VkKeyScan` for the active layout first). Execution policy: the helper is started with `-ExecutionPolicy Bypass` for that process only. `nexus-desktop doctor` on Windows prints the PowerShell version, CLR, whether UI Automation loaded, the DPI mode, whether this process and the front window are elevated, the session type and any blocked state.

The older optional `guest/nexus-guest-uia.ps1` (a file-bridge helper for a Windows guest driven from a Mac) is unchanged in behaviour.

### Field test on Windows (and in a Parallels guest)

`test/field-windows.mjs` (+ `test/field-windows.ps1`) opens Notepad and a small WinForms test form it creates itself (4 text boxes, a check box, a combo box, a menu, 20 buttons, a Go button that repaints a panel after 700 ms, real Open / Save common dialogs), runs the six benchmark tasks through the real backend, brings windows forward and back with a second small form, checks each result by reading the form's state back, prints PASS / FAIL / SKIP per capability with timings and leaves nothing behind (one temp folder, deleted; Notepad and the forms closed). About a minute.

1. Inside the Windows machine (for a Mac running Windows in Parallels: **inside the guest**, not through the Mac's screen; the Mac's desktop tool, cliclick and Mac permissions are not involved): a normal PowerShell window in a **logged-in, unlocked** desktop session (not SSH, not a service). Keep the VM window open and the guest screen unlocked.
2. Install Node 20+ (`winget install OpenJS.NodeJS.LTS`) and the package: `npm i @nexus-cortex/desktop` (or `npm i <path to the tarball>`; with Parallels' shared folder the tarball is under `\\psf\Home\...`).
3. `node node_modules\@nexus-cortex\desktop\test\field-windows.mjs` (add `--json` for a machine-readable result).
4. Do not touch the mouse or keyboard while it runs. Moving the pointer to the top-left corner of the main monitor stops it.
5. The manual item it cannot automate: lock the screen (Win+L) or raise a UAC prompt and run `node node_modules\@nexus-cortex\desktop\dist\server.js doctor`: it must report BLOCKED.
6. Send back the PASS / FAIL lines and the `doctor` output. A capability moves from `untested` to `yes` in the table only from such a run.

The kit uses a stop file in its own temporary home, so its failsafe check does not leave your machine stopped. It still honours your per-user stop file (`%USERPROFILE%\.nexus-cortex\DESKTOP_STOP`): while that file exists the kit does not start. Versions of the kit before 0.15.1 left that file behind; delete it once.

## The native core backend (experimental, off by default)

With `NEXUS_DESKTOP_CORE=1` the desktop is read and driven by the **Nexus desktop core**, a separate program with its own gate (scoped tokens, an act allow-list, secure-field rules, approvals, an
intent log), instead of by the backends built into this package. **The core is not part of this package and is not released yet**: without it this setting is of no use. Unset (the default),
nothing changes.

```bash
nexus-core-gate serve --data <dir> --act-allow <app>                 # prints "socket <path>"
nexus-core-gate token create --data <dir> --label agent --scope observe --scope capture   # while the core is stopped; printed once
# save the token in a file only you can read (chmod 600), then
export NEXUS_DESKTOP_CORE=1
export NEXUS_DESKTOP_CORE_SOCKET=<path>            # or NEXUS_DESKTOP_CORE_DATA=<dir>
export NEXUS_DESKTOP_CORE_TOKEN_FILE=<file>
```

| Variable | What it does |
|---|---|
| `NEXUS_DESKTOP_CORE` | `1` (or `true` / `on` / `yes`) uses the core; unset, `0`, `false`, `off`, `no` = the built-in backends; any other value is an error |
| `NEXUS_DESKTOP_CORE_SOCKET` | the core's unix socket (absolute path). Wins over the next one |
| `NEXUS_DESKTOP_CORE_DATA` | the core's data folder: the socket is `<dir>/run/core.sock`, or the short folder under `/tmp` the core uses when that path is too long |
| `NEXUS_DESKTOP_CORE_TOKEN_FILE` | a file holding one caller token |
| `NEXUS_DESKTOP_CORE_TIMEOUT_MS` | how long one request may take (default 5000; longer for typing and screen capture) |

**There is no fallback.** A core that is not running is an error that says how to start it, never a quiet switch to synthetic input. What the core refuses (a secure field, an application that is
not on its allow-list, an element that changed, a bad token, a missing scope, an act waiting for approval) reaches the caller as an error with the core's reason code and sentence; it is not
retried another way. An act whose answer was lost is reported as unknown and never sent twice. For the same reason `osa`, `macshortcut` and the `guest_*` actions are refused with this backend.

**The guards of this package stay in front** (stop file, failsafe spot, lease, runaway guard, front-window guard, launch allow-list, audit log), and the core applies its own after them. The core
has no pointer read, so the failsafe reads the pointer position with the platform's own read-only call (`xdotool` on Linux). The core has its own allow-lists too (`--act-allow`,
`--launch-allow`): an application must pass both.

**Text is sent as text.** Use `type` (or `type_via:"paste"`) for text. `key` is for real keys (Return, Tab, arrows, `ctrl+s`, one character such as `y`): two or more printable characters in one
`key` call are refused with a sentence that names `type`, and nothing is sent. The audit log records a single printable character as `char`.

**An element action needs no front window.** `set_value {ref}` and `type {ref}` go through the element's own action in the core (as `press {ref}` does), so the front-window guard of this package is not applied to
them: the core decides, with its own refusals. A condition you state (`expect_front`, `app`, `window`) is still checked. `type {ref, text}` puts the text in at the element's caret and clears nothing;
it cannot press Return (`press_enter` is refused with it), and `type_via` / `char_delay_ms` are not used. Everything without a ref (typing, `key`, clicks at a point, `label` instead of a ref) keeps the guard
(a `run` script with a target window has its own rule, below). After an element action outside a script, a refused `key` or `type` names the one call to make first (`focus_window app: "..."`), not a screenshot.

**Several windows.** A scan by `app` alone, when the application has several windows, reads the MAIN one if the core names exactly one (it is asked with `main: true`); the first line says so:
`read the main window (#2 of 3: "title"); pass window: <number> for another (the others: #1 "...", #3 "...")` (at most 20 rows). This is done only when `app` is the exact name of one application; a partial name is
listed. When the core names none or several (or is older and does not know the argument), and whenever a `window` title matches several
windows (two panels with the same title; a sheet, which is listed as its own untitled window), nothing is scanned: the refusal lists them (`#1 "title" 600x400 at 100,100, #2 (untitled) 300x120 at ...`), at most
20 of them (then `and N more: name a title`), and `window: 2` with the same `app` reads that one; the result says which window it read, by its listed number, title and frame.

**A window number.** A NUMBER never means a place in the present order: it picks only from a list that was returned to you (or the main-window read) for the same application (the applications the name matches,
not its spelling), by the window the list gave that number, also after windows were reordered, moved, opened or closed. One list is kept per application, until that application is listed again; a reconnect
keeps the list; a restart does not. With no such list (a restart, a name that matches other applications) nothing is scanned and the windows are listed, with one exception: when exactly ONE window
matches the `app` you name, `window: 1` means that window. Windows are listed instead also when the listed window is gone, belongs to
another application or has another title. `window: n` without `app` is taken only directly after the list of ONE application (nothing read or done in between) while its windows are the same ids in the
same order. `focus_window` takes the same number (`{app, window: 2}`), and so do `press` / `set_value` with a `label`. For `focus_window` a number is always read as a number (a list number, or `1` for the only window that matches) and a string is always a title, an
application or a window id (`window: "2"` is a title or an id, never a list number). In a scan a string of digits is also read as the number when the held list has it, or when no window title holds those
digits. With the NexusSense verbs the argument is `container: "App/2"` for `scan` and `root: "App/2"` for `snapshot`, and the list says so.

**A label stays in its application.** `press {label, app}` (and `set_value` with `label`) reads and searches only that application's window (the same window rule as a scan), also when another application is in
front; found nowhere there, it is refused and nothing is sent. The result names the window it acted in (`in the main window (#2 of 3: "title")`, or `in the window "title" of "App"`). `set_value` still requires a stated `app` to be the front one.

**A label and a sheet.** A sheet is listed as a window of its own. A core that marks it (`sheet_of` in the window list asked with `main: true`) lets a label find it: when the window meant has exactly one
sheet, the label of `press` / `set_value` (with `app`, and on a script line) is looked up in the sheet first and then in the window under it, and the result says which (`in the sheet of the window
"title" of "App"`, or `..., under its sheet`; a script line says `found in the sheet of the window`). An exact label beats a partial one; between two equal ones the sheet's is taken, because a sheet blocks
its window. A script's condition (`element` / `enabled`) reads the same way. Without `window`, the window meant is the one the main mark points at (a mark on the sheet means the window it is on), else the
only window that is no sheet. A sheet counts only for the application and process of its window. With two sheets on the window, a caller that named `app` gets the list of windows and nothing is sent (a
script's label is looked up in the script's window alone). With a core that marks no sheet, the sheet is one more window in the list, as before.

**The sheet's rows in the window's tree.** The core's tree of a window whose sheet is open, read whole, holds the sheet's controls too: a row of role `Sheet`, then the sheet's controls (the rows whose id lies
under that row's id; where the ids do not show that, nothing is said about a sheet and the tree is searched in its order). A read can be cut before those rows; the sheet's controls are then found only in the
sheet's own tree, which is read by the sheet's id (as above). Row ids are places in ONE tree. Wherever a label or
a condition reads such a tree (also with a core that does not mark sheets in its window list), a control of a sheet inside the rows that were read is taken before one of the window with the same label (an exact label still beats a
partial one), and a result that names the window says `the sheet of ...` (a script line: `found in the sheet of the window`). A tree with no `Sheet` row, or with more than one, is searched in its order.

**A long tree.** A lookup by label and a condition read a tree that has more rows than the first read asks for (250) once more with up to 2000. When that read is full (2000 rows) or says there are
more, only an element with exactly the label asked for, among the rows read, is acted on. Otherwise the line stops: `the element tree of the window ... was cut at N rows: ...; nothing was sent`. A
partial match is not taken then, and the label is not reported as absent.

**A focus that did not happen.** A core that confirms a focus answers `not_front` when its window list does not show the window in front, and `focus_window` passes that on: `not_front: the window
(<app> "<title>") was not brought to the front; nothing was sent`. A core that does not confirm answers as before.

**What the element is doing.** When the core sends `states` on a scan row (`enabled`, `checked`, `selected`, `expanded`), what differs from an ordinary element is shown after the role (`Button disabled`, `Row selected`, `CheckBox unchecked`, `collapsed`). `press`, `set_value` and `type` on an element the core calls
disabled are refused before anything is sent: `disabled: the element is disabled; scan again or choose another`. A core that sends no `states` gives rows that all count as enabled.

**Unknown arguments** are named in the result (`unknown argument "enter" was IGNORED`; a known other spelling such as `pressEnter` or `submit` is taken as `press_enter`, and that is said). At most five are
named, each cut at 40 characters, then `and N more`; a name that starts with `_` is the tool's own and is ignored in the same way when a caller sends it. This holds for every
backend and with zod 3 or 4: before 0.16.2 the MCP server dropped them without a word when zod 4 was installed.

**No pictures.** After the core refused a screen capture with `no_platform` or `scope`, the automatic screenshot after an action is not asked for again on that connection; the first result without one
says so (`this core takes no screenshots (...): results carry no picture; scan to see the state`) and later ones on that connection do not repeat it. The action itself waits `settle_ms`, or 300 ms. `focus_window` and `launch`
still record the front window for the guard, as they do with `screenshot:false`. The `screenshot`,
`zoom` and `shot` actions still ask every time and return the core's words.

**Refs in a script.** A click by ref answers with the element (`left_click on Button "Save" [e1]`). With this backend, inside a `run` script, `click e1` (or `left_click e1`) and `press e1` are the element's own
action: no coordinates, so no coordinates scope, and under a sheet the core answers for the element. `dclick`, `tclick` and `rclick` by ref click at the element's centre. A `type` line with no ref that follows
a step on a ref goes into THAT element, by the element's own text action, when the scan says it takes text (a text field, text area, search field or combo box); when it does not, the script stops
(`type after click e1: the element takes no text; give a ref or use set_value`). It also stops when a `key`, `hotkey`, `menu` or `shortcut` line, or a new scan of the same window, came between.
**No Return after an element step.** An element action moves no keyboard focus and the core offers no Return addressed to an element, so `type enter -- TEXT` (or a text that ends in a newline, on macOS)
after a step on a ref or a label puts the text into that element and then STOPS the script: `no_element_return: the Return key could not be addressed to <role> "<label>"; the text was entered, Return was
not sent`. To press Return wherever the focus is in the script's window, write `key Return` on its own line (with the window's own sheet in front the line stops: see "The window's own sheet in front"); to move the focus first, click the field at a point (`click X,Y`). A disabled element is
refused before anything is sent, also for a direct click by ref. `insert e2 -- TEXT` (or `insert ROLE "LABEL" -- TEXT`) is the script form of `set_value insert:true`. A script step whose outcome is unknown
(`no_result`, `uncertain`) is labelled `UNKNOWN`, not `FAILED`: its line starts with the reason code, the script stops there, and you read again before repeating.

**A script has one target window.** From the first `scan app=…`, `focus`, `launch` or step on a ref, the window of that line is the script's window (a label line names none). The result says which.
Every later line is one of three kinds:
- addressed to an element (a ref, or `press` / `set_value` / `insert` with `ROLE "LABEL"`): it is sent as that element's own action, and a label is looked up in the script's window only. A ref must be from
  a scan of that window. No window has to be in front for this. A label line can also be written `press {"LABEL", app="…", window=…, role=…}` (`set_value` and `insert` too, with `-- TEXT`):
  it is the same line as `press ROLE "LABEL" app=… window=…`. Only a line whose target begins with `{"` is this braces form (`{e3}`, `{}` or `{'x'}` are read as a label, as before), and a braces
  line with anything else in it is not run. A label line's `app=` / `window=` choose no window: the line needs the script's window first (`scan app=…`). With a window it is looked up there and in
  that window's own sheet: `window=` is not read (also the number of the sheet itself: the sheet's control is pressed because it is the script window's own sheet, and a sheet of another window is
  never used), and `app=` must equal, ignoring case, the application name of the script's window or the `app=` of the script's own scan line; any other name stops the script (`no_target`, nothing
  sent). Without a window a label line that carries `app=` or `window=` with a value is refused (`no_target: the line names an application (or a window) and the script has no window yet: scan app=… first; nothing was
  sent`), whatever is in front; a label line without them is looked up in the front window, as before. An `app=` or `window=` with NO value (`app=`, `app=""`, also from an empty variable) counts as
  not written, in both cases: write the name, or leave the key out.
- a line that goes to whatever is in front (`key`, `hotkey`, a `type` or `paste` that follows no ref, `dclick` / `rclick` / `tclick`, a point click, `scroll`, `move`, `fill`): first the script's window is
  made the front window with the core's focus action, and the core's window list must then say it is in front (the line says when it had to be brought). Otherwise the script stops there:
  `<reason code>: the script's window (<app> "<title>") is not in front and could not be brought there; nothing was sent`. (With the window's own sheet in front a `key` or `hotkey` line says so: see "The window's own sheet in front".) This is checked again before each further key of the same line. A point must lie in
  the script's window and not under another application's window.
- a line that names a new window: another `scan` with `app=` / `window=`, `focus`, or `launch`. The target changes and the result says so. A bare `scan` reads the script's window, or the front window when
  that is the same application's. After `launch APP` the target is that application: its front window, or its only window.

**A covered window.** When the core refuses the script's FIRST element line `covered` (another window is on top of the script's), the client asks the core once to bring the script's window to the front
and, when the core says done, sends that one line once more; the line says so. When it cannot: `covered: the script's window (<app> "<title>") is behind another application and could not be brought
forward; nothing was sent`. An answer about approval from that focus (`needs_approval`, `approval_...`) is passed on with the core's code and sentence. No later line is retried, a line that was sent is never sent again, and a line still refused after the focus stops with the core's own words.

**What key lines need from the core.** A `key`, `hotkey`, `type`, point-click, `scroll` or `fill` line needs a core that can put the script's window in front and show it there in its window list; where
it cannot, the line stops with `not_front` (or the core's other reason) and nothing is sent. A core that checks the effect of a key answers that the outcome is unknown when a key changes nothing
visible: **a key with no visible effect stops the script**, and the result says which line (`UNKNOWN`). Read the window again, then run the rest.

**The window's own sheet in front.** A `key` or `hotkey` line does not go to a sheet by itself. When the script's window does not come forward and the front window is one of its application's (same
process), the client asks the core's window list (with `main: true`), once per line, whether that window is a sheet of the script's window (`sheet_of`). When it is, the line stops and nothing is sent:
`no_target: the script's window has its own sheet in front: scan the sheet (scan app=… window=<n>) and send the key there; nothing was sent`, with the sheet's number for `<n>` when a list of the
application's windows that you hold shows it, else `(scan app=… to see its number)`; `the rest of this line was not sent` when part of the line was. To send the key, make the SHEET the script's window: a
`scan` line that names the sheet's own window, then the key line. For example, after `scan app="Editor"` has listed the sheet as `#1 (untitled)`:

    scan app="Editor" window=1
    key Return

The question gets 300 ms (less when the core's timeout is shorter), the only time this adds to the front check of a line: a list that fails or has not answered by then knows no sheet, and the line stops
`not_front` (with no failure picture when it did not answer). A sheet of another window or application, and every other kind of line (`type`, `paste`, a point click, `scroll`, `fill`), stop `not_front`.
With a core that marks no sheet the line stops the same way.

**A closed window.** When the script's window is gone, every kind of line says so (one exception for a bare `scan`, under Known): `no_target: the script's window (<app> "<title>") is gone; nothing was sent` (a bare `scan` and a condition leave the
name out).

**A press that closes its window.** When the core says a press was done and the window is no longer in its window list, the result says `pressed <role> "<label>"; its window closed` (`pressed Button "Close"; ...`). When the core
answers that the outcome of the press is unknown, the list is read once, and a window that is gone is reported in the same words (that the press is what closed it is then not known). In a `run` script this is about
the script's window: a later line that goes to that window stops as above. A direct `press` says it about the window the element was read in (a label found in a marked sheet: `the sheet closed`).
This holds for `press`, and in a script for `click` / `left_click` by ref. A point click, `dclick` or key that closes a window is reported as before.

A dialog or sheet that opens as its own window is not the script's window (but see "A label and a sheet" for labels and "The window's own sheet in front" for key lines): the next line of the second kind tries to bring the script's window forward and stops when the dialog stays in front; `scan` it
(`scan app=…`) to make it the target. Lines BEFORE the first line that names a window go to the front window under the ordinary rules, and the result counts them; when the first such line is a step on a
ref you already hold, that window is the target from the first line on. A script that names no window at all behaves as it did before, except a label line that carries `app=` or `window=`: that line is refused until the script has a window (see above). Outside a script nothing of this applies.

**Known.** The core takes a key or text with no address only for the window of the last tree read, so after `focus`, `launch`, or a read of a sheet, such a line for
another window is refused by the core until a `scan` of that window. The other side of the same rule: after a label line that looked a control up in a sheet (that lookup reads the sheet's tree), a `key` call outside a script, or a script with no `scan` line, still reaches that sheet, as in 0.16.6: the tool does not send it there by a decision of its own, the core accepts it. When the script's window is gone and another window of the same application is in front, a bare `scan` does not say that it is gone: it reads that window, which becomes the script's window, and a following key goes there (as in 0.16.4). A window whose title keeps changing cannot be picked by number. `click eN` on a plain text field can answer that the outcome is unknown (nothing visible changed) and stop the script: use `insert` or `set_value`. `window: n` without `app` is refused after a title-only list and after anything else came between (name the `app`). A condition
(`element` / `enabled`) takes no `app=` and no braces. A label line that says `window=` after the script has a window does not move to it: `scan` it. A dialog of the script's application that is its own window and is not marked as a sheet of the script's window stops a later key line until it is scanned; a sheet of the script's
window stops a later line of the second kind. Where element ids are positions in the tree, a list whose rows shift between your scan and
your ref line makes a ref mean the row now at that position: scan directly before the ref line. A `key Return` line goes to whatever holds the focus in the script's window, not to the element of the line before it. A label that matches only partly in a sheet, with no exact match in
the window under it, is taken in the sheet. `dclick`, `tclick`, `rclick` by ref
are clicks at a point. What the core does for a click by ref on an element that has no action of its own is the core's decision. A core that echoes only one field of a longer typed text can show an 8 to 11 character piece of it
in a result (not in the log).

**One name for an element.** `scan` names each element by the ref the core gave it (`e1`, `e2`, ...); `press`, `grab`, `set_value` and clicks take that ref, and every result uses it. A ref holds until the
next scan. A ref also stops working when the tool reads for itself: after a lookup by label or a condition, a ref line stops with
`stale` and nothing is sent, so a script that needs a ref after a lookup writes `scan` again. The result of a line addressed by label names the element by role and label and prints no ref (`pressed Button "Save"`; 0.16.3 printed `pressed e1 (Button "Save")`): a lookup by label is the tool's own read and gives no ref. A ref line after a label line with no `scan` before it says `no scan yet` (0.16.3 acted). `grab` at a coordinate names no ref: after a lookup it gives the element at that point as the newest read has it, without a `ref`. On the NexusSense verbs the same rule holds within one server process (it is not remembered across a restart of the server), after `wait_for` and a text look-up too: a verb that is given an address then refuses it `stale`, and so does `grab` by `x`,`y`, until the verbs scan again (`scan`, `snapshot`, or `get_content` with no address; a `scan` of the `desktop` tool does not make their addresses current). Roles are written without the `AX` prefix (`Button`, `TextField`, `SecureTextField`). A value the core cut says so: `value cut at 500 of N characters`.

**Replace or insert.** `set_value {ref, text}` empties the element and writes the text. `set_value {ref, text, insert:true}` clears nothing: the text goes in at the caret. The core uses the element's own
insert action where it has one; where it has none it clicks the element first, which puts the caret where the click lands. `insert` exists on this backend only. `type` also writes at the caret.

**Capture ids.** A core that records its work can be told which run a call belongs to. Every `tree` and `act` request carries these when they are set and well formed; otherwise they are left out:

| Sent as | From | Format |
|---|---|---|
| `_run` | argument `run`, else `NEXUS_DESKTOP_CORE_RUN` | letters, digits, `. _ -`, at most 40, no leading dot |
| `_task_id` | argument `task_id`, else `NEXUS_DESKTOP_CORE_TASK_ID` | letters, digits, `. _ : -`, at most 64 |
| `_step` | argument `step`, else counted up from 1 for each tool call of a run | a whole number, 0 to 1000000 |

A value of the wrong form is not sent and the result says so in one line. No description of the task is ever sent: there is no argument for one. The audit log records the ids, and `capture: on` when the core's
`hello` says it records. With `--verbs` one verb can make several tool calls, so its steps are not consecutive.

**What a refusal looks like.** The core's reason code comes first, then one sentence, then the core's own words: `stale: the window or element changed since the scan: scan again — the desktop core refused
click (stale): ...`. When the core cannot say whether an act happened (a lost answer, an unknown outcome) the sentence is "the outcome is UNKNOWN: read again before repeating, do not retry blindly". A reply that says ok and holds no result is
`no_result`: the outcome is unknown. Screen capture refusals are passed on as the core words them. A core message that repeats the request has the typed text replaced by `<text>` before it is returned or
logged, and the audit log keeps the reason code, not the message. A repeated text is replaced whole, in pieces of 12 characters or more, and in pieces of 6 to 11 characters that are its beginning or its
end (a cut message), in any letter case; pieces under 6 characters, and pieces under 12 from the middle of the text, stay, because replacing them would take the core's words apart. The other strings a
refusal carries (an approval id) are cleaned the same way, a reason code that is not one is shown as `unknown`, and a message over 4,000 characters is cut. Data that cannot be read (a row that is not
an object, a list that is no list) is `no_result`, "the core's answer could not be read".

| Code | Sentence |
|---|---|
| `stopped` | the core's stop switch is on: stop this task and tell the user, only they can lift it |
| `bad_token` | the core does not accept the token: do not retry, tell the user a new caller token is needed |
| `revoked` | the token was revoked: stop and tell the user |
| `expired` | the token has expired: do not retry, tell the user |
| `wrong_class` | this is an owner token and a caller token is needed: tell the user |
| `not_owner` | only the owner of the core may do this |
| `unknown_verb` | the core does not know this request: the core or this package needs an update |
| `unsupported` | the core cannot do this: find another way |
| `scope` | the token has no permission for this kind of call: do not retry, tell the user |
| `no_platform` | the core cannot reach the desktop: tell the user |
| `no_act_side` | this core only reads on this system: nothing can be clicked or typed through it |
| `bad_args` | the request was not accepted as written: correct the arguments, nothing was done |
| `runaway` | the same call was repeated too often: stop repeating it and scan the window to see what it already did |
| `no_scan` | scan the window first, then use a ref from that scan |
| `stale` | the window or element changed since the scan: scan again |
| `no_target` | there is no target: scan the window you mean and act on a ref from it |
| `app_scope` | this token may not use that application: do not retry |
| `window_scope` | this token may not use that window: do not retry |
| `launch_not_allowed` | that application is not on the core's launch list: do not retry |
| `act_not_allowed` | that application is not on the act list, so nothing may be done in it: do not retry |
| `act_never_listed` | this application may not be driven: stop, do not retry (three such refusals in a minute revoke the token) |
| `secure_field` | that is a password or other secure field and an agent never types there: ask the user to do it |
| `focus_unknown` | the keyboard focus cannot be read: scan the window and address the field by its ref |
| `focus_changed` | the focus moved while typing, so part of the text may be in the field: read it before doing anything else |
| `not_front` | the target's window is not in front: focus it, scan it, then try again |
| `covered` | a sheet, dialog or other window is on top: scan that window (the windows action lists it), deal with it, then scan this one again |
| `uncertain` | an earlier call of this kind has an unknown outcome: read again (scan) before repeating, do not retry blindly |
| `needs_approval` | the owner of the core must approve this call: it was not done |
| `approval_pending` | the owner has not decided yet: it was not done, wait |
| `approval_denied` | the owner said no: do not retry |
| `approval_expired` | the approval expired: it was not done, asking again starts a new one |
| `approval_used` | the approval was already used (one approval, one call): it was not done |
| `approval_mismatch` | the call or the screen differs from what was approved: it was not done |
| `approval_unknown` | there is no such approval: it was not done |
| `too_many_pending` | too many approvals are waiting for the owner: wait |
| `log_failed` | the core could not write its log, so nothing was done: tell the user |
| `platform_error` | the system refused or failed the call: scan again before repeating |
| `internal` | the core failed internally: scan again before repeating |
| `bad_request` | the core did not understand the request: the core or this package needs an update |
| `too_large` | the request is too long: send less text in one call |
| `busy` | the core has too many connections: try again shortly |

**Connection and files.** Only a unix socket; no TCP, no host name. The socket and the token file must belong to you and be closed to everyone else, or they are refused. The protocol is one JSON
object per line: `{"v":1,"id":n,"op":"hello"|"roster"|"tree"|"act","token":...,"args":...}`, answered by `ok:true` with a result or `ok:false` with a code and a message. A version other than 1 is
refused after `hello`, before the token is sent.

**What the core must offer, and what is not there yet** (the capability table of this backend is `NATIVE_CORE_CAPABILITIES`, export `./native-core`):

- Scopes: `observe` for windows and elements, `capture` for screenshots (without it an action is done and the first result says there are no screenshots), `act.pointer` / `act.keys` / `act.window` /
  `act.launch` for acting, `act.coords` for clicks at coordinates, each with a standing grant: this backend does not handle approvals.
- **Linux (X11):** window list, state and screen capture only. The core has no act side on Linux (every act is refused `no_act_side`) and reads no element tree (`scan` lists windows).
- **macOS:** window list and element tree (untested with this backend on a real Mac). A default build of the core has no act side and no screen capture, so most of the `desktop` tool cannot work
  with it yet.
- **Windows:** no side at all; the setting is an error there.
- Not offered by the core: drag, a delay between typed characters, a chosen paste key, menus by name, closing windows (`cleanup`), system dialog detection.
- Typed text and keys with no element address go to a window only after you have scanned it (the core's rule); otherwise they are refused `no_target`.
- Screen change detection reads whole captures (the core has no cheap hash), so settling costs more than with the built-in backends.

Tests (in the repository, both part of `npm test`): `test/native-core.mjs` runs against a fake core; `test/native-core-live.mjs` runs against the real binary when `NEXUS_CORE_GATE_BIN` points at
it, and otherwise prints one line that it skipped. Run so far from this repository: Linux only, the core's demo desktop and its X11 read side on a virtual display.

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

## NexusSense verbs

A second tool surface, off by default. It gives an agent that already knows the **NexusSense verbs** (`workspace`, `scan`, `grab`, `click`, `type`, `paste`,
`keypress`, `scroll`, `hover`, `screenshot`, `wait_for`, `windowAction`, `execute`, ...) the same names and the same argument names for driving the user's own
computer: other applications' windows and controls, not a sandbox. Every verb is translated to the existing `desktop` actions and goes through the same
wrapper (stop file and latch, fail-safe spot, launch allow-list, audit log, runaway guard, front-window guard, dialog watchdog). There is no new native input code (the one new read is the window stack, see [State-bound actions](#state-bound-actions)).
The `desktop` tool is untouched and stays registered.

Switch it on with `NEXUS_DESKTOP_VERBS=1` (also `true`, `on`), or `nexus-desktop --verbs`, or `createDesktopMCP({ verbs: true })`. Off, the server offers `desktop`
only, exactly as before. On, it offers `desktop` plus 20 tools named like the verbs (an agent harness that prefixes tool names with the server name sees
`nexus-desktop__scan`, so nothing clashes with a browser tool of the same name).

Results are text sized for a model; only `screenshot` returns an image. Coordinates are pixels of the screenshot, as everywhere else in this package.

### The address

A web verb takes a CSS selector. A desktop has none. The one address form is the **ref that `scan` returns** (`e12`, row 12 of the latest scan). It is accepted as
`ref` or as `selector`, wherever a web verb takes either. A CSS selector is refused with a one-line reason; nothing is guessed. An address is valid until the next
scan and is kept on disk (`<home>/last-verb-scan.json`), so it survives a new server process. (On the native core backend a read the tool makes for itself also ends it, within one server process: see "One name for an element".)

On macOS and Windows a row is an accessibility element (role and name). **On Linux X11 there is no element tree yet (AT-SPI is not wired), so a row is a native
window**: `scan` lists windows, `click` on an address clicks the window's centre, `grab` reads its current title. The scan header says which level you got.

```
scan chromium — "n=0 v= e=0 y=0 h=1" — 1 native windows (no element tree on Linux X11 yet: rows are windows), 1 match — 118 ms
e1 window "n=0 v= e=0 y=0 h=1" chromium @640,400 1279x799
click {selector:"e1"}   ->  clicked e1 window "n=0 ..." at [640,400]
grab  {selector:"e1"}   ->  {"ref":"e1","role":"window","name":"n=1 v= e=0 y=0 h=1","app":"chromium","focused":true,"at":[640,400],"size":[1279,799]}
```

### What each verb does on the desktop

| Verb | Status | What it does here | Difference from the web verb |
|---|---|---|---|
| `workspace` | with difference | the screen size, the front window and every native window: id, application, title, position, size, focused (minimised where the backend knows: the Windows helper reports it, untested; X11 lists visible windows only) | windows are the OS windows of all applications, not canvas windows; `pageId` and `_forceRefresh` are accepted and ignored (said in a note) |
| `windowAction` | with difference | `focus` by the id `workspace` shows (a number on Linux and Windows, `App::Title` on macOS) or by application name | `move`, `resize`, `minimize`, `maximize`, `restore`, `close`, `closeAll`, `tile` answer "not available on <os> yet"; page and canvas actions answer "not applicable on a desktop" |
| `scan` | with difference | elements of the front window, or of `container` ("App" or "App/window title"); `filter` `hasText`, `tagName` (= the role), `isInteractive`; `limit` (default 20, "N more" is said); `region`; `detail`; `snapshot.countOnly` | the web-page filters (`id`, `className`, `componentName`, `placeholder`, `name`, `hasAttribute`) are refused with a reason; `container` is a window, not CSS; on X11 the rows are windows |
| `snapshot` | with difference | the same rows as `scan`, shortest form, up to `maxNodes` (400) | `root` is a window name, not CSS |
| `grab` | with difference | one element by address or by point (the smallest scanned element holding the point): role, name, value, state, position, size; `detail:"quick"` = name and value | a point needs a scan first (on X11 it scans windows by itself); a secure text field's value is never returned |
| `click` | with difference | by address (`selector` / `ref`), by `text` (exact name first, then the shortest containing one, interactive ones preferred), or by `x`,`y`; `button`, `clickCount` 1-3; `waitFor.textAppear` | CSS selectors and `waitFor.selectorAppear` / `selectorDisappear` are refused; a double or triple click is the left button only |
| `type` | with difference | clicks the address first if one is given, `clear` selects all (cmd+a / ctrl+a) first, `pressEnter` sends Return as its own key event | typing never goes into whatever has the focus: an address (clicked first, and the front window must then be its window), or the scanned window in front, or `app` (see "Keys and text go to the window you aimed at") |
| `paste` | with difference | the text through the clipboard, one shot (`type_via:"paste"`), clipboard restored | macOS and Windows only; on Linux X11 it answers "not available on Linux X11 yet ... use type" |
| `keypress` | with difference | `key` + `modifiers` (`["ctrl","shift","alt","meta"]` or `{ctrl:true}`) with the web key names (Enter, Tab, Escape, ArrowDown, a-z); optional address clicked first | `meta` is Command on macOS, the Windows key elsewhere |
| `scroll` | with difference | the mouse wheel at the address, or at the centre of the front window; `amount` in pixels, 100 per wheel notch (1 to 30) | pixels are approximate (a notch is not a fixed distance) |
| `hover` | with difference | moves the pointer to the address or point | CSS selector refused |
| `screenshot` | with difference | the screen, or the rectangle of an address; `width` / `height` scale it; **the only verb that returns an image** | `selector` is an address |
| `wait_for` | with difference | polls until `text` appears in the front window's element names and values or in any window title; `timeout` (default 10 s, max 60 s); no text = a plain delay | `selector` (CSS) is refused |
| `get_content` | with difference | the front window's text (element names and values, one per line, duplicates dropped) or one element by address | plain text only (no `html`); needs the element tree, so on Linux X11 it answers "not available on Linux X11 yet" |
| `list_shortcuts` | with difference | the package's hotkey catalogue for this platform (spotlight, save, find, ...), filtered by `query` | a flat catalogue of standard bindings, not a live registry of one application; `category`, `module`, `liveOnly` are accepted and ignored with a note |
| `run_shortcut` | with difference | presses a catalogue id, or a combo such as `Ctrl+Shift+M`; `repeat` 1-10; an address is clicked first | ids are hotkey names |
| `execute` | with difference | an application name: focuses a window of it if one is open, else launches it, **allow-list applies**; names can be chained with `|` (at most 5, stops at the first failure) | the web verb opens a command window; here the command is an application name |
| `searchTools`, `dispatch` | with difference | list the verbs; call one by name (the same gates apply) | nothing to discover: every verb is already a tool |
| `select` | **not supported** | answers "select is not available on the desktop yet: click the control, then click the option in the list (scan shows it) or type its text and press Enter" | left out of this slice |

Parity with the web verb set, printed by `test/verbs-parity.mjs`: **20 verbs**, 0 accepted unchanged, **19 accepted with a difference**, **1 not supported**
(`select`). Of the **91 web arguments**: 51 used as on the web, 27 used with a stated difference (addresses instead of selectors, the role for `tagName`,
pixels for `amount`, ...), 12 accepted and ignored with a note in the result, 1 refused with a reason (`wait_for.selector`). Every other CSS-only value is refused
at call time with one line. An argument the verb does not know is ignored and said in a note, as in the `desktop` tool.

### Safety: the same gates, and one stricter

Every verb calls `createDesktop().handle()`, the wrapper of the `desktop` tool, and nothing else (`test/verbs-gates.mjs` has a source check for that). Proved by tests,
one per gate: the stop file (all 20 verbs refused, the backend untouched, refusals audited, the stop latched), the fail-safe spot, the launch allow-list, the audit log (every row
names its verb, typed text by length only), the runaway repeat guard (the 16th identical click in a minute is refused), the front-window guard, the dialog watchdog.
**Stricter than the `desktop` tool:** the read verbs (`workspace`, `scan`, `grab`, `screenshot`, ...) are refused too while the agent is stopped.

Two things to know. (1) Keys and text never go into "whatever has the focus": see "Keys and text go to the window you aimed at" below. (2) The verbs take no
screen lease: like the `desktop` tool without `as`, they do not look at it.

### State-bound actions

An address (`e12`) is a row of one scan. Between that scan and your click a window can move, close, or have a dialog opened over it, and the click then lands on whatever is there
now. A verb action is therefore **bound to the scan it came from**, and checked against the screen just before it is sent. On by default inside the verb layer; plain coordinate
actions of the `desktop` tool, and a verb given only `x` and `y`, are not changed.

**`state_id`.** Every `scan` (and `snapshot`) that is remembered gets a state id such as `s7-1a2b3c4d`: a counter, kept in the memo file so it continues in a new process, and 8 hex
characters of a hash of the identities and frames of the windows that own the rows. It is printed in the scan header (`... — 118 ms — state s7-1a2b3c4d`). Each remembered row also
keeps the **window that owns it**: window id, process id and application where the platform says them, a hash of the window title (the memo never holds more of a title than the scan
already shows) and its frame in screenshot pixels. The memo also counts the mutating verbs run since the scan (`acts`); the count goes into the audit row and is never a reason to
refuse: **acting does not make a scan stale**, so several verbs may follow one scan as long as each passes its own check below (that is the speed lever). (The native core backend is stricter after a text look-up or a wait, within one server process: see "One name for an element".)

**Two ids in the audit row.** An addressed call that carries a state id records both: `state_id` is the id of the CURRENT scan, `state_id_given` is the id the caller passed with the call (absent when it passed none), for calls
that went ahead and for refused ones alike. So a refusal row reads `state_id_given: s6-9f3a11c0`, `state_id: s7-1a2b3c4d`, and a click that acted with the current id shows the two equal. (Through the MCP stdio server the id arrives
in the handler: `test/verbs-mcp.mjs` calls the built server with a first scan's id after a second scan and reads the refusal.)

**`state_id` on a verb.** Every verb that takes an address (`get_content`, `grab`, `click`, `type`, `paste`, `scroll`, `screenshot`, `keypress`, `run_shortcut`, `hover`, `select`)
accepts an optional `state_id`. It is an extension of the web argument set: it is declared in the input schema of each of these verbs (an optional string), and the description says what it does. If it is not the memo's (an id that never existed is not the
current one either), the call is refused before anything is sent:

```
click: stale: e12 was given with state s6-9f3a11c0, the current scan is s7-1a2b3c4d; scan again
```

**The live check.** Before an addressed pointer action (`click`, `hover`, `scroll`, and the click that `type`, `paste`, `keypress` and `run_shortcut` make on their address first) reaches
the operating system, after every gate listed under "Safety" (stop file, fail-safe, lease, runaway guard, front-window guard) and before the native call, the window stack is read once and
three checks are made:

| Check | Fails when | The refusal (one line, nothing is sent) |
|---|---|---|
| identity | the window that owned the row is no longer in the stack (same window id; where both sides know it, the same process id) | `stale: the window of e12 is gone; scan again` |
| bounds | its frame differs from the scan's by more than 2 screenshot pixels | `stale: the window of e12 moved or was resized since the scan; scan again` |
| topmost | the topmost visible window at the click point is another one | `covered: "Mail" is on top of e12 at 412,318; scan again or bring the window forward` |

No retry, no automatic scan, no raising of the window: you decide. The refusal is audited like any other. Reading verbs (`grab`, `get_content`, `screenshot`) are not gated by the live check.

**The result reports what was read.** An addressed action that goes ahead carries a trailing part `preflight: {"identity":"ok","bounds":"ok","topmost":"ok","ms":14}`. Each of the three is
`ok` or `not_checked: <reason>`; a platform that cannot make a check says so and never reports `ok` for something it did not read (`notes` adds a caveat where one applies). The audit row of
an addressed verb carries `state_id`, `ref`, `acts`, `preflight` (the refusal line, `ok`, or `partial: ...`) and `preflight_checks` (the three values and the milliseconds). A read that fails
(the window list cannot be read) is `not_checked` with the reason, and the action goes ahead: this gate does not refuse for want of an answer.

**The switch.** `NEXUS_DESKTOP_PREFLIGHT=off` (also `0`, `false`, `no`), or `nexus-desktop --no-preflight`, or `createDesktopMCP({ preflight: false })` (the option wins over the variable), turns the live check off: the action
goes ahead as before and the result says `not_checked: the preflight is off`. The `state_id` comparison stays on. `info` reports `state_bound_preflight: "on" | "off"`.

**System overlays above layer 0 (macOS).** Some macOS builds keep an invisible window of a system service (a window of the screenshot service at layer 24, alpha 1, the size of the whole display) above every
point of the screen. It is not something a click can land on, and counting it as a cover would refuse every addressed click. A window above layer 0 is therefore looked through when it covers at least 95 % of a
display (the display size comes from the same read, in the same units as the windows) and belongs neither to the frontmost application nor to the application of the window you addressed. The result names it, so the
audit row shows it: `preflight: {"identity":"ok","bounds":"ok","topmost":"ok","ms":14,"notes":["ignored a full-screen overlay of \"Screenshot\" at layer 24"]}`. Everything else above layer 0 still covers: the Dock strip,
menu-bar status items, floating and modal panels, popup menus, a window that fills the screen but belongs to the front application or to your own, and anything smaller than 95 % of the display. Windows below layer 0 are as before.
Where the display size is not reported, the bounding box of the ordinary windows is the measure. Linux X11 and Windows have no layers: their behaviour is unchanged.

What each platform reads (the stack is one call; it never moves the pointer):

| | Linux X11 | macOS | Windows |
|---|---|---|---|
| the window stack | `xdotool search --onlyvisible --name . getwindowgeometry --shell %@` (the tree order is the stacking order); the process id of the owner window by `xdotool getwindowpid` | the public window-server list (`CGWindowListCopyWindowInfo`, on-screen windows, front to back) through one `osascript` call; the system's own windows, fully transparent and empty ones are left out | the helper's `windows` request (`EnumWindows`: topmost first) |
| window identity | X window id + process id (the id alone when a window has no process id, which some programs do not set) | `CGWindowID` + process id | window handle + process id |
| bounds | the window's geometry | the window's frame (points) | the window's visible frame (physical pixels) |
| topmost at the point | the first window in the front-to-back order that holds the point | the same, from the window-server order | the same, from the `EnumWindows` order |
| status | run (a private Xvfb, with and without a window manager) | **not run on a Mac**; the parsing and the checks are tested on a fake backend | **not run on Windows**; tested against the protocol fake |
| known limits | a window with no name is not in the stack; a named window inside another is listed like a top-level one | the window list needs no Screen Recording grant but the title is only there with it, so for a scan of one of several windows of an application the frontmost one is taken when the title is unknown | only windows with a title are in the stack; a layered window with no title over the point is not seen |

For an element scan (macOS, Windows) the owner is identified when the scan runs, from the same stack read: of the scanned application's windows, the one with the scanned title, else the
frontmost. If the stack cannot be read at scan time, or the application has no window in it, the rows have no owner and the three checks say `not_checked: <why>`.
A backend that cannot read the window stack at all (none of the three shipped ones; a custom backend passed to `createDesktop`) reports all three as `not_checked` and is not stopped by
this gate; the front-window guard and the other gates still apply. Where the topmost window at a point can only be found through a slow call, the topmost check is reported `not_checked`
and identity and bounds still run; a native core reads the same data in under a millisecond.

**Cost.** Linux X11, measured on the 4 vCPU test machine (`test/verbs-x11.mjs`, 32 actions with the check on): the check takes a median of 14 ms (largest 21 ms); the whole `scroll` verb
at an address takes 61 ms with it and 47 ms without (median of 32 each, interleaved). An element scan (macOS, Windows) reads the stack once more to find the owner window; a window-level scan (Linux X11) reads nothing extra. On macOS the read is one `osascript` start,
expected at about 100 to 200 ms (not measured); on Windows it is one request to the running helper (expected tens of milliseconds, not measured). Those two figures are expectations until a
field run records them.


### Keys and text go to the window you aimed at

`type`, `paste`, `keypress`, `run_shortcut`, and `scroll` with no address, send keys or text (or turn the wheel at the centre of the front window). A field check showed the old rule was too weak: after `workspace`
had reported a browser in front, `type` with no address answered "typed 1 chars" and the character went to the browser tab, not to the editor window that had been scanned. Now:

1. **With an address** (`ref` / `selector` from `scan`): the element is clicked first, as before, and the preflight above runs on that click. Then, **before any key is sent**, the front window is read again. If it is not
   the window that owns the address (the same window id; on a backend with no window ids, the same application and title), nothing is sent:
   `not_front: after the click the front window is "Browser", not the window of e12; nothing was typed` (a click can raise another window; keypress and run_shortcut say `nothing was pressed`).
2. **With no address** (or only `x` and `y`: the click puts the pointer there, the rule is then applied to the window it left in front), the call is allowed only if one of these holds, else it is refused before
   anything is sent:
   - the front window right now is the window of your **most recent `scan`** (you looked at that window and it is still in front; `workspace` alone does not count); or
   - the call names the application it expects in front with `app: "<name>"` (case-insensitive, the exact name `workspace` shows) and the front application is that one. An `app` that does not match always refuses.

   ```
   type: no_target: the front application is "Browser", not the window you scanned ("TextEdit"); pass an address (it clicks the element first), bring that window forward, or pass app: "<name>" to type into the front application on purpose
   type: no_target: type needs an address from scan, or app: "<the application you expect in front>"
   ```
3. **If the front window cannot be read** (this backend has no way to, or the read fails): refused, fail closed. `no_target: the front window could not be read (<reason>); pass an address`.

`NEXUS_DESKTOP_PREFLIGHT=off` does not switch this rule off, and there is no other switch. `app` is a desktop extension like `state_id`: it is declared (an optional string) in the input schema of every verb that sends keys or text, and the description of these verbs says what it does.
The refusal is audited like the others (`err_class` `no_target` / `not_front`; the typed text is never logged, only its length). The older `desktop` tool's `type` / `key` and its
`expect_front` / `allow_front_change` guard, and `run` scripts, are unchanged.

**What the rule compares, and what an agent sees.** "The same window" means the same window id when both sides have one, and an id is only compared with an id of the same kind: the id carries its kind (`cg:` the window number of
macOS, `x11:` the X window id, `hwnd:` the Windows window handle), read from one source per backend (macOS: the window stack, for the scan and for the front window alike; X11 and Windows: the active / foreground window for the front
window and the window stack for the scan, both the same kind of id). When a side has no id, or the kinds differ, the application and the title decide. Two refreshes keep the rule from refusing a window that never changed:

- **After a send.** When the keys or text of a call went out to the window the rule had verified, the call reads the front window once more; if it is still the same application and the same window id, the remembered title is replaced by
  the current one. A document that retitles itself after an edit ("Untitled" to "Untitled — Edited") therefore does not stop the next key. If a different window of the application came forward (a different id), nothing is refreshed and
  the next no-address key is refused. A backend with no window ids compares application and title, so there a document that retitles itself still needs `app` (or an address) for the next call.
- **After `app`.** A call with `app: "<name>"` that matches and goes ahead makes that front window a window you looked at (it was your decision to type there): the next no-address key is allowed while that same window stays in front,
  even with no scan at all; the window of your last scan stays allowed too. A scan replaces both.

**`nexus-desktop doctor --front`** prints, for the current moment and without any input to the screen, what the rule would see: the backend and the kind of id each read gives; the front application and the length and an 8-hex hash of its
window title (never the title); the front window id from the state read and from the window stack; the windows of the front application in the stack (id with its kind, layer, size, position, title length and hash, the one the rule takes marked);
which window the rule picked and why (the application's main window, the front-most titled window, the front-most document-sized window, or the largest), and the windows it skipped ("skipped (bubble-sized)", "skipped (tiny)"); the stack context (displays, front process id); and, when a scan is remembered in the home, the look's id kind and whether the front window is the look, and by which path (ids, or application + title). Use it when a no-address call is
refused although the same window seems to be in front, and send the output (it holds no title and no text).

**Which window of an application is "the window" (rc5).** One rule, used by the scan and by the front read, so both name the same window. Field note: **a text editor shows small untitled helper windows while you type**: after one typed
character a text editor on macOS had three ordinary windows, two untitled ones of 44x22 and 60x45 (the system's text-suggestion / input-method bubbles, present while uncommitted text exists) in front of the titled 646x418 document. The front
read took the newest bubble, its id was not the scanned document's, and the next key was refused (`no_target: the front window of "TextEdit" is not the window you scanned`); with the character removed there was one window again and it passed. Now,
among the front application's visible ordinary windows (layer 0), front to back: a window under 40 px in both directions is never the window (a thin strip is skipped while a bigger window exists); when any window has a title, an untitled window
under 200 px wide or 120 px tall is skipped as bubble-sized; when none has a title (macOS withholds titles without Screen Recording), the front-most document-sized window, else the largest; and where the system names the application's main window
by its title and exactly one window has it, that one. A titled window of any size above 40 px still counts (a small titled palette is a window you can address), and so does a big untitled one. Linux X11 and Windows have no layers and are
not touched by the size rules. `nexus-desktop doctor --front` prints which window it picked, which clause decided, and what it skipped.

**Field notes.** A text editor may change what was typed: the character `x` arrived as `X` in one check, most likely the editor's own automatic capitalisation at the start of a line. `type` sends keystrokes and cannot see what the editor
makes of them; to put exact text in, use `set_value` (the `desktop` tool) or `paste`.

### What was run, and where

Linux X11 only (a private Xvfb, one Chromium window; `test/verbs-x11.mjs`). macOS and Windows have **not** been run. A row is `yes` only where the recorded run read the
effect back from the operating system.

| Verb | Linux X11 | macOS | Windows |
|---|---|---|---|
| `workspace` | yes (the window, its id, size, text only) | untested | untested |
| `scan` | yes, **windows only** (no element tree) | untested | untested |
| `grab` | yes, a window's current title | untested | untested |
| `click` by address, by `x`,`y` | yes (the page counted the click) | untested | untested |
| `type`, `type` with `clear` | yes (the page held the text) | untested | untested |
| `keypress` | yes (Enter reached the page) | untested | untested |
| `scroll`, `hover` | yes (the page scrolled, saw the pointer) | untested | untested |
| `screenshot` | yes (one PNG, width honoured) | untested | untested |
| `wait_for` | yes (found text in a window title; timed out with an error) | untested | untested |
| `list_shortcuts`, `searchTools`, `dispatch` | yes | untested | untested |
| state-bound actions: `state_id`, the live check (gone, moved, covered), `NEXUS_DESKTOP_PREFLIGHT=off` | yes (the page's own click counter proves nothing was sent on a refusal) | untested (parsing and checks on a fake backend only) | untested (against the protocol fake only) |
| `execute` | allow-list refusal yes; launch answers ok, effect not read back | untested | untested |
| `windowAction focus` | answers ok; the effect is not readable (no window manager on the test display) | untested | untested |
| `run_shortcut`, `snapshot`, `click` by `text` | untested (the combo / the rows are tested on a fake backend only) | untested | untested |
| `paste`, `get_content`, `windowAction` other actions, `select` | not available (answer with the reason) | untested | untested |

Latency, median of N calls per verb on the same fixture (a 4 vCPU, 8 GiB Linux cloud VM, 2026-12-20; N = 20, except 10 for the address click and the focus, which are the same
call every time and the runaway guard refuses the 16th identical call in a minute). Each number includes the safety gate, the audit row and the operating system call:

| Verb | median ms | | Verb | median ms |
|---|---|---|---|---|
| `workspace` | 118 | | `hover` | 12 |
| `scan` (windows) | 129 | | `screenshot` | 126 |
| `grab` | 103 | | `wait_for` (text there) | 96 |
| `click` by address | 272 | | `run_shortcut` | 158 |
| `click` by `x`,`y` | 278 | | `windowAction focus` | 86 |
| `type` (one key's worth) | 172 | | `list_shortcuts`, `searchTools` | 0 |
| `keypress` | 150 | | `scroll` (1 to 20 notches) | 589 |

For comparison on the same machine the `desktop` tool's own `windows` takes 37 ms, `left_click` without a screenshot 103 ms, `type` without a screenshot 44 ms. The difference is the
verb layer's gate call, the front-window read that typing and the click's reference need (about 60 to 100 ms on X11, more on macOS where the window snapshot goes through the
accessibility API), and, for `workspace`, the geometry reads.

### Checking a Mac or a Windows machine

Run the field steps in the order below. Each one that passes moves one row from `untested` to `yes` for that machine; record the machine, the OS version and the
results, and change nothing else. `NEXUS_DESKTOP=real NEXUS_DESKTOP_VERBS=1`, a test application you can lose (TextEdit on a Mac, Notepad on Windows), and the permissions from the
sections above (`nexus-desktop doctor` first).

1. `workspace`: the application is listed with a title, a position and a size that match what you see, and exactly one window is `focused`.
2. `scan` with `container` set to the application: rows carry addresses (`e1`...), the text area is a `TextArea` / `Edit` row, and the secure field of a login form (if you have one) shows `(hidden: secure field)`.
3. `click` on the text area's address, then `type {text:"abc"}`, then `grab` the same address: the value reads `abc`. Repeat with `clear:true` and `pressEnter:true`.
4. `keypress` `{key:"a", modifiers:["meta"]}` (macOS) or `["ctrl"]` (Windows): all text is selected; check with `grab`.
5. `paste` `{text:"pasted"}`: the text arrives and the clipboard you had before is back.
6. `scroll` on a long document and `hover` on a toolbar button (tooltip or hover state).
7. `wait_for` a text that appears after you open a dialog yourself, and one that never appears (an error after the timeout).
8. `windowAction` `focus` with the id from `workspace` while another application is in front: the front application changes.
9. `execute` with the application name while it is running (it is focused, not started twice) and with a name outside the allow-list (refused).
10. `screenshot` returns one image; `selector` of an address returns that element's rectangle.
11. Stop file: write it (`nexus-desktop panic`), call each verb once: every one is refused and the screen does not change; then delete the file and confirm the refusal **stays** until the agent is restarted.
12. Fail-safe: park the pointer at the fail-safe spot and call `scan`: refused.
13. Windows only: the same on a window of an elevated application (it must be reported, not driven), and with the screen locked (`doctor` says BLOCKED).
14. State-bound actions, one reused window (TextEdit with one document), no extra windows: (a) `scan` with `container` set to the application, note the state id, `click` a row with that `state_id` and read `preflight` (expect `ok`, `ok`, `ok` and a time in ms); (b) drag the window a few pixels and `click` the same address (expect `stale: ... moved or was resized`, nothing clicked); drag it back and `click` again (it acts); (c) move a window that is already open over the row's point and `click` (expect `covered: ... is on top of ...`), then move it away; (d) `scan` twice and `click` with the first state id (expect `stale: ... was given with state`); (e) set `NEXUS_DESKTOP_PREFLIGHT=off`, restart the server, repeat (b): the click goes through and the result says `not_checked: the preflight is off`. Record the `ms` of the check, and whether (a) shows `ok` for all three or names a reason.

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

## Run is the normal way to act (0.14)

Any sequence you can foresee goes into ONE `run` call, not one call per step. Besides the existing lines (`key`, `type`, `fill`, `click`, `hotkey`, `menu`, `wait_window` ...), `run` now has:

| line | meaning |
|---|---|
| `wait 250ms` | a sub-second wait (a bare number is still seconds) |
| `wait_change [region=X1,Y1,X2,Y2] [timeout=MS]` | the screen (or the region) differs from just before the last acting step; compares cheap hashes, no screenshots |
| `wait_until COND [timeout=MS]` | polls COND (default 10 000 ms); on timeout the run stops at this step |
| `if COND` / `else` / `end` | ONE level, no loops (a second `if` inside is an error before anything runs) |
| `scan [app=..] [window=..] [role=..] [text=..] [interactive]`, `press REF` / `press ROLE "LABEL"`, `set_value REF -- TEXT` | the element-addressed actions (macOS Accessibility, Windows UI Automation; not on X11) |
| `shot [region=X1,Y1,X2,Y2] [scale=0.5]` | one image of the screen or a region, scaled (`shot` also works as a single action) |
| `return none \| full \| text \| region X1,Y1,X2,Y2` | the ONE observation the run returns (default: a full screenshot, as before; `screenshot:false` = `return none`; tool argument `return` does the same) |

`COND` is `front REGEX`, `title REGEX`, `window REGEX`, `no_window REGEX` (a window pattern is tested against each row of the window list and each tab-separated column of it, so `^Save As$` matches a title), `element [ROLE] "LABEL"`, `enabled [ROLE] "LABEL"`, `changed [region=..]`.

The whole script is compiled and checked before the first step (every error is listed; nothing runs if there is one; `NEXUS_DESKTOP_RUN_PRECHECK=0` restores the old "fails when the line is reached"). The result has the per-step status and duration, the one final observation, a trailing `run-result {json}` line, and, when a step fails, the step, the front window at that point, and a crop of the screen around the failing click (or a half-size screenshot). Inside `run`, `fill` no longer returns an automatic zoom per field (add a `zoom` or `shot` line; `NEXUS_DESKTOP_RUN_FILL_ZOOM=1` restores it). Safety is unchanged: every step goes through the same guarded executor (lease, failsafe, stop file, dialog watchdog, audit), and a `wait` renews a named lease.

Example, export through a file dialog:

```
hotkey save_as
wait_until window Save|Export timeout=4000
type -- report.csv
key Return
wait_until no_window Save|Export timeout=5000
return text
```

Example, fill a 4-field dialog (click the first field, Tab between the rest):

```
click 320,140
type -- Ada
key Tab
type -- Lovelace
key Tab
type -- ada@example.org
key Tab
type -- 12 Main St
key Return
wait_until no_window New contact timeout=3000
return region 200,100,700,500
```

## Adaptive settle (0.14)

**On macOS the default stays `fixed` (the old 600 ms wait); adaptive settle is opt-in (`NEXUS_DESKTOP_SETTLE=adaptive`) and, in the field data, it is not faster there.** Field data, the rc5 run on two Macs (`node test/field-mac.mjs`, 6 actions that create nothing x 3 rounds, fixed vs adaptive with the verify step off and on):

| Mac | fixed (median per action) | adaptive, verify off | adaptive, verify on | adaptive ended on its cap |
|---|---|---|---|---|
| macOS 15.3.1 | 1312-1704 ms | 1525-1945 ms | 1699-2496 ms | 9 of 18 |
| macOS 11.7 | 1772-2259 ms | 2062-2349 ms (one figure for adaptive; the report did not split verify off / on) | | 4 of 18 |

Adaptive was slower than fixed on every action on both Macs. The cause is arithmetic, not a bug (`test/settle-cost.mjs`, repository only, runs the real algorithm against a simulated clock): the settle pays the cost of one hash on every poll, plus one hash before the action (the baseline) and one after the screenshot (the verify step). On X11 a hash is about 25 ms and adaptive wins; on macOS one `screencapture -R` + md5 took 98-190 ms in the field, and the break-even is a hash of about 35 ms. With a 98 ms hash the whole adaptive wait is about 760 ms against 600; with 190 ms the screen cannot read as stable before the cap, which is the cap count above. The hashed pixels do not contain the mouse cursor (`screencapture` is called without `-C`) and the menu bar strip is skipped. Why an UNCHANGED region gave 2-4 different hashes in some runs (rc4: jpg 4 of 5, bmp 3, png 3, tiff 1; rc5: jpg 2, bmp 3, tiff 3, png 1; the macOS 11.7 Mac: 1 of 5 in every format) was answered by the rc6 pixel-diff line of the field check: on both Macs the pixels that change by themselves are one small box in the text area of the front window (macOS 15.3.1: x 4-6, y 29-41 points, at most 100 pixels; macOS 11.7: x 5-6, y 28-41, 52 pixels): **the blinking text caret** of the scratch document. That also explains why the verify step "caught missed settles" (5 on the macOS 15.3.1 Mac): the caret was in a state the settle had not seen. Still unexplained: why the count of distinct hashes reached 3-4, more than a two-state caret gives (a fading caret, anti-aliasing and window compositing are untested guesses).

**Can the region skip the caret? Not safely, so there is no lever.** A caret and a character that has just been typed are the same size (about 3 x 13 points); a rule such as "ignore small changes" would also ignore a late repaint of a real character, the very thing the verify step exists to catch. Masking the caret needs its position (`AXSelectedTextRange` plus `AXBoundsForRange` of the focused element, an Apple Event per action) and a hash that can mask pixels (the hash is an md5 of the file bytes), neither of which is built. Until then the field check reports the verify re-captures as informational.

**The speed lever is batching, not tuning the wait.** The fast way to drive a Mac is one `run` script that does a whole sequence in one call (keys, `wait_until`, `if` / `else`, `scan`, one final observation) so that no per-action settle wait happens between steps; per-action settle tuning is not where the time goes. Leave the macOS default on `fixed` and batch.

**Per-platform default (rc2): `adaptive` on Linux, `fixed` (the old 600 ms wait) on macOS and Windows.** Reason, macOS: in the first Mac field run (macOS 15, Retina) the cheap hash cost 148-189 ms (no better than the old 150 ms signature) and a real desktop is never globally still, so adaptive ran into its cap on every action and re-captured twice (a key took 3.3 s, a click 2.4 s). Windows: the hash works there but its cost has not been measured, so it keeps the old wait until a measurement says otherwise. `NEXUS_DESKTOP_SETTLE=adaptive|fixed` overrides on every platform. rc5 changed the format of the macOS hash (see "Cheap capture" below: tiff, the only stable one in the field data) but did NOT change this default: macOS stays on `fixed`: the rc5 field run with the tiff hash still ended on the cap and was slower than fixed (see above), so the default will not move; adaptive stays opt-in.

After a mutating action that returns a screenshot, the old behaviour was a fixed 600 ms sleep. Adaptive polls a cheap hash and returns when the watched region has CHANGED and then stayed the same for 3 polls (40 ms apart, at least 200 ms after the action), or has not changed for 475 ms, at most 600 ms; The watched region is the FRONT WINDOW's frame (before and after the action) united with a box around the click point, not the whole screen, so another window repainting elsewhere (a terminal, a clock, a video) cannot keep it from converging (`NEXUS_DESKTOP_SETTLE_ROI=0` restores the whole-screen hash). A state that was already seen (a blinking caret) is not a change. Then one more cheap hash of the same region after the screenshot is taken catches a repaint that landed during the capture: ONE re-capture at most, and none at all when the settle ended on the cap (the result then says `settle: cap`). Keys and typing with `screenshot:false` never waited and still do not. `settle_ms:N` still means "wait exactly N ms"; `settle_until_change` keeps its meaning and now polls the same cheap hash (about 25 ms a poll on X11 instead of about 300 ms: it used to cost about 37 process spawns per click).

| lever | default (quiet 475 ms) | |
|---|---|---|
| `NEXUS_DESKTOP_SETTLE` | `adaptive` | `fixed` restores the 600 ms wait |
| `NEXUS_DESKTOP_SETTLE_QUIET_MS` | 475 | how long a screen that never changes is waited for. 475 is the smallest value that matched the fixed wait in the sweep (no missed repaint up to a silent 700 ms delay); 400 makes a still screen about 70 ms faster and misses a silent repaint between about 650 and 750 ms |
| `NEXUS_DESKTOP_SETTLE_STABLE_POLLS` / `_MIN_MS` / `_CAP_MS` / `_POLL_MS` / `_FIRST_MS` | 3 / 200 / 600 / 40 / 50 | the rest of the algorithm |
| `NEXUS_DESKTOP_SETTLE_VERIFY` | on | one more cheap hash AFTER the screenshot is taken; a state not seen while settling (the screen repainted during the capture) triggers one more settle + recapture, at most twice (`0` = off). A screen that only flips between states already seen (a blinking caret) is not a change |
| `NEXUS_DESKTOP_SETTLE_ROI` | on | `0` = hash the whole screen instead of the front window's region |
| `NEXUS_DESKTOP_MAC_HASH_FORMAT` / `_MAX_PT_W` / `_MAX_PT_H` | tiff / 640 / 400 | macOS settle hash: file format of the small region capture (tried first; a format `screencapture` refuses falls back to bmp, png, jpg) and its largest size in points. tiff since rc5 (it was jpg): the only format that gave the same hash every time in the Mac field run |
| `NEXUS_DESKTOP_STOP_FILE` | `~/.nexus-cortex/DESKTOP_STOP` | the per-user stop file shared by every desktop server |
| `NEXUS_DESKTOP_MAX_NEW_WINDOWS_60S` / `_SESSION` / `_MAX_CREATE_REPEAT` / `_MAX_REPEAT` / `_MAX_REPEAT_SMALL` / `_MAX_SCRIPT_WINDOWS` | 5 / 12 / 3 / 15 / 60 / 3 | the runaway guards (see Runaway protection); raise a number, never off |
| `NEXUS_DESKTOP_HASH` | cheap hash | `legacy` = the old 64x40 PNG signature (and, for `settle_until_change`, the old front-window + PNG signature) |
| `NEXUS_DESKTOP_HASH_SKIP_TOP` | 40 (macOS), 0 | points ignored at the top of the screen (the menu-bar clock changes every minute) |

**The honest limit.** A screen that is silent and then repaints once, later than the quiet window plus the capture latency, is returned un-repainted, where the fixed 600 ms wait would still have caught it up to about 600 ms. Measured in `test/speed/settle-sweep.mjs` (table in "Speed benchmark" below) and documented rather than hidden. For an action you know is slow use `wait_change`, `wait_until`, `settle_until_change`, or `settle_ms`.

## Cheap capture, faster typing (0.14)

- X11: a raw `xwd -root` dump (about 20 ms) is parsed and hashed, optionally of a region only; with no `xwd` it falls back to a raw ImageMagick capture. macOS (rc2): only the REGION is captured (`screencapture -R x,y,w,h`, at most 640x400 points around the click / region centre when the settle asks) and the bytes of the file are hashed; the file is a TIFF since rc5 (rc2 to rc4: a JPEG; `NEXUS_DESKTOP_MAC_HASH_FORMAT=bmp|png|jpg|tiff` picks the format tried first; a format `screencapture` refuses falls back in the order tiff, bmp, png, jpg; never a full-screen Retina bmp, which was 21.5 MB and 148-189 ms in the field). The format was chosen from a real Mac run (table below); the settle outcome with it still needs a Mac run, see "Mac field check". Windows: the helper's raw-buffer hash.
- **macOS hash format, measured (rc5).** The real Mac run of rc4 (macOS 15.3.1, `node test/field-mac.mjs`) took 5 captures of a region that did NOT change, per format. Median cost of one capture plus hash, size of the file, and how many DIFFERENT hashes appeared in the 5:

  | format | median | file | hashes of an unchanged region |
  |---|---|---|---|
  | tiff | 98 ms | 4004 KB | 1 distinct in 5 (stable) |
  | png | 100 ms | 39 KB | 3 distinct in 5 |
  | bmp | 120 ms | 4000 KB | 3 distinct in 5 |
  | jpg (the rc2 to rc4 default) | 123 ms | 59 KB | 4 distinct in 5 |
  | old 64x40 PNG signature (`NEXUS_DESKTOP_HASH=legacy`) | 117 ms | | |

  Why it matters: the adaptive settle compares the hashes of consecutive captures. A hash that differs between two captures of the same pixels never looks "stable", so the settle could not stop early and ended on its 600 ms cap (9 of 18 actions in that run; the field script marks its settle comparison FAIL for that reason). jpg, the old default, was the slowest and the least stable; tiff was the cheapest and the only stable one, so it is the default now. Why the other formats differ on unchanged pixels was not investigated. What this does NOT change: the settle default (macOS stays on `fixed`), Linux, Windows, the 640x400 point cap, the `NEXUS_DESKTOP_HASH=legacy` path. Result of the rc5 field run on two Macs: the tiff hash did not stop the cap (9 of 18 and 4 of 18) and the hash table was not stable between runs (tiff 1 of 5, then 3 of 5 on the same Mac), so the format is not the cause; see "Adaptive settle".
- X11 typing delay default is now 2 ms per character (it was 12; 40 characters: 107 ms instead of 520 ms). Application windows whose WM_CLASS looks like a VM, Wine or a remote-desktop client (`wine|vbox|virtualbox|vmware|qemu|parallels|xephyr|xnest|xvnc|vncviewer|rdesktop|freerdp|remmina|spice|virt-viewer`) keep 12 ms. `char_delay_ms` on a call always wins. Levers: `NEXUS_DESKTOP_X11_TYPE_DELAY_MS=12` restores the old delay everywhere, `NEXUS_DESKTOP_X11_TYPE_DELAY_SLOW_MS`, `NEXUS_DESKTOP_X11_SLOW_APPS`, `NEXUS_DESKTOP_TYPE_DELAY_APPS="chromium=2,xterm=6"`, `NEXUS_DESKTOP_X11_TYPE_PROBE=0`. macOS typing is unchanged.

## Speed benchmark (0.14)

In the repository (these files are not in the npm package): `node test/speed/run.mjs` (six tasks on the X11 fixture, 20 counted runs each after one warm-up; `--dist` selects the build, `--flavor old` uses the scripts that exist in 0.13.0), `node test/speed/settle-sweep.mjs` and `node test/busy-settle.mjs`. Fixture: a Chromium `--app` window on a private Xvfb 1280x800 display with a menu bar, a 4-field dialog, 20 buttons, a text area, Open / Save As dialogs and a Go button that repaints a panel 700 ms later; every task is verified from what the fixture app received, not from a screenshot. **Wall clock = the sum of the tool-call durations of the scripted agent (in-process `handle()` time; model time not included); calls = model round trips; frames = images returned; tokens = sum of ceil(w/28) x ceil(h/28) per image plus chars/4 per text part.** 0.13.0 = the published tarball, run from a scratch folder. (The benchmark raises `NEXUS_DESKTOP_MAX_REPEAT` because it repeats identical actions on purpose.)

| task | variant | 0.13.0 wall median / p90 ms | 0.14.0 rc2 wall median / p90 ms | calls | frames | est. tokens (0.13 -> rc2) | verified (0.13 / rc2) |
|---|---|---|---|---|---|---|---|
| T1 fill a 4-field dialog | single-call pixel loop | 8010 / 8107 | 5681 / 5838 | 10 -> 10 | 10 -> 10 | 13526 -> 13616 | 20/20 / 20/20 |
| T1 fill a 4-field dialog | best batched script | 760 / 777 | 490 / 529 | 1 -> 1 | 1 -> 1 | 733 -> 393 | 20/20 / 20/20 |
| T2 open + export through a file dialog | single-call pixel loop | 6010 / 6158 | 4323 / 4842 | 8 -> 8 | 8 -> 8 | 10817 -> 10887 | 20/20 / 20/20 |
| T2 open + export through a file dialog | best batched script | 2721 / 2737 | 1610 / 1677 | 1 -> 1 | 0 -> 0 | 74 -> 312 | 20/20 / 20/20 |
| T3 menu path by name (File > Export > History) | single-call pixel loop | 2549 / 2572 | 1815 / 1902 | 3 -> 3 | 3 -> 3 | 4060 -> 4090 | 20/20 / 20/20 |
| T3 menu path by name (File > Export > History) | best batched script | 82 / 86 | 87 / 119 | 1 -> 1 | 0 -> 0 | 21 -> 77 | 20/20 / 20/20 |
| T4 20 clicks | single-call pixel loop | 16900 / 17045 | 12087 / 12320 | 20 -> 20 | 20 -> 20 | 27077 -> 27277 | 20/20 / 20/20 |
| T4 20 clicks | best batched script | 2047 / 2065 | 2059 / 2169 | 1 -> 1 | 0 -> 0 | 141 -> 482 | 20/20 / 20/20 |
| T5 type 200 characters | single-call pixel loop | 4236 / 4295 | 1698 / 1790 | 2 -> 2 | 2 -> 2 | 2706 -> 2726 | 20/20 / 20/20 |
| T5 type 200 characters | best batched script | 2686 / 2729 | 663 / 695 | 1 -> 1 | 0 -> 0 | 22 -> 66 | 20/20 / 20/20 |
| T6 detect a screen change after a delayed repaint | single-call pixel loop | 845 / 869 | 1108 / 1175 | 1 -> 1 | 1 -> 1 | 1354 -> 1387 | 20/20 / 20/20 |
| T6 detect a screen change after a delayed repaint | best batched script | 1266 / 1337 | 889 / 920 | 1 -> 1 | 1 -> 1 | 1361 -> 254 | 20/20 / 20/20 |

Settle quality (`settle-sweep.mjs`, click + the returned screenshot, 8 runs per cell; "miss" = the returned frame did not show the final state; "default" = the rc2 adaptive settle, "quiet 400 ms" = `NEXUS_DESKTOP_SETTLE_QUIET_MS=400`):

| config | static | delayed 0 | delayed 100 | delayed 200 | delayed 300 | delayed 400 | delayed 500 | delayed 600 | delayed 650 | delayed 700 | delayed 750 | steps 60 | steps 100 | steps 150 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| fixed | 848 ms | 858 ms (miss 0/8) | 858 ms (miss 0/8) | 859 ms (miss 0/8) | 880 ms (miss 0/8) | 940 ms (miss 0/8) | 990 ms (miss 0/8) | 980 ms (miss 0/8) | 855 ms (miss 0/8) | 843 ms (miss 0/8) | 844 ms (miss 8/8) | 849 ms (miss 0/8) | 874 ms (miss 0/8) | 852 ms (miss 0/8) |
| default (quiet 475 ms) | 829 ms | 621 ms (miss 0/8) | 729 ms (miss 0/8) | 741 ms (miss 0/8) | 831 ms (miss 0/8) | 939 ms (miss 0/8) | 922 ms (miss 0/8) | 1121 ms (miss 0/8) | 1102 ms (miss 1/8) | 1101 ms (miss 0/8) | 1123 ms (miss 4/8) | 760 ms (miss 0/8) | 882 ms (miss 0/8) | 912 ms (miss 0/8) |
| quiet 400 ms | 728 ms | 588 ms (miss 0/8) | 602 ms (miss 0/8) | 693 ms (miss 0/8) | 799 ms (miss 0/8) | 900 ms (miss 0/8) | 947 ms (miss 0/8) | 1059 ms (miss 0/8) | 1053 ms (miss 1/8) | 724 ms (miss 8/8) | 749 ms (miss 8/8) | 738 ms (miss 0/8) | 893 ms (miss 0/8) | 900 ms (miss 0/8) |

A desktop that is never globally still (`test/busy-settle.mjs`, repository only: a SECOND window elsewhere on the screen repaints every 100 ms with a new colour; actions in the first window; median ms, outcome in brackets; "rc1" = the whole-screen hash of the first 0.14.0 release candidate, `NEXUS_DESKTOP_SETTLE_ROI=0`):

| mode | click a button | click the text area | type 3 characters | key Return |
|---|---|---|---|---|
| fixed 600 ms | 917 [fixed] | 883 [fixed] | 917 [fixed] | 913 [fixed] |
| adaptive, whole-screen hash (rc1) | 976 [cap] | 962 [cap] | 1024 [cap] | 967 [cap] |
| adaptive, region of the front window (rc2) | 697 [stable] | 739 [stable/cap] | 712 [stable] | 717 [stable/quiet] |

Reading it: against 0.13.0 the single-call loops are 29-60% faster (T5, typing, most), the batched scripts of T1 / T2 / T5 are 36% / 41% / 75% faster, T3 / T4 batched are unchanged (about 97 ms per click and the 84 ms key script are the xdotool floor), T6 single-call is 31% SLOWER (the repaint lands while the screenshot is being taken and the verify hash recaptures: the price of a correct frame) and T6 batched (`wait_change`, a 500x200 region frame: 254 tokens instead of 1361) is 30% faster. Against the first release candidate the single-call loops cost 4-8% more (one front-frame read per action for the region of interest, plus the window observation) and the batched scripts the same within 5%. In the settle sweep the default (quiet 475 ms) is 2% faster than the fixed wait on a still screen, 15-26% faster when the screen changes within 200 ms, as fast at 300-500 ms, and slower where it recaptures (600-700 ms), and it missed a final state only where the fixed wait also misses or at the 650 ms edge (1 of 8). On the busy desktop the whole-screen hash ends on the cap every time (16 of 16); the region of the front window did not except once under load. Numbers are from one shared 4-vCPU machine under load: read them as ratios, not as promises.

## Which test files are in the npm package

Only the field checks and the probe are in the package (under `node_modules/@nexus-cortex/desktop/test/`), because they are the ones you run on your own machine:

| in the npm package | what it is |
|---|---|
| `test/field-mac.mjs` (+ `test/field-mac-lib.mjs`) | the Mac field check (next section) |
| `test/field-windows.mjs` (+ `test/field-windows.ps1`) | the Windows field check (see "Field test on Windows") |
| `test/probe-ax-windows.mjs` | the read-only probe of what the macOS Accessibility API answers (see "The window list") |

Every other test file named in this README is **in the repository only** and is not in the package, so `node test/<name>` fails from an installed copy: `test/desktop.mjs`, `test/verbs-parity.mjs`, `test/verbs-gates.mjs`, `test/verbs-x11.mjs` (with `test/verbs-fake.mjs` and `test/fixtures/web-verb-schema.json`), `test/windows.mjs`, `test/settle-cost.mjs`, `test/desktop-mac-permcheck.mjs`, `test/permissions.mjs`, `test/axwindows.mjs`, `test/machash.mjs`, `test/fieldmac-cleanup.mjs`, `test/fieldmac-runaway.mjs`, `test/busy-settle.mjs`, `test/native-core.mjs`, `test/native-core-live.mjs` and everything under `test/speed/`. The `npm test` script of the repository runs several of them; an installed copy has no such script. Where this README names one of these files it is describing what was checked, not something you can run from the package.

## Mac field check (run this ONE script)

Everything macOS-specific in 0.14 was written from the code without a Mac, so it has to be timed on one. A prose check list of "do this ten times" is how a loop once opened 30 TextEdit windows on a person's desktop (field, 12-17), so the check is now ONE script that cannot do that:

```
node node_modules/@nexus-cortex/desktop/test/field-mac.mjs
```

(`--force` to start although you were active in the last 10 minutes, `--json` to also print the raw numbers.) It needs Accessibility and Screen Recording like the tool (`nexus-desktop doctor` first) and never raises a dialog itself. If anything about the window list looks wrong, run `test/probe-ax-windows.mjs` (see "The window list") and send back its output.

rc7 - four corrections from the rc6 field run (two Macs). (1) The snapshot compare no longer reports a bystander's retitle: windows of apps the check did not start are compared by COUNT only (an iTerm2 title with a spinner glyph changes by itself and produced "1 window gone, 1 new"); the app the check started (TextEdit) is still compared window by window. A real extra window in a bystander app is reported (`iTerm2 has 1 window(s) more than before the check (was 1, now 2)`). (2) On macOS 11.7 quitting TextEdit shows one save sheet per document and `cmd+d` does not dismiss it (the discard button is "Delete" there, "Don't Save" elsewhere): the cleanup now presses the sheet's Accessibility button "Delete", then "Don't Save", then sends `cmd+Delete`, the Delete key (only when a sheet was seen) and `cmd+d`, checking after each step that the window closed or the process went; the quit repeats cmd+q / dismiss for up to 8 rounds (one per document) and is verified with `pgrep`. No key is sent when no sheet is showing. (3) Typing only reaches the scratch window, see "Front-window guard" (rc8: the check reads the front window first and calls `focus_window` only when the scratch window lost the front; rc7 called it before every action, and the tool's own runaway guard refused the 16th identical call within 60 s, so the settle comparison and the `run` items never typed: the guard is correct and the check respects it; every item prints how many front-window reads and `focus_window` calls it made, in a normal run 0 calls). (4) The "hash cost" item is informational: it prints the numbers and `NEXUS_DESKTOP_HASH=legacy` as the way to use the old signature, and fails only when the region hash is more than 1.5x the old one (a Mac on macOS 11.7 failed it on 226 vs 245 ms, then 177 vs 211). The "settle comparison" item no longer fails on verify-on re-captures either (they are printed as informational: a caret in the hashed region can cause false positives); it fails only for an errored action or an unknown outcome word.

What it does, in order: opens ONE scratch text file in TextEdit (one window; it is registered in the cleanup ledger); times the region hash in four file formats against the old 64x40 signature (and prints the file sizes); runs the settle comparison, fixed vs adaptive with verify off and on, with actions that create nothing (type a character, BackSpace, select all, an arrow key, the menu bar on and off), 3 rounds each; runs a `run` with the new verbs and a deliberately failing `wait_until` (it must stop at its line with a frame); starts a FRESH node process, as a stdio server is, and checks that `type` with no target, `type` with a wrong `window=` and a bare `Return` are all refused with nothing typed; checks that the runaway guards stayed quiet and the check created exactly one window; closes that window WITHOUT saving; verifies none of its own windows is left; prints one table with PASS / FAIL per item.

Before it opens anything the check reads the window list once. If that is refused (unattended, Accessibility not known) it prints `field-mac: NOT STARTED: window listing is not permitted ...` and exits 4 with nothing done; the same stop when the list cannot be read at all, or cannot be read for TextEdit. Run `nexus-desktop windows` to see the same answer. The check works in a scratch home, so it copies the permission record that `nexus-desktop doctor` / `setup-permissions` wrote in your own home into it (read only); without that record a "cannot tell" for Accessibility is not counted as granted.

rc6 - the "left behind" check compares the whole desktop. Before it opens anything the check reads the Accessibility window list of ALL apps and the TextEdit process list (`pgrep -x TextEdit`). At the end it closes every TextEdit window that was not there before (cmd+w, then Don't Save; the app makes "Untitled" windows when it starts or restores; it never types text and only sends keys after `focus_window` reported the target in front), quits TextEdit when the check started it and checks with `pgrep` that the process is gone (four tries with a pause; a TextEdit that was already running is never quit, only its new windows are closed), then reads both lists again. (a Mac on macOS 11.7, rc5: the old check only looked for its own scratch window, printed "nothing" and two "Untitled" windows and a TextEdit process were still there.) The last line says `Left behind: nothing (the windows of all N app(s) with a window, M window(s) in all, and the TextEdit process list are the same as before the check opened anything: ...) [checked: ...]` ONLY when the two lists are equal. Otherwise it says exactly what remains, for example `LEFT BEHIND: 2 window(s) that were not open before the check: TextEdit: "Untitled 21", TextEdit: "Untitled 11"; the TextEdit process is still running (pid 4711) although the check started it. Close those windows without saving and quit TextEdit by hand.` (or `DIFFERENT FROM BEFORE: ...` when only a window that was open before is gone), the table gets a FAIL row `nothing left behind (desktop equals the one before the check)` and the exit code is 1. An app whose window list could not be read is not compared and the line says so. If a final list could not be read at all it says `COULD NOT VERIFY that no window of ours is left: check TextEdit for windows titled nx-field-check-*.txt` and the exit code is 5. The "open ONE scratch document" item says what it saw when the app made other windows at launch. The "guards ON" item also fails when the window-creation budget could not observe windows, because "0 new windows" from a guard that cannot see windows proves nothing.

Safety of the check itself: it refuses to start when the HID idle time says you used the keyboard or mouse in the last 10 minutes, and it aborts cleanly (closes its one window, deletes its scratch file, quits TextEdit only if it started it) the moment it sees keyboard or mouse activity that is not its own. The runaway guards of the tool are ON throughout. It leaves nothing behind: no document, no window, no file (one scratch file in the temp folder, deleted), no app that was not already running.

Send back the printed table. A FAIL on "hash cost" means `NEXUS_DESKTOP_HASH=legacy`. From rc6 the "settle comparison" item does NOT fail because adaptive is not faster (it was slower on every action on two Macs, see "Adaptive settle"): it always prints the totals and the cap count with the words `adaptive settle: opt-in, not faster on macOS in field data` (or says it was faster here) and keeps the macOS default on fixed either way; it FAILS only for correctness: an action that errored, an unknown settle outcome, or a verify-on run that caught a missed settle (the screen repainted after the settle returned). The hash item also prints the pixel-diff line of 5 BMP captures of the unchanged region (where the pixels changed by themselves).

## Runaway protection (rc2: ON by default, every limit has a lever that RAISES it)

Field 12-17: an agent looping `key cmd+n` opened 30+ TextEdit windows on a person's Mac; the loop survived a first kill and a server restart. The tool now makes that impossible whatever an agent does, on every backend:

| guard | default | what happens | lever (raises it; there is no silent off) |
|---|---|---|---|
| window budget | more than **5 new windows in 60 s**, or more than **12 per session** | every further ACTION (not only window-creating ones) is refused with `runaway guard: ...` until `ack_runaway` | `NEXUS_DESKTOP_MAX_NEW_WINDOWS_60S`, `NEXUS_DESKTOP_MAX_NEW_WINDOWS_SESSION` |
| create repeat | the SAME window-creating input (`cmd+n`, `cmd+t`, `cmd+shift+n`, `ctrl+n`, `launch APP`, `File > New...`, hotkey `new` / `new_tab`) **more than 3 times in 60 s** | the 4th is refused outright, nothing sent | `NEXUS_DESKTOP_MAX_CREATE_REPEAT` |
| repeat guard | the SAME action with the SAME arguments **more than 15 times in 60 s**; single characters and arrow / editing keys **60** | refused: a loop belongs in ONE `run` script | `NEXUS_DESKTOP_MAX_REPEAT`, `NEXUS_DESKTOP_MAX_REPEAT_SMALL` |
| script window limit | a `run` script that would create **more than 3 windows** | rejected at compile time, nothing runs | `NEXUS_DESKTOP_MAX_SCRIPT_WINDOWS` |

Why these numbers: a normal task opens one to three windows (an app, a dialog, a save sheet), so 5 a minute leaves room for a launch plus dialogs, and 12 a session bounds the total; three identical window-creating inputs in a minute is a retry, a fourth is a loop; fifteen identical clicks in a minute is a legitimate Next button, sixty identical arrow keys is a legitimate scroll, a loop of more is not. Steps inside ONE `run` script are not repeat-limited (the script is validated as a whole first); they count against the window budget like everything else.

The window budget is based on what the server OBSERVES (it lists the windows right after a window-creating input and every 8th action) and on the input patterns above. A trip is stored next to the stop file (`DESKTOP_RUNAWAY`), so a restarted server starts tripped too. `{action:"ack_runaway", reason:"<why continuing is safe>"}` clears it: a reason of at least 8 characters is required, it is audited, and it can be used once per 5 minutes. `info` shows the state and the limits.

**One stop file for every server of the user.** `~/.nexus-cortex/DESKTOP_STOP` (override: `NEXUS_DESKTOP_STOP_FILE`) halts every desktop server of this user regardless of install prefix, home or version, and a server started while it exists refuses to act too (the legacy `<home>/DESKTOP_STOP` is still honoured and still written). A failsafe trip writes both. `nexus-desktop panic [--for MINUTES] [--kill-legacy]` writes the stop file (with `--for`, one that lapses by itself), stops every server that registered itself by EXACT process identity (pid + start time; a reused pid is not touched) and prints what it stopped; servers that predate the registry are listed by their exact script path and stopped only with `--kill-legacy`. Delete the file to resume.

**Cleanup ledger.** Every window the server caused (`window_created` in the audit log, plus `<home>/created-windows.jsonl`) is recorded with app, title, id and time. `nexus-desktop cleanup --dry-run` lists the ones still open, `nexus-desktop cleanup --close` closes exactly those without saving (X11: ask the window to quit, destroy it only after 4 s; macOS: the close button, then Delete / Don't Save on a save sheet; Windows: WM_CLOSE) and never another window. In a tool call: `{action:"cleanup", op:"list"|"close"}`; a caller that opened a window itself can add it with `{action:"cleanup", op:"register", app, title}`.

## Front-window guard (rc2: cold process = warm process)

`type`, unmodified keys (letters, Return, Tab, BackSpace, arrows; shift-only combos), `fill` and `set_value`, and the same steps inside `run`, must have a target the tool can verify BEFORE input is sent, also in a brand-new process. Cause of the field incident: the 0.11.7 guard only compared the front window with the one recorded by the last screenshot in the same process, and skipped the check while nothing was recorded (a new stdio server before its first screenshot; `run` steps were exempt altogether). Now:

- `expect_front=<regex>`: the front window must match; `app=` / `window=`: it must contain them (`focus_first:true` focuses it first); `set_value`: the scanned app must be in front. Otherwise the call is refused and the front window is named.
- no target: the front window must be the one the last screenshot, `focus_window` or `launch` recorded. With nothing recorded the call is REFUSED, naming the front window (`allow_front_change:true` is the explicit override).
- inside `run`: `expect_front` is checked at every typing step; a typing step before the script's own first click / focus / launch / menu / hotkey is guarded like a single call; after one it is trusted. `cmd` / `ctrl` / `alt` / `win` key combos are exempt (they reach apps and switchers on purpose). With the native core backend, a script that names a window goes by "A script has one target window" for the lines from there on.
- on the native core backend, `set_value` and `type` with a `ref` are element actions and are not held to the front window (see "The native core backend").
- a backend that cannot read the front window cannot verify, so it proceeds as before. `NEXUS_BROWSER_DESKTOP_TYPE_GUARD=0` turns the guard off.
- **`app=` alone names the APP, not a window** (rc7 finding). With `app: "TextEdit"` the guard only checks that the front window's name contains "TextEdit"; it does not compare the window with the last screenshot, so text typed with `app` alone goes into whichever TextEdit window is in front, an "Untitled" window the app made at launch included (the Mac field check typed into one in the rc6 run). When more than one window of the app can exist, name the window (`window=`, `focus_first:true`) or pass `expect_front` with the document's title. The Mac field check now does this itself: before every action that sends input it READS the front window's title through the Accessibility scan (a read: the runaway guard does not count it) and, only when that is not the scratch file, calls `focus_window` once, reads again and refuses, sending nothing, if it still is not (at most 3 refocuses per item, printed per item); its cold-process item also tries `app` + `window: "Untitled"` and `expect_front: "Untitled"` and expects both to be refused.

## Changes

- **0.16.7** — the native core backend (experimental, off by default), from a run of 0.16.6 on a Mac. A `key` or `hotkey` line no longer goes to the script window's own sheet by itself (on a real core, after a scan of the window, it
  never did: the core takes a key only for the window of the last tree read, and refused it): it stops and says how to send it (scan the sheet's own window, then the key). The sheet's rows are in the
  window's tree when it is read whole (0.16.6 saw a read that was cut before them). The package's fake core now applies the core's key rule.
- **0.16.6** — the native core backend (experimental, off by default), from a run of 0.16.5 on a Mac. A script line written `press {"LABEL", app="…"}` (also with `window=`) searched for a label that began with
  the brace and found nothing, while the same label without the braces worked: it is now the same line as `press "LABEL" app="…"` (`set_value` and `insert` too). Changed behaviour: a `press` / `set_value` / `insert` label line with `app=` or
  `window=` before the script has a window is now refused with nothing sent (`scan app=…` first); 0.16.5 silently ignored `app=` there and could press in the front window. Once the script has a window, an
  `app=` that names another application stops the script. The run's core seemed to keep an open sheet's rows
  out of its window's tree (the read was cut before them: see 0.16.7; the sheet is also a window of its own, with no title); a label finds the sheet's control with such a core and with one whose window tree holds those rows.
- **0.16.5** — the native core backend (experimental, off by default), from a run of 0.16.4 on a Mac. A label or condition takes a control of an open sheet (one inside the rows read) before one of the window with the same label also
  when it reads the window's own tree, but only where the tree's row ids show which rows lie under the sheet's row (where they do not, the rows are searched in the tree's order, as 0.16.4 did, and the
  window's own control can be the one taken); a tree with more rows is read further (to 2000) before anything is called absent; of a tree that is still cut only an exact label is acted on. (What it said about a `key` line and the script
  window's own sheet did not hold on a real core after a scan of the window: see 0.16.7.) A press that closes its window says `its window closed`, also where the core answers that the outcome is unknown. `window: 1` is
  taken when exactly one window matches. On the NexusSense verbs an address is now `stale` after a read the tool made for itself. `grab` at a
  coordinate after a lookup returns the element again (without a ref).
- **0.16.4** — the native core backend (experimental, off by default), using what a newer core answers; with an older core these stay as they were except those marked (all). `focus_window` passes a
  `not_front` on; the first element line of a `run` script that is refused `covered` is sent once more after one focus of the script's window; a `label` looks in the window's one marked sheet first and
  then in the window. (all) After a lookup by label or a condition a ref line stops with `stale` until you `scan` again. (all) `type enter` after a step on a ref or a label enters the text and stops with `no_element_return`: a Return is no longer sent to whatever holds the focus. (all) A script's
  window that has closed is reported as gone on every kind of line, not as "not in front".
- **0.16.3** — the native core backend (experimental, off by default), from its second run on a Mac and the passes on 0.16.2 and 0.16.3: a `run` script has ONE target window (see "A script has one target window"); `press` / `set_value` by label with `app` name the window they acted in; a partial application name is listed, not read as a main window; the main-window line names the other windows; the refusal of a bare key after an element action names `focus_window`. Also: in a `run` script `click e1` is the element's own action and a following `type` goes
  into that element or stops the script (never into another application); a disabled element is also refused for a click by ref; `focus_window` takes `window: <number>`; a scan by application reads the main window
  when the core names exactly one; a `label` with `app` is looked up in that application only; the list of several windows is cut at 20 rows and names the verbs argument (`container` / `root`) to a verbs caller;
  `window: n` without `app` is taken directly after one application's list; an unreadable answer to an act says that the act may or may not have happened. With the backend off, too: names that every object
  inherits (`constructor`, `toString`) are ordinary unknown words as argument, key, hotkey, variable or verb names; unknown argument names are cut and counted; a caller's `_bind` is ignored.
- **0.16.2** — the native core backend only (experimental, off by default), from its first run on a Mac: `set_value` / `type` with a ref need no front window; after `no_platform` / `scope` the after-action
  screenshot is no longer asked for and that is said once; windows that both match a scan are listed and `window: <number>` picks one; element `states` are shown and a disabled element is refused; a click by
  ref names the element; `run` scripts accept `click e1` and `insert e2 -- TEXT` and label an unknown outcome `UNKNOWN`; cut echoes of typed text of 6 to 11 characters at its start or end are replaced; a
  core's approval id, reason code, over-long message and unreadable rows are handled; an unreadable answer to an act is an unknown outcome. With the backend off: the `window` argument also accepts a number,
  and the MCP server no longer drops unknown arguments without a word when zod 4 is installed.
- **0.16.1** — the native core backend (experimental, off by default): capture ids on `tree` and `act` requests (`run`, `task_id`, `step`; never a task description); a cut value says where it was cut;
  `set_value insert:true`; text is not sent as key presses (`key` refuses two or more printable characters); roles without `AX` and elements named by their ref; every refusal starts with the core's reason code and a
  sentence; `ok` with no result is reported as unknown; typed text a core repeats is replaced by `<text>` in results and in the audit log. All backends: on Linux (X11) `launch` of a program that is not installed
  now answers "not installed" (it ended the server); with `NEXUS_DESKTOP_CORE` set and no core, or a mistyped value, the CLI verbs print one sentence and exit 2.
  Replacing a repeated text works for a long text too (from about 21,000 characters a refusal could print the text and lose its reason code); if the core's words cannot be made safe, only the reason code and its sentence are returned.
- **0.16.0** — a new backend, experimental and OFF by default: `NEXUS_DESKTOP_CORE=1` reads and drives the desktop through the Nexus desktop core's local socket (see "The native core backend"). No
  fallback to the built-in backends when it is set; with it unset the choice of backend is unchanged. New exports `./native-core` and `./native-core-protocol`. Run on Linux only, against a fake and
  against the real core (demo desktop, X11 read side); never on macOS.
- **0.15.1** — Windows backend, after its first runs on real Windows. In order of importance:
  - **`focus_window` on Windows could HIDE the window it focused (0.14.0 and 0.15.0: the helper's first `ShowWindow` call): fixed.** The helper is started hidden, and Windows applies that start setting to the first `ShowWindow` a process makes, whatever it asks for. The helper now uses up that call on its own off-screen window, shows a window only to restore it when minimised, checks after focusing that it is visible, and says so if it had to show it again.
  - Screen capture now works on Windows PowerShell 5.1 (`screenshot`, `press`, `wait_change`, the frame of a failed `run`): .NET Framework rejects `SourceCopy | CaptureBlt` in `Graphics.CopyFromScreen`, so the capture is a direct `BitBlt`.
  - Plain keys now work there: a key with no modifier (`Tab`, `Delete`, a letter) failed with a null reference.
  - `scan` reads multi-line document controls (the Notepad edit area read as empty).
  - `launch` waits until the started program is ready for input (at most 5 s).
  - An unexpected error from the helper names the exception type and the method (no values, no paths).
  - Also: a process name is no longer cached by process id for the life of the helper (Windows reuses the ids); a read-only `inspect` op (window flags and ids, no titles) for diagnosis. The field kit uses its own stop file and moves the pointer off the failsafe corner (kits before 0.15.1 left your per-user stop file behind: delete it once), and checks `focus_window` on windows that are not in front.
  - **First runs on real Windows:** hosted Server 2022 and 2025 runners, Windows PowerShell 5.1, elevated console session, one 1920x1080 monitor: 27 passed, 0 failed, 1 manual check not run, on both. Not covered: a normal non-elevated session, Windows 10 / 11, several monitors, display scaling above 100 %, and the UAC / lock-screen / elevated-window paths. See the Windows section for the capability list.
- **0.15.0 (verbs)** — rc5 (from the rc4 field check on a Mac; three fixes). (1) **Extension arguments reach the handler on a fresh install.** rc4 declared `state_id` and `app` only in the descriptions. A fresh install of the tarball resolves newer `@modelcontextprotocol/sdk` and `zod` versions than a workspace that has been installed for a while, and those drop a key the input schema does not declare before the handler runs: a click with an old or a made-up `state_id` acted, and `app` had no effect. Now every verb's input schema declares `state_id` (every addressed verb), `app` (every key and text verb) and `ref` (an alias of `selector` wherever the web verb has only `selector`), as optional fields; an unknown `state_id` is refused as stale. A test fixes the list of keys each handler reads next to the declared list and compares both with the handler source; `test/verbs-mcp.mjs --fresh` packs the package, installs the tarball into a temporary folder and runs the stale-state, unknown-id, schema and audit checks through the installed `nexus-desktop`. (2) **The front window is no longer a text-input bubble** (see "Which window of an application is the window"). (3) **`keypress` and the other key verbs with `app:`**: `app` was dropped before the handler (cause 1), so a matching `app` could not take effect and a non-matching one was not checked; with it declared, a matching `app` is allowed (the caller named the application on purpose, the window ids are not compared) and a non-matching one is refused, for `type`, `paste`, `keypress`, `run_shortcut` and a no-address `scroll`. rc4 (from the rc3 field check on a Mac): window ids carry their kind (`cg:`, `x11:`, `hwnd:`) and are never compared across kinds, one id source per backend for the scan and for the front window; our own successful send refreshes the remembered title of the window it went to (same application, same id); `app` makes the window typed into a window you looked at; the audit row of an addressed call records `state_id_given` next to `state_id`; `nexus-desktop doctor --front` (read-only, no titles); MCP-level test `test/verbs-mcp.mjs`. The verbs: a second, opt-in tool surface (`NEXUS_DESKTOP_VERBS=1`) with the web verb names and argument names, one address form (`e12`), text results, the same safety wrapper, read verbs refused while stopped. New internal read actions `verb_*` (not in the `desktop` tool schema), `handle(args, { strictRead, verb })`, `DeskWin.min`. Linux X11 run only; macOS and Windows untested. **State-bound actions:** every remembered scan has a `state_id`, every row remembers the window that owns it, an addressed verb may pass `state_id` (refused before any native call when the scan was replaced), and an addressed pointer action is checked just before it is sent (the window is still there, in the same place within 2 px, topmost at the point) and refused with a one-line `stale:` / `covered:` reason otherwise; the result and the audit row say what was read (`ok` or `not_checked: <reason>`); `NEXUS_DESKTOP_PREFLIGHT=off` / `createDesktopMCP({ preflight: false })` turns the live check off. New backend method `windowStack` (capability `window_stack`; Linux X11 run, macOS and Windows untested), new internal read action `verb_refuse`, `DeskWin.pid`, module `preflight`.
- **0.14.0** — field-checked with the Mac field check on two Macs (macOS 11.7 and macOS 15.3), both 9 of 9 on rc8; the Windows backend is built and unit-tested against a protocol fake but has NOT been run on Windows. rc8: Mac field check. rc7 called `focus_window` before every input action, and the tool's runaway guard (correctly) refused the 16th identical call inside 60 s, so the settle comparison and both `run` items never typed (nothing was typed, nothing left behind). Now the check READS the front window's title first (a depth-1 Accessibility scan; reads are not counted by the guard) and calls `focus_window` only when the scratch window is not in front: once, a pause, a second read, refuse if it is still not the scratch window; at most 3 refocuses per item; each item prints `[front-window reads N, focus_window calls M]`. No guard lever is touched. A leftover window of an app the check did not start is reported with `Close them by hand.` (the "without saving" advice is only for TextEdit windows). New test `test/fieldmac-runaway.mjs` drives the shared settle loop (3 modes x 6 actions x 3 rounds) through the real `RunawayGuard`: 0 `focus_window` calls and at most 9 repeats of any identical action (limits 15 / 60) while the scratch window stays in front, exactly one refocus per loss of the front window. rc7: Mac field check, from the rc6 field run on two Macs. Snapshot compare: only the app the check started is compared by window title, every other app by window count (an iTerm2 spinner glyph in a title was reported as a difference). Cleanup: a save sheet is dismissed through its Accessibility button ("Delete" on macOS 11.7, "Don't Save" elsewhere) with cmd+Delete, the Delete key and cmd+d as fallbacks, and the quit loops (cmd+q, dismiss) for up to 8 documents, verified with pgrep (rc6 sent cmd+d, which does nothing on 11.7, and left TextEdit running with two documents). Typing: the check focuses the scratch window by title and reads the front window's title before every action that sends input, and refuses (nothing sent) when it is not the scratch file; cause found: `app: "TextEdit"` alone makes the tool's guard accept ANY TextEdit window (documented under "Front-window guard"; the tool itself is unchanged); the cold-process item also covers an Untitled window. The hash cost item is informational (fails only above 1.5x the old signature); verify-on re-captures are informational (the pixels that change by themselves are a text caret, x 4-6 y 29-41 points on both Macs; no safe general mask, no lever). New tests in `test/fieldmac-cleanup.mjs`. rc6: the Mac field check's final "left behind" verification compares the whole desktop with a snapshot taken before anything was opened (window list of all apps + TextEdit processes), closes the extra TextEdit windows the app made, quits TextEdit when the check started it and verifies the process is gone, and prints "Left behind: nothing" only when the two snapshots are equal (otherwise the exact remainder, a FAIL row and exit 1); the settle comparison no longer fails a correct tool for adaptive not being faster, it reports the table and marks adaptive "opt-in, not faster on macOS in field data" (the macOS default stays fixed) and fails only for correctness; a BMP pixel-diff diagnostic shows where an unchanged region changes by itself; the batched `run` script is named as the speed lever. New tests `test/fieldmac-cleanup.mjs`, `test/settle-cost.mjs`. Version string stays 0.14.0 (the release candidates are named in this file only). rc5: the macOS settle hash asks `screencapture` for a TIFF of the small region first (it was a JPEG), and a refused format falls back in the order tiff, bmp, png, jpg (it was jpg, bmp, tiff). Reason, measured in the real Mac run of rc4 (macOS 15.3.1, `node test/field-mac.mjs`, 5 captures of an unchanged region per format; median cost, and how many different hashes appeared): tiff 98 ms, 1 distinct in 5 (stable); png 100 ms, 3; bmp 120 ms, 3; jpg 123 ms, 4; the old 64x40 PNG signature 117 ms. The adaptive settle compares the hashes of consecutive captures; with a hash that changes on an unchanged screen it never sees "stable" and ends on its 600 ms cap (9 of 18 actions in that run). `NEXUS_DESKTOP_MAC_HASH_FORMAT` still picks the format tried first. The settle default is NOT changed: macOS stays on `fixed` until a field run with this change shows that the adaptive settle stops before its cap. Linux and Windows are untouched. New test `test/machash.mjs`. rc4: the window list is read through the Accessibility API and needs Accessibility only (it used to come from System Events, which returned an empty list while windows were open on macOS 15.3.1). A list is never quietly empty: "(no windows — …)" only when every app answered; otherwise an error naming the AX error code and the app, or `WINDOW LIST INCOMPLETE` lines for the apps that did not answer. `cleanup`, the window-creation budget, the `wait_until no_window` / `if no_window` conditions, `context` and `watch` no longer read a list that could not be read as "nothing is open". The Mac field check ends with "Left behind: nothing" only when the final list was readable (otherwise `COULD NOT VERIFY ...`, exit 5), and `test/probe-ax-windows.mjs` shows what Accessibility answers per app. The Accessibility helpers behind `focus_window`, closing a window by title, activating an app and menu by name now use the forms that were verified on macOS 15.3.1 (attribute names through `$('…')`, the value cast with `ObjC.castRefToObject`, `Number(activationPolicy)`); they had not been run on a Mac before. rc2 fixes after the first Mac field run: settle default is per platform (fixed on macOS and Windows, adaptive on Linux) and hashes the front window's region, with at most one re-capture and none after a cap; the macOS hash captures a small region; the front-window guard also covers cold processes, `key`, `fill`, `set_value` and `run` steps; `doctor` exits 0 when a required row is "cannot tell" but recorded as granted; runaway protection (window budget, create / repeat guards, `ack_runaway`, one per-user stop file, `nexus-desktop panic`, cleanup ledger and `nexus-desktop cleanup`); `test/field-mac.mjs` replaces the Mac check list. Earlier in 0.14.0: `run` is the normal way to act: `wait_change`, `wait_until`, one level of `if` / `else` / `end`, `scan` / `press` / `set_value`, `shot region= scale=`, `wait 250ms`, `return none|full|text|region`; the script is checked as a whole before the first step; per-step status and duration, one final observation, a crop around a failing step. Adaptive settle replaces the fixed 600 ms (lever `NEXUS_DESKTOP_SETTLE=fixed`); `settle_until_change` uses a cheap hash instead of about 37 process spawns. Cheap capture for hashing (X11 `xwd`, macOS raw `screencapture`, Windows raw buffer); X11 typing 2 ms per character (VM / Wine windows 12). New typed modules `observe`, `act`, `program`, `settle`, `backend` (state / input / step-program types shaped for a later SpacetimeDB module: `docs/desktop-world.md`). **Windows backend: built, unit-tested against a protocol fake, NOT yet run on Windows**, with a field test kit (`test/field-windows.mjs`). Speed benchmark in `test/speed/`. Window list while unattended: the window list is refused with the setup-permissions message instead of asking System Events while unattended (the result is an error whose text starts with `windows: not permitted —`, so a script can tell "cannot list the windows" from "no windows"; a `run` script that waits on or tests `window` / `no_window` is now checked as a whole before its first step, like the other steps); new verb `nexus-desktop windows` prints the list or that refusal (exit 1); `test/field-mac.mjs` reads the list once before it opens anything and stops with "NOT STARTED" (exit 4) when it is refused, never reads a refused list as "0 windows", and copies the permission record that `doctor` / `setup-permissions` made in your own home into its scratch home (a "cannot tell" for System Events counts as granted only through that record).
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
| `NEXUS_DESKTOP_CORE` (+ `_SOCKET`, `_DATA`, `_TOKEN_FILE`, `_TIMEOUT_MS`, `_RUN`, `_TASK_ID`) | off | experimental: use the Nexus desktop core, see [The native core backend](#the-native-core-backend-experimental-off-by-default) |
| `NEXUS_BROWSER_DESKTOP_APPS` | see above | Comma-separated app names `launch` may open |
| `NEXUS_BROWSER_DESKTOP_FAILSAFE` | `top` (macOS), `tl` (Linux) | The stop spot, or `off` |
| `NEXUS_BROWSER_DESKTOP_MAX_WIDTH` | `1280` | Screenshot width the model sees |
| `NEXUS_BROWSER_DESKTOP_DISPLAY` | `:99` | The X display for `virtual` mode |
| `NEXUS_BROWSER_DESKTOP_PROFILES` | built in | Folder of per-app profiles (verified shortcuts and menus) |
| `NEXUS_BROWSER_HOME` | `~/.nexus-cortex/browser` | Where the stop file, audit log and macros live |
| `NEXUS_DESKTOP_VERBS` | off | `1` / `true` / `on` also offers the NexusSense verbs (`nexus-desktop --verbs` does the same), see [NexusSense verbs](#nexussense-verbs) |
| `NEXUS_DESKTOP_PREFLIGHT` | on | `off` / `0` / `false` / `no` turns off the live check before an addressed verb action (window still there, same place, on top at the point), see [State-bound actions](#state-bound-actions); `nexus-desktop --no-preflight` does the same; `createDesktopMCP({ preflight })` does the same and wins; the `state_id` comparison stays on |
| `NEXUS_DESKTOP_UNATTENDED` | no terminal attached | `1` = nobody can answer a macOS dialog: refuse instead of attempting; `0` = a person is watching |
| `NEXUS_DESKTOP_ALLOW_SHORTCUT_RUN` | off | `1` lets unattended mode run a Shortcut (`macshortcut run`) |
| `NEXUS_DESKTOP_SAVE_DIRS` | none | Extra folders (`:`-separated) a screenshot may be saved to, besides `<home>/screenshots` |
| `NEXUS_DESKTOP_DIALOG_WATCHDOG` | on | `0` stops the check for a macOS permission dialog before an action |
| `NEXUS_DESKTOP_SETTLE` and `_SETTLE_*` | `adaptive` | the settle after an action that returns a screenshot (see [Adaptive settle](#adaptive-settle-014)); `fixed` = the old 600 ms |
| `NEXUS_DESKTOP_HASH` | cheap hash | `legacy` = the old 64x40 PNG signature |
| `NEXUS_DESKTOP_RUN_PRECHECK` | on | `0` = a bad line in `run` fails when reached instead of before the first step |
| `NEXUS_DESKTOP_RUN_FILL_ZOOM` | off | `1` = `fill` inside `run` returns its field zoom again (cap 3) |
| `NEXUS_DESKTOP_X11_TYPE_DELAY_MS` | 2 | X11 ms per typed character; 12 = the old value; VM / Wine windows keep 12 (`_SLOW_MS`, `_SLOW_APPS`, `NEXUS_DESKTOP_TYPE_DELAY_APPS`) |
| `NEXUS_DESKTOP_WIN_POWERSHELL` / `NEXUS_DESKTOP_WIN_SCREEN` / `NEXUS_DESKTOP_WIN_CMD` | auto / `primary` / ctrl | Windows: which PowerShell to start, `virtual` = capture every monitor, `win` = `cmd` means the Windows key |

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
