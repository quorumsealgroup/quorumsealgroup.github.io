#!/usr/bin/env bash
# QSG offline hybrid release verifier (bash + OpenSSL 3.5+)
#
# Checks a Sign Mode "signed" folder:
#   <file>  <file>.sha256  <file>.sha512  <file>.ed25519.sig  <file>.mldsa65.sig
# Each signature covers the bytes "QSG-RELEASE-V2\n" followed by the exact file bytes.
# Both signatures must verify against the pinned QSG release-signing public keys.
# Exactly one QSG-Release-Manifest-*.json must be present. The folder may contain
# only that manifest, the files it lists, their four sidecars, and qsg-public-keys/.
# Fail-closed: any problem prints FAILED and exits 3. Exit 0 only if all pass.
#
# Usage:
#   qsg-verify-release.sh <signed-dir> [public-keys-dir]
# public-keys-dir defaults to <signed-dir>/qsg-public-keys.

set -uo pipefail
export LC_ALL=C

PIN_ED25519="ec7cd326a52101c972c9524f81d30b78144e8515f8066110b5d561105fc63b4d"
PIN_MLDSA65="da80afa9ada4edbee557f13a863b1509053f87224cd5ad18b960c7428d48e25e"

fail() { printf 'FAILED: %s\n' "$*" >&2; exit 3; }

