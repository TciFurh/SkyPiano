Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
Add-Type @'
using System;
using System.Runtime.InteropServices;
public class KbSim {
  [StructLayout(LayoutKind.Sequential)]
  public struct INPUT { public uint type; public InputUnion U; }
  [StructLayout(LayoutKind.Explicit)]
  public struct InputUnion {
    [FieldOffset(0)] public MOUSEINPUT mi;
    [FieldOffset(0)] public KEYBDINPUT ki;
    [FieldOffset(0)] public HARDWAREINPUT hi;
  }
  [StructLayout(LayoutKind.Sequential)]
  public struct MOUSEINPUT { public int dx; public int dy; public uint mouseData; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }
  [StructLayout(LayoutKind.Sequential)]
  public struct KEYBDINPUT { public ushort wVk; public ushort wScan; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }
  [StructLayout(LayoutKind.Sequential)]
  public struct HARDWAREINPUT { public uint uMsg; public ushort wParamL; public ushort wParamH; }

  [DllImport("user32.dll", SetLastError=true)] public static extern uint SendInput(uint n, INPUT[] p, int cb);
  [DllImport("user32.dll")] public static extern IntPtr SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, System.Text.StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int n);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] public static extern IntPtr SetFocus(IntPtr h);

  public static int Size() { return Marshal.SizeOf(typeof(INPUT)); }

  public static string Mode(ushort[] scans, bool useVk) {
    var down = new INPUT { type = 1 };
    var up = new INPUT { type = 1 };
    int sz = Size();
    uint total = 0;
    foreach (var s in scans) {
      if (useVk) {
        down.U = new InputUnion { ki = new KEYBDINPUT { wVk = s, wScan = 0, dwFlags = 0x0000 } };
        up.U   = new InputUnion { ki = new KEYBDINPUT { wVk = s, wScan = 0, dwFlags = 0x0002 } };
      } else {
        down.U = new InputUnion { ki = new KEYBDINPUT { wVk = 0, wScan = s, dwFlags = 0x0008 } };
        up.U   = new InputUnion { ki = new KEYBDINPUT { wVk = 0, wScan = s, dwFlags = 0x000A } };
      }
      var one = new INPUT[] { down };
      total += SendInput(1, one, sz);
      System.Threading.Thread.Sleep(40);
      var two = new INPUT[] { up };
      total += SendInput(1, two, sz);
      System.Threading.Thread.Sleep(40);
    }
    return "sent=" + total + "/" + (scans.Length * 2) + " err=" + Marshal.GetLastWin32Error();
  }
}
'@

# 先把抢焦点的记事本最小化，让自检窗口拿到前台
Get-Process notepad -ErrorAction SilentlyContinue |
  Where-Object { $_.MainWindowHandle -ne 0 } |
  ForEach-Object { [KbSim]::ShowWindow($_.MainWindowHandle, 6) | Out-Null }
Start-Sleep -Milliseconds 600

$form = New-Object System.Windows.Forms.Form
$form.Text = 'SendInput 自检'
$form.Width = 520
$form.Height = 180
$form.StartPosition = 'CenterScreen'
$form.TopMost = $true
$form.BackColor = [System.Drawing.Color]::FromArgb(18, 22, 30)

$tb = New-Object System.Windows.Forms.TextBox
$tb.Multiline = $true
$tb.Dock = 'Fill'
$tb.Font = New-Object System.Drawing.Font('Consolas', 18)
$form.Controls.Add($tb)

$form.Show()
[KbSim]::SetForegroundWindow($form.Handle) | Out-Null
$form.Activate()
$tb.Focus()
for ($i = 0; $i -lt 25; $i++) { [System.Windows.Forms.Application]::DoEvents(); Start-Sleep -Milliseconds 40 }

$fg = [KbSim]::GetForegroundWindow()
$sb = New-Object System.Text.StringBuilder 256
[KbSim]::GetWindowText($fg, $sb, 256) | Out-Null
$r1 = "INPUT size = $([KbSim]::Size())  foreground = '$($sb.ToString())'"
$tb.Clear()

# 模式 A：扫描码
$scanCodes = [ushort[]](0x15,0x16,0x17,0x18,0x19)
$r2 = 'scancode: ' + [KbSim]::Mode($scanCodes, $false)
for ($i = 0; $i -lt 15; $i++) { [System.Windows.Forms.Application]::DoEvents(); Start-Sleep -Milliseconds 30 }
$textA = $tb.Text
$tb.Clear()

# 模式 B：虚拟键码
$vkCodes = [ushort[]](0x59,0x55,0x49,0x4F,0x50)
$r3 = 'vkcode:   ' + [KbSim]::Mode($vkCodes, $true)
for ($i = 0; $i -lt 15; $i++) { [System.Windows.Forms.Application]::DoEvents(); Start-Sleep -Milliseconds 30 }
$textB = $tb.Text

$out = @(
  $r1,
  $r2,
  "  textA = [$textA]",
  $r3,
  "  textB = [$textB]"
) -join "`n"

Set-Content -LiteralPath (Join-Path $PSScriptRoot 'sendinput-selfcheck.txt') -Value $out -Encoding UTF8
$form.Close()
Write-Output $out
