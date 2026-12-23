param(
  [string]$OpenKey = "M",
  [string]$B64Msg = ""
)

Add-Type @"
using System;
using System.Runtime.InteropServices;
using System.Threading;
public class ZwiftDirectSender {
  [StructLayout(LayoutKind.Sequential)] public struct INPUT { public uint type; public InputUnion U; }
  [StructLayout(LayoutKind.Explicit)] public struct InputUnion { [FieldOffset(0)] public KEYBDINPUT ki; [FieldOffset(0)] public MOUSEINPUT mi; }
  [StructLayout(LayoutKind.Sequential)] public struct KEYBDINPUT { public ushort wVk; public ushort wScan; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }
  [StructLayout(LayoutKind.Sequential)] public struct MOUSEINPUT { public int dx; public int dy; public uint mouseData; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }
  [DllImport("user32.dll")] public static extern uint SendInput(uint nInputs, INPUT[] pInputs, int cbSize);
  [DllImport("user32.dll")] public static extern uint MapVirtualKey(uint uCode, uint uMapType);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
  [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();
  [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, bool fAttach);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);

  public static void FocusHwnd(IntPtr hWnd) {
    uint pid; uint fgT = GetWindowThreadProcessId(GetForegroundWindow(), out pid); uint curT = GetCurrentThreadId();
    if (fgT != 0 && fgT != curT) AttachThreadInput(curT, fgT, true);
    ShowWindow(hWnd, 9); SetForegroundWindow(hWnd);
    if (fgT != 0 && fgT != curT) AttachThreadInput(curT, fgT, false);
  }
  public static void TapKey(ushort vk, int ms) {
    ushort sc = (ushort)MapVirtualKey(vk, 0);
    INPUT[] a = new INPUT[1]; a[0].type = 1; a[0].U.ki.wVk = vk; a[0].U.ki.wScan = sc; a[0].U.ki.dwFlags = 0;
    SendInput(1, a, Marshal.SizeOf(typeof(INPUT))); Thread.Sleep(ms);
    a[0].U.ki.dwFlags = 2;
    SendInput(1, a, Marshal.SizeOf(typeof(INPUT)));
  }
  public static void QuickInput(string s) {
    foreach (char c in s) {
      INPUT[] p = new INPUT[2];
      p[0].type = 1; p[0].U.ki.wScan = (ushort)c; p[0].U.ki.dwFlags = 4;
      p[1].type = 1; p[1].U.ki.wScan = (ushort)c; p[1].U.ki.dwFlags = 6;
      SendInput(2, p, Marshal.SizeOf(typeof(INPUT))); Thread.Sleep(5);
    }
  }
}
"@

$zw = Get-Process -Name "ZwiftApp" -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1
if (-not $zw) {
  Write-Output "ERR:ZwiftApp window not found"
  exit 0
}

$vkOpen = [int][char]($OpenKey.ToUpper()[0])
$txt = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String($B64Msg))

[ZwiftDirectSender]::FocusHwnd($zw.MainWindowHandle)
Start-Sleep -Milliseconds 200
[ZwiftDirectSender]::TapKey($vkOpen, 110)
Start-Sleep -Milliseconds 500
[ZwiftDirectSender]::QuickInput($txt)
Start-Sleep -Milliseconds 350
[ZwiftDirectSender]::TapKey(0x0D, 110)
Write-Output "OK"