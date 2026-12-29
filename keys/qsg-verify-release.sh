#!/usr/bin/env bash
# QSG offline hybrid release verifier (bash + OpenSSL 3.5+)
#
# Checks a Sign Mode "signed" folder:
#   <file>  <file>.sha256  <file>.sha512  <file>.ed25519.sig  <file>.mldsa65.sig
# Each signature covers the bytes "QSG-RELEASE-V2\n" followed by the exact file bytes.
# Both signatures must verify against the pinned QSG release-signing public keys.
# If the signed release manifest is present, every file it lists must be present
# and match the manifest's SHA-256, SHA-512, and byte count.
# Fail-closed: any missing file, wrong key, bad length, digest mismatch, or bad
# signature prints FAILED and exits 3. Exit 0 only when everything passes.
#
# Usage:
#   qsg-verify-release.sh <signed-dir> [public-keys-dir]
# public-keys-dir defaults to <signed-dir>/qsg-public-keys.
# The signed release manifest must be present.

set -uo pipefail

PIN_ED25519="ec7cd326a52101c972c9524f81d30b78144e8515f8066110b5d561105fc63b4d"
PIN_MLDSA65="da80afa9ada4edbee557f13a863b1509053f87224cd5ad18b960c7428d48e25e"
MANIFEST="QSG-Release-Manifest-2026-12-28.json"

fail() { printf 'FAILED: %s\n' "$*" >&2; exit 3; }

SIGNED="${1:-}"
[[ -n "$SIGNED" && -d "$SIGNED" ]] || fail "usage: $0 <signed-dir> [public-keys-dir]"
KEYS="${2:-$SIGNED/qsg-public-keys}"
ED_PUB="$KEYS/qsg-release-ed25519-public.pem"
ML_PUB="$KEYS/qsg-release-mldsa65-public.pem"

command -v openssl >/dev/null 2>&1 || fail "openssl not found"
command -v python3 >/dev/null 2>&1 || fail "python3 not found (needed to read the manifest)"
openssl list -signature-algorithms 2>/dev/null | grep -qi 'ML-DSA-65' || fail "openssl lacks ML-DSA-65 (need OpenSSL 3.5 or later): $(openssl version)"

[[ -f "$ED_PUB" ]] || fail "missing Ed25519 public key: $ED_PUB"
[[ -f "$ML_PUB" ]] || fail "missing ML-DSA-65 public key: $ML_PUB"
ed_fp="$(sha256sum "$ED_PUB" | cut -d' ' -f1)"
ml_fp="$(sha256sum "$ML_PUB" | cut -d' ' -f1)"
[[ "$ed_fp" == "$PIN_ED25519" ]] || fail "Ed25519 public key fingerprint $ed_fp does not match pinned $PIN_ED25519"
[[ "$ml_fp" == "$PIN_MLDSA65" ]] || fail "ML-DSA-65 public key fingerprint $ml_fp does not match pinned $PIN_MLDSA65"
printf 'Pinned public keys OK (Ed25519 %s, ML-DSA-65 %s)\n' "${ed_fp:0:16}" "${ml_fp:0:16}"

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

verify_one() {
  local base="$1" f="$SIGNED/$1" ed ml
  [[ -f "$f" ]] || fail "$base: file missing"
  for s in sha256 sha512 ed25519.sig mldsa65.sig; do
    [[ -f "$f.$s" ]] || fail "$base: missing $base.$s"
  done
  ed="$(stat -c%s "$f.ed25519.sig")"
  ml="$(stat -c%s "$f.mldsa65.sig")"
  [[ "$ed" -eq 64 ]] || fail "$base: Ed25519 signature is $ed bytes, expected 64"
  [[ "$ml" -eq 3309 ]] || fail "$base: ML-DSA-65 signature is $ml bytes, expected 3309"
  (cd "$SIGNED" && sha256sum -c --quiet "$base.sha256" >/dev/null 2>&1) || fail "$base: SHA-256 sidecar mismatch"
  (cd "$SIGNED" && sha512sum -c --quiet "$base.sha512" >/dev/null 2>&1) || fail "$base: SHA-512 sidecar mismatch"
  { printf 'QSG-RELEASE-V2\n'; cat "$f"; } > "$TMP/in"
  openssl pkeyutl -verify -rawin -pubin -inkey "$ED_PUB" -in "$TMP/in" -sigfile "$f.ed25519.sig" >/dev/null 2>&1 \
    || fail "$base: Ed25519 signature invalid"
  openssl pkeyutl -verify -rawin -pubin -inkey "$ML_PUB" -in "$TMP/in" -sigfile "$f.mldsa65.sig" >/dev/null 2>&1 \
    || fail "$base: ML-DSA-65 signature invalid"
  printf 'OK  %s  (SHA-256, SHA-512, Ed25519, ML-DSA-65)\n' "$base"
}

