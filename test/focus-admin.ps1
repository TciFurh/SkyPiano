Set-Location -LiteralPath 'C:\Users\小游\Doubao\chats\2026-12-13\new-chat\SkyPiano'
$out = Join-Path $PSScriptRoot 'focus-result.txt'
"=== 管理员权限测试 $(Get-Date -Format 'HH:mm:ss') ===" | Out-File $out -Encoding utf8
$admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
"管理员: $admin" | Out-File $out -Append -Encoding utf8
node test\win-probe.js --focus *>&1 | Out-File $out -Append -Encoding utf8
"=== 完成 ===" | Out-File $out -Append -Encoding utf8
