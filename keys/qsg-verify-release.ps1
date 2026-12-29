# QSG offline hybrid release verifier (PowerShell, calls OpenSSL 3.5+)
# Tested on Linux with PowerShell 7. Not tested on Windows.
#
# Checks a Sign Mode "signed" folder:
#   <file>  <file>.sha256  <file>.sha512  <file>.ed25519.sig  <file>.mldsa65.sig
# Each signature covers the bytes "QSG-RELEASE-V2\n" followed by the exact file bytes.
# Both signatures must verify against the pinned QSG release-signing public keys.
# Exactly one QSG-Release-Manifest-*.json must be present. The folder may contain
# only that manifest, the files it lists, their four sidecars, and qsg-public-keys/.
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
Set-StrictMode -Version 2.0
$PinEd = "ec7cd326a52101c972c9524f81d30b78144e8515f8066110b5d561105fc63b4d"
$PinMl = "da80afa9ada4edbee557f13a863b1509053f87224cd5ad18b960c7428d48e25e"

function Fail([string]$msg) { throw [System.Exception]::new("QSG-FAIL: $msg") }

function Sha256Hex([string]$path) {
  return (Get-FileHash -Algorithm SHA256 -LiteralPath $path).Hash.ToLowerInvariant()
}
function Sha512Hex([string]$path) {
  return (Get-FileHash -Algorithm SHA512 -LiteralPath $path).Hash.ToLowerInvariant()
}
function BytesHex([byte[]]$data, [string]$alg) {
  if ($alg -eq "SHA256") { $h = [System.Security.Cryptography.SHA256]::Create() }
  else { $h = [System.Security.Cryptography.SHA512]::Create() }
  try { return ([System.BitConverter]::ToString($h.ComputeHash($data))).Replace("-", "").ToLowerInvariant() }
  finally { $h.Dispose() }
}
function Prop($obj, [string]$name) {
  if ($null -eq $obj -or $obj -isnot [System.Management.Automation.PSCustomObject]) { return $null }
  $p = $obj.PSObject.Properties[$name]
  if ($null -eq $p) { return $null }
  return ,$p.Value
}
function Same([object]$a, [object]$b) {
  return ($a -is [string] -and $b -is [string] -and [string]::Equals($a, $b, [System.StringComparison]::Ordinal))
}
function IsInteger($v) {
  return ($v -is [int] -or $v -is [long])
}
function IsLink($item) {
  return ((($item.Attributes -band [System.IO.FileAttributes]::ReparsePoint) -ne 0) -or ($null -ne $item.LinkType))
}
function VerifySig([string]$pub, [string]$inputFile, [string]$sig) {
  & $OpenSsl pkeyutl -verify -rawin -pubin -inkey $pub -in $inputFile -sigfile $sig *> $null
  return ($LASTEXITCODE -eq 0)
}

