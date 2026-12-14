$ErrorActionPreference = "Stop"

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $ScriptDir

$EnvFile = Join-Path $ScriptDir "runtime\.env"
if (!(Test-Path $EnvFile)) { throw "Missing runtime\.env" }

function Read-DotEnv([string]$Path) {
  $map = @{}
  Get-Content $Path | ForEach-Object {
    $line = $_.Trim()
    if (!$line -or $line.StartsWith("#")) { return }
    $parts = $line.Split("=", 2)
    if ($parts.Count -eq 2) { $map[$parts[0]] = $parts[1] }
  }
  return $map
}

function Write-Status([hashtable]$Status) {
  $runtime = Join-Path $ScriptDir "runtime"
  New-Item -ItemType Directory -Force -Path $runtime | Out-Null
  $statusPath = Join-Path $runtime "backup-status.json"

  if (Test-Path $statusPath) {
    try {
      $existing = Get-Content $statusPath -Raw | ConvertFrom-Json
      foreach ($name in @("completedAt","fileName","sizeBytes","sha256","nasCopiedAt","restoreVerifiedAt","restoreVerifiedFileName","restoreVerifiedTableCount")) {
        if (!$Status.ContainsKey($name) -and $null -ne $existing.$name) {
          $Status[$name] = $existing.$name
        }
      }
    } catch {}
  }

  # ★ 用 UTF-8 **不带 BOM** 写。
  #   Set-Content -Encoding UTF8 在 PowerShell 5.1 上会带 BOM，
  #   而 Node 的 JSON.parse 见到 BOM 会直接抛 "Unexpected token" ——
  #   于是备份明明成功（ok=true、dump 也在），面板却显示「失败 / 最近成功: 从未」。
  #   读端已经剥了 BOM，这里再从源头不写它，两头都不留坑。
  $json = $Status | ConvertTo-Json -Depth 5
  [IO.File]::WriteAllText($statusPath, $json, (New-Object Text.UTF8Encoding($false)))
}

$cfg = Read-DotEnv $EnvFile
$db = $cfg["POSTGRES_DB"]
$user = $cfg["POSTGRES_USER"]
$localDir = $cfg["SHOPEE_BACKUP_LOCAL_DIR"]
$nasDir = $cfg["SHOPEE_NAS_BACKUP_DIR"]

if (!$db -or !$user) { throw "POSTGRES_DB / POSTGRES_USER missing in runtime\.env" }
if (!$localDir) { throw "SHOPEE_BACKUP_LOCAL_DIR missing in runtime\.env" }

# 本地目录按脚本所在目录解析成绝对路径。配置里常写相对路径，
# 而计划任务的工作目录不一定是这里，相对路径会落到别处。
if (![IO.Path]::IsPathRooted($localDir)) {
  $localDir = Join-Path $ScriptDir $localDir
}

# 共享盘是可选的：没配、或者配了但当前不可达，都不应该让备份整个失败。
# 备份先落在本地，共享盘只是多一份副本。
$nasAvailable = $false
if ($nasDir) {
  $nasAvailable = Test-Path $nasDir
  if (!$nasAvailable) {
    Write-Host "NAS directory is not reachable, continuing with local backup only: $nasDir"
  }
}
else {
  Write-Host "SHOPEE_NAS_BACKUP_DIR is not set, continuing with local backup only"
}

$stamp = Get-Date -Format "yyyyMMdd-HHmmss"
$fileName = "shopee-analytics-$stamp.dump"
$containerFile = "/tmp/$fileName"
$localFile = Join-Path $localDir $fileName

