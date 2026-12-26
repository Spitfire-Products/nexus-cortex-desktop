# nexus-desktop-win.ps1 - the long-lived Windows helper of the `desktop` tool (@nexus-cortex/desktop 0.14, Windows 10 / 11 x64, native host or VM guest).
# ONE process, started once by the backend, speaking LINE-DELIMITED JSON on stdin / stdout (one request line -> one response line). No file bridge,
# no network, no listener, no native build toolchain: the work is done by C# compiled at start with Add-Type (SendInput, GDI screen capture, EnumWindows,
# UI Automation, clipboard). Windows PowerShell 5.1 (powershell.exe) is the intended host; pwsh 7 also runs it but may lack UI Automation (doctor says so).
# SAFETY: the helper does exactly what a request names. It never launches anything except an executable the BACKEND already checked against the allow-list,
# never touches the secure desktop (UAC prompt / lock screen: it DETECTS it and refuses), never changes privileges. Stop it: send {"op":"exit"} or close stdin.
# This file MUST stay ASCII-only: Windows PowerShell reads a BOM-less script as ANSI. Non-ASCII leaves this process as \uXXXX escapes only.
# Reused from guest/nexus-guest-uia.ps1 (the Parallels-guest helper): the UI Automation path addressing (child indices from the window via ControlViewWalker),
# the Invoke / Toggle / SelectionItem / ExpandCollapse press order, the ValuePattern set with read-only detection, the EnumWindows + FromHandle top-level window
# merge (owned dialogs such as Save As are not UIA root children), the SetForegroundWindow fallback, and the ASCII-escaping JSON writer. New here: the persistent
# stdin/stdout protocol, SendInput (mouse, keys, Unicode typing), capture + raw-buffer hash, per-monitor-v2 DPI, elevation / secure-desktop / session detection.
param([string]$Screen = 'primary')
$VERSION = '0.16.6'
$ErrorActionPreference = 'Stop'
$t0 = Get-Date
if ($env:NEXUS_DESKTOP_WIN_SCREEN) { $Screen = $env:NEXUS_DESKTOP_WIN_SCREEN }

# 1. DPI awareness FIRST - before any metric is read or any GDI+ / Forms type is touched (a process that has already fixed its awareness keeps it; doctor reports the real mode)
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class NxDpi {
  [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr ctx);
  [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] static extern IntPtr GetThreadDpiAwarenessContext();
  [DllImport("user32.dll")] static extern bool AreDpiAwarenessContextsEqual(IntPtr a, IntPtr b);
  public static string Set() {
    try { SetProcessDpiAwarenessContext(new IntPtr(-4)); } catch (Exception) { }
    try { IntPtr c = GetThreadDpiAwarenessContext();
      if (AreDpiAwarenessContextsEqual(c, new IntPtr(-4))) return "per-monitor-v2";
      if (AreDpiAwarenessContextsEqual(c, new IntPtr(-3))) return "per-monitor";
      if (AreDpiAwarenessContextsEqual(c, new IntPtr(-2))) return "system";
      return "unaware";
    } catch (Exception) { }
    try { SetProcessDPIAware(); return "system"; } catch (Exception) { }
    return "unknown";
  }
}
'@
$dpiMode = [NxDpi]::Set()

Add-Type -AssemblyName System.Drawing
Add-Type -AssemblyName System.Windows.Forms
$uiaOk = $false; $uiaErr = ''
try { Add-Type -AssemblyName UIAutomationClient; Add-Type -AssemblyName UIAutomationTypes; Add-Type -AssemblyName WindowsBase; $uiaOk = $true } catch { $uiaErr = $_.Exception.Message }

$core = @'
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows.Forms;

public sealed class NxError : Exception {
  public string Code;
  public NxError(string code, string msg) : base(code + "|" + msg) { Code = code; }
}

public static class NxJ {
  public static string S(string s) {
    if (s == null) return "null";
    StringBuilder sb = new StringBuilder(s.Length + 2);
    sb.Append('"');
    foreach (char c in s) {
      if (c == '"') sb.Append("\\\"");
      else if (c == '\\') sb.Append("\\\\");
      else if (c == '\n') sb.Append("\\n");
      else if (c == '\r') sb.Append("\\r");
      else if (c == '\t') sb.Append("\\t");
      else if (c < 32 || c > 126) sb.Append("\\u").Append(((int)c).ToString("x4"));
      else sb.Append(c);
    }
    sb.Append('"');
    return sb.ToString();
  }
  public static string B(bool b) { return b ? "true" : "false"; }
}

