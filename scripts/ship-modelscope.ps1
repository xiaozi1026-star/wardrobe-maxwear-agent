param(
  [string]$GitHubRemote = "",
  [string]$ModelScopeRemote = "",
  [string]$SourceBranch = "main",
  [string]$PublicBranch = "public-deploy",
  [string]$AuthorName = "xiaozi1026-star",
  [string]$AuthorEmail = "281432993+xiaozi1026-star@users.noreply.github.com",
  [switch]$LocalOnly,
  [switch]$Force,
  [switch]$SkipChecks
)

$ErrorActionPreference = "Stop"

Write-Host "=== MaxWear 公开部署打包与双推助手 (GitHub + ModelScope Studio 7860) ===" -ForegroundColor Cyan

if (-not (Test-Path "Dockerfile") -or -not (Test-Path "package.json")) {
  throw "未找到 Dockerfile 或 package.json，请在项目根目录运行此脚本。"
}

$dirty = git status --porcelain
if ($dirty) {
  throw "当前工作区存在未提交改动，请先提交或清理后再生成 $PublicBranch 分支。"
}

$pkg = Get-Content "package.json" -Raw | ConvertFrom-Json
$version = $pkg.version

if (-not $SkipChecks) {
  Write-Host "`n[1/4] 执行类型检查与全量测试..." -ForegroundColor Yellow
  npx tsc --noEmit
  if ($LASTEXITCODE -ne 0) { throw "TypeScript 类型检查失败，中止发布。" }
  npm test
  if ($LASTEXITCODE -ne 0) { throw "自动化测试未通过，中止发布。" }
}

Write-Host "`n[2/4] 从 $SourceBranch 构建脱敏单提交公开分支 $PublicBranch（保留 main 完整留底）..." -ForegroundColor Yellow
$tmpIndex = Join-Path ([System.IO.Path]::GetTempPath()) ("mw-public-idx-" + [Guid]::NewGuid().ToString("N"))
$prevIndex = $env:GIT_INDEX_FILE
try {
  $env:GIT_INDEX_FILE = $tmpIndex
  git read-tree $SourceBranch
  if ($LASTEXITCODE -ne 0) { throw "读取分支 $SourceBranch 树失败。" }

  # 仅在 public-deploy 排除内部日志、历史归档与内部编排指南，绝不触碰 main
  $excludePaths = @(
    "docs/agent-logs",
    "releases",
    "ORCA_LAUNCH_GUIDE.md"
  )
  foreach ($p in $excludePaths) {
    git rm -rf --cached --ignore-unmatch --quiet -- $p
  }

  $treeSha = (git write-tree).Trim()
  if ($LASTEXITCODE -ne 0 -or -not $treeSha) { throw "生成 $PublicBranch Tree 对象失败。" }

  $prevAuthName = $env:GIT_AUTHOR_NAME
  $prevAuthEmail = $env:GIT_AUTHOR_EMAIL
  $prevCommName = $env:GIT_COMMITTER_NAME
  $prevCommEmail = $env:GIT_COMMITTER_EMAIL
  try {
    $env:GIT_AUTHOR_NAME = $AuthorName
    $env:GIT_AUTHOR_EMAIL = $AuthorEmail
    $env:GIT_COMMITTER_NAME = $AuthorName
    $env:GIT_COMMITTER_EMAIL = $AuthorEmail

    $commitMsg = "Release MaxWear v$version (public-deploy)"
    $commitSha = ($commitMsg | git commit-tree $treeSha).Trim()
    if ($LASTEXITCODE -ne 0 -or -not $commitSha) { throw "生成 $PublicBranch 提交失败。" }
  } finally {
    $env:GIT_AUTHOR_NAME = $prevAuthName
    $env:GIT_AUTHOR_EMAIL = $prevAuthEmail
    $env:GIT_COMMITTER_NAME = $prevCommName
    $env:GIT_COMMITTER_EMAIL = $prevCommEmail
  }

  git update-ref "refs/heads/$PublicBranch" $commitSha
  if ($LASTEXITCODE -ne 0) { throw "更新分支引用 $PublicBranch 失败。" }
} finally {
  $env:GIT_INDEX_FILE = $prevIndex
  if (Test-Path $tmpIndex) { Remove-Item -Force $tmpIndex -ErrorAction SilentlyContinue }
}

