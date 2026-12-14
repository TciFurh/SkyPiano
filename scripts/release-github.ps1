# 把 SkyPiano 发布到 GitHub（建仓 → 推送 → 发 Release → 传附件）
# 用法：$env:GH_TOKEN='<token>'; .\scripts\release-github.ps1 -Version 1.10.0
param(
  [Parameter(Mandatory = $true)][string]$Version
)

$ErrorActionPreference = 'Stop'
$Owner = 'TciFurh'
$Repo = 'SkyPiano'
$Root = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
$Token = $env:GH_TOKEN
if (-not $Token) { throw '先设置 $env:GH_TOKEN' }

$Headers = @{
  'User-Agent' = 'SkyPiano'
  'Authorization' = "Bearer $Token"
  'Accept' = 'application/vnd.github+json'
}

function Api {
  param([string]$Method, [string]$Path, $Body)
  $uri = "https://api.github.com$Path"
  if ($Body) {
    return Invoke-RestMethod -Uri $uri -Method $Method -Headers $Headers -Body ($Body | ConvertTo-Json -Depth 5) -ContentType 'application/json; charset=utf-8' -TimeoutSec 60
  }
  return Invoke-RestMethod -Uri $uri -Method $Method -Headers $Headers -TimeoutSec 60
}

# 1) 身份与仓库
$me = Api GET '/user'
Write-Host "登录身份: $($me.login)"

$exists = $true
try { $null = Api GET "/repos/$Owner/$Repo" } catch { $exists = $false }

if (-not $exists) {
  Write-Host '创建仓库…'
  $null = Api POST '/user/repos' @{
    name = $Repo
    description = '光遇自动弹琴工具：模拟按键、练习模式、曲谱编辑器'
    private = $false
    has_issues = $true
    has_wiki = $false
    auto_init = $false
  }
  Write-Host '仓库已创建'
} else {
  Write-Host '仓库已存在'
}

# 2) 推送
Push-Location $Root
try {
  $remotes = git remote
  if ($remotes -notcontains 'github') {
    git remote add github "git@github.com:$Owner/$Repo.git"
  } else {
    git remote set-url github "git@github.com:$Owner/$Repo.git"
  }
  git push -u github main
} finally {
  Pop-Location
}

# 3) Release
$tag = "v$Version"
$release = $null
try {
  $release = Api GET "/repos/$Owner/$Repo/releases/tags/$tag"
  Write-Host "Release $tag 已存在 (id=$($release.id))"
} catch {
  Write-Host "创建 Release $tag…"
  $notesFile = Join-Path $Root 'CHANGELOG.md'
  $notes = ''
  if (Test-Path $notesFile) {
    $all = Get-Content $notesFile -Raw -Encoding UTF8
    $m = [regex]::Match($all, "(?ms)^## v$([regex]::Escape($Version)).*?(?=^## v|\z)")
    if ($m.Success) { $notes = $m.Value.Trim() }
  }
  $release = Api POST "/repos/$Owner/$Repo/releases" @{
    tag_name = $tag
    name = "Sky Piano $tag"
    body = $notes
    target_commitish = 'main'
    draft = $false
    prerelease = $false
  }
}

# 4) 附件
$assets = @(
  (Join-Path $Root "release\SkyPiano-Setup-$Version.exe"),
  (Join-Path $Root "release\SkyPiano-v$Version-win32-x64.7z")
)
foreach ($f in $assets) {
  if (-not (Test-Path $f)) { Write-Warning "缺少 $f，跳过"; continue }
  $name = Split-Path -Leaf $f
  $existing = $release.assets | Where-Object { $_.name -eq $name }
  if ($existing) { Write-Host "$name 已存在，跳过"; continue }

  Write-Host ("上传 {0} ({1:N1} MB)…" -f $name, ((Get-Item $f).Length / 1MB))
  $uploadUrl = "https://uploads.github.com/repos/$Owner/$Repo/releases/$($release.id)/assets?name=$([uri]::EscapeDataString($name))"
  $res = Invoke-RestMethod -Uri $uploadUrl -Method Post -Headers $Headers -InFile $f -ContentType 'application/octet-stream' -TimeoutSec 1800
  Write-Host "  -> $($res.browser_download_url)"
}

Write-Host ''
Write-Host "完成: https://github.com/$Owner/$Repo/releases/tag/$tag"
