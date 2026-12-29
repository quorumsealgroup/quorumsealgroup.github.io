# QSG offline hybrid release verifier (PowerShell, calls OpenSSL 3.5+)
# NOT TESTED: PowerShell was not available on the build box. Test before relying on it.
#
# Checks a Sign Mode "signed" folder:
#   <file>  <file>.sha256  <file>.sha512  <file>.ed25519.sig  <file>.mldsa65.sig
# Each signature covers the bytes "QSG-RELEASE-V2\n" followed by the exact file bytes.
# Both signatures must verify against the pinned QSG release-signing public keys.
# The signed release manifest must be present, and every file it lists must be
# present and match the manifest SHA-256, SHA-512, and byte count.
# Fail-closed: prints FAILED and exits 3 on any problem. Exit 0 only if all pass.
#
# Usage:
#   powershell -ExecutionPolicy Bypass -File .\qsg-verify-release.ps1 -SignedDir <signed-dir> [-KeysDir <dir>] [-OpenSsl <path-to-openssl.exe>]

param(
  [Parameter(Mandatory = $true)][string]$SignedDir,
  [string]$KeysDir = "",
  [string]$OpenSsl = "openssl"
)

$ErrorActionPreference = "Stop"
$PinEd = "ec7cd326a52101c972c9524f81d30b78144e8515f8066110b5d561105fc63b4d"
$PinMl = "da80afa9ada4edbee557f13a863b1509053f87224cd5ad18b960c7428d48e25e"
$Manifest = "QSG-Release-Manifest-2026-12-28.json"

function Fail([string]$msg) { [Console]::Error.WriteLine("FAILED: $msg"); exit 3 }

function Sha256Hex([string]$path) {
  return (Get-FileHash -Algorithm SHA256 -LiteralPath $path).Hash.ToLowerInvariant()
}
function Sha512Hex([string]$path) {
  return (Get-FileHash -Algorithm SHA512 -LiteralPath $path).Hash.ToLowerInvariant()
}

if (-not (Test-Path -LiteralPath $SignedDir -PathType Container)) { Fail "signed folder not found: $SignedDir" }
if ($KeysDir -eq "") { $KeysDir = Join-Path $SignedDir "qsg-public-keys" }
$EdPub = Join-Path $KeysDir "qsg-release-ed25519-public.pem"
$MlPub = Join-Path $KeysDir "qsg-release-mldsa65-public.pem"

try { $null = & $OpenSsl version 2>$null } catch { Fail "OpenSSL not found. Install OpenSSL 3.5 or later, or pass -OpenSsl <path>." }
$algos = (& $OpenSsl list -signature-algorithms 2>$null) -join "`n"
if ($algos -notmatch "ML-DSA-65") { Fail "OpenSSL lacks ML-DSA-65 (need OpenSSL 3.5 or later)" }

if (-not (Test-Path -LiteralPath $EdPub -PathType Leaf)) { Fail "missing Ed25519 public key: $EdPub" }
if (-not (Test-Path -LiteralPath $MlPub -PathType Leaf)) { Fail "missing ML-DSA-65 public key: $MlPub" }
if ((Sha256Hex $EdPub) -ne $PinEd) { Fail "Ed25519 public key fingerprint does not match pinned $PinEd" }
if ((Sha256Hex $MlPub) -ne $PinMl) { Fail "ML-DSA-65 public key fingerprint does not match pinned $PinMl" }
Write-Output "Pinned public keys OK"

$prefix = [System.Text.Encoding]::ASCII.GetBytes("QSG-RELEASE-V2`n")
$tmp = Join-Path ([System.IO.Path]::GetTempPath()) ("qsg-verify-" + [guid]::NewGuid().ToString())
New-Item -ItemType Directory -Path $tmp | Out-Null

function VerifySig([string]$pub, [string]$inputFile, [string]$sig) {
  & $OpenSsl pkeyutl -verify -rawin -pubin -inkey $pub -in $inputFile -sigfile $sig *> $null
  return ($LASTEXITCODE -eq 0)
}