try {
  New-Item -ItemType Directory -Force -Path $localDir | Out-Null
  if ($nasAvailable) {
    New-Item -ItemType Directory -Force -Path (Join-Path $nasDir "daily") | Out-Null
    New-Item -ItemType Directory -Force -Path (Join-Path $nasDir "weekly") | Out-Null
    New-Item -ItemType Directory -Force -Path (Join-Path $nasDir "monthly") | Out-Null
  }

  docker compose --env-file $EnvFile exec -T postgres `
    pg_dump -U $user -d $db -Fc -f $containerFile
  if ($LASTEXITCODE -ne 0) { throw "pg_dump failed" }

  docker compose --env-file $EnvFile exec -T postgres `
    pg_restore --list $containerFile | Out-Null
  if ($LASTEXITCODE -ne 0) { throw "pg_restore --list validation failed" }

  $containerId = (docker compose --env-file $EnvFile ps -q postgres).Trim()
  if (!$containerId) { throw "postgres container not found" }

  docker cp "$containerId`:$containerFile" $localFile
  if ($LASTEXITCODE -ne 0) { throw "docker cp failed" }

  docker compose --env-file $EnvFile exec -T postgres rm -f $containerFile | Out-Null

  $hash = (Get-FileHash -Algorithm SHA256 $localFile).Hash.ToLower()
  $size = (Get-Item $localFile).Length

  $nasCopied = $null
  if ($nasAvailable) {
    $dailyFile = Join-Path (Join-Path $nasDir "daily") $fileName
    Copy-Item $localFile $dailyFile -Force

    $now = Get-Date
    if ($now.DayOfWeek -eq [DayOfWeek]::Sunday) {
      Copy-Item $localFile (Join-Path (Join-Path $nasDir "weekly") $fileName) -Force
    }
    if ($now.Day -eq 1) {
      Copy-Item $localFile (Join-Path (Join-Path $nasDir "monthly") $fileName) -Force
    }
    $nasCopied = (Get-Date).ToUniversalTime().ToString("o")
  }

  # ★ 本地保留：最近 7 份，且最老的不超过 14 天（两个条件都满足才留）。
  #   原来只按「30 天」留，而每个 dump 随数据库长到 148MB ——
  #   30 份就是 4GB 多，D 盘就是这样被堆满的。
  $keepLocal = Get-ChildItem $localDir -Filter "shopee-analytics-*.dump" -File -ErrorAction SilentlyContinue |
    Sort-Object LastWriteTime -Descending |
    Select-Object -First 7
  Get-ChildItem $localDir -Filter "shopee-analytics-*.dump" -File -ErrorAction SilentlyContinue |
    Where-Object { $keepLocal.FullName -notcontains $_.FullName -and
                   $_.LastWriteTime -lt (Get-Date).AddDays(-14) } |
    Remove-Item -Force -ErrorAction SilentlyContinue

  if ($nasAvailable) {
    Get-ChildItem (Join-Path $nasDir "daily") -Filter "shopee-analytics-*.dump" -File |
      Where-Object { $_.LastWriteTime -lt (Get-Date).AddDays(-30) } |
      Remove-Item -Force

    Get-ChildItem (Join-Path $nasDir "weekly") -Filter "shopee-analytics-*.dump" -File |
      Where-Object { $_.LastWriteTime -lt (Get-Date).AddDays(-90) } |
      Remove-Item -Force

    Get-ChildItem (Join-Path $nasDir "monthly") -Filter "shopee-analytics-*.dump" -File |
      Where-Object { $_.LastWriteTime -lt (Get-Date).AddDays(-730) } |
      Remove-Item -Force
  }

  $completed = (Get-Date).ToUniversalTime().ToString("o")
  Write-Status @{
    ok = $true
    lastAttemptAt = $completed
    completedAt = $completed
    fileName = $fileName
    sizeBytes = $size
    sha256 = $hash
    nasCopiedAt = $nasCopied
    localPath = $localFile
    error = $null
  }

  Write-Host "Backup OK: $fileName ($([math]::Round($size / 1MB, 1)) MB)"
  Write-Host "  local: $localFile"
  if ($nasAvailable) { Write-Host "  nas:   $nasDir" } else { Write-Host "  nas:   skipped" }
}
catch {
  Write-Status @{
    ok = $false
    lastAttemptAt = (Get-Date).ToUniversalTime().ToString("o")
    error = $_.Exception.Message
  }
  throw
}