$tmp = $null
$result = 3
try {
  if (-not (Test-Path -LiteralPath $SignedDir -PathType Container)) { Fail "signed folder not found: $SignedDir" }
  $SignedDir = (Get-Item -LiteralPath $SignedDir).FullName
  if ($KeysDir -eq "") { $KeysDir = Join-Path $SignedDir "qsg-public-keys" }

  try { $null = & $OpenSsl version 2>$null } catch { Fail "OpenSSL not found. Install OpenSSL 3.5 or later, or pass -OpenSsl <path>." }
  $algos = (& $OpenSsl list -signature-algorithms 2>$null) -join [string][char]10
  if ($algos -notmatch "ML-DSA-65") { Fail "OpenSSL lacks ML-DSA-65 (need OpenSSL 3.5 or later)" }

  $tmp = Join-Path ([System.IO.Path]::GetTempPath()) ("qsg-verify-" + [guid]::NewGuid().ToString())
  New-Item -ItemType Directory -Path $tmp | Out-Null
  $snap = Join-Path $tmp "signed"
  New-Item -ItemType Directory -Path $snap | Out-Null

  $EdPub = Join-Path $tmp "ed.pub"
  $MlPub = Join-Path $tmp "ml.pub"
  foreach ($pair in @(
    @("qsg-release-ed25519-public.pem", $EdPub, "Ed25519"),
    @("qsg-release-mldsa65-public.pem", $MlPub, "ML-DSA-65")
  )) {
    $src = Join-Path $KeysDir $pair[0]
    if (-not (Test-Path -LiteralPath $src -PathType Leaf)) { Fail "missing $([string]$pair[2]) public key: $src" }
    [System.IO.File]::Copy($src, $pair[1])
  }
  if ((Sha256Hex $EdPub) -cne $PinEd) { Fail "Ed25519 public key fingerprint does not match pinned $PinEd" }
  if ((Sha256Hex $MlPub) -cne $PinMl) { Fail "ML-DSA-65 public key fingerprint does not match pinned $PinMl" }

  $suffixes = @(".sha256", ".sha512", ".ed25519.sig", ".mldsa65.sig")
  $all = @(Get-ChildItem -LiteralPath $SignedDir -Force)
  $manifests = @($all | Where-Object {
    $_.Name.StartsWith("QSG-Release-Manifest-", [System.StringComparison]::Ordinal) -and
    $_.Name.EndsWith(".json", [System.StringComparison]::Ordinal)
  })
  if ($manifests.Count -ne 1) { Fail ("expected exactly one QSG-Release-Manifest-*.json, found " + $manifests.Count) }
  $Manifest = $manifests[0].Name

  $files = New-Object 'System.Collections.Generic.HashSet[string]' ([System.StringComparer]::Ordinal)
  $allowedKeys = @(
    "qsg-release-ed25519-public.pem", "qsg-release-mldsa65-public.pem",
    "qsg-release-ed25519-public.sha256", "qsg-release-mldsa65-public.sha256",
    "CEREMONY_RECORD.txt", "CEREMONY_RECORD.json"
  )
  foreach ($item in $all) {
    $n = $item.Name
    if (IsLink $item) { Fail "unexpected symlink or special file: $n" }
    if ($item.PSIsContainer) {
      if ($n -cne "qsg-public-keys") { Fail "unexpected directory: $n" }
      foreach ($k in @(Get-ChildItem -LiteralPath $item.FullName -Force)) {
        if ($k.PSIsContainer -or (IsLink $k) -or ($allowedKeys -cnotcontains $k.Name)) {
          Fail "unexpected entry in qsg-public-keys: $($k.Name)"
        }
      }
      continue
    }
    if ($n -cnotmatch '^[A-Za-z0-9][A-Za-z0-9._-]*\z') { Fail "unexpected hidden file or invalid file name: $n" }
    [System.IO.File]::Copy($item.FullName, (Join-Path $snap $n))
    [void]$files.Add($n)
  }

  $mp = Join-Path $snap $Manifest
  try {
    $utf8 = New-Object System.Text.UTF8Encoding($false, $true)
    $m = $utf8.GetString([System.IO.File]::ReadAllBytes($mp)) | ConvertFrom-Json
  } catch { Fail "cannot parse $Manifest" }
  if (-not (Same (Prop $m "schema") "qsg/release-manifest/v1")) { Fail "manifest: unexpected schema" }
  $rows = Prop $m "files"
  $fileCount = Prop $m "file_count"
  if ($rows -isnot [System.Array] -or -not (IsInteger $fileCount) -or $fileCount -ne $rows.Count) {
    Fail "manifest: file_count does not match files list"
  }
  $keys = Prop $m "release_signing_public_keys"
  if (-not (Same (Prop $keys "ed25519_pem_sha256") $PinEd) -or -not (Same (Prop $keys "mldsa65_pem_sha256") $PinMl)) {
    Fail "manifest names different release-signing keys"
  }

  $names = New-Object System.Collections.Generic.List[string]
  $names.Add($Manifest)
  $seen = New-Object 'System.Collections.Generic.HashSet[string]' ([System.StringComparer]::OrdinalIgnoreCase)
  [void]$seen.Add($Manifest)
  foreach ($row in $rows) {
    $name = Prop $row "file"
    if ($name -isnot [string] -or $name -cnotmatch '^[A-Za-z0-9][A-Za-z0-9._-]*\z') { Fail "manifest: bad file name $name" }
    foreach ($s in $suffixes) {
      if ($name.EndsWith($s, [System.StringComparison]::Ordinal)) { Fail "manifest: bad file name $name" }
    }
    $lower = $name.ToLowerInvariant()
    if ($lower.StartsWith("qsg-release-manifest-") -and $lower.EndsWith(".json")) { Fail "manifest: bad file name $name" }
    if (-not $seen.Add($name)) { Fail "manifest: duplicate file name $name" }
    if (-not $files.Contains($name)) { Fail "manifest: $name listed but missing" }
    $names.Add($name)
  }

  $expected = New-Object 'System.Collections.Generic.HashSet[string]' ([System.StringComparer]::Ordinal)
  foreach ($n in $names) {
    [void]$expected.Add($n)
    foreach ($s in $suffixes) { [void]$expected.Add($n + $s) }
  }
  $extra = @($files | Where-Object { -not $expected.Contains($_) } | Sort-Object)
  $missing = @($expected | Where-Object { -not $files.Contains($_) } | Sort-Object)
  if ($extra.Count -gt 0) { Fail ("extra file(s) not covered by the manifest: " + ($extra -join ", ")) }
  if ($missing.Count -gt 0) { Fail ("missing sidecar or signature file(s): " + ($missing -join ", ")) }

  Write-Output "Pinned public keys OK"
  $prefix = [System.Text.Encoding]::ASCII.GetBytes("QSG-RELEASE-V2" + [char]10)
  $sorted = [string[]]$names.ToArray()
  [Array]::Sort($sorted, [System.StringComparer]::Ordinal)
  foreach ($base in $sorted) {
    $f = Join-Path $snap $base
    $h = @{ sha256 = (Sha256Hex $f); sha512 = (Sha512Hex $f) }
    foreach ($alg in @("sha256", "sha512")) {
      $want = [System.Text.Encoding]::ASCII.GetBytes($h[$alg] + "  " + $base + [char]10)
      $side = [System.IO.File]::ReadAllBytes($f + "." + $alg)
      if ([Convert]::ToBase64String($side) -cne [Convert]::ToBase64String($want)) {
        $label = $(if ($alg -eq "sha256") { "SHA-256" } else { "SHA-512" })
        Fail "$base : $label sidecar mismatch or wrong filename"
      }
    }
    if ((Get-Item -LiteralPath ($f + ".ed25519.sig")).Length -ne 64) { Fail "$base : Ed25519 signature length is not 64 bytes" }
    if ((Get-Item -LiteralPath ($f + ".mldsa65.sig")).Length -ne 3309) { Fail "$base : ML-DSA-65 signature length is not 3309 bytes" }

    $in = Join-Path $tmp "in.bin"
    $bytes = [System.IO.File]::ReadAllBytes($f)
    $buf = New-Object byte[] ($prefix.Length + $bytes.Length)
    [Array]::Copy($prefix, 0, $buf, 0, $prefix.Length)
    [Array]::Copy($bytes, 0, $buf, $prefix.Length, $bytes.Length)
    [System.IO.File]::WriteAllBytes($in, $buf)

    if (-not (VerifySig $EdPub $in ($f + ".ed25519.sig"))) { Fail "$base : Ed25519 signature invalid" }
    if (-not (VerifySig $MlPub $in ($f + ".mldsa65.sig"))) { Fail "$base : ML-DSA-65 signature invalid" }
    Write-Output "OK  $base  (SHA-256, SHA-512, Ed25519, ML-DSA-65)"
  }

  foreach ($row in $rows) {
    $name = [string](Prop $row "file")
    $p = Join-Path $snap $name
    $size = Prop $row "bytes"
    if (-not (IsInteger $size) -or (Get-Item -LiteralPath $p).Length -ne $size) { Fail "manifest: $name byte count mismatch" }
    if (-not (Same (Prop $row "sha256") (Sha256Hex $p))) { Fail "manifest: $name SHA-256 does not match manifest" }
    if (-not (Same (Prop $row "sha512") (Sha512Hex $p))) { Fail "manifest: $name SHA-512 does not match manifest" }
  }

  if ($null -ne $m.PSObject.Properties["toolguard_binaries"]) {
    $block = Prop $m "toolguard_binaries"
    if ($block -isnot [System.Management.Automation.PSCustomObject]) { Fail "manifest: invalid toolguard_binaries block" }
    $platforms = @($block.PSObject.Properties | ForEach-Object { $_.Name })
    if ($platforms.Count -ne 2 -or $platforms -cnotcontains "linux_x86_64" -or $platforms -cnotcontains "windows_x86_64") {
      Fail "manifest: invalid toolguard_binaries block"
    }
    $archives = @($rows | ForEach-Object { [string](Prop $_ "file") } | Where-Object { $_ -cmatch '^QSG-ToolGuard-v.+\.zip\z' })
    if ($archives.Count -ne 1) { Fail "manifest: toolguard_binaries requires exactly one ToolGuard archive" }
    $archive = [string]$archives[0]
    $root = $archive.Substring(0, $archive.Length - 4)
    $paths = [ordered]@{
      linux_x86_64 = "$root/bin/linux-x86_64/toolguard"
      windows_x86_64 = "$root/bin/windows-x86_64/toolguard.exe"
    }
    Add-Type -AssemblyName System.IO.Compression
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $zip = [System.IO.Compression.ZipFile]::OpenRead((Join-Path $snap $archive))
    try {
      foreach ($platform in $paths.Keys) {
        $path = [string]$paths[$platform]
        $entryInfo = Prop $block $platform
        if (-not (Same (Prop $entryInfo "path_in_archive") $path)) { Fail "manifest: invalid ToolGuard binary path for $platform" }
        $matchesInZip = @($zip.Entries | Where-Object { $_.FullName -ceq $path })
        if ($matchesInZip.Count -ne 1) { Fail "manifest: ToolGuard binary missing or duplicated: $path" }
        $stream = $matchesInZip[0].Open()
        $mem = New-Object System.IO.MemoryStream
        try { $stream.CopyTo($mem); [byte[]]$data = $mem.ToArray() }
        finally { $stream.Dispose(); $mem.Dispose() }
        if (-not (Same (Prop $entryInfo "sha256") (BytesHex $data "SHA256")) -or
            -not (Same (Prop $entryInfo "sha512") (BytesHex $data "SHA512"))) {
          Fail "manifest: ToolGuard binary hash mismatch: $path"
        }
      }
    } finally { $zip.Dispose() }
  }

  foreach ($row in $rows) { Write-Output ("OK  manifest entry " + [string](Prop $row "file")) }
  Write-Output ("Manifest OK: " + $rows.Count + " listed file(s) present and matching")
  Write-Output ("VERIFIED: " + $names.Count + " file(s) passed hybrid Ed25519 + ML-DSA-65 verification.")
  $result = 0
}
catch {
  $msg = $_.Exception.Message
  if ($msg.StartsWith("QSG-FAIL: ")) { $msg = $msg.Substring(10) }
  [Console]::Error.WriteLine("FAILED: $msg")
  $result = 3
}
finally {
  if ($null -ne $tmp) { Remove-Item -LiteralPath $tmp -Recurse -Force -ErrorAction SilentlyContinue }
}
exit $result
