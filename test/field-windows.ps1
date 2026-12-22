# field-windows.ps1 - the TEST FORM of the Windows field kit (test/field-windows.mjs starts it; you normally do not run this by hand).
# A small WinForms window made only for the field test: a menu (File > Open..., File > Export > Summary / History), a 4-field contact group with an OK button,
# a check box, a combo box, 20 numbered buttons, a Go button that repaints a panel 700 ms later, a multi-line text box, and real Open / Save common dialogs.
# Every effect is written to the state file (JSON) so the runner checks results from what the PROGRAM received, never from a screenshot. Layout rectangles are reported
# in physical screen pixels (the process is per-monitor-v2 DPI aware). Leaves nothing behind: it writes only into -Dir, which the runner deletes.
# ASCII-only on purpose (Windows PowerShell reads a BOM-less script as ANSI).
param([Parameter(Mandatory = $true)][string]$Dir, [switch]$Other)
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class NxFormDpi {
  [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr ctx);
  public static void Set() { try { SetProcessDpiAwarenessContext(new IntPtr(-4)); } catch (Exception) { } }
}
'@
[NxFormDpi]::Set()
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
[System.Windows.Forms.Application]::EnableVisualStyles()

# -Other: a second, small window in its own process, for the focus check (it must be brought forward and back). The key m minimises it.
if ($Other) {
  $o = New-Object System.Windows.Forms.Form
  $o.Text = 'Nexus Field Other'; $o.StartPosition = 'Manual'; $o.Location = New-Object System.Drawing.Point(1180, 80); $o.ClientSize = New-Object System.Drawing.Size(360, 200); $o.KeyPreview = $true
  $o.Add_KeyDown({ param($sender, $e) if ($e.KeyCode -eq [System.Windows.Forms.Keys]::M) { $sender.WindowState = 'Minimized' } })
  [System.Windows.Forms.Application]::Run($o)
  exit
}

$stateFile = Join-Path $Dir 'state.json'
$script:S = @{ ready = $false; contact = $null; clicks = @(); typed = ''; checked = $false; combo = ''; menu = ''; opened = ''; saved = ''; savedBytes = 0; repaint = 0; go = 0; layout = @{} }
function Save-State {
  $tmp = $stateFile + '.tmp'
  [IO.File]::WriteAllText($tmp, ($script:S | ConvertTo-Json -Depth 6 -Compress))
  Move-Item -Force -LiteralPath $tmp -Destination $stateFile
}
$dataFile = Join-Path $Dir 'data.csv'
[IO.File]::WriteAllText($dataFile, "a,b`r`n1,2`r`n")

$f = New-Object System.Windows.Forms.Form
$f.Text = 'Nexus Field Form'; $f.StartPosition = 'Manual'; $f.Location = New-Object System.Drawing.Point(40, 40); $f.ClientSize = New-Object System.Drawing.Size(1000, 640); $f.KeyPreview = $true
$menu = New-Object System.Windows.Forms.MenuStrip
$mFile = New-Object System.Windows.Forms.ToolStripMenuItem '&File'
$mOpen = New-Object System.Windows.Forms.ToolStripMenuItem '&Open...'
$mExport = New-Object System.Windows.Forms.ToolStripMenuItem '&Export'
$mSummary = New-Object System.Windows.Forms.ToolStripMenuItem '&Summary'
$mHistory = New-Object System.Windows.Forms.ToolStripMenuItem '&History'
[void]$mExport.DropDownItems.Add($mSummary); [void]$mExport.DropDownItems.Add($mHistory)
[void]$mFile.DropDownItems.Add($mOpen); [void]$mFile.DropDownItems.Add($mExport)
[void]$menu.Items.Add($mFile); $f.MainMenuStrip = $menu; $f.Controls.Add($menu)

