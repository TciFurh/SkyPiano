# 一键发布到 GitHub：建 Release + 上传安装包与免安装包（仓库已由 API 创建，脚本只负责发版）
# 用法：$env:GH_TOKEN='ghp_xxx'; pwsh -File scripts\release-github.ps1 -Version 1.13.0
param(
  [Parameter(Mandatory = $true)][string]$Version,
  [string]$Owner = 'TciFurh',
  [string]$Repo = 'SkyPiano'
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location -LiteralPath $root

$token = $env:GH_TOKEN
if (-not $token) { throw '请先设置环境变量 GH_TOKEN' }

$tag = "v$Version"
$setup = Join-Path $root "release\SkyPiano-Setup-$Version.exe"
$portable = Join-Path $root "release\SkyPiano-v$Version-win32-x64.7z"
foreach ($f in @($setup, $portable)) {
  if (-not (Test-Path -LiteralPath $f)) { throw "缺少发布文件：$f" }
}

$changelog = Get-Content -LiteralPath (Join-Path $root 'CHANGELOG.md') -Raw -Encoding utf8
$pattern = "(?ms)^## $([regex]::Escape($tag))[^\n]*\n(.*?)(?=\n## |\z)"
$m = [regex]::Match($changelog, $pattern)
$body = if ($m.Success) { $m.Groups[1].Value.Trim() } else { "详见 CHANGELOG.md" }

$h = @{
  Authorization          = "token $token"
  Accept                 = 'application/vnd.github+json'
  'User-Agent'           = 'SkyPiano'
  'X-GitHub-Api-Version' = '2022-11-28'
}

$rel = $null
try {
  $rel = Invoke-RestMethod -Method Get -Uri "https://api.github.com/repos/$Owner/$Repo/releases/tags/$tag" -Headers $h -TimeoutSec 60
  Write-Host "已存在 Release $tag（id=$($rel.id)），复用"
} catch {
  Write-Host "创建 Release $tag"
  $payload = @{ tag_name = $tag; name = "SkyPiano $tag"; body = $body; draft = $false; prerelease = $false } | ConvertTo-Json
  $rel = Invoke-RestMethod -Method Post -Uri "https://api.github.com/repos/$Owner/$Repo/releases" -Headers $h `
    -Body ([System.Text.Encoding]::UTF8.GetBytes($payload)) -ContentType 'application/json; charset=utf-8' -TimeoutSec 90
}
$relId = $rel.id

# 已存在的同名资产先删掉，保证可重复执行
$assets = Invoke-RestMethod -Method Get -Uri "https://api.github.com/repos/$Owner/$Repo/releases/$relId/assets" -Headers $h -TimeoutSec 60
foreach ($f in @($setup, $portable)) {
  $n = [System.IO.Path]::GetFileName($f)
  $old = $assets | Where-Object { $_.name -eq $n }
  if ($old) {
    $null = Invoke-RestMethod -Method Delete -Uri "https://api.github.com/repos/$Owner/$Repo/releases/assets/$($old.id)" -Headers $h -TimeoutSec 60
    Write-Host "  删掉旧资产 $n"
  }
}

foreach ($f in @($setup, $portable)) {
  $n = [System.IO.Path]::GetFileName($f)
  $mb = [math]::Round((Get-Item -LiteralPath $f).Length / 1MB, 2)
  Write-Host "  上传 $n（$mb MB）…"
  $up = "https://uploads.github.com/repos/$Owner/$Repo/releases/$relId/assets?name=$n"
  $r = Invoke-RestMethod -Method Post -Uri $up -Headers $h -InFile $f -ContentType 'application/octet-stream' -TimeoutSec 3600
  Write-Host "  完成：$($r.name)  $([math]::Round($r.size/1MB,2)) MB"
  Write-Host "  $($r.browser_download_url)"
}

Write-Host "发布完成：https://github.com/$Owner/$Repo/releases/tag/$tag"