[[ $# -ge 1 && $# -le 2 ]] || fail "usage: $0 <signed-dir> [public-keys-dir]"
SIGNED="$1"
[[ -n "$SIGNED" && -d "$SIGNED" ]] || fail "usage: $0 <signed-dir> [public-keys-dir]"
KEYS="${2:-}"
[[ -n "$KEYS" ]] || KEYS="$SIGNED/qsg-public-keys"

command -v openssl >/dev/null 2>&1 || fail "openssl not found"
command -v python3 >/dev/null 2>&1 || fail "python3 not found (needed to read the manifest)"
openssl list -signature-algorithms 2>/dev/null | grep -qi 'ML-DSA-65' || fail "openssl lacks ML-DSA-65 (need OpenSSL 3.5 or later): $(openssl version)"

TMP="$(mktemp -d)" || fail "could not create temporary directory"
trap 'rm -rf -- "$TMP"' EXIT

# Copy public keys before checking their fingerprints, and verify the same copies.
cp -- "$KEYS/qsg-release-ed25519-public.pem" "$TMP/ed.pub" 2>/dev/null || fail "missing or unreadable Ed25519 public key"
cp -- "$KEYS/qsg-release-mldsa65-public.pem" "$TMP/ml.pub" 2>/dev/null || fail "missing or unreadable ML-DSA-65 public key"
ED_PUB="$TMP/ed.pub"
ML_PUB="$TMP/ml.pub"
ed_fp="$(sha256sum "$ED_PUB" | cut -d' ' -f1)"
ml_fp="$(sha256sum "$ML_PUB" | cut -d' ' -f1)"
[[ "$ed_fp" == "$PIN_ED25519" ]] || fail "Ed25519 public key fingerprint $ed_fp does not match pinned $PIN_ED25519"
[[ "$ml_fp" == "$PIN_MLDSA65" ]] || fail "ML-DSA-65 public key fingerprint $ml_fp does not match pinned $PIN_MLDSA65"

mkdir "$TMP/signed" || fail "could not create snapshot"
python3 - "$SIGNED" "$TMP/signed" "$PIN_ED25519" "$PIN_MLDSA65" <<'PY' || exit 3
import hashlib, json, os, re, shutil, stat, sys, traceback, zipfile

def bad(msg):
    print("FAILED: " + msg, file=sys.stderr)
    sys.exit(3)

def run():
    signed, dest, pin_ed, pin_ml = sys.argv[1:]
    suffixes = (".sha256", ".sha512", ".ed25519.sig", ".mldsa65.sig")
    entries = sorted(os.listdir(signed))

    # Discover before trusting anything else: zero or multiple manifests fail.
    manifests = [n for n in entries if n.startswith("QSG-Release-Manifest-") and n.endswith(".json")]
    if len(manifests) != 1:
        bad("expected exactly one QSG-Release-Manifest-*.json, found %d" % len(manifests))
    manifest = manifests[0]

    files = set()
    for n in entries:
        p = os.path.join(signed, n)
        st = os.lstat(p)
        if n == "qsg-public-keys" and stat.S_ISDIR(st.st_mode):
            allowed_keys = {
                "qsg-release-ed25519-public.pem", "qsg-release-mldsa65-public.pem",
                "qsg-release-ed25519-public.sha256", "qsg-release-mldsa65-public.sha256",
                "CEREMONY_RECORD.txt", "CEREMONY_RECORD.json",
            }
            for k in os.listdir(p):
                if k not in allowed_keys or not stat.S_ISREG(os.lstat(os.path.join(p, k)).st_mode):
                    bad("unexpected entry in qsg-public-keys: %r" % k)
            continue
        if not stat.S_ISREG(st.st_mode):
            bad("unexpected symlink, directory, or special file: %r" % n)
        if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._-]*", n):
            bad("unexpected hidden file or invalid file name: %r" % n)
        # Copy only regular files; reject symlinks at open time.
        fd = os.open(p, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
        with os.fdopen(fd, "rb") as src, open(os.path.join(dest, n), "xb") as out:
            if not stat.S_ISREG(os.fstat(src.fileno()).st_mode):
                bad("not a regular file: %r" % n)
            shutil.copyfileobj(src, out)
        files.add(n)

    def unique(pairs):
        d = {}
        for k, v in pairs:
            if k in d:
                bad("manifest: duplicate JSON key %r" % k)
            d[k] = v
        return d

    with open(os.path.join(dest, manifest), encoding="utf-8") as fh:
        m = json.load(fh, object_pairs_hook=unique)
    if not isinstance(m, dict) or m.get("schema") != "qsg/release-manifest/v1":
        bad("manifest: unexpected schema")
    rows = m.get("files")
    if not isinstance(rows, list) or type(m.get("file_count")) is not int or m.get("file_count") != len(rows):
        bad("manifest: file_count does not match files list")
    keys = m.get("release_signing_public_keys")
    if not isinstance(keys, dict) or keys.get("ed25519_pem_sha256") != pin_ed or keys.get("mldsa65_pem_sha256") != pin_ml:
        bad("manifest names different release-signing keys")

    names = [manifest]
    seen = {manifest.lower()}
    for row in rows:
        if not isinstance(row, dict):
            bad("manifest: invalid file entry")
        name = row.get("file")
        if not isinstance(name, str) or not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._-]*", name) or name.endswith(suffixes):
            bad("manifest: bad file name %r" % name)
        if name.lower().startswith("qsg-release-manifest-") and name.lower().endswith(".json"):
            bad("manifest: bad file name %r" % name)
        if name.lower() in seen:
            bad("manifest: duplicate file name %r" % name)
        if name not in files:
            bad("manifest: %s listed but missing" % name)
        seen.add(name.lower())
        names.append(name)

    expected = set(names)
    for n in names:
        for s in suffixes:
            expected.add(n + s)
    extra = files - expected
    missing = expected - files
    if extra:
        bad("extra file(s) not covered by the manifest: %s" % ", ".join(sorted(extra)))
    if missing:
        bad("missing sidecar or signature file(s): %s" % ", ".join(sorted(missing)))

    def digest(data, alg):
        return hashlib.new(alg, data).hexdigest()

    data_by_name = {}
    for n in names:
        with open(os.path.join(dest, n), "rb") as fh:
            b = fh.read()
        data_by_name[n] = (len(b), digest(b, "sha256"), digest(b, "sha512"))
        for alg, idx in (("sha256", 1), ("sha512", 2)):
            with open(os.path.join(dest, n + "." + alg), "rb") as fh:
                side = fh.read()
            want = (data_by_name[n][idx] + "  " + n + "\n").encode("ascii")
            if side != want:
                label = "SHA-256" if alg == "sha256" else "SHA-512"
                bad("%s: %s sidecar mismatch or wrong filename" % (n, label))
        for alg, size in (("ed25519", 64), ("mldsa65", 3309)):
            actual = os.path.getsize(os.path.join(dest, n + "." + alg + ".sig"))
            if actual != size:
                bad("%s: %s signature is %d bytes, expected %d" % (n, alg, actual, size))

    for row in rows:
        n = row["file"]
        size, h256, h512 = data_by_name[n]
        if type(row.get("bytes")) is not int or size != row["bytes"]:
            bad("manifest: %s byte count mismatch" % n)
        if h256 != row.get("sha256"):
            bad("manifest: %s SHA-256 does not match manifest" % n)
        if h512 != row.get("sha512"):
            bad("manifest: %s SHA-512 does not match manifest" % n)

    if "toolguard_binaries" in m:
        block = m["toolguard_binaries"]
        if not isinstance(block, dict) or set(block) != {"linux_x86_64", "windows_x86_64"}:
            bad("manifest: invalid toolguard_binaries block")
        archives = [r["file"] for r in rows if re.fullmatch(r"QSG-ToolGuard-v[^/]+\.zip", r["file"])]
        if len(archives) != 1:
            bad("manifest: toolguard_binaries requires exactly one ToolGuard archive")
        archive = archives[0]
        root = archive[:-4]
        paths = {
            "linux_x86_64": root + "/bin/linux-x86_64/toolguard",
            "windows_x86_64": root + "/bin/windows-x86_64/toolguard.exe",
        }
        with zipfile.ZipFile(os.path.join(dest, archive)) as z:
            for platform, path in paths.items():
                item = block[platform]
                if not isinstance(item, dict) or item.get("path_in_archive") != path:
                    bad("manifest: invalid ToolGuard binary path for " + platform)
                if z.namelist().count(path) != 1:
                    bad("manifest: ToolGuard binary missing or duplicated: " + path)
                b = z.read(path)
                if digest(b, "sha256") != item.get("sha256") or digest(b, "sha512") != item.get("sha512"):
                    bad("manifest: ToolGuard binary hash mismatch: " + path)

    with open(os.path.join(dest, "..", "names"), "w", encoding="ascii") as fh:
        fh.write("".join(n + "\n" for n in sorted(names)))
    with open(os.path.join(dest, "..", "listed"), "w", encoding="ascii") as fh:
        fh.write("".join(r["file"] + "\n" for r in rows))

try:
    run()
except Exception as e:
    bad("cannot verify signed folder: %s" % e)
PY

printf 'Pinned public keys OK (Ed25519 %s, ML-DSA-65 %s)\n' "${ed_fp:0:16}" "${ml_fp:0:16}"
count=0
while IFS= read -r base; do
  f="$TMP/signed/$base"
  { printf 'QSG-RELEASE-V2\n'; cat -- "$f"; } > "$TMP/in" || fail "$base: cannot read file"
  openssl pkeyutl -verify -rawin -pubin -inkey "$ED_PUB" -in "$TMP/in" -sigfile "$f.ed25519.sig" >/dev/null 2>&1 \
    || fail "$base: Ed25519 signature invalid"
  openssl pkeyutl -verify -rawin -pubin -inkey "$ML_PUB" -in "$TMP/in" -sigfile "$f.mldsa65.sig" >/dev/null 2>&1 \
    || fail "$base: ML-DSA-65 signature invalid"
  printf 'OK  %s  (SHA-256, SHA-512, Ed25519, ML-DSA-65)\n' "$base"
  count=$((count + 1))
done < "$TMP/names"

listed=0
while IFS= read -r base; do
  printf 'OK  manifest entry %s\n' "$base"
  listed=$((listed + 1))
done < "$TMP/listed"
printf 'Manifest OK: %d listed file(s) present and matching\n' "$listed"
printf 'VERIFIED: %d file(s) passed hybrid Ed25519 + ML-DSA-65 verification.\n' "$count"
exit 0