count=0
while IFS= read -r -d '' f; do
  base="$(basename "$f")"
  case "$base" in
    *.sha256|*.sha512|*.ed25519.sig|*.mldsa65.sig) continue ;;
  esac
  verify_one "$base"
  count=$((count + 1))
done < <(find "$SIGNED" -maxdepth 1 -type f ! -name '.*' -print0 | sort -z)
[[ "$count" -gt 0 ]] || fail "no signed files found in $SIGNED"

# Orphan sidecars or signatures whose file is missing
while IFS= read -r -d '' f; do
  base="$(basename "$f")"
  stem="${base%.sha256}"; stem="${stem%.sha512}"; stem="${stem%.ed25519.sig}"; stem="${stem%.mldsa65.sig}"
  [[ -f "$SIGNED/$stem" ]] || fail "orphan $base: $stem is missing"
done < <(find "$SIGNED" -maxdepth 1 -type f \( -name '*.sha256' -o -name '*.sha512' -o -name '*.ed25519.sig' -o -name '*.mldsa65.sig' \) -print0)

if [[ -f "$SIGNED/$MANIFEST" ]]; then
  python3 - "$SIGNED" "$MANIFEST" <<'PY' || exit 3
import hashlib, json, os, sys
signed, manifest = sys.argv[1], sys.argv[2]
def bad(msg):
    print("FAILED: manifest: " + msg, file=sys.stderr)
    sys.exit(3)
try:
    m = json.load(open(os.path.join(signed, manifest), encoding="utf-8"))
except Exception as e:
    bad("cannot parse %s: %s" % (manifest, e))
if m.get("schema") != "qsg/release-manifest/v1":
    bad("unexpected schema")
files = m.get("files")
if not isinstance(files, list) or m.get("file_count") != len(files):
    bad("file_count does not match files list")
keys = m.get("release_signing_public_keys", {})
if keys.get("ed25519_pem_sha256") != "ec7cd326a52101c972c9524f81d30b78144e8515f8066110b5d561105fc63b4d" \
   or keys.get("mldsa65_pem_sha256") != "da80afa9ada4edbee557f13a863b1509053f87224cd5ad18b960c7428d48e25e":
    bad("manifest names different release-signing keys")
for row in files:
    name = row.get("file", "")
    if not name or "/" in name or "\\" in name or name.startswith("."):
        bad("bad file name %r" % name)
    p = os.path.join(signed, name)
    if not os.path.isfile(p):
        bad("%s listed but missing" % name)
    b = open(p, "rb").read()
    if len(b) != row.get("bytes"):
        bad("%s byte count mismatch" % name)
    if hashlib.sha256(b).hexdigest() != row.get("sha256"):
        bad("%s SHA-256 does not match manifest" % name)
    if hashlib.sha512(b).hexdigest() != row.get("sha512"):
        bad("%s SHA-512 does not match manifest" % name)
    print("OK  manifest entry %s" % name)
print("Manifest OK: %d listed file(s) present and matching" % len(files))
PY
else
  fail "$MANIFEST is missing from $SIGNED"
fi

printf 'VERIFIED: %d file(s) passed hybrid Ed25519 + ML-DSA-65 verification.\n' "$count"
exit 0
