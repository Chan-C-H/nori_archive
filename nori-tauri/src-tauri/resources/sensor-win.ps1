# Nori's eyes on Windows: a small PowerShell script started by Nori.
# It prints one JSON line about every 0.3 s with the visible app windows (front to back),
# every ~3 s the positions of the desktop icons, and {"c":1} whenever the left mouse button is pressed.
# All rectangles are in physical screen pixels; Nori converts them to its own coordinates.
param([int]$SelfPid = -1, [int]$WantIcons = 1)
$ErrorActionPreference = 'SilentlyContinue'

Add-Type -TypeDefinition @"
using System;
using System.Text;
using System.Runtime.InteropServices;

public static class NoriWin {
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L, T, R, B; }
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X, Y; }

  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc cb, IntPtr l);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] static extern int GetWindowTextLength(IntPtr h);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr h, int idx);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr h, int a, out RECT r, int n);
  [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr h, int a, out int v, int n);
  [DllImport("user32.dll")] public static extern short GetAsyncKeyState(int k);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] static extern IntPtr FindWindow(string c, string t);
  [DllImport("user32.dll")] static extern IntPtr FindWindowEx(IntPtr p, IntPtr after, string c, string t);
  [DllImport("user32.dll")] static extern IntPtr SendMessage(IntPtr h, int m, IntPtr w, IntPtr l);
  [DllImport("user32.dll")] static extern bool ClientToScreen(IntPtr h, ref POINT p);
  [DllImport("kernel32.dll")] static extern IntPtr OpenProcess(int access, bool inherit, uint pid);
  [DllImport("kernel32.dll")] static extern IntPtr VirtualAllocEx(IntPtr p, IntPtr a, UIntPtr size, int type, int prot);
  [DllImport("kernel32.dll")] static extern bool VirtualFreeEx(IntPtr p, IntPtr a, UIntPtr size, int type);
  [DllImport("kernel32.dll")] static extern bool WriteProcessMemory(IntPtr p, IntPtr a, ref RECT r, int n, out IntPtr done);
  [DllImport("kernel32.dll")] static extern bool ReadProcessMemory(IntPtr p, IntPtr a, out RECT r, int n, out IntPtr done);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);

  static string Cls(IntPtr h) { var s = new StringBuilder(128); GetClassName(h, s, 128); return s.ToString(); }

  // Visible top-level app windows, front to back (EnumWindows walks the Z order from the top).
  public static string Windows(int selfPid) {
    var sb = new StringBuilder("["); bool first = true;
    EnumWindows((h, l) => {
      if (!IsWindowVisible(h) || IsIconic(h) || GetWindowTextLength(h) == 0) return true;
      int ex = GetWindowLong(h, -20);
      if ((ex & 0x80) != 0) return true;                       // WS_EX_TOOLWINDOW (tooltips, palettes)
      int cloaked = 0;
      if (DwmGetWindowAttribute(h, 14, out cloaked, 4) == 0 && cloaked != 0) return true;   // hidden store apps / other desktops
      string cls = Cls(h);
      if (cls == "Progman" || cls == "WorkerW" || cls == "Shell_TrayWnd" || cls == "Shell_SecondaryTrayWnd") return true;
      uint pid; GetWindowThreadProcessId(h, out pid);
      if (pid == (uint)selfPid) return true;
      RECT r;
      if (DwmGetWindowAttribute(h, 9, out r, 16) != 0) GetWindowRect(h, out r);   // visible frame, without the invisible resize border
      int w = r.R - r.L, hh = r.B - r.T;
      if (w < 160 || hh < 60) return true;
      if (!first) sb.Append(','); first = false;
      sb.Append("{\"id\":").Append(h.ToInt64()).Append(",\"app\":\"window\",\"x\":").Append(r.L).Append(",\"y\":").Append(r.T)
        .Append(",\"w\":").Append(w).Append(",\"h\":").Append(hh).Append('}');
      return true;
    }, IntPtr.Zero);
    return sb.Append(']').ToString();
  }

  // The desktop's icon list view lives under Progman, or under a WorkerW when a slideshow wallpaper is on.
  static IntPtr DesktopListView() {
    IntPtr def = FindWindowEx(FindWindow("Progman", null), IntPtr.Zero, "SHELLDLL_DefView", null);
    if (def == IntPtr.Zero) {
      IntPtr w = IntPtr.Zero;
      while ((w = FindWindowEx(IntPtr.Zero, w, "WorkerW", null)) != IntPtr.Zero) {
        def = FindWindowEx(w, IntPtr.Zero, "SHELLDLL_DefView", null);
        if (def != IntPtr.Zero) break;
      }
    }
    return def == IntPtr.Zero ? IntPtr.Zero : FindWindowEx(def, IntPtr.Zero, "SysListView32", null);
  }

  // Rectangle of each desktop icon picture (asks Explorer's list view; the answer lives in Explorer's memory).
  public static string Icons() {
    IntPtr lv = DesktopListView();
    if (lv == IntPtr.Zero) return "[]";
    int n = SendMessage(lv, 0x1004, IntPtr.Zero, IntPtr.Zero).ToInt32();   // LVM_GETITEMCOUNT
    uint pid; GetWindowThreadProcessId(lv, out pid);
    IntPtr proc = OpenProcess(0x0008 | 0x0010 | 0x0020 | 0x0400, false, pid);
    if (proc == IntPtr.Zero) return "[]";
    IntPtr mem = VirtualAllocEx(proc, IntPtr.Zero, (UIntPtr)16, 0x1000 | 0x2000, 0x04);
    var sb = new StringBuilder("["); bool first = true; IntPtr done;
    for (int i = 0; i < n && i < 200; i++) {
      RECT r = new RECT(); r.L = 1;                                       // LVIR_ICON
      WriteProcessMemory(proc, mem, ref r, 16, out done);
      SendMessage(lv, 0x100E, (IntPtr)i, mem);                            // LVM_GETITEMRECT
      ReadProcessMemory(proc, mem, out r, 16, out done);
      POINT a = new POINT(); a.X = r.L; a.Y = r.T; ClientToScreen(lv, ref a);
      int w = r.R - r.L, h = r.B - r.T;
      if (w < 16 || h < 16) continue;
      if (!first) sb.Append(','); first = false;
      sb.Append("{\"n\":\"icon ").Append(i).Append("\",\"x\":").Append(a.X).Append(",\"y\":").Append(a.Y)
        .Append(",\"w\":").Append(w).Append(",\"h\":").Append(h).Append('}');
    }
    VirtualFreeEx(proc, mem, UIntPtr.Zero, 0x8000); CloseHandle(proc);
    return sb.Append(']').ToString();
  }
}
"@

[void][NoriWin]::SetProcessDPIAware()
$out = [Console]::Out
$out.WriteLine('{"hello":1}'); $out.Flush()
$n = 0; $was = $false
while ($true) {
  # mouse clicks, ~30 times a second
  $down = ([NoriWin]::GetAsyncKeyState(1) -band 0x8000) -ne 0
  if ($down -and -not $was) { $out.WriteLine('{"c":1}'); $out.Flush() }
  $was = $down
  if (($n % 10) -eq 0) {
    $line = '{"w":' + [NoriWin]::Windows($SelfPid)
    if ($WantIcons -eq 1 -and ($n % 100) -eq 0) {
      try { $line += ',"i":' + [NoriWin]::Icons() } catch { $line += ',"ierr":"icons failed"' }
    }
    $out.WriteLine($line + '}'); $out.Flush()
  }
  $n++
  Start-Sleep -Milliseconds 30
}
