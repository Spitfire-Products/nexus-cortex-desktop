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

**Windows backend: built, unit-tested against a protocol fake, NOT yet run on Windows.** Until a field run is recorded (see "Field test on Windows" below), treat every Windows capability as untested; `CAPABILITY_TABLE.windows` in the package says `untested` for each of them and a test enforces that no Windows capability is `yes`.

What exists (0.14.0): on a Windows 10 / 11 x64 host, or inside a Windows VM, `NEXUS_DESKTOP=real` starts one long-lived PowerShell process (`guest/nexus-desktop-win.ps1`; Windows PowerShell 5.1 first, `pwsh` as the fallback, `NEXUS_DESKTOP_WIN_POWERSHELL` to choose) that compiles a small C# class with `Add-Type` (no native build toolchain, no npm dependency) and answers line-delimited JSON on stdin / stdout:

| area | how |
|---|---|
| mouse, keys, typing | `SendInput`: absolute mouse move (verified with `GetCursorPos`, corrected with `SetCursorPos` if off by more than 1 px), click / double / triple, drag, wheel; keys by virtual-key code + scan code with the extended-key flag where Windows needs it; text as Unicode packets (`KEYEVENTF_UNICODE`, layout independent; newline = Return, tab = Tab); `type_via:"paste"` through the clipboard (text clipboards are restored, a non-text clipboard is reported lost) |
| screen | GDI `CopyFromScreen` of the primary monitor (default) or the whole virtual desktop (`NEXUS_DESKTOP_WIN_SCREEN=virtual`) or a region, PNG out; a raw-buffer hash (FNV-1a over the pixels, no PNG) for the settle and `wait_change` |
| DPI | per-monitor-v2 awareness is set before any metric is read, so every coordinate is a PHYSICAL pixel; the tool scales to the screenshot width as everywhere else. `doctor` says if awareness could not be set. |
| windows | `EnumWindows` (visible, titled, not cloaked), foreground window, `focus_window` with the `AttachThreadInput` workaround, an ALT-key retry and an honest error when Windows still refuses |
| elements | UI Automation (`System.Windows.Automation`): `scan` (path-addressed elements, depth + time budget), `press` (Invoke, Toggle, SelectionItem, ExpandCollapse), `set_value` (Value pattern, read-back), by ref or by role + label; the `if element` / `wait_until element` conditions |
| blocked states | the secure desktop (UAC prompt, lock screen) is detected with `OpenInputDesktop`; a locked or disconnected session by session state; input and capture refuse with the reason and the tool never tries to get past it. An **elevated** front window cannot be driven from a normal process (UIPI): detected from the process token and reported, input is not sent into the void. To drive an elevated app start the agent from an elevated shell (Windows then shows the UAC consent dialog once, at start). `UIAccess` (a signed binary in a trusted folder) would lift the UIPI limit without elevation; a PowerShell script cannot carry it and the package ships no such binary; nothing here can reach the UAC secure desktop or Ctrl+Alt+Del |
| safety | unchanged and identical to the other backends, because they wrap the backend: lease, failsafe (default: the TOP-LEFT corner of the PRIMARY monitor; Windows has no hot corners; with `virtual` screen set `NEXUS_BROWSER_DESKTOP_FAILSAFE` yourself, the virtual desktop's corner may be unreachable), stop file in the home folder (`%USERPROFILE%\.nexus-cortex\browser`), launch allow-list (default `notepad.exe calc.exe mspaint.exe explorer.exe snippingtool.exe`), audit log, typed text by length only |

Capability table (`CAPABILITY_TABLE` in `src/backend.ts`, asserted by `test/windows.mjs`; `untested` = implemented, never run on that OS; macOS `cheap_hash` is new in 0.14 and unverified on a Mac):

| capability | macOS | Linux X11 | Windows |
|---|---|---|---|
| capture | yes | yes | untested |
| cheap_hash | untested | yes | untested |
| front_sig | no | yes | untested |
| input_mouse | yes | yes | untested |
| input_keys | yes | yes | untested |
| type_unicode | yes | yes | untested |
| paste | yes | no | untested |
| scroll | yes | yes | untested |
| drag | yes | yes | untested |
| windows_list | yes | yes | untested |
| window_focus | yes | yes | untested |
| state_snapshot | yes | yes | untested |
| element_scan | yes | no | untested |
| element_press | yes | no | untested |
| element_set_value | yes | no | untested |
| menu_by_name | yes | no | no |
| region_capture | yes | yes | untested |
| system_dialog_detect | yes | no | untested |
| dpi_aware | yes | no | untested |

Keys: `cmd` means **ctrl** on Windows (agents write the macOS spelling: `cmd+c` is copy; `NEXUS_DESKTOP_WIN_CMD=win` makes it the Windows key); `win`, `super`, `meta` are the Windows key. The key-name table is US-layout for punctuation (layout-dependent: the helper asks `VkKeyScan` for the active layout first). Execution policy: the helper is started with `-ExecutionPolicy Bypass` for that process only. `nexus-desktop doctor` on Windows prints the PowerShell version, CLR, whether UI Automation loaded, the DPI mode, whether this process and the front window are elevated, the session type and any blocked state.

The older optional `guest/nexus-guest-uia.ps1` (a file-bridge helper for a Windows guest driven from a Mac) is unchanged in behaviour.

### Field test on Windows (and in a Parallels guest)

`test/field-windows.mjs` (+ `test/field-windows.ps1`) opens Notepad and a small WinForms test form it creates itself (4 text boxes, a check box, a combo box, a menu, 20 buttons, a Go button that repaints a panel after 700 ms, real Open / Save common dialogs), runs the six benchmark tasks through the real backend, checks each result by reading the form's state back, prints PASS / FAIL / SKIP per capability with timings and leaves nothing behind (one temp folder, deleted; Notepad and the form closed). About a minute.

1. Inside the Windows machine (for a Mac running Windows in Parallels: **inside the guest**, not through the Mac's screen; the Mac's desktop tool, cliclick and Mac permissions are not involved): a normal PowerShell window in a **logged-in, unlocked** desktop session (not SSH, not a service). Keep the VM window open and the guest screen unlocked.
2. Install Node 20+ (`winget install OpenJS.NodeJS.LTS`) and the package: `npm i @nexus-cortex/desktop` (or `npm i <path to the tarball>`; with Parallels' shared folder the tarball is under `\\psf\Home\...`).
3. `node node_modules\@nexus-cortex\desktop\test\field-windows.mjs` (add `--json` for a machine-readable result).
4. Do not touch the mouse or keyboard while it runs. Moving the pointer to the top-left corner of the main monitor stops it.
5. The manual item it cannot automate: lock the screen (Win+L) or raise a UAC prompt and run `node node_modules\@nexus-cortex\desktop\dist\server.js doctor`: it must report BLOCKED.
6. Send back the PASS / FAIL lines and the `doctor` output. A capability moves from `untested` to `yes` in the table only from such a run.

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

Adaptive was slower than fixed on every action on both Macs. The cause is arithmetic, not a bug (`test/settle-cost.mjs` runs the real algorithm against a simulated clock): the settle pays the cost of one hash on every poll, plus one hash before the action (the baseline) and one after the screenshot (the verify step). On X11 a hash is about 25 ms and adaptive wins; on macOS one `screencapture -R` + md5 took 98-190 ms in the field, and the break-even is a hash of about 35 ms. With a 98 ms hash the whole adaptive wait is about 760 ms against 600; with 190 ms the screen cannot read as stable before the cap, which is the cap count above. The hashed pixels do not contain the mouse cursor (`screencapture` is called without `-C`) and the menu bar strip is skipped. Why an UNCHANGED region gave 2-4 different hashes in some runs (rc4: jpg 4 of 5, bmp 3, png 3, tiff 1; rc5: jpg 2, bmp 3, tiff 3, png 1; the macOS 11.7 Mac: 1 of 5 in every format) was answered by the rc6 pixel-diff line of the field check: on both Macs the pixels that change by themselves are one small box in the text area of the front window (macOS 15.3.1: x 4-6, y 29-41 points, at most 100 pixels; macOS 11.7: x 5-6, y 28-41, 52 pixels): **the blinking text caret** of the scratch document. That also explains why the verify step "caught missed settles" (5 on the macOS 15.3.1 Mac): the caret was in a state the settle had not seen. Still unexplained: why the count of distinct hashes reached 3-4, more than a two-state caret gives (a fading caret, anti-aliasing and window compositing are untested guesses).

**Can the region skip the caret? Not safely, so there is no lever.** A caret and a character that has just been typed are the same size (about 3 x 13 points); a rule such as "ignore small changes" would also ignore a late repaint of a real character, the very thing the verify step exists to catch. Masking the caret needs its position (`AXSelectedTextRange` plus `AXBoundsForRange` of the focused element, an Apple Event per action) and a hash that can mask pixels (the hash is an md5 of the file bytes), neither of which is built. Until then the field check reports the verify re-captures as informational.

**The speed lever is batching, not tuning the wait.** The fast way to drive a Mac is one `run` script that does a whole sequence in one call (keys, `wait_until`, `if` / `else`, `scan`, one final observation) so that no per-action settle wait happens between steps; per-action settle tuning is not where the time goes. Leave the macOS default on `fixed` and batch.

**Per-platform default (rc2): `adaptive` on Linux, `fixed` (the old 600 ms wait) on macOS and Windows.** Reason, macOS: in the first Mac field run (macOS 15, Retina) the cheap hash cost 148-189 ms (no better than the old 150 ms signature) and a real desktop is never globally still, so adaptive ran into its cap on every action and re-captured twice (a key took 3.3 s, a click 2.4 s). Windows: the backend has not run on Windows yet and the hash cost there is unmeasured, so it keeps the old wait until a field run says otherwise. `NEXUS_DESKTOP_SETTLE=adaptive|fixed` overrides on every platform. rc5 changed the format of the macOS hash (see "Cheap capture" below: tiff, the only stable one in the field data) but did NOT change this default: macOS stays on `fixed`: the rc5 field run with the tiff hash still ended on the cap and was slower than fixed (see above), so the default will not move; adaptive stays opt-in.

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

`node test/speed/run.mjs` (six tasks on the X11 fixture, 20 counted runs each after one warm-up; `--dist` selects the build, `--flavor old` uses the scripts that exist in 0.13.0), `node test/speed/settle-sweep.mjs` and `node test/busy-settle.mjs`. Fixture: a Chromium `--app` window on a private Xvfb 1280x800 display with a menu bar, a 4-field dialog, 20 buttons, a text area, Open / Save As dialogs and a Go button that repaints a panel 700 ms later; every task is verified from what the fixture app received, not from a screenshot. **Wall clock = the sum of the tool-call durations of the scripted agent (in-process `handle()` time; model time not included); calls = model round trips; frames = images returned; tokens = sum of ceil(w/28) x ceil(h/28) per image plus chars/4 per text part.** 0.13.0 = the published tarball, run from a scratch folder. (The benchmark raises `NEXUS_DESKTOP_MAX_REPEAT` because it repeats identical actions on purpose.)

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

A desktop that is never globally still (`test/busy-settle.mjs`: a SECOND window elsewhere on the screen repaints every 100 ms with a new colour; actions in the first window; median ms, outcome in brackets; "rc1" = the whole-screen hash of the first 0.14.0 release candidate, `NEXUS_DESKTOP_SETTLE_ROI=0`):

| mode | click a button | click the text area | type 3 characters | key Return |
|---|---|---|---|---|
| fixed 600 ms | 917 [fixed] | 883 [fixed] | 917 [fixed] | 913 [fixed] |
| adaptive, whole-screen hash (rc1) | 976 [cap] | 962 [cap] | 1024 [cap] | 967 [cap] |
| adaptive, region of the front window (rc2) | 697 [stable] | 739 [stable/cap] | 712 [stable] | 717 [stable/quiet] |

Reading it: against 0.13.0 the single-call loops are 29-60% faster (T5, typing, most), the batched scripts of T1 / T2 / T5 are 36% / 41% / 75% faster, T3 / T4 batched are unchanged (about 97 ms per click and the 84 ms key script are the xdotool floor), T6 single-call is 31% SLOWER (the repaint lands while the screenshot is being taken and the verify hash recaptures: the price of a correct frame) and T6 batched (`wait_change`, a 500x200 region frame: 254 tokens instead of 1361) is 30% faster. Against the first release candidate the single-call loops cost 4-8% more (one front-frame read per action for the region of interest, plus the window observation) and the batched scripts the same within 5%. In the settle sweep the default (quiet 475 ms) is 2% faster than the fixed wait on a still screen, 15-26% faster when the screen changes within 200 ms, as fast at 300-500 ms, and slower where it recaptures (600-700 ms), and it missed a final state only where the fixed wait also misses or at the 650 ms edge (1 of 8). On the busy desktop the whole-screen hash ends on the cap every time (16 of 16); the region of the front window did not except once under load. Numbers are from one shared 4-vCPU machine under load: read them as ratios, not as promises.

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
- inside `run`: `expect_front` is checked at every typing step; a typing step before the script's own first click / focus / launch / menu / hotkey is guarded like a single call; after one it is trusted. `cmd` / `ctrl` / `alt` / `win` key combos are exempt (they reach apps and switchers on purpose).
- a backend that cannot read the front window cannot verify, so it proceeds as before. `NEXUS_BROWSER_DESKTOP_TYPE_GUARD=0` turns the guard off.
- **`app=` alone names the APP, not a window** (rc7 finding). With `app: "TextEdit"` the guard only checks that the front window's name contains "TextEdit"; it does not compare the window with the last screenshot, so text typed with `app` alone goes into whichever TextEdit window is in front, an "Untitled" window the app made at launch included (the Mac field check typed into one in the rc6 run). When more than one window of the app can exist, name the window (`window=`, `focus_first:true`) or pass `expect_front` with the document's title. The Mac field check now does this itself: before every action that sends input it READS the front window's title through the Accessibility scan (a read: the runaway guard does not count it) and, only when that is not the scratch file, calls `focus_window` once, reads again and refuses, sending nothing, if it still is not (at most 3 refocuses per item, printed per item); its cold-process item also tries `app` + `window: "Untitled"` and `expect_front: "Untitled"` and expects both to be refused.

## Changes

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