try {
  $suffixes = @(".sha256", ".sha512", ".ed25519.sig", ".mldsa65.sig")
  $all = Get-ChildItem -LiteralPath $SignedDir -File | Where-Object { -not $_.Name.StartsWith(".") }
  $payloads = @()
  foreach ($f in $all) {
    $isSide = $false
    foreach ($s in $suffixes) { if ($f.Name.EndsWith($s)) { $isSide = $true } }
    if (-not $isSide) { $payloads += $f }
  }
  if ($payloads.Count -eq 0) { Fail "no signed files found in $SignedDir" }

  foreach ($f in ($payloads | Sort-Object Name)) {
    $base = $f.Name
    foreach ($s in $suffixes) {
      if (-not (Test-Path -LiteralPath ($f.FullName + $s) -PathType Leaf)) { Fail "$base : missing $base$s" }
    }
    if ((Get-Item -LiteralPath ($f.FullName + ".ed25519.sig")).Length -ne 64) { Fail "$base : Ed25519 signature length is not 64 bytes" }
    if ((Get-Item -LiteralPath ($f.FullName + ".mldsa65.sig")).Length -ne 3309) { Fail "$base : ML-DSA-65 signature length is not 3309 bytes" }

    $side256 = ((Get-Content -LiteralPath ($f.FullName + ".sha256") -Raw).Trim() -split "\s+")[0].ToLowerInvariant()
    $side512 = ((Get-Content -LiteralPath ($f.FullName + ".sha512") -Raw).Trim() -split "\s+")[0].ToLowerInvariant()
    if ($side256 -ne (Sha256Hex $f.FullName)) { Fail "$base : SHA-256 sidecar mismatch" }
    if ($side512 -ne (Sha512Hex $f.FullName)) { Fail "$base : SHA-512 sidecar mismatch" }

    $in = Join-Path $tmp "in.bin"
    $bytes = [System.IO.File]::ReadAllBytes($f.FullName)
    $buf = New-Object byte[] ($prefix.Length + $bytes.Length)
    [Array]::Copy($prefix, 0, $buf, 0, $prefix.Length)
    [Array]::Copy($bytes, 0, $buf, $prefix.Length, $bytes.Length)
    [System.IO.File]::WriteAllBytes($in, $buf)

    if (-not (VerifySig $EdPub $in ($f.FullName + ".ed25519.sig"))) { Fail "$base : Ed25519 signature invalid" }
    if (-not (VerifySig $MlPub $in ($f.FullName + ".mldsa65.sig"))) { Fail "$base : ML-DSA-65 signature invalid" }
    Write-Output "OK  $base  (SHA-256, SHA-512, Ed25519, ML-DSA-65)"
  }

  foreach ($f in $all) {
    foreach ($s in $suffixes) {
      if ($f.Name.EndsWith($s)) {
        $stem = $f.Name.Substring(0, $f.Name.Length - $s.Length)
        if (-not (Test-Path -LiteralPath (Join-Path $SignedDir $stem) -PathType Leaf)) { Fail "orphan $($f.Name): $stem is missing" }
      }
    }
  }

  $mp = Join-Path $SignedDir $Manifest
  if (-not (Test-Path -LiteralPath $mp -PathType Leaf)) { Fail "$Manifest is missing from $SignedDir" }
  try { $m = Get-Content -LiteralPath $mp -Raw | ConvertFrom-Json } catch { Fail "cannot parse $Manifest" }
  if ($m.schema -ne "qsg/release-manifest/v1") { Fail "manifest: unexpected schema" }
  if ($m.file_count -ne @($m.files).Count) { Fail "manifest: file_count does not match files list" }
  if ($m.release_signing_public_keys.ed25519_pem_sha256 -ne $PinEd -or $m.release_signing_public_keys.mldsa65_pem_sha256 -ne $PinMl) {
    Fail "manifest names different release-signing keys"
  }
  foreach ($row in @($m.files)) {
    $name = [string]$row.file
    if (-not $name -or $name.Contains("/") -or $name.Contains("\") -or $name.StartsWith(".")) { Fail "manifest: bad file name $name" }
    $p = Join-Path $SignedDir $name
    if (-not (Test-Path -LiteralPath $p -PathType Leaf)) { Fail "manifest: $name listed but missing" }
    if ((Get-Item -LiteralPath $p).Length -ne [int64]$row.bytes) { Fail "manifest: $name byte count mismatch" }
    if ((Sha256Hex $p) -ne ([string]$row.sha256).ToLowerInvariant()) { Fail "manifest: $name SHA-256 does not match manifest" }
    if ((Sha512Hex $p) -ne ([string]$row.sha512).ToLowerInvariant()) { Fail "manifest: $name SHA-512 does not match manifest" }
    Write-Output "OK  manifest entry $name"
  }
  Write-Output ("Manifest OK: " + @($m.files).Count + " listed file(s) present and matching")
  Write-Output ("VERIFIED: " + $payloads.Count + " file(s) passed hybrid Ed25519 + ML-DSA-65 verification.")
  exit 0
}
finally {
  Remove-Item -LiteralPath $tmp -Recurse -Force -ErrorAction SilentlyContinue
}
