# 一键发布到 Gitee：建 Release + 上传安装包与免安装包
# 用法：pwsh -File scripts\release-gitee.ps1 -Version 1.12.0
param(
  [Parameter(Mandatory = $true)][string]$Version,
  [string]$Owner = 'Tloml-Starry',
  [string]$Repo = 'SkyPiano'
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location -LiteralPath $root

$tag = "v$Version"
$setup = Join-Path $root "release\SkyPiano-Setup-$Version.exe"
$portable = Join-Path $root "release\SkyPiano-v$Version-win32-x64.7z"
foreach ($f in @($setup, $portable)) {
  if (-not (Test-Path -LiteralPath $f)) { throw "缺少发布文件：$f" }
}

# 从 git 凭据里取 Gitee 私人令牌（首次需先 git push 过一次）
$in = "protocol=https`nhost=gitee.com`n`n"
$cred = $in | git credential fill 2>$null
$token = ($cred | Select-String '^password=').ToString().Replace('password=', '').Trim()
if (-not $token) { throw '没取到 Gitee 凭据，请先手动 git push 一次并保存密码' }

# 截取 CHANGELOG 里对应版本的段落作为 Release 说明
$changelog = Get-Content -LiteralPath (Join-Path $root 'CHANGELOG.md') -Raw -Encoding utf8
$pattern = "(?ms)^## $([regex]::Escape($tag))[^\n]*\n(.*?)(?=\n## |\z)"
$m = [regex]::Match($changelog, $pattern)
$body = if ($m.Success) { $m.Groups[1].Value.Trim() } else { "详见 CHANGELOG.md" }

$api = "https://gitee.com/api/v5/repos/$Owner/$Repo"
$headers = @{ 'Content-Type' = 'application/json; charset=utf-8' }

function Send-Json($method, $url, $obj) {
  $json = $obj | ConvertTo-Json -Depth 6 -Compress
  $bytes = [System.Text.Encoding]::UTF8.GetBytes($json)
  return Invoke-RestMethod -Method $method -Uri $url -Headers $headers -Body $bytes
}

# 已存在同名 Release 就先删掉附件与 Release，保证重复执行结果一致
$existing = $null
try {
  $list = Invoke-RestMethod -Method Get -Uri "$api/releases?access_token=$token&per_page=50"
  $existing = $list | Where-Object { $_.tag_name -eq $tag } | Select-Object -First 1
} catch { }

if ($existing) {
  Write-Host "已存在 Release $tag（id=$($existing.id)），复用该 Release"
  $relId = $existing.id
  try {
    $atts = Invoke-RestMethod -Method Get -Uri "$api/releases/$relId/attach_files?access_token=$token"
    foreach ($a in $atts) {
      $null = Send-Json 'Delete' "$api/releases/$relId/attach_files/$($a.id)?access_token=$token" @{}
      Write-Host "  删掉旧附件 $($a.name)"
    }
  } catch { }
  $null = Send-Json 'Patch' "$api/releases/$relId" @{ access_token = $token; tag_name = $tag; name = "SkyPiano $tag"; body = $body }
} else {
  Write-Host "创建 Release $tag"
  $rel = Send-Json 'Post' "$api/releases" @{
    access_token     = $token
    tag_name         = $tag
    name             = "SkyPiano $tag"
    body             = $body
    target_commitish = 'main'
    prerelease       = $false
  }
  $relId = $rel.id
}

Write-Host "Release id = $relId，开始上传附件（大文件较慢）"

foreach ($f in @($setup, $portable)) {
  $name = [System.IO.Path]::GetFileName($f)
  $mb = [math]::Round((Get-Item -LiteralPath $f).Length / 1MB, 2)
  Write-Host "  上传 $name（$mb MB）…"
  $form = @{
    file = Get-Item -LiteralPath $f
  }
  $r = Invoke-RestMethod -Method Post -Uri "$api/releases/$relId/attach_files?access_token=$token" -Form $form -TimeoutSec 3600
  Write-Host "  完成：$($r.name)  $([math]::Round($r.size/1MB,2)) MB"
  Write-Host "  $($r.browser_download_url)"
}

Write-Host "发布完成：https://gitee.com/$Owner/$Repo/releases/tag/$tag"