public static class NxWin {
  public const string Version = "0.16.6";
  public static int OriginX = 0, OriginY = 0, Width = 0, Height = 0;
  public static bool VirtualMode = false;
  public static string Dpi = "unknown";
  static uint SelfPid = (uint)Process.GetCurrentProcess().Id;
  static Bitmap hashBmp; static int hashW, hashH; static byte[] scratch;

  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X, Y; }
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
  [StructLayout(LayoutKind.Sequential)] struct MOUSEINPUT { public int dx, dy; public uint mouseData, dwFlags, time; public IntPtr dwExtraInfo; }
  [StructLayout(LayoutKind.Sequential)] struct KEYBDINPUT { public ushort wVk, wScan; public uint dwFlags, time; public IntPtr dwExtraInfo; }
  [StructLayout(LayoutKind.Explicit)] struct INPUTUNION { [FieldOffset(0)] public MOUSEINPUT mi; [FieldOffset(0)] public KEYBDINPUT ki; }
  [StructLayout(LayoutKind.Sequential)] struct INPUT { public uint type; public INPUTUNION u; }
  [StructLayout(LayoutKind.Sequential)] struct TOKEN_ELEVATION { public uint TokenIsElevated; }
  public delegate bool EnumProc(IntPtr h, IntPtr l);

  static class U {
    [DllImport("user32.dll", SetLastError = true)] public static extern uint SendInput(uint n, INPUT[] inputs, int cb);
    [DllImport("user32.dll")] public static extern int GetSystemMetrics(int i);
    [DllImport("user32.dll")] public static extern bool GetCursorPos(out POINT p);
    [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
    [DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr h);
    [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int cmd);
    [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
    [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
    [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc cb, IntPtr l);
    [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint msg, IntPtr w, IntPtr l);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetClassName(IntPtr h, StringBuilder s, int n);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern IntPtr SendMessageTimeout(IntPtr h, uint msg, IntPtr w, StringBuilder l, uint flags, uint timeout, out IntPtr result);
    [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
    [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
    [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr h);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern IntPtr CreateWindowEx(uint exStyle, string cls, string name, uint style, int x, int y, int w, int h, IntPtr parent, IntPtr menu, IntPtr instance, IntPtr param);
    [DllImport("user32.dll")] public static extern bool DestroyWindow(IntPtr h);
    [DllImport("user32.dll")] public static extern bool IsHungAppWindow(IntPtr h);
    [DllImport("user32.dll")] public static extern IntPtr GetAncestor(IntPtr h, uint flags);
    [DllImport("user32.dll")] public static extern IntPtr GetWindow(IntPtr h, uint cmd);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowTextLength(IntPtr h);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowLong(IntPtr h, int index);
    [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint a, uint b, bool attach);
    [DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
    [DllImport("user32.dll")] public static extern uint MapVirtualKey(uint code, uint type);
    [DllImport("user32.dll")] public static extern short VkKeyScan(char ch);
    [DllImport("user32.dll")] public static extern IntPtr OpenInputDesktop(uint flags, bool inherit, uint access);
    [DllImport("user32.dll")] public static extern bool CloseDesktop(IntPtr d);
    [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();
    [DllImport("kernel32.dll")] public static extern bool ProcessIdToSessionId(uint pid, out uint sid);
    [DllImport("kernel32.dll")] public static extern uint WTSGetActiveConsoleSessionId();
    [DllImport("kernel32.dll")] public static extern IntPtr OpenProcess(uint access, bool inherit, uint pid);
    [DllImport("kernel32.dll")] public static extern bool CloseHandle(IntPtr h);
    [DllImport("advapi32.dll", SetLastError = true)] public static extern bool OpenProcessToken(IntPtr p, uint access, out IntPtr tok);
    [DllImport("advapi32.dll", SetLastError = true)] public static extern bool GetTokenInformation(IntPtr tok, int cls, out TOKEN_ELEVATION info, int len, out int ret);
    [DllImport("dwmapi.dll")] public static extern int DwmGetWindowAttribute(IntPtr h, int attr, out int val, int size);
    [DllImport("dwmapi.dll")] public static extern int DwmGetWindowAttribute(IntPtr h, int attr, out RECT val, int size);
    [DllImport("wtsapi32.dll")] public static extern bool WTSQuerySessionInformation(IntPtr server, uint sid, int cls, out IntPtr buf, out int len);
    [DllImport("wtsapi32.dll")] public static extern void WTSFreeMemory(IntPtr p);
    [DllImport("user32.dll", SetLastError = true)] public static extern IntPtr GetDC(IntPtr h);
    [DllImport("user32.dll")] public static extern int ReleaseDC(IntPtr h, IntPtr dc);
    [DllImport("gdi32.dll", SetLastError = true)] public static extern bool BitBlt(IntPtr dst, int dx, int dy, int w, int h, IntPtr src, int sx, int sy, int rop);
  }

  public sealed class WinRow { public IntPtr H; public string Title, Cls, Proc; public uint Pid; public int X, Y, W, Hh; public bool Min; }

  // ---------- setup / geometry ----------
  // Windows replaces the command of a process's FIRST ShowWindow call with the one the process was started with. This helper is started hidden (so that no console
  // window appears), so that first call - on whatever window - means "hide": it once hid the window focus_window was bringing forward. Spend it here on a window of
  // our own, placed off screen (were the helper started visibly, that window is hidden again at once).
  static bool startupShowSpent = false;
  static void SpendStartupShow() {
    if (startupShowSpent) return;
    startupShowSpent = true;
    IntPtr w = U.CreateWindowEx(0x80, "STATIC", "", 0, -32000, -32000, 1, 1, IntPtr.Zero, IntPtr.Zero, IntPtr.Zero, IntPtr.Zero);
    if (w == IntPtr.Zero) return;
    U.ShowWindow(w, 5); U.ShowWindow(w, 0); U.DestroyWindow(w);
  }
  public static string Init(bool virt, string dpi) {
    SpendStartupShow();
    Dpi = dpi; VirtualMode = virt; Geometry();
    return "\"dpi\":" + NxJ.S(Dpi) + ",\"w\":" + Width + ",\"h\":" + Height + ",\"ox\":" + OriginX + ",\"oy\":" + OriginY + ",\"virtual\":" + NxJ.B(VirtualMode) + ",\"monitors\":" + U.GetSystemMetrics(80);
  }
  static void Geometry() {
    if (VirtualMode) { OriginX = U.GetSystemMetrics(76); OriginY = U.GetSystemMetrics(77); Width = U.GetSystemMetrics(78); Height = U.GetSystemMetrics(79); }
    else { OriginX = 0; OriginY = 0; Width = U.GetSystemMetrics(0); Height = U.GetSystemMetrics(1); }
  }
  public static string Size() {
    Geometry();
    return "\"w\":" + Width + ",\"h\":" + Height + ",\"ox\":" + OriginX + ",\"oy\":" + OriginY;
  }
  public static string Cursor() {
    POINT p; U.GetCursorPos(out p);
    return "\"x\":" + (p.X - OriginX) + ",\"y\":" + (p.Y - OriginY);
  }

  // ---------- blocked states: secure desktop, locked / disconnected session, elevation ----------
  static bool ProcessRunning(string name) { try { return Process.GetProcessesByName(name).Length > 0; } catch (Exception) { return false; } }
  public static bool InputDesktopOk() {
    IntPtr d = U.OpenInputDesktop(0, false, 0x0100);
    if (d == IntPtr.Zero) return false;
    U.CloseDesktop(d);
    return true;
  }
  public static string SessionKind() {
    try {
      uint sid; U.ProcessIdToSessionId(SelfPid, out sid);
      uint con = U.WTSGetActiveConsoleSessionId();
      IntPtr buf; int len; string st = "unknown";
      if (U.WTSQuerySessionInformation(IntPtr.Zero, sid, 8, out buf, out len)) {
        int state = Marshal.ReadInt32(buf); U.WTSFreeMemory(buf);
        st = state == 0 ? "active" : state == 4 ? "disconnected" : state == 1 ? "connected" : "state" + state;
      }
      return (sid == con ? "console" : "rdp") + ":" + st;
    } catch (Exception) { return "unknown"; }
  }
  /// returns null when input and capture can work, else "kind|note"
  public static string BlockedReason() {
    if (!InputDesktopOk()) {
      if (ProcessRunning("LogonUI")) return "locked_session|the workstation is locked (lock screen is up)";
      if (ProcessRunning("consent")) return "secure_desktop|a UAC consent prompt is on the secure desktop";
      return "secure_desktop|the input desktop is not accessible (secure desktop / locked session)";
    }
    string k = SessionKind();
    if (k.EndsWith(":disconnected")) return "locked_session|this session is disconnected (" + k + ")";
    return null;
  }
  public static string Blocked() {
    string b = BlockedReason();
    if (b == null) return "\"blocked\":null";
    int i = b.IndexOf('|');
    return "\"blocked\":{\"kind\":" + NxJ.S(b.Substring(0, i)) + ",\"note\":" + NxJ.S(b.Substring(i + 1)) + "}";
  }
  /// 1 elevated, 0 not, -1 unknown (access denied reading a higher-integrity process is itself a strong hint)
  public static int Elevation(uint pid) {
    IntPtr ph = IntPtr.Zero, tok = IntPtr.Zero;
    try {
      ph = U.OpenProcess(0x1000, false, pid);
      if (ph == IntPtr.Zero) return -1;
      if (!U.OpenProcessToken(ph, 8, out tok)) return -1;
      TOKEN_ELEVATION te; int ret;
      if (!U.GetTokenInformation(tok, 20, out te, 4, out ret)) return -1;
      return te.TokenIsElevated != 0 ? 1 : 0;
    } catch (Exception) { return -1; }
    finally { if (tok != IntPtr.Zero) U.CloseHandle(tok); if (ph != IntPtr.Zero) U.CloseHandle(ph); }
  }
  static void GuardInput() {
    string b = BlockedReason();
    if (b != null) { int i = b.IndexOf('|'); throw new NxError(b.Substring(0, i), b.Substring(i + 1)); }
    IntPtr fg = U.GetForegroundWindow();
    if (fg != IntPtr.Zero) {
      uint pid; U.GetWindowThreadProcessId(fg, out pid);
      if (pid != SelfPid && Elevation(SelfPid) == 0 && Elevation(pid) == 1)
        throw new NxError("uipi", "the front window belongs to an elevated (administrator) program and this agent is not elevated");
    }
  }

  // ---------- capture ----------
  static void Region(bool has, int x1, int y1, int x2, int y2, out int sx, out int sy, out int sw, out int sh) {
    Geometry();
    sx = OriginX; sy = OriginY; sw = Width; sh = Height;
    if (has) { sx = OriginX + x1; sy = OriginY + y1; sw = x2 - x1; sh = y2 - y1; }
    if (sw <= 0 || sh <= 0) throw new NxError("bad_request", "empty capture region");
  }
  // Screen -> bitmap with BitBlt. Not Graphics.CopyFromScreen: .NET Framework validates its CopyPixelOperation argument and rejects SourceCopy | CaptureBlt
  // (CaptureBlt is what includes layered windows), so the raster operation is passed to GDI directly.
  const int SRCCOPY = 0x00CC0020, CAPTUREBLT = 0x40000000;
  static void Grab(Bitmap bmp, int sx, int sy, int sw, int sh) {
    IntPtr screen = U.GetDC(IntPtr.Zero);
    if (screen == IntPtr.Zero) throw new NxError("capture_failed", "screen capture failed: no screen device context (error " + Marshal.GetLastWin32Error() + ")");
    try {
      using (Graphics g = Graphics.FromImage(bmp)) {
        IntPtr dst = g.GetHdc();
        try {
          if (!U.BitBlt(dst, 0, 0, sw, sh, screen, sx, sy, SRCCOPY | CAPTUREBLT)) throw new NxError("capture_failed", "screen capture failed: BitBlt (error " + Marshal.GetLastWin32Error() + ")");
        } finally { g.ReleaseHdc(dst); }
      }
    } finally { U.ReleaseDC(IntPtr.Zero, screen); }
  }
  public static string Capture(int w, int h, bool has, int x1, int y1, int x2, int y2) {
    int sx, sy, sw, sh; Region(has, x1, y1, x2, y2, out sx, out sy, out sw, out sh);
    string b = BlockedReason(); if (b != null) { int i = b.IndexOf('|'); throw new NxError(b.Substring(0, i), b.Substring(i + 1)); }
    if (w <= 0) w = sw; if (h <= 0) h = sh;
    using (Bitmap src = new Bitmap(sw, sh, PixelFormat.Format32bppArgb)) {
      Grab(src, sx, sy, sw, sh);
      Bitmap outb = src;
      try {
        if (w != sw || h != sh) {
          outb = new Bitmap(w, h, PixelFormat.Format32bppArgb);
          using (Graphics g2 = Graphics.FromImage(outb)) {
            g2.InterpolationMode = InterpolationMode.HighQualityBilinear; g2.PixelOffsetMode = PixelOffsetMode.Half;
            g2.DrawImage(src, new Rectangle(0, 0, w, h), 0, 0, sw, sh, GraphicsUnit.Pixel);
          }
        }
        using (MemoryStream ms = new MemoryStream()) {
          outb.Save(ms, ImageFormat.Png);
          return "\"w\":" + w + ",\"h\":" + h + ",\"png\":\"" + Convert.ToBase64String(ms.ToArray()) + "\"";
        }
      } finally { if (!object.ReferenceEquals(outb, src)) outb.Dispose(); }
    }
  }
  /// raw-buffer hash of the screen / a region: BitBlt into a reused bitmap, FNV-1a over 64-bit words. No PNG encode, no resize.
  public static string Hash(bool has, int x1, int y1, int x2, int y2) {
    int sx, sy, sw, sh; Region(has, x1, y1, x2, y2, out sx, out sy, out sw, out sh);
    if (hashBmp == null || hashW != sw || hashH != sh) {
      if (hashBmp != null) hashBmp.Dispose();
      hashBmp = new Bitmap(sw, sh, PixelFormat.Format32bppArgb); hashW = sw; hashH = sh;
    }
    Grab(hashBmp, sx, sy, sw, sh);
    BitmapData bd = hashBmp.LockBits(new Rectangle(0, 0, sw, sh), ImageLockMode.ReadOnly, PixelFormat.Format32bppArgb);
    try {
      int bytes = Math.Abs(bd.Stride) * sh;
      if (scratch == null || scratch.Length < bytes) scratch = new byte[bytes];
      Marshal.Copy(bd.Scan0, scratch, 0, bytes);
      ulong hv = 14695981039346656037UL;
      unchecked {
        int n = bytes & ~7;
        for (int i = 0; i < n; i += 8) { hv ^= BitConverter.ToUInt64(scratch, i); hv *= 1099511628211UL; }
        for (int i = n; i < bytes; i++) { hv ^= scratch[i]; hv *= 1099511628211UL; }
      }
      return "\"hash\":\"" + sw + "x" + sh + ":" + hv.ToString("x16") + "\"";
    } finally { hashBmp.UnlockBits(bd); }
  }

  // ---------- input (SendInput) ----------
  const uint MOUSEEVENTF_MOVE = 0x0001, MOUSEEVENTF_LEFTDOWN = 0x0002, MOUSEEVENTF_LEFTUP = 0x0004, MOUSEEVENTF_RIGHTDOWN = 0x0008, MOUSEEVENTF_RIGHTUP = 0x0010,
    MOUSEEVENTF_MIDDLEDOWN = 0x0020, MOUSEEVENTF_MIDDLEUP = 0x0040, MOUSEEVENTF_WHEEL = 0x0800, MOUSEEVENTF_HWHEEL = 0x1000, MOUSEEVENTF_VIRTUALDESK = 0x4000, MOUSEEVENTF_ABSOLUTE = 0x8000;
  const uint KEYEVENTF_EXTENDEDKEY = 0x0001, KEYEVENTF_KEYUP = 0x0002, KEYEVENTF_UNICODE = 0x0004;
  static void Send(INPUT[] arr) {
    if (arr.Length == 0) return;
    uint n = U.SendInput((uint)arr.Length, arr, Marshal.SizeOf(typeof(INPUT)));
    if (n != (uint)arr.Length) throw new NxError("send_failed", "SendInput delivered " + n + " of " + arr.Length + " events (error " + Marshal.GetLastWin32Error() + ")");
  }
  static INPUT Mouse(uint flags, int dx, int dy, uint data) {
    INPUT i = new INPUT(); i.type = 0; i.u.mi.dx = dx; i.u.mi.dy = dy; i.u.mi.mouseData = data; i.u.mi.dwFlags = flags; return i;
  }
  static INPUT Key(ushort vk, ushort scan, uint flags) {
    INPUT i = new INPUT(); i.type = 1; i.u.ki.wVk = vk; i.u.ki.wScan = scan; i.u.ki.dwFlags = flags; return i;
  }
  /// tool units -> an absolute move; verified with GetCursorPos and corrected with SetCursorPos when the normalised map was off by more than a pixel
  static void MoveTo(int x, int y) {
    Geometry();
    int px = x + OriginX, py = y + OriginY;
    int w = Math.Max(2, Width), h = Math.Max(2, Height);
    int nx = (int)Math.Round(Math.Max(0, Math.Min(w - 1, x)) * 65535.0 / (w - 1));
    int ny = (int)Math.Round(Math.Max(0, Math.Min(h - 1, y)) * 65535.0 / (h - 1));
    uint flags = MOUSEEVENTF_MOVE | MOUSEEVENTF_ABSOLUTE | (VirtualMode ? MOUSEEVENTF_VIRTUALDESK : 0);
    Send(new INPUT[] { Mouse(flags, nx, ny, 0) });
    POINT p; U.GetCursorPos(out p);
    if (Math.Abs(p.X - px) > 1 || Math.Abs(p.Y - py) > 1) { U.SetCursorPos(px, py); }
  }
  public static string Move(int x, int y) { GuardInput(); MoveTo(x, y); return Cursor(); }
  static uint DownFlag(string b) { return b == "right" ? MOUSEEVENTF_RIGHTDOWN : b == "middle" ? MOUSEEVENTF_MIDDLEDOWN : MOUSEEVENTF_LEFTDOWN; }
  static uint UpFlag(string b) { return b == "right" ? MOUSEEVENTF_RIGHTUP : b == "middle" ? MOUSEEVENTF_MIDDLEUP : MOUSEEVENTF_LEFTUP; }
  public static string Click(int x, int y, string button, int count) {
    GuardInput(); MoveTo(x, y); Thread.Sleep(12);
    for (int i = 0; i < count; i++) {
      Send(new INPUT[] { Mouse(DownFlag(button), 0, 0, 0), Mouse(UpFlag(button), 0, 0, 0) });
      if (i + 1 < count) Thread.Sleep(40);
    }
    return Cursor();
  }
  public static string Drag(int x1, int y1, int x2, int y2) {
    GuardInput(); MoveTo(x1, y1); Thread.Sleep(30);
    Send(new INPUT[] { Mouse(MOUSEEVENTF_LEFTDOWN, 0, 0, 0) }); Thread.Sleep(60);
    for (int s = 1; s <= 10; s++) { MoveTo(x1 + (x2 - x1) * s / 10, y1 + (y2 - y1) * s / 10); Thread.Sleep(8); }
    Thread.Sleep(40); Send(new INPUT[] { Mouse(MOUSEEVENTF_LEFTUP, 0, 0, 0) });
    return Cursor();
  }
  public static string Scroll(int x, int y, int vertical, int horizontal) {
    GuardInput(); MoveTo(x, y); Thread.Sleep(12);
    if (vertical != 0) Send(new INPUT[] { Mouse(MOUSEEVENTF_WHEEL, 0, 0, unchecked((uint)vertical)) });
    if (horizontal != 0) Send(new INPUT[] { Mouse(MOUSEEVENTF_HWHEEL, 0, 0, unchecked((uint)horizontal)) });
    return Cursor();
  }
  static void KeyTap(ushort vk, bool ext) {
    ushort scan = (ushort)U.MapVirtualKey(vk, 0);
    uint f = ext ? KEYEVENTF_EXTENDEDKEY : 0;
    Send(new INPUT[] { Key(vk, scan, f), Key(vk, scan, f | KEYEVENTF_KEYUP) });
  }
  /// mods held while one key is tapped. vk == 0 && ch != "" : resolve the character through VkKeyScan for the ACTIVE layout, else send it as a Unicode character
  public static string KeyCombo(int[] mods, bool[] modsExt, int vk, bool ext, string ch) {
    if (mods == null) mods = new int[0];
    GuardInput();
    int key = vk; List<int> extraMods = new List<int>();
    if (key == 0 && !string.IsNullOrEmpty(ch)) {
      short r = U.VkKeyScan(ch[0]);
      if (r == -1) { if (mods.Length == 0) { TypeText(ch, 0); return "\"how\":\"unicode\""; } throw new NxError("bad_request", "no key makes the character " + ch + " on this keyboard layout"); }
      key = r & 0xFF; int st = (r >> 8) & 0xFF;
      if ((st & 1) != 0 && Array.IndexOf(mods, 0x10) < 0) extraMods.Add(0x10);
      if ((st & 2) != 0 && Array.IndexOf(mods, 0x11) < 0) extraMods.Add(0x11);
      if ((st & 4) != 0 && Array.IndexOf(mods, 0x12) < 0) extraMods.Add(0x12);
    }
    List<INPUT> down = new List<INPUT>(); List<INPUT> up = new List<INPUT>();
    for (int i = 0; i < mods.Length; i++) {
      bool mx = modsExt != null && i < modsExt.Length && modsExt[i];
      ushort s = (ushort)U.MapVirtualKey((uint)mods[i], 0);
      down.Add(Key((ushort)mods[i], s, mx ? KEYEVENTF_EXTENDEDKEY : 0));
      up.Insert(0, Key((ushort)mods[i], s, (mx ? KEYEVENTF_EXTENDEDKEY : 0) | KEYEVENTF_KEYUP));
    }
    foreach (int m in extraMods) { ushort s = (ushort)U.MapVirtualKey((uint)m, 0); down.Add(Key((ushort)m, s, 0)); up.Insert(0, Key((ushort)m, s, KEYEVENTF_KEYUP)); }
    ushort ks = (ushort)U.MapVirtualKey((uint)key, 0); uint kf = ext ? KEYEVENTF_EXTENDEDKEY : 0;
    down.Add(Key((ushort)key, ks, kf)); down.Add(Key((ushort)key, ks, kf | KEYEVENTF_KEYUP));
    List<INPUT> all = new List<INPUT>(down); all.AddRange(up);
    Send(all.ToArray());
    return "\"how\":\"vk\"";
  }
  /// Unicode typing: KEYEVENTF_UNICODE packets per UTF-16 unit (layout independent). charDelay 0 = batches of 64 units per SendInput call.
  public static string TypeText(string text, int charDelay) {
    GuardInput();
    List<INPUT> batch = new List<INPUT>();
    foreach (char c in text) {
      batch.Add(Key(0, (ushort)c, KEYEVENTF_UNICODE)); batch.Add(Key(0, (ushort)c, KEYEVENTF_UNICODE | KEYEVENTF_KEYUP));
      if (charDelay > 0) { Send(batch.ToArray()); batch.Clear(); Thread.Sleep(charDelay); }
      else if (batch.Count >= 128) { Send(batch.ToArray()); batch.Clear(); }
    }
    Send(batch.ToArray());
    return "\"typed\":" + text.Length;
  }
  /// clipboard paste: save the TEXT clipboard, set the text, send the paste key, wait, restore. A non-text clipboard cannot be restored (reported).
  public static string Paste(string text, int[] mods, bool[] modsExt, int vk, bool ext) {
    GuardInput();
    string saved = null; bool hadNonText = false;
    for (int a = 0; a < 5; a++) { try { if (Clipboard.ContainsText()) saved = Clipboard.GetText(); else hadNonText = Clipboard.GetDataObject() != null && Clipboard.GetDataObject().GetFormats().Length > 0; break; } catch (Exception) { Thread.Sleep(30); } }
    for (int a = 0; a < 5; a++) { try { Clipboard.SetText(text); break; } catch (Exception) { if (a == 4) throw new NxError("clipboard", "the clipboard is busy (another program holds it)"); Thread.Sleep(30); } }
    Thread.Sleep(60);
    KeyCombo(mods, modsExt, vk, ext, null);
    Thread.Sleep(250);
    for (int a = 0; a < 5; a++) { try { if (saved != null) Clipboard.SetText(saved); else Clipboard.Clear(); break; } catch (Exception) { Thread.Sleep(30); } }
    return "\"pasted\":" + text.Length + ",\"restored\":" + NxJ.B(saved != null) + ",\"non_text_clipboard_lost\":" + NxJ.B(hadNonText);
  }

  // ---------- windows / foreground / focus ----------
  public static IntPtr Foreground() { return U.GetForegroundWindow(); }
  static string TitleOf(IntPtr h) { StringBuilder sb = new StringBuilder(512); U.GetWindowText(h, sb, 512); return sb.ToString(); }
  static string ClassOf(IntPtr h) { StringBuilder sb = new StringBuilder(256); U.GetClassName(h, sb, 256); return sb.ToString(); }
  /// the text of a Win32 edit / rich edit control, asked from the control itself (WM_GETTEXT, gives up on a hung program); "" for any other window class
  public static string EditText(IntPtr h, int cap) {
    if (ClassOf(h).IndexOf("edit", StringComparison.OrdinalIgnoreCase) < 0) return "";
    StringBuilder sb = new StringBuilder(cap + 1); IntPtr result;
    if (U.SendMessageTimeout(h, 0x000D, new IntPtr(cap + 1), sb, 2, 500, out result) == IntPtr.Zero) return "";
    return sb.ToString();
  }
  static Dictionary<uint, string> procNames = new Dictionary<uint, string>();
  // names are cached for two seconds only: Windows reuses process ids, and this process lives for hours
  static int procNamesAt = 0;
  static string ProcOf(uint pid) {
    string n;
    if (unchecked(Environment.TickCount - procNamesAt) > 2000) { procNames.Clear(); procNamesAt = Environment.TickCount; }
    if (procNames.TryGetValue(pid, out n)) return n;
    n = "?"; try { n = Process.GetProcessById((int)pid).ProcessName; } catch (Exception) { }
    procNames[pid] = n; return n;
  }
  static WinRow Describe(IntPtr h) {
    WinRow r = new WinRow(); r.H = h; r.Title = TitleOf(h); r.Cls = ClassOf(h);
    uint pid; U.GetWindowThreadProcessId(h, out pid); r.Pid = pid; r.Proc = ProcOf(pid); r.Min = U.IsIconic(h);
    RECT rc; int hr = U.DwmGetWindowAttribute(h, 9, out rc, Marshal.SizeOf(typeof(RECT)));
    if (hr != 0) U.GetWindowRect(h, out rc);
    r.X = rc.Left - OriginX; r.Y = rc.Top - OriginY; r.W = rc.Right - rc.Left; r.Hh = rc.Bottom - rc.Top;
    return r;
  }
  public static List<WinRow> EnumTop() {
    Geometry();
    List<WinRow> list = new List<WinRow>();
    U.EnumWindows(delegate (IntPtr h, IntPtr l) {
      if (!U.IsWindowVisible(h)) return true;
      int cloaked = 0; try { U.DwmGetWindowAttribute(h, 14, out cloaked, 4); } catch (Exception) { }
      if (cloaked != 0) return true;
      if (TitleOf(h).Length == 0) return true;
      list.Add(Describe(h));
      return true;
    }, IntPtr.Zero);
    return list;
  }
  static string RowJson(WinRow r) {
    return "{\"id\":" + NxJ.S("0x" + r.H.ToInt64().ToString("x")) + ",\"title\":" + NxJ.S(r.Title) + ",\"cls\":" + NxJ.S(r.Cls) + ",\"proc\":" + NxJ.S(r.Proc) + ",\"pid\":" + r.Pid +
      ",\"x\":" + r.X + ",\"y\":" + r.Y + ",\"w\":" + r.W + ",\"h\":" + r.Hh + ",\"min\":" + NxJ.B(r.Min) + "}";
  }
  public static string Windows() {
    List<string> rows = new List<string>();
    foreach (WinRow r in EnumTop()) rows.Add(RowJson(r));
    return "\"windows\":[" + string.Join(",", rows.ToArray()) + "]";
  }
  static string FgJson() {
    IntPtr fg = U.GetForegroundWindow();
    if (fg == IntPtr.Zero) return "null";
    WinRow r = Describe(fg);
    return RowJson(r).TrimEnd('}') + ",\"elevated\":" + Elevation(r.Pid) + "}";
  }
  public static string Front() { return "\"fg\":" + FgJson(); }
  public static string State() {
    return "\"fg\":" + FgJson() + "," + Windows() + "," + Cursor() + "," + Blocked();
  }
  static IntPtr Resolve(string target, string title) {
    string want = !string.IsNullOrEmpty(title) ? title : target;
    if (string.IsNullOrEmpty(want)) return IntPtr.Zero;
    long v;
    if (want.StartsWith("0x") && long.TryParse(want.Substring(2), System.Globalization.NumberStyles.HexNumber, null, out v)) return new IntPtr(v);
    if (long.TryParse(want, out v) && v > 0xFFFF) return new IntPtr(v);
    foreach (WinRow r in EnumTop()) {
      if (r.Title.IndexOf(want, StringComparison.OrdinalIgnoreCase) >= 0) return r.H;
      if (string.IsNullOrEmpty(title) && string.Compare(r.Proc, target, StringComparison.OrdinalIgnoreCase) == 0) return r.H;
    }
    return IntPtr.Zero;
  }
  static bool ForceForeground(IntPtr h) {
    if (U.GetForegroundWindow() == h) return true;
    uint dummy; uint fgThread = U.GetWindowThreadProcessId(U.GetForegroundWindow(), out dummy); uint me = U.GetCurrentThreadId();
    bool attached = false;
    if (fgThread != 0 && fgThread != me) attached = U.AttachThreadInput(me, fgThread, true);
    try { U.BringWindowToTop(h); U.SetForegroundWindow(h); }
    finally { if (attached) U.AttachThreadInput(me, fgThread, false); }
    for (int i = 0; i < 6; i++) { if (U.GetForegroundWindow() == h) return true; Thread.Sleep(40); }
    U.keybd_event(0x12, 0, 0, UIntPtr.Zero); U.keybd_event(0x12, 0, 2, UIntPtr.Zero);
    U.SetForegroundWindow(h);
    for (int i = 0; i < 6; i++) { if (U.GetForegroundWindow() == h) return true; Thread.Sleep(40); }
    return false;
  }
  public static string Focus(string target, string title) {
    IntPtr h = Resolve(target, title);
    if (h == IntPtr.Zero) throw new NxError("not_found", "no visible window matches \"" + (string.IsNullOrEmpty(title) ? target : title) + "\"");
    if (U.IsIconic(h)) U.ShowWindow(h, 9);   // only a minimised window is restored; otherwise its show state is left alone
    bool ok = ForceForeground(h);
    // a window that was asked to the front is never left hidden: typing would go into a window the person cannot see
    bool reshown = false;
    if (!U.IsWindowVisible(h)) { U.ShowWindow(h, 5); reshown = true; }
    string t = TitleOf(h);
    if (!U.IsWindowVisible(h)) throw new NxError("hidden_window", "\"" + t + "\" is hidden and could not be shown");
    if (!ok) throw new NxError("foreground_refused", "Windows did not bring \"" + t + "\" to the front");
    return "\"foreground\":true,\"title\":" + NxJ.S(t) + ",\"reshown\":" + NxJ.B(reshown);
  }
  /// WM_CLOSE: asks the window to close (a program may show a save prompt; nothing is answered)
  public static string Close(string target) {
    IntPtr h = Resolve(target, "");
    if (h == IntPtr.Zero) throw new NxError("not_found", "no window " + target);
    U.PostMessage(h, 0x0010, IntPtr.Zero, IntPtr.Zero);
    return "\"closed\":true";
  }
  // ---------- diagnostics: flags, geometry and ids of windows, never a title or any content ----------
  public static int LaunchedPid = 0;
  static string Hex(IntPtr h) { return NxJ.S("0x" + h.ToInt64().ToString("x")); }
  static string Facts(IntPtr h) {
    if (h == IntPtr.Zero) return "null";
    uint pid; U.GetWindowThreadProcessId(h, out pid);
    int cloaked; if (U.DwmGetWindowAttribute(h, 14, out cloaked, 4) != 0) cloaked = -1;
    RECT rc; U.GetWindowRect(h, out rc);
    return "{\"id\":" + Hex(h) + ",\"is_window\":" + NxJ.B(U.IsWindow(h)) + ",\"visible\":" + NxJ.B(U.IsWindowVisible(h)) + ",\"cloaked\":" + cloaked + ",\"iconic\":" + NxJ.B(U.IsIconic(h)) + ",\"hung\":" + NxJ.B(U.IsHungAppWindow(h)) +
      ",\"rect\":[" + rc.Left + "," + rc.Top + "," + rc.Right + "," + rc.Bottom + "],\"root\":" + Hex(U.GetAncestor(h, 2)) + ",\"parent\":" + Hex(U.GetAncestor(h, 1)) + ",\"owner\":" + Hex(U.GetWindow(h, 4)) +
      ",\"cls\":" + NxJ.S(ClassOf(h)) + ",\"title_len\":" + U.GetWindowTextLength(h) + ",\"style\":" + NxJ.S(U.GetWindowLong(h, -16).ToString("x8")) + ",\"exstyle\":" + NxJ.S(U.GetWindowLong(h, -20).ToString("x8")) +
      ",\"pid\":" + pid + ",\"proc\":" + NxJ.S(ProcOf(pid)) + "}";
  }
  /// one window by id, the foreground window, the processes named `app` and ALL their top-level windows (hidden and untitled ones too), plus any "not responding" stand-in window
  public static string Inspect(string target, string app) {
    IntPtr h = IntPtr.Zero; long v;
    if (!string.IsNullOrEmpty(target) && target.StartsWith("0x") && long.TryParse(target.Substring(2), System.Globalization.NumberStyles.HexNumber, null, out v)) h = new IntPtr(v);
    List<uint> pids = new List<uint>(); List<string> procs = new List<string>();
    if (h != IntPtr.Zero) { uint own; U.GetWindowThreadProcessId(h, out own); if (own != 0) pids.Add(own); }
    if (!string.IsNullOrEmpty(app)) foreach (Process p in Process.GetProcessesByName(app)) {
      if (!pids.Contains((uint)p.Id)) pids.Add((uint)p.Id);
      long age = -1; try { age = (long)(DateTime.Now - p.StartTime).TotalMilliseconds; } catch (Exception) { }
      IntPtr main = IntPtr.Zero; try { main = p.MainWindowHandle; } catch (Exception) { }
      procs.Add("{\"pid\":" + p.Id + ",\"age_ms\":" + age + ",\"main\":" + Hex(main) + "}");
    }
    List<string> wins = new List<string>();
    U.EnumWindows(delegate (IntPtr w, IntPtr l) {
      uint pid; U.GetWindowThreadProcessId(w, out pid);
      if (wins.Count < 40 && (pids.Contains(pid) || ClassOf(w) == "Ghost")) wins.Add(Facts(w));
      return true;
    }, IntPtr.Zero);
    return "\"launched_pid\":" + LaunchedPid + ",\"target\":" + Facts(h) + ",\"fg\":" + Facts(U.GetForegroundWindow()) + ",\"procs\":[" + string.Join(",", procs.ToArray()) + "],\"wins\":[" + string.Join(",", wins.ToArray()) + "]";
  }
  public static string Launch(string app) {
    ProcessStartInfo psi = new ProcessStartInfo(app); psi.UseShellExecute = true;
    Process p = Process.Start(psi);
    // wait (at most 5 s) until the program is ready for input, so that the next keys reach it; a console program or a hand-off to a running one has nothing to wait for
    LaunchedPid = p == null ? 0 : p.Id;
    if (p != null) { try { p.WaitForInputIdle(5000); } catch (Exception) { } }
    return "\"pid\":" + (p == null ? 0 : p.Id);
  }
  public static string Doctor(string psVersion, string shell, bool uia) {
    Geometry();
    uint fgpid = 0; IntPtr fg = U.GetForegroundWindow(); if (fg != IntPtr.Zero) U.GetWindowThreadProcessId(fg, out fgpid);
    int fe = fgpid == 0 ? -1 : Elevation(fgpid);
    return "\"shell\":" + NxJ.S(shell) + ",\"powershell\":" + NxJ.S(psVersion) + ",\"clr\":" + NxJ.S(Environment.Version.ToString()) + ",\"uia\":" + NxJ.B(uia) + ",\"dpi\":" + NxJ.S(Dpi) +
      ",\"screen\":" + NxJ.S(Width + "x" + Height + (VirtualMode ? " (virtual desktop)" : " (primary monitor)")) + ",\"monitors\":" + U.GetSystemMetrics(80) +
      ",\"elevated_self\":" + NxJ.B(Elevation(SelfPid) == 1) + ",\"elevated_foreground\":" + (fe < 0 ? "null" : NxJ.B(fe == 1)) + ",\"session\":" + NxJ.S(SessionKind()) + "," + Blocked();
  }
}
'@

$uia = @'
public static class NxUia {
  static System.Windows.Automation.TreeWalker Walker() { return System.Windows.Automation.TreeWalker.ControlViewWalker; }
  static System.Windows.Automation.AutomationElement WindowEl(string title, string app) {
    if (string.IsNullOrEmpty(title) && string.IsNullOrEmpty(app)) {
      IntPtr fg = NxWin.Foreground();
      if (fg == IntPtr.Zero) throw new NxError("not_found", "no foreground window (pass window: a part of its title)");
      return System.Windows.Automation.AutomationElement.FromHandle(fg);
    }
    foreach (NxWin.WinRow r in NxWin.EnumTop()) {
      if (!string.IsNullOrEmpty(title) && r.Title.IndexOf(title, StringComparison.OrdinalIgnoreCase) < 0) continue;
      if (!string.IsNullOrEmpty(app) && string.Compare(r.Proc, app, StringComparison.OrdinalIgnoreCase) != 0) continue;
      return System.Windows.Automation.AutomationElement.FromHandle(r.H);
    }
    throw new NxError("not_found", "no top-level window" + (string.IsNullOrEmpty(title) ? "" : " whose title contains \"" + title + "\"") + (string.IsNullOrEmpty(app) ? "" : " of process " + app));
  }
  static int Num(double d) { if (double.IsInfinity(d) || double.IsNaN(d)) return 0; return (int)Math.Round(d); }
  // a multi-line text control has no Value pattern (Windows gives it the Text pattern): without this its content reads as empty
  static string TextOf(System.Windows.Automation.AutomationElement e, int hwnd, int cap) {
    try {
      object pat;
      if (e.TryGetCurrentPattern(System.Windows.Automation.TextPattern.Pattern, out pat)) {
        string t = ((System.Windows.Automation.TextPattern)pat).DocumentRange.GetText(cap);
        if (!string.IsNullOrEmpty(t)) return t;
      }
    } catch (Exception) { }
    try { return hwnd == 0 ? "" : NxWin.EditText(new IntPtr(hwnd), cap); } catch (Exception) { return ""; }
  }
  static string Row(System.Windows.Automation.AutomationElement e, int[] path, bool wantValue, int cap) {
    System.Windows.Automation.AutomationElement.AutomationElementInformation c = e.Current;
    System.Windows.Rect r = c.BoundingRectangle;
    string role = c.ControlType.ProgrammaticName; if (role.StartsWith("ControlType.")) role = role.Substring(12);
    string val = "";
    if (wantValue && !c.IsPassword) {
      object pat;
      if (e.TryGetCurrentPattern(System.Windows.Automation.ValuePattern.Pattern, out pat)) {
        try { val = ((System.Windows.Automation.ValuePattern)pat).Current.Value; } catch (Exception) { }
      }
      if (string.IsNullOrEmpty(val) && (role == "Document" || role == "Edit")) val = TextOf(e, c.NativeWindowHandle, cap);
      if (val != null && val.Length > cap) val = val.Substring(0, cap);
    }
    StringBuilder p = new StringBuilder("[");
    for (int i = 0; i < path.Length; i++) { if (i > 0) p.Append(','); p.Append(path[i]); }
    p.Append(']');
    return "{\"p\":" + p + ",\"r\":" + NxJ.S(role) + ",\"t\":" + NxJ.S(c.Name) + ",\"aid\":" + NxJ.S(c.AutomationId) + ",\"cls\":" + NxJ.S(c.ClassName) + ",\"v\":" + NxJ.S(val) +
      ",\"x\":" + (Num(r.X) - NxWin.OriginX) + ",\"y\":" + (Num(r.Y) - NxWin.OriginY) + ",\"w\":" + Num(r.Width) + ",\"h\":" + Num(r.Height) +
      ",\"e\":" + NxJ.B(c.IsEnabled) + ",\"f\":" + NxJ.B(c.HasKeyboardFocus) + ",\"off\":" + NxJ.B(c.IsOffscreen) + "}";
  }
  public static string Scan(string title, string app, int max, int depth, int budgetMs) {
    System.Windows.Automation.AutomationElement win = WindowEl(title, app);
    List<string> rows = new List<string>(); bool trunc = false, timedOut = false;
    Stopwatch sw = Stopwatch.StartNew();
    Walk(win, new int[0], 1, rows, max, depth, budgetMs, sw, ref trunc, ref timedOut);
    string wn = win.Current.Name;
    return "\"window\":" + NxJ.S(wn) + ",\"app\":" + NxJ.S(AppOf(win)) + ",\"els\":[" + string.Join(",", rows.ToArray()) + "],\"truncated\":" + NxJ.B(trunc) + ",\"timed_out\":" + NxJ.B(timedOut) + ",\"ms\":" + sw.ElapsedMilliseconds;
  }
  static string AppOf(System.Windows.Automation.AutomationElement e) { try { return Process.GetProcessById(e.Current.ProcessId).ProcessName; } catch (Exception) { return ""; } }
  static void Walk(System.Windows.Automation.AutomationElement parent, int[] path, int d, List<string> rows, int max, int depth, int budgetMs, Stopwatch sw, ref bool trunc, ref bool timedOut) {
    System.Windows.Automation.AutomationElement child = Walker().GetFirstChild(parent); int i = 0;
    while (child != null) {
      if (rows.Count >= max) { trunc = true; return; }
      if (sw.ElapsedMilliseconds > budgetMs) { trunc = true; timedOut = true; return; }
      int[] p = new int[path.Length + 1]; Array.Copy(path, p, path.Length); p[path.Length] = i;
      string row = null;
      try { row = Row(child, p, true, 160); } catch (Exception) { }
      if (row != null) {
        rows.Add(row);
        if (d < depth) { try { Walk(child, p, d + 1, rows, max, depth, budgetMs, sw, ref trunc, ref timedOut); } catch (Exception) { } if (timedOut) return; }
      }
      try { child = Walker().GetNextSibling(child); } catch (Exception) { child = null; }
      i++;
    }
  }
  static System.Windows.Automation.AutomationElement Resolve(System.Windows.Automation.AutomationElement win, int[] path) {
    System.Windows.Automation.AutomationElement e = win;
    foreach (int idx in path) {
      System.Windows.Automation.AutomationElement c = Walker().GetFirstChild(e);
      for (int k = 0; k < idx; k++) { if (c == null) break; c = Walker().GetNextSibling(c); }
      if (c == null) throw new NxError("stale_ref", "the element path is no longer valid (the window changed): scan again");
      e = c;
    }
    return e;
  }
  public static string Act(string title, string app, int[] path, string act, string value) {
    if (path == null) path = new int[0];
    System.Windows.Automation.AutomationElement win = WindowEl(title, app);
    System.Windows.Automation.AutomationElement e = Resolve(win, path);
    string how = "";
    if (act == "press") {
      object pat;
      if (e.TryGetCurrentPattern(System.Windows.Automation.InvokePattern.Pattern, out pat)) { ((System.Windows.Automation.InvokePattern)pat).Invoke(); how = "Invoke"; }
      else if (e.TryGetCurrentPattern(System.Windows.Automation.TogglePattern.Pattern, out pat)) { ((System.Windows.Automation.TogglePattern)pat).Toggle(); how = "Toggle"; }
      else if (e.TryGetCurrentPattern(System.Windows.Automation.SelectionItemPattern.Pattern, out pat)) { ((System.Windows.Automation.SelectionItemPattern)pat).Select(); how = "SelectionItem"; }
      else if (e.TryGetCurrentPattern(System.Windows.Automation.ExpandCollapsePattern.Pattern, out pat)) {
        System.Windows.Automation.ExpandCollapsePattern x = (System.Windows.Automation.ExpandCollapsePattern)pat;
        if (x.Current.ExpandCollapseState == System.Windows.Automation.ExpandCollapseState.Collapsed) x.Expand(); else x.Collapse();
        how = "ExpandCollapse";
      }
      else throw new NxError("no_pattern", "the element supports no Invoke / Toggle / SelectionItem / ExpandCollapse pattern");
    } else if (act == "set") {
      object pat;
      if (!e.TryGetCurrentPattern(System.Windows.Automation.ValuePattern.Pattern, out pat)) throw new NxError("no_pattern", "the element has no Value pattern (not an editable text / value control)");
      System.Windows.Automation.ValuePattern vp = (System.Windows.Automation.ValuePattern)pat;
      if (vp.Current.IsReadOnly) throw new NxError("read_only", "the value is read-only through UI Automation");
      try { e.SetFocus(); } catch (Exception) { }
      vp.SetValue(value ?? "");
      how = "Value";
    }
    int kids = 0; try { System.Windows.Automation.AutomationElement c = Walker().GetFirstChild(e); while (c != null) { kids++; c = Walker().GetNextSibling(c); } } catch (Exception) { }
    return "\"how\":" + NxJ.S(how) + ",\"el\":" + Row(e, path, true, 4000).TrimEnd('}') + ",\"n\":" + kids + "}";
  }
  public static string At(int x, int y) {
    System.Windows.Automation.AutomationElement e = System.Windows.Automation.AutomationElement.FromPoint(new System.Windows.Point(x + NxWin.OriginX, y + NxWin.OriginY));
    if (e == null) return "\"el\":null";
    return "\"el\":" + Row(e, new int[0], true, 160);
  }
}
'@

$refs = @([System.Drawing.Bitmap].Assembly.Location, [System.Windows.Forms.Clipboard].Assembly.Location)
$src = $core
if ($uiaOk) {
  $refs += [System.Windows.Automation.AutomationElement].Assembly.Location
  $refs += [System.Windows.Automation.ControlType].Assembly.Location
  $refs += [System.Windows.Rect].Assembly.Location
  $src = $core + "`r`n" + $uia
}
Add-Type -TypeDefinition $src -ReferencedAssemblies $refs -Language CSharp

$shellKind = 'Windows PowerShell'; if ($PSVersionTable.PSEdition -eq 'Core') { $shellKind = 'pwsh' }
$psVer = $PSVersionTable.PSVersion.ToString()
$init = [NxWin]::Init(($Screen -eq 'virtual'), $dpiMode)

# Diagnostics for an UNEXPECTED error (no code of our own): the exception type, the method on top of its stack (and the topmost method of this helper when
# that is a different one) and the line of this script. Type and method names only, never a value or a path.
function Diag($x, $line) {
  try {
    $top = ''; $ours = ''
    foreach ($f in (([string]$x.StackTrace) -split "`n")) {
      if ($f -match '^\s*\S+\s+([^\s\(]+)\(') { $n = $matches[1]; if (-not $top) { $top = $n }; if (-not $ours -and $n -match '^Nx') { $ours = $n } }
    }
    $d = $x.GetType().FullName
    if ($top) { $d += ' at ' + $top }
    if ($ours -and $ours -ne $top) { $d += ' < ' + $ours }
    if ($line) { $d += '; helper line ' + $line }
    return ' [diag: ' + $d + ']'
  } catch { return '' }
}
function ErrBody($e, $line) {
  $x = $e; while ($x.InnerException -ne $null) { $x = $x.InnerException }
  $m = [string]$x.Message; $code = 'exception'
  $i = $m.IndexOf('|')
  if ($i -gt 0 -and $i -lt 24) { $code = $m.Substring(0, $i); $m = $m.Substring($i + 1) }
  if ($code -eq 'exception') { $m += (Diag $x $line) }
  return ('"ok":false,"error":' + [NxJ]::S($m) + ',"code":' + [NxJ]::S($code))
}
function I($v) { if ($v -eq $null) { return 0 } return [int]$v }
# The leading comma matters: without it PowerShell unrolls the array a function returns, so an EMPTY array arrives at the C# method as null (a key with no modifier).
function Ints($v) { if ($null -eq $v) { return ,([int[]]@()) } return ,([int[]]@($v)) }
function Bools($v) { if ($null -eq $v) { return ,([bool[]]@()) } return ,([bool[]]@($v)) }
function S($v) { if ($v -eq $null) { return '' } return [string]$v }

function Dispatch($r) {
  $op = [string]$r.op
  switch ($op) {
    'ping'    { return ('"version":' + [NxJ]::S($VERSION) + ',"protocol":1,"shell":' + [NxJ]::S($shellKind) + ',"powershell":' + [NxJ]::S($psVer) + ',"uia":' + [NxJ]::B($uiaOk) + ',"dpi":' + [NxJ]::S($dpiMode) + ',"compile_ms":' + [int](($script:compiledAt - $t0).TotalMilliseconds)) }
    'init'    { return [NxWin]::Init(((S $r.screen) -eq 'virtual'), $dpiMode) }
    'size'    { return [NxWin]::Size() }
    'capture' { $has = ($null -ne $r.region); $g = @(0, 0, 0, 0); if ($has) { $g = [int[]]@($r.region) }; return [NxWin]::Capture((I $r.w), (I $r.h), $has, $g[0], $g[1], $g[2], $g[3]) }
    'hash'    { $has = ($null -ne $r.region); $g = @(0, 0, 0, 0); if ($has) { $g = [int[]]@($r.region) }; return [NxWin]::Hash($has, $g[0], $g[1], $g[2], $g[3]) }
    'cursor'  { return [NxWin]::Cursor() }
    'move'    { return [NxWin]::Move((I $r.x), (I $r.y)) }
    'click'   { $b = S $r.button; if (-not $b) { $b = 'left' }; $c = I $r.count; if ($c -lt 1) { $c = 1 }; return [NxWin]::Click((I $r.x), (I $r.y), $b, $c) }
    'drag'    { return [NxWin]::Drag((I $r.x1), (I $r.y1), (I $r.x2), (I $r.y2)) }
    'scroll'  { return [NxWin]::Scroll((I $r.x), (I $r.y), (I $r.vertical), (I $r.horizontal)) }
    'type'    { return [NxWin]::TypeText((S $r.text), (I $r.delay)) }
    'key'     { return [NxWin]::KeyCombo((Ints $r.mods), (Bools $r.modsExt), (I $r.vk), [bool]$r.ext, (S $r.ch)) }
    'paste'   { return [NxWin]::Paste((S $r.text), (Ints $r.mods), (Bools $r.modsExt), (I $r.vk), [bool]$r.ext) }
    'windows' { return [NxWin]::Windows() }
    'state'   { return [NxWin]::State() }
    'front'   { return [NxWin]::Front() }
    'focus'   { return [NxWin]::Focus((S $r.target), (S $r.title)) }
    'launch'  { return [NxWin]::Launch((S $r.app)) }
    'close'   { return [NxWin]::Close((S $r.target)) }
    'blocked' { return [NxWin]::Blocked() }
    'inspect' { return [NxWin]::Inspect((S $r.target), (S $r.app)) }
    'doctor'  { $d = [NxWin]::Doctor($psVer, $shellKind, $uiaOk); if (-not $uiaOk) { $d += ',"uia_error":' + [NxJ]::S($uiaErr) }; return $d }
    'ui_scan' { if (-not $uiaOk) { throw ('uia_unavailable|UI Automation is not available in this PowerShell: ' + $uiaErr) }
                $mx = I $r.max; if ($mx -lt 1) { $mx = 250 }; $dp = I $r.depth; if ($dp -lt 1) { $dp = 12 }; $bg = I $r.budget_ms; if ($bg -lt 100) { $bg = 6000 }
                return [NxUia]::Scan((S $r.window), (S $r.app), $mx, $dp, $bg) }
    'ui_act'  { if (-not $uiaOk) { throw ('uia_unavailable|UI Automation is not available in this PowerShell: ' + $uiaErr) }
                return [NxUia]::Act((S $r.window), (S $r.app), (Ints $r.path), (S $r.act), (S $r.value)) }
    'ui_at'   { if (-not $uiaOk) { throw ('uia_unavailable|UI Automation is not available in this PowerShell: ' + $uiaErr) }
                return [NxUia]::At((I $r.x), (I $r.y)) }
    default   { throw ('bad_request|unknown op ' + $op) }
  }
}

$script:compiledAt = Get-Date
[Console]::Out.WriteLine('{"ready":true,"version":' + [NxJ]::S($VERSION) + ',"protocol":1,"shell":' + [NxJ]::S($shellKind) + ',"powershell":' + [NxJ]::S($psVer) + ',"uia":' + [NxJ]::B($uiaOk) + ',"dpi":' + [NxJ]::S($dpiMode) + ',' + $init + ',"compile_ms":' + [int](($script:compiledAt - $t0).TotalMilliseconds) + '}')
[Console]::Out.Flush()

while ($true) {
  $line = [Console]::In.ReadLine()
  if ($line -eq $null) { break }
  if ($line.Trim().Length -eq 0) { continue }
  $id = 0; $out = ''
  try {
    $req = $line | ConvertFrom-Json
    $id = [int]$req.id
    if ([string]$req.op -eq 'exit') { [Console]::Out.WriteLine('{"id":' + $id + ',"ok":true}'); [Console]::Out.Flush(); break }
    $body = Dispatch $req
    $out = '{"id":' + $id + ',"ok":true' + $(if ($body) { ',' + $body } else { '' }) + '}'
  } catch {
    $out = '{"id":' + $id + ',' + (ErrBody $_.Exception $_.InvocationInfo.ScriptLineNumber) + '}'
  }
  [Console]::Out.WriteLine($out)
  [Console]::Out.Flush()
}
