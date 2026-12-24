<#
.SYNOPSIS
  Builds and zips BOTH standalone Windows releases of Project B Unlocker (JGS Tools):
    1. Client (Customer) build  -> VITE_ADMIN_BUILD=0, default Cargo features
    2. Admin build              -> VITE_ADMIN_BUILD=1, --features admin-build

.DESCRIPTION
  Output goes to .\dist-release\ (relative to this script):
    ProjectBUnlocker-win-x64-v<version>.zip         (Client)
    ProjectBUnlocker-Admin-win-x64-v<version>.zip   (Admin — INTERNAL ONLY, never distribute)
    SHA256SUMS.txt

  Security audit: the Client binary (and the Client frontend bundle) is scanned for the
  Supabase secret-key prefix "sb_secret_" (ASCII + UTF-16LE). The script FAILS and deletes the
  Client artifact if even a single match is found.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\build-windows.ps1
  powershell -ExecutionPolicy Bypass -File .\build-windows.ps1 -SkipAdmin
#>
[CmdletBinding()]
param(
  [switch]$SkipClient,
  [switch]$SkipAdmin,
  [switch]$SkipNpmInstall
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

$Root       = $PSScriptRoot
$TauriDir   = Join-Path $Root "src-tauri"
$ReleaseDir = Join-Path $TauriDir "target\release"
$OutDir     = Join-Path $Root "dist-release"
$SecretFile = Join-Path $TauriDir "src\secrets.local.rs"
$ForbiddenMarker = "sb_secret_"

function Write-Step([string]$msg) { Write-Host "`n==> $msg" -ForegroundColor Cyan }
function Write-Ok([string]$msg)   { Write-Host "    [OK] $msg" -ForegroundColor Green }
function Fail([string]$msg)       { Write-Host "    [GAGAL] $msg" -ForegroundColor Red; exit 1 }

function Invoke-Checked([string]$exe, [string[]]$argv) {
  Write-Host "    > $exe $($argv -join ' ')" -ForegroundColor DarkGray
  & $exe @argv
  if ($LASTEXITCODE -ne 0) { Fail "'$exe $($argv -join ' ')' keluar dengan kode $LASTEXITCODE" }
}

function Get-AppVersion {
  $conf = Join-Path $TauriDir "tauri.conf.json"
  if (Test-Path $conf) {
    try {
      $json = Get-Content $conf -Raw | ConvertFrom-Json
      if ($json.PSObject.Properties.Name -contains "version" -and $json.version) { return [string]$json.version }
    } catch { }
  }
  $cargo = Join-Path $TauriDir "Cargo.toml"
  if (Test-Path $cargo) {
    $m = Select-String -Path $cargo -Pattern '^\s*version\s*=\s*"([^"]+)"' | Select-Object -First 1
    if ($m) { return $m.Matches[0].Groups[1].Value }
  }
  return "0.0.0"
}

function Get-BuiltExe {
  # Newest top-level .exe in target\release produced by `tauri build` (the app binary).
  $exe = Get-ChildItem -Path $ReleaseDir -Filter *.exe -File -ErrorAction SilentlyContinue |
         Sort-Object LastWriteTime -Descending | Select-Object -First 1
  if (-not $exe) { Fail "Tidak menemukan file .exe di $ReleaseDir" }
  return $exe
}

function Count-Marker([byte[]]$bytes, [string]$marker) {
  # Latin-1 maps every byte 1:1 to a char, so binary data can be regex-scanned safely.
  $latin1 = [System.Text.Encoding]::GetEncoding(28591).GetString($bytes)
  $ascii  = [regex]::Matches($latin1, [regex]::Escape($marker)).Count
  $utf16Marker = [System.Text.Encoding]::GetEncoding(28591).GetString([System.Text.Encoding]::Unicode.GetBytes($marker))
  $utf16 = [regex]::Matches($latin1, [regex]::Escape($utf16Marker)).Count
  return ($ascii + $utf16)
}

function Assert-NoSecretInClient([string]$exePath) {
  Write-Step "Audit keamanan: memindai '$ForbiddenMarker' di binary Client"
  $bytes = [System.IO.File]::ReadAllBytes($exePath)
  $count = Count-Marker $bytes $ForbiddenMarker

  $distDir = Join-Path $Root "dist"
  $distCount = 0
  if (Test-Path $distDir) {
    Get-ChildItem $distDir -Recurse -File | ForEach-Object {
      $distCount += Count-Marker ([System.IO.File]::ReadAllBytes($_.FullName)) $ForbiddenMarker
    }
  }

  Write-Host ("    Binary Client  : {0} kecocokan '{1}'" -f $count, $ForbiddenMarker)
  Write-Host ("    Frontend dist/ : {0} kecocokan '{1}'" -f $distCount, $ForbiddenMarker)
  if ($count -ne 0 -or $distCount -ne 0) {
    Remove-Item -Force -ErrorAction SilentlyContinue $exePath
    Fail "Kunci rahasia Supabase terdeteksi di build Client! Rilis dibatalkan."
  }
  Write-Ok "0 kecocokan '$ForbiddenMarker' — build Client aman untuk didistribusikan."
}

function New-ReleaseZip([string]$sourceExe, [string]$exeName, [string]$zipName) {
  $staging = Join-Path $OutDir ("_staging_" + [IO.Path]::GetFileNameWithoutExtension($zipName))
  if (Test-Path $staging) { Remove-Item $staging -Recurse -Force }
  New-Item -ItemType Directory -Path $staging | Out-Null
  Copy-Item $sourceExe (Join-Path $staging $exeName)

  $zipPath = Join-Path $OutDir $zipName
  if (Test-Path $zipPath) { Remove-Item $zipPath -Force }
  Compress-Archive -Path (Join-Path $staging "*") -DestinationPath $zipPath -CompressionLevel Optimal
  Remove-Item $staging -Recurse -Force
  Write-Ok "Dibuat: $zipPath"
  return $zipPath
}

function Invoke-TauriBuild([string]$viteAdminFlag, [string[]]$extraArgs) {
  $env:VITE_ADMIN_BUILD = $viteAdminFlag
  try {
    Push-Location $Root
    # Frontend first (explicit so errors surface clearly), then the Rust binary.
    Invoke-Checked "npm" @("run", "build")
    $tauriArgs = @("tauri", "build", "--no-bundle") + $extraArgs
    Invoke-Checked "npx" $tauriArgs
  } finally {
    Pop-Location
    Remove-Item Env:\VITE_ADMIN_BUILD -ErrorAction SilentlyContinue
  }
}

# ── Preflight ────────────────────────────────────────────────────────────────

Write-Step "Persiapan"
foreach ($tool in @("node", "npm", "npx", "cargo")) {
  if (-not (Get-Command $tool -ErrorAction SilentlyContinue)) { Fail "'$tool' tidak ditemukan di PATH." }
}
$Version = Get-AppVersion
Write-Ok "Versi aplikasi: $Version"

if (-not (Test-Path $OutDir)) { New-Item -ItemType Directory -Path $OutDir | Out-Null }

# secrets.local.rs must exist locally but NEVER be tracked by git.
if (Get-Command git -ErrorAction SilentlyContinue) {
  Push-Location $Root
  & git ls-files --error-unmatch "src-tauri/src/secrets.local.rs" 2>$null | Out-Null
  $tracked = ($LASTEXITCODE -eq 0)
  Pop-Location
  if ($tracked) { Fail "secrets.local.rs TERLACAK oleh git! Jalankan 'git rm --cached src-tauri/src/secrets.local.rs' dulu." }
  Write-Ok "secrets.local.rs tidak terlacak git."
}
if (-not $SkipAdmin -and -not (Test-Path $SecretFile)) {
  Fail "secrets.local.rs tidak ditemukan ($SecretFile). Diperlukan untuk Admin build."
}

if (-not $SkipNpmInstall) {
  Write-Step "npm ci / install"
  Push-Location $Root
  if (Test-Path (Join-Path $Root "package-lock.json")) { Invoke-Checked "npm" @("ci") } else { Invoke-Checked "npm" @("install") }
  Pop-Location
}

$artifacts = @()

# ── 1. Client (Customer) build ───────────────────────────────────────────────

if (-not $SkipClient) {
  Write-Step "Build CLIENT (VITE_ADMIN_BUILD=0, fitur Cargo default)"
  Invoke-TauriBuild "0" @()
  $clientExe = Get-BuiltExe
  Assert-NoSecretInClient $clientExe.FullName
  $artifacts += New-ReleaseZip $clientExe.FullName "ProjectBUnlocker.exe" "ProjectBUnlocker-win-x64-v$Version.zip"
}

# ── 2. Admin build ───────────────────────────────────────────────────────────

if (-not $SkipAdmin) {
  Write-Step "Build ADMIN (VITE_ADMIN_BUILD=1, --features admin-build)"
  Invoke-TauriBuild "1" @("--features", "admin-build")
  $adminExe = Get-BuiltExe
  $adminHits = Count-Marker ([System.IO.File]::ReadAllBytes($adminExe.FullName)) $ForbiddenMarker
  Write-Host ("    Info: binary Admin berisi {0} kecocokan '{1}' (diharapkan > 0, JANGAN disebarkan)." -f $adminHits, $ForbiddenMarker) -ForegroundColor Yellow
  $artifacts += New-ReleaseZip $adminExe.FullName "ProjectBUnlocker-Admin.exe" "ProjectBUnlocker-Admin-win-x64-v$Version.zip"
}

# ── Checksums & summary ──────────────────────────────────────────────────────

if ($artifacts.Count -gt 0) {
  Write-Step "SHA-256"
  $sumFile = Join-Path $OutDir "SHA256SUMS.txt"
  $lines = foreach ($a in $artifacts) {
    $h = Get-FileHash -Algorithm SHA256 -Path $a
    "{0}  {1}" -f $h.Hash.ToLower(), (Split-Path $a -Leaf)
  }
  $lines | Set-Content -Path $sumFile -Encoding ascii
  $lines | ForEach-Object { Write-Host "    $_" }
  Write-Ok "Checksum ditulis ke $sumFile"
}

Write-Host "`nSelesai. Rilis tersedia di: $OutDir" -ForegroundColor Green