function New-Label($text, $x, $y) { $l = New-Object System.Windows.Forms.Label; $l.Text = $text; $l.Location = New-Object System.Drawing.Point($x, $y); $l.AutoSize = $true; $f.Controls.Add($l); return $l }
function New-Box($name, $x, $y, $w, $h) { $t = New-Object System.Windows.Forms.TextBox; $t.Name = $name; $t.Location = New-Object System.Drawing.Point($x, $y); $t.Size = New-Object System.Drawing.Size($w, $h); $f.Controls.Add($t); return $t }
$null = New-Label 'Name' 20 50; $null = New-Label 'Surname' 20 90; $null = New-Label 'Email' 20 130; $null = New-Label 'City' 20 170
$t0 = New-Box 'txtName' 100 46 260 26; $t1 = New-Box 'txtSurname' 100 86 260 26; $t2 = New-Box 'txtEmail' 100 126 260 26; $t3 = New-Box 'txtCity' 100 166 260 26
$ok = New-Object System.Windows.Forms.Button; $ok.Name = 'btnOK'; $ok.Text = 'OK'; $ok.Location = New-Object System.Drawing.Point(100, 210); $ok.Size = New-Object System.Drawing.Size(120, 32); $f.Controls.Add($ok); $f.AcceptButton = $ok
$ok.Add_Click({ $script:S.contact = @($t0.Text, $t1.Text, $t2.Text, $t3.Text); Save-State })
$chk = New-Object System.Windows.Forms.CheckBox; $chk.Name = 'chkWrap'; $chk.Text = 'Word wrap'; $chk.Location = New-Object System.Drawing.Point(20, 260); $chk.AutoSize = $true; $f.Controls.Add($chk)
$chk.Add_CheckedChanged({ $script:S.checked = [bool]$chk.Checked; Save-State })
$cmb = New-Object System.Windows.Forms.ComboBox; $cmb.Name = 'cmbMode'; $cmb.DropDownStyle = 'DropDownList'; [void]$cmb.Items.AddRange(@('Alpha', 'Beta', 'Gamma')); $cmb.Location = New-Object System.Drawing.Point(20, 300); $cmb.Size = New-Object System.Drawing.Size(200, 26); $f.Controls.Add($cmb)
$cmb.Add_SelectedIndexChanged({ $script:S.combo = [string]$cmb.SelectedItem; Save-State })
$ta = New-Object System.Windows.Forms.TextBox; $ta.Name = 'txtArea'; $ta.Multiline = $true; $ta.Location = New-Object System.Drawing.Point(20, 350); $ta.Size = New-Object System.Drawing.Size(420, 250); $f.Controls.Add($ta)
$taTimer = New-Object System.Windows.Forms.Timer; $taTimer.Interval = 150
$taTimer.Add_Tick({ $taTimer.Stop(); $script:S.typed = $ta.Text; Save-State })
$ta.Add_TextChanged({ $taTimer.Stop(); $taTimer.Start() })
# Ctrl+A in a multi-line WinForms text box depends on the .NET quirk mode of the host and the Windows version: select all here, so the kit's clear step is the same everywhere.
$ta.Add_KeyDown({ param($sender, $e) if ($e.Control -and $e.KeyCode -eq [System.Windows.Forms.Keys]::A) { $sender.SelectAll(); $e.SuppressKeyPress = $true } })
$grid = @()
for ($i = 0; $i -lt 20; $i++) {
  $b = New-Object System.Windows.Forms.Button; $b.Name = 'btn' + ($i + 1); $b.Text = 'b' + ($i + 1)
  $b.Location = New-Object System.Drawing.Point((480 + 100 * ($i % 5)), (50 + 46 * [Math]::Floor($i / 5))); $b.Size = New-Object System.Drawing.Size(80, 34)
  $n = $i + 1; $b.Tag = $n
  $b.Add_Click({ param($sender, $e) $script:S.clicks = @($script:S.clicks) + @([int]$sender.Tag); Save-State })
  $f.Controls.Add($b); $grid += $b
}
$go = New-Object System.Windows.Forms.Button; $go.Name = 'btnGo'; $go.Text = 'Go'; $go.Location = New-Object System.Drawing.Point(480, 260); $go.Size = New-Object System.Drawing.Size(100, 34); $f.Controls.Add($go)
$panel = New-Object System.Windows.Forms.Panel; $panel.Name = 'panelResult'; $panel.Location = New-Object System.Drawing.Point(480, 310); $panel.Size = New-Object System.Drawing.Size(480, 200); $panel.BackColor = [System.Drawing.Color]::FromArgb(58, 58, 140); $f.Controls.Add($panel)
$goTimer = New-Object System.Windows.Forms.Timer; $goTimer.Interval = 700
$goTimer.Add_Tick({ $goTimer.Stop(); $panel.BackColor = [System.Drawing.Color]::FromArgb(204, 102, 51); $script:S.repaint = [int]$script:S.repaint + 1; Save-State })
$go.Add_Click({ $script:S.go = [int]$script:S.go + 1; Save-State; $goTimer.Stop(); $goTimer.Start() })
$mOpen.Add_Click({
  $d = New-Object System.Windows.Forms.OpenFileDialog; $d.InitialDirectory = $Dir; $d.Title = 'Open field data'
  if ($d.ShowDialog($f) -eq 'OK') { $script:S.opened = $d.FileName; Save-State }
})
$mSummary.Add_Click({
  $d = New-Object System.Windows.Forms.SaveFileDialog; $d.InitialDirectory = $Dir; $d.Title = 'Export summary'; $d.FileName = 'summary.csv'
  if ($d.ShowDialog($f) -eq 'OK') { [IO.File]::WriteAllText($d.FileName, 'exported'); $script:S.saved = $d.FileName; $script:S.savedBytes = (Get-Item -LiteralPath $d.FileName).Length; Save-State }
})
$mHistory.Add_Click({ $script:S.menu = 'File>Export>History'; Save-State })
function Rect($c) { $r = $c.RectangleToScreen($c.ClientRectangle); return @($r.X, $r.Y, $r.Width, $r.Height) }
function Report-Layout {
  $L = @{ form = (Rect $f); name = (Rect $t0); surname = (Rect $t1); email = (Rect $t2); city = (Rect $t3); ok = (Rect $ok); check = (Rect $chk); combo = (Rect $cmb); area = (Rect $ta); go = (Rect $go); panel = (Rect $panel) }
  for ($i = 0; $i -lt 20; $i++) { $L['b' + ($i + 1)] = (Rect $grid[$i]) }
  $script:S.layout = $L; $script:S.title = $f.Text; $script:S.ready = $true; Save-State
}
$f.Add_Shown({ $f.Activate(); Report-Layout })
$f.Add_LocationChanged({ if ($script:S.ready) { Report-Layout } })
$lay = New-Object System.Windows.Forms.Timer; $lay.Interval = 1000; $lay.Add_Tick({ Report-Layout }); $lay.Start()
Save-State
[System.Windows.Forms.Application]::Run($f)
