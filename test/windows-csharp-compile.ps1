# windows-csharp-compile.ps1 - compiles the C# inside guest/nexus-desktop-win.ps1 on a NON-Windows PowerShell 7 (Roslyn) against STUBS of System.Windows.Forms.Clipboard and the
# System.Windows.Automation types (windows-csharp-stubs.cs), at /langversion:5. It proves the C# is syntactically valid C# 5 and that every call into System.Drawing / Marshal /
# Process matches the real signatures. It does NOT prove the UI Automation / Forms calls (stubbed) or that anything works on Windows. Used by test/windows.mjs when pwsh is present.
param([Parameter(Mandatory = $true)][string]$Dir)
$dr = Join-Path $PSHOME 'System.Drawing.Common.dll'; $dp = Join-Path $PSHOME 'System.Drawing.Primitives.dll'; $core = Join-Path $PSHOME 'System.Private.Windows.Core.dll'
$src = (Get-Content -Raw (Join-Path $Dir 'nxcore.cs')) + "`n" + (Get-Content -Raw (Join-Path $Dir 'nxuia.cs')) + "`n" + (Get-Content -Raw (Join-Path $PSScriptRoot 'windows-csharp-stubs.cs'))
try {
  Add-Type -TypeDefinition $src -ReferencedAssemblies @($dr, $dp, $core, 'System.Runtime', 'System.Diagnostics.Process', 'System.ComponentModel.Primitives', 'System.Collections', 'System.Linq', 'System.Memory', 'System.Console', 'System.Text.Encoding.Extensions', 'System.Threading.Thread', 'System.Runtime.InteropServices', 'System.Drawing') -Language CSharp -CompilerOptions @('/langversion:5') -ErrorAction Stop
  'COMPILE_OK'
} catch { $_.Exception.Message; if ($_.Exception.Diagnostics) { $_.Exception.Diagnostics | ForEach-Object { $_.ToString() } }; exit 1 }