Write-Host "已生成纯净单提交分支 $PublicBranch -> $commitSha" -ForegroundColor Green

Write-Host "`n[3/4] 扫描 $PublicBranch 零本地绝对路径与密钥泄露..." -ForegroundColor Yellow
$secretPattern = ('ZHIPU' + '_API_KEY=[A-Za-z0-9._-]{8,}|' + 'SILICONFLOW' + '_API_KEY=[A-Za-z0-9._-]{8,}')
$piiPattern = "([A-Za-z]:\\(Users|desktop|AI)|[A-Za-z]:/(Users|desktop|AI)|AppData\\Roaming|sk-[A-Za-z0-9]{20,}|$secretPattern)"
$hits = git grep -n -E $piiPattern $PublicBranch -- ':!scripts/ship-modelscope.ps1' 2>$null
if ($hits) {
  Write-Host ($hits -join "`n") -ForegroundColor Red
  throw "在 $PublicBranch 中检测到敏感路径或密钥残留，已中止推送！"
}
$fileCount = (git ls-tree -r --name-only $PublicBranch).Count
Write-Host "零 PII/路径/密钥扫描通过（追踪文件数: $fileCount）。" -ForegroundColor Green

if ($LocalOnly) {
  Write-Host "`n[4/4] 已按 -LocalOnly 模式在本地生成并校验 $PublicBranch，未推送至任何外部远端。" -ForegroundColor Cyan
  exit 0
}

function Resolve-TargetRemote {
  param([string]$InputVal, [string]$DefaultName)
  if ($InputVal) {
    if ($InputVal -match '^(https?://|git@|ssh://)') {
      $existing = git remote get-url $DefaultName 2>$null
      if ($existing) {
        git remote set-url $DefaultName $InputVal
      } else {
        git remote add $DefaultName $InputVal
      }
      return $DefaultName
    }
    return $InputVal
  }
  $existing = git remote get-url $DefaultName 2>$null
  if ($existing) { return $DefaultName }
  return ""
}

$pushFlags = @()
if ($Force) {
  $pushFlags += "--force"
} else {
  $pushFlags += "--force-with-lease"
}

$ghTarget = Resolve-TargetRemote -InputVal $GitHubRemote -DefaultName "origin"
$msTarget = Resolve-TargetRemote -InputVal $ModelScopeRemote -DefaultName "modelscope"

if (-not $ghTarget -and -not $msTarget) {
  Write-Host @"

未检测到 origin (GitHub) 或 modelscope 远端。请传参一键双推，例如：
  ./scripts/ship-modelscope.ps1 ``
    -GitHubRemote "https://github.com/xiaozi1026-star/wardrobe-maxwear-agent.git" ``
    -ModelScopeRemote "https://oauth2:<AccessToken>@www.modelscope.cn/studios/<用户名>/<空间名>.git" ``
    -Force
或仅本地生成校验：
  ./scripts/ship-modelscope.ps1 -LocalOnly
"@ -ForegroundColor Gray
  exit 0
}

Write-Host "`n[4/4] 推送纯净分支 $PublicBranch -> 远端 main..." -ForegroundColor Yellow
if ($ghTarget) {
  Write-Host " -> 推送至 GitHub ($ghTarget)..." -ForegroundColor Cyan
  git push $ghTarget "$PublicBranch`:main" @pushFlags
  if ($LASTEXITCODE -ne 0) { throw "推送 GitHub ($ghTarget) 失败。" }
}
if ($msTarget) {
  Write-Host " -> 推送至 ModelScope Studio ($msTarget)..." -ForegroundColor Cyan
  git push $msTarget "$PublicBranch`:main" @pushFlags
  if ($LASTEXITCODE -ne 0) { throw "推送 ModelScope ($msTarget) 失败。" }
}

Write-Host "`n双推完成！魔搭创空间将按 Dockerfile 自动构建并监听 0.0.0.0:7860。" -ForegroundColor Green
