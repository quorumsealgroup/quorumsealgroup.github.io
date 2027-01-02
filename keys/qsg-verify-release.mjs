#!/usr/bin/env node
// QSG shared release-archive verifier (Node.js 20+, no OpenSSL needed).
//
// Checks a QSG release file (for example QSG-Watchdog-v1.1.0.zip) together with its sidecars:
//   <file>.sha256  <file>.sha512  <file>.ed25519.sig  <file>.mldsa65.sig
// Each signature covers the bytes "QSG-RELEASE-V2\n" followed by the exact file bytes.
// The target may also be a signed folder; then every regular non-sidecar file in it is checked,
// and any release manifest (detected by name or schema "qsg/release-manifest/v1") must be signed
// and match every file it lists.
//
// Public keys: qsg-release-ed25519-public.pem and qsg-release-mldsa65-public.pem, found in
// --keys <dir>, <dir>/qsg-public-keys, this script's bundled qsg-release-keys folder, or the
// target folder. A legacy pin (Ed25519 key only) counts only when it is a trusted --keys folder
// outside the target folder or the bundled pin, never when it is inside or equal to the target
// folder. Both keys are pinned by SHA-256 fingerprint of the PEM file.
//
// Policy:
//   default        hybrid: both Ed25519 and ML-DSA-65 signatures must be present and valid.
//                  An ML-DSA-65-only release needs --pq-only. A legacy Ed25519-only release is
//                  accepted only against a legacy pin (Ed25519 key present, no ML-DSA-65 key)
//                  or with --allow-legacy, and is reported LEGACY, never PASS.
//   --require-pq   a valid ML-DSA-65 signature is required; legacy is always rejected.
//   --pq-only      accept ML-DSA-65-only releases (Ed25519 signature absent); hybrid still passes.
//   --allow-legacy accept a legacy Ed25519-only release; result is LEGACY.
//   --complete     folder mode: require exactly one manifest, every file in files and
//                  also_in_this_signing_batch present and matching, and no unexpected subfolders.
//
// Exit codes: 0 = PASS, 2 = USAGE, 3 = FAILED (missing, mismatched, bad signature, bad key),
//             8 = LEGACY (accepted legacy Ed25519-only release; not a PASS).

import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PIN_ED25519 = "ec7cd326a52101c972c9524f81d30b78144e8515f8066110b5d561105fc63b4d";
const PIN_MLDSA65 = "da80afa9ada4edbee557f13a863b1509053f87224cd5ad18b960c7428d48e25e";
const ED_NAME = "qsg-release-ed25519-public.pem";
const ML_NAME = "qsg-release-mldsa65-public.pem";
const ED_SHA_NAME = "qsg-release-ed25519-public.sha256";
const ML_SHA_NAME = "qsg-release-mldsa65-public.sha256";
const ML_SPKI_PREFIX = Buffer.from("308207b2300b0609608648016503040312038207a100", "hex");
const SKIP_KEY_PINS = new Map([[ED_NAME, PIN_ED25519], [ML_NAME, PIN_MLDSA65]]);
const DOMAIN = Buffer.from("QSG-RELEASE-V2\n", "ascii");
const SIDECARS = [".sha256", ".sha512", ".ed25519.sig", ".mldsa65.sig"];
const EXIT_USAGE = 2;
const EXIT_FAIL = 3;
const EXIT_LEGACY = 8;

class Fail extends Error {
  constructor(msg, code = EXIT_FAIL) {
    super(msg);
    this.exitCode = code;
  }
}
function fail(msg) { throw new Fail(msg, EXIT_FAIL); }
function usageFail(msg) { throw new Fail(msg, EXIT_USAGE); }

function safeName(s) {
  return JSON.stringify(String(s)).replace(/[\u007f-\u009f]/g, (c) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"));
}

const USAGE = [
  "Usage:",
  "  node qsg-verify-release.mjs <release-file | signed-folder> [--keys <dir>] [--require-pq] [--pq-only] [--allow-legacy] [--complete]",
  "",
  "Exit codes: 0 PASS, 2 USAGE, 3 FAILED, 8 LEGACY (accepted legacy Ed25519-only release, not a PASS).",
].join("\n");

function parseArgs(argv) {
  if (argv.length === 1 && (argv[0] === "--help" || argv[0] === "-h")) {
    console.log(USAGE);
    process.exit(0);
  }
  const opts = { target: null, keys: null, requirePq: false, pqOnly: false, allowLegacy: false, complete: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--help" || a === "-h") {
      usageFail("unexpected " + a + " with other arguments\n" + USAGE);
    } else if (a === "--keys") {
      const val = argv[++i];
      if (!val) usageFail("--keys needs a non-empty folder\n" + USAGE);
      opts.keys = val;
    } else if (a.startsWith("--keys=")) {
      const val = a.slice(7);
      if (!val) usageFail("--keys= needs a non-empty folder\n" + USAGE);
      opts.keys = val;
    } else if (a === "--require-pq") opts.requirePq = true;
    else if (a === "--pq-only") opts.pqOnly = true;
    else if (a === "--allow-legacy") opts.allowLegacy = true;
    else if (a === "--complete") opts.complete = true;
    else if (a.startsWith("-")) usageFail("unknown option " + safeName(a) + "\n" + USAGE);
    else if (opts.target === null) opts.target = a;
    else usageFail("unexpected argument " + safeName(a) + "\n" + USAGE);
  }
  if (!opts.target) usageFail(USAGE);
  if (opts.allowLegacy && opts.requirePq) fail("--allow-legacy and --require-pq cannot be combined");
  if (opts.allowLegacy && opts.pqOnly) fail("--allow-legacy and --pq-only cannot be combined");
  return opts;
}

const sha = (alg, buf) => crypto.createHash(alg).update(buf).digest("hex");
const isFile = (p) => { try { return fs.statSync(p).isFile(); } catch { return false; } };
const isDir = (p) => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };
const lstatOrNull = (p) => {
  try { return fs.lstatSync(p); }
  catch (e) {
    if (e && e.code === "ENOENT") return null;
    return fail("cannot inspect " + safeName(path.basename(p)) + ": " + (e && e.message ? e.message : String(e)));
  }
};

function normComparePath(p) {
  return process.platform === "win32" ? p.toLowerCase() : p;
}

function assertSafeEntryName(n) {
  if (n.includes(":")) fail(safeName(n) + ": colon / alternate data stream names are not allowed");
}

// Inspect p via lstat AND realpath relative to its parent to catch symlinks, Windows junctions, and reparse points.
function inspectEntry(p, displayName) {
  const st = lstatOrNull(p);
  if (!st) return null;
  if (st.isSymbolicLink()) fail(safeName(displayName) + ": symbolic links are not allowed");
  try {
    const parentReal = fs.realpathSync(path.dirname(p));
    const entryReal = fs.realpathSync(p);
    const expected = path.join(parentReal, path.basename(p));
    if (normComparePath(entryReal) !== normComparePath(expected)) {
      fail(safeName(displayName) + ": symbolic links or reparse points are not allowed");
    }
  } catch (e) {
    fail(safeName(displayName) + ": cannot resolve path (" + (e && e.message ? e.message : String(e)) + ")");
  }
  return st;
}

// Returns true for a regular file, false if nothing exists there. Fails on a symlink, junction, or non-regular entry.
function regularOrAbsent(p) {
  const base = path.basename(p);
  assertSafeEntryName(base);
  const st = inspectEntry(p, base);
  if (!st) return false;
  if (!st.isFile()) fail(safeName(base) + ": not a regular file");
  return true;
}

function isSameOrInside(childDir, parentDir) {
  try {
    const c = normComparePath(fs.realpathSync(childDir));
    const p = normComparePath(fs.realpathSync(parentDir));
    const rel = path.relative(p, c);
    return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
  } catch {
    return true; // fail closed: never treat unresolvable path as trusted legacy pin
  }
}

// Returns { dir, trusted }. trusted is true only when the keys come from a --keys folder
// outside the target folder or from the pin bundled with this verifier (when outside target).
// A --keys folder inside or equal to the target folder is never a legacy pin.
function findKeysDir(opts, targetDir) {
  const candidates = [];
  if (opts.keys) {
    candidates.push([opts.keys, true], [path.join(opts.keys, "qsg-public-keys"), true]);
  } else {
    candidates.push([HERE, true], [path.join(HERE, "keys"), true], [path.join(HERE, "qsg-release-keys"), true]);
    candidates.push([targetDir, false], [path.join(targetDir, "qsg-public-keys"), false], [path.join(targetDir, "keys"), false]);
  }
  for (const [c, baseTrusted] of candidates) {
    if (isFile(path.join(c, ED_NAME)) || isFile(path.join(c, ML_NAME))) {
      const trusted = baseTrusted && !isSameOrInside(c, targetDir);
      return { dir: c, trusted };
    }
  }
  fail("QSG release public keys not found; pass --keys <folder containing " + ED_NAME + ">");
}

function parseMlDsa65PublicPem(pem) {
  const text = pem.toString("ascii");
  const m = /^\s*-----BEGIN PUBLIC KEY-----\r?\n([\s\S]+?)\r?\n-----END PUBLIC KEY-----\s*$/.exec(text);
  if (!m) fail(ML_NAME + " is not a valid PEM public key");
  const b64 = m[1].replace(/\s+/g, "");
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(b64) || b64.length % 4 !== 0) {
    fail(ML_NAME + " contains invalid base64");
  }
  const der = Buffer.from(b64, "base64");
  if (der.length !== 1974 || !der.subarray(0, ML_SPKI_PREFIX.length).equals(ML_SPKI_PREFIX)) {
    fail(ML_NAME + " is not an ML-DSA-65 public key");
  }
  return der.subarray(ML_SPKI_PREFIX.length);
}

function validatePublicKeysSubfolder(subDir) {
  const entries = fs.readdirSync(subDir).sort((a, b) => a.localeCompare(b));
  const allowedPems = new Map([[ED_NAME, PIN_ED25519], [ML_NAME, PIN_MLDSA65]]);
  const allowedShas = new Map([[ED_SHA_NAME, PIN_ED25519], [ML_SHA_NAME, PIN_MLDSA65]]);
  const seen = new Set();
  for (const n of entries) {
    assertSafeEntryName(n);
    const p = path.join(subDir, n);
    const st = inspectEntry(p, "qsg-public-keys/" + n);
    if (!st || !st.isFile()) {
      fail("qsg-public-keys/" + safeName(n) + ": not a regular file (nested directories, symlinks, and special files are not allowed)");
    }
    if (allowedPems.has(n)) {
      const expected = allowedPems.get(n);
      const got = sha("sha256", fs.readFileSync(p));
      if (got !== expected) {
        fail("qsg-public-keys/" + safeName(n) + ": public key fingerprint " + got + " does not match pinned " + expected);
      }
      seen.add(n);
    } else if (allowedShas.has(n)) {
      const expected = allowedShas.get(n);
      const got = fs.readFileSync(p, "utf8").trim();
      if (got !== expected) {
        fail("qsg-public-keys/" + safeName(n) + ": fingerprint text does not match pinned " + expected);
      }
      seen.add(n);
    } else {
      fail("qsg-public-keys/" + safeName(n) + ": unexpected file in qsg-public-keys");
    }
  }
  for (const req of [ED_NAME, ML_NAME]) {
    if (!seen.has(req)) {
      fail("qsg-public-keys: missing required public key file " + safeName(req));
    }
  }
  console.log("OK  qsg-public-keys/ (" + entries.length + " pinned public key file(s))");
}

function loadKeys(dir, trusted) {
  const edPath = path.join(dir, ED_NAME);
  const mlPath = path.join(dir, ML_NAME);
  const hasEd = isFile(edPath);
  const hasMl = isFile(mlPath);
  if (!hasEd && !hasMl) fail("no QSG release public keys in " + safeName(dir));
  let ed = null, ml = null;
  if (hasEd) {
    const pem = fs.readFileSync(edPath);
    const fp = sha("sha256", pem);
    if (fp !== PIN_ED25519) fail("Ed25519 public key fingerprint " + fp + " does not match pinned " + PIN_ED25519);
    ed = crypto.createPublicKey(pem);
    if (ed.asymmetricKeyType !== "ed25519") fail(ED_NAME + " is not an Ed25519 public key");
  }
  if (hasMl) {
    const pem = fs.readFileSync(mlPath);
    const fp = sha("sha256", pem);
    if (fp !== PIN_MLDSA65) fail("ML-DSA-65 public key fingerprint " + fp + " does not match pinned " + PIN_MLDSA65);
    ml = parseMlDsa65PublicPem(pem);
  }
  if (!hasEd) fail("missing " + ED_NAME + " in " + safeName(dir));
  return { dir, ed, ml, legacyPin: trusted && hasEd && !hasMl };
}

function sidecarDigest(file, gotHash, sidecarPath, alg, name) {
  const text = fs.readFileSync(sidecarPath, "utf8").trim();
  const m = /^([0-9a-fA-F]+)\s+\*?(.+)$/.exec(text);
  if (!m) fail(safeName(name) + ": unreadable " + safeName(path.basename(sidecarPath)));
  if (path.basename(m[2].trim()) !== path.basename(file)) {
    fail(safeName(name) + ": " + safeName(path.basename(sidecarPath)) + " names a different file");
  }
  const want = m[1].toLowerCase();
  if (want !== gotHash) fail(safeName(name) + ": " + alg.toUpperCase() + " sidecar mismatch");
}

async function checkOne(file, keys, opts, mlDsa) {
  const name = path.basename(file);
  if (!regularOrAbsent(file)) fail(safeName(name) + ": file is missing");
  for (const suffix of SIDECARS) regularOrAbsent(file + suffix);
  const edSigPath = file + ".ed25519.sig";
  const mlSigPath = file + ".mldsa65.sig";
  const hasEdSig = regularOrAbsent(edSigPath);
  const hasMlSig = regularOrAbsent(mlSigPath);
  if (!hasEdSig && !hasMlSig) fail(safeName(name) + ": no signature files found");

  // Read file bytes once; check every digest, signature, and manifest entry against these exact bytes.
  const bytes = fs.readFileSync(file);
  const sha256 = sha("sha256", bytes);
  const sha512 = sha("sha512", bytes);

  for (const [suffix, alg, digest] of [[".sha256", "sha256", sha256], [".sha512", "sha512", sha512]]) {
    if (!regularOrAbsent(file + suffix)) fail(safeName(name) + ": missing " + safeName(name + suffix));
    sidecarDigest(file, digest, file + suffix, alg, name);
  }
  const msg = Buffer.concat([DOMAIN, bytes]);

  if (hasEdSig) {
    const sig = fs.readFileSync(edSigPath);
    if (sig.length !== 64) fail(safeName(name) + ": Ed25519 signature is " + sig.length + " bytes, expected 64");
    if (!crypto.verify(null, msg, keys.ed, sig)) fail(safeName(name) + ": Ed25519 signature invalid");
  }
  if (hasMlSig) {
    if (!keys.ml) fail(safeName(name) + ": ML-DSA-65 signature present but no ML-DSA-65 public key in " + safeName(keys.dir) + " (a legacy pin cannot verify post-quantum signatures)");
    const sig = fs.readFileSync(mlSigPath);
    if (sig.length !== 3309) fail(safeName(name) + ": ML-DSA-65 signature is " + sig.length + " bytes, expected 3309");
    if (!mlDsa.verify(new Uint8Array(sig), new Uint8Array(msg), new Uint8Array(keys.ml))) fail(safeName(name) + ": ML-DSA-65 signature invalid");
  }

  if (hasEdSig && hasMlSig) return { name, mode: "hybrid", legacy: false, bytes, sha256, sha512 };
  if (hasMlSig) {
    if (!opts.pqOnly) fail(safeName(name) + ": ML-DSA-65-only release (no Ed25519 signature); pass --pq-only to accept it");
    return { name, mode: "ml-dsa-65", legacy: false, bytes, sha256, sha512 };
  }
  // Ed25519 only: legacy.
  if (opts.requirePq) fail(safeName(name) + ": legacy Ed25519-only release rejected under --require-pq");
  if (opts.pqOnly) fail(safeName(name) + ": legacy Ed25519-only release rejected under --pq-only");
  if (!(keys.legacyPin || opts.allowLegacy)) {
    fail(safeName(name) + ": legacy Ed25519-only release (no ML-DSA-65 signature) rejected; legacy releases are accepted only against a legacy Ed25519-only key set or with --allow-legacy");
  }
  return { name, mode: "legacy-ed25519", legacy: true, bytes, sha256, sha512 };
}

function scanFolder(dir, opts) {
  const names = fs.readdirSync(dir).sort((a, b) => a.localeCompare(b));
  const sidecars = [];
  const sidecarBases = new Set();
  const regularFiles = [];
  const subfolders = [];

  for (const n of names) {
    assertSafeEntryName(n);
    const p = path.join(dir, n);
    const st = inspectEntry(p, n);
    if (!st) fail(safeName(n) + ": cannot inspect entry");
    if (st.isDirectory()) {
      if (SIDECARS.some((x) => n.endsWith(x))) {
        fail(safeName(n) + ": sidecar is a symbolic link or not a regular file");
      }
      subfolders.push(n);
      continue;
    }
    if (!st.isFile()) fail(safeName(n) + ": not a regular file");
    const s = SIDECARS.find((x) => n.endsWith(x));
    if (s) {
      const base = n.slice(0, -s.length);
      if (!base || SIDECARS.some((s2) => base.endsWith(s2))) {
        fail(safeName(n) + ": sidecar-of-sidecar is not allowed");
      }
      sidecars.push({ name: n, base, suffix: s });
      sidecarBases.add(base);
    } else {
      regularFiles.push(n);
    }
  }

  for (const sub of subfolders) {
    if (opts.complete) {
      if (sub === "qsg-public-keys") {
        validatePublicKeysSubfolder(path.join(dir, sub));
        continue;
      }
      fail("unexpected subfolder " + safeName(sub) + " not allowed under --complete");
    }
    console.log("NOT CHECKED (subfolder): " + safeName(sub));
  }

  const payloads = [];
  const skipped = [];
  for (const n of regularFiles) {
    if (SKIP_KEY_PINS.has(n) && !sidecarBases.has(n)) {
      const keyBytes = fs.readFileSync(path.join(dir, n));
      const fp = sha("sha256", keyBytes);
      const expected = SKIP_KEY_PINS.get(n);
      if (fp !== expected) {
        fail(safeName(n) + ": public key file fingerprint " + fp + " does not match pinned " + expected);
      }
      if (opts.complete) {
        fail("skipped file " + safeName(n) + " is not allowed under --complete");
      }
      skipped.push(n);
      console.log("SKIPPED (not verified): " + safeName(n));
    } else {
      payloads.push(n);
    }
  }

  const payloadSet = new Set(payloads);
  for (const sc of sidecars) {
    if (!payloadSet.has(sc.base)) {
      fail("orphan " + safeName(sc.name) + ": " + safeName(sc.base) + " is missing or not a regular file");
    }
  }

  return payloads;
}

function isManifestName(n) {
  return /^qsg-release-manifest-.*\.json$/i.test(n);
}

function parseManifestCandidate(name, bytes, requiredByName) {
  let m;
  try {
    m = JSON.parse(bytes.toString("utf8"));
  } catch {
    if (requiredByName) fail("manifest: cannot parse " + safeName(name));
    return null;
  }
  if (m === null || typeof m !== "object" || Array.isArray(m)) {
    if (requiredByName) fail("manifest: " + safeName(name) + " is not a JSON object");
    return null;
  }
  if (m.schema === "qsg/release-manifest/v1") return m;
  if (requiredByName) fail("manifest: unexpected schema in " + safeName(name));
  return null;
}

function validateManifestRow(row, mf) {
  if (!row || typeof row !== "object" || Array.isArray(row)) {
    fail("manifest: bad entry in " + safeName(mf));
  }
  const n = typeof row.file === "string" ? row.file : "";
  if (!n || n.includes("/") || n.includes("\\") || n.includes(":") || n.startsWith(".")) {
    fail("manifest: bad file name " + safeName(n));
  }
  return n;
}

// RT5 M1: one manifest-structure validation shared by folder mode and single-file mode,
// so the two modes cannot drift. Checks: non-empty files list, file_count, signing-key pins,
// also_in_this_signing_batch shape, valid row names, no self-listing, no duplicate rows.
// Returns the validated rows ({ n, row, optional }) in manifest order.
function validateManifestStructure(mf, m) {
  const files = m.files;
  if (!Array.isArray(files) || files.length === 0) {
    fail("manifest: files list in " + safeName(mf) + " must not be empty");
  }
  if (m.file_count !== files.length) {
    fail("manifest: file_count does not match files list in " + safeName(mf));
  }
  const k = (m.release_signing_public_keys && typeof m.release_signing_public_keys === "object")
    ? m.release_signing_public_keys : {};
  if (k.ed25519_pem_sha256 !== PIN_ED25519) {
    fail("manifest: " + safeName(mf) + " names a different Ed25519 release-signing key");
  }
  if (k.mldsa65_pem_sha256 !== PIN_MLDSA65) {
    fail("manifest: " + safeName(mf) + " names a different ML-DSA-65 release-signing key");
  }
  const also = m.also_in_this_signing_batch === undefined ? [] : m.also_in_this_signing_batch;
  if (!Array.isArray(also)) {
    fail("manifest: also_in_this_signing_batch in " + safeName(mf) + " is not a list");
  }
  const seen = new Set();
  const rows = [];
  for (const [list, optional] of [[files, false], [also, true]]) {
    for (const row of list) {
      const n = validateManifestRow(row, mf);
      if (n === mf) fail("manifest: " + safeName(mf) + " cannot list itself");
      if (seen.has(n)) fail("manifest: duplicate entry " + safeName(n) + " in " + safeName(mf));
      seen.add(n);
      rows.push({ n, row, optional });
    }
  }
  return { rows, seen };
}

function checkManifests(dir, results, opts) {
  const verifiedMap = new Map(results.map((r) => [r.name, r]));
  const manifests = [];
  for (const r of results) {
    const m = parseManifestCandidate(r.name, r.bytes, isManifestName(r.name));
    if (m) manifests.push({ name: r.name, doc: m });
  }
  if (opts.complete && manifests.length !== 1) {
    fail("manifest: --complete requires exactly one release manifest, found " + manifests.length);
  }
  for (const { name: mf, doc: m } of manifests) {
    const { rows: validatedRows, seen } = validateManifestStructure(mf, m);
    let checked = 0;
    let absent = 0;

    for (const { n, row, optional } of validatedRows) {
      const entry = verifiedMap.get(n);
      if (!optional) {
        if (!entry) fail("manifest: " + safeName(n) + " listed in " + safeName(mf) + " but missing");
        if (entry.bytes.length !== row.bytes) fail("manifest: " + safeName(n) + " byte count mismatch");
        if (entry.sha256 !== row.sha256) fail("manifest: " + safeName(n) + " SHA-256 does not match manifest");
        if (entry.sha512 !== row.sha512) fail("manifest: " + safeName(n) + " SHA-512 does not match manifest");
        console.log("OK  manifest entry " + safeName(n));
        checked++;
      } else if (entry) {
        if (entry.bytes.length !== row.bytes) fail("manifest: " + safeName(n) + " byte count mismatch");
        if (entry.sha256 !== row.sha256) fail("manifest: " + safeName(n) + " SHA-256 does not match manifest");
        if (entry.sha512 !== row.sha512) fail("manifest: " + safeName(n) + " SHA-512 does not match manifest");
        console.log("OK  manifest entry " + safeName(n));
        checked++;
      } else {
        const diskPath = path.join(dir, n);
        if (lstatOrNull(diskPath) !== null) {
          fail("manifest: " + safeName(n) + " exists on disk but was not verified");
        }
        if (opts.complete) {
          fail("manifest: " + safeName(n) + " listed in " + safeName(mf) + " is missing (required under --complete)");
        }
        console.log("SKIPPED  manifest entry " + safeName(n) + " (not present, not checked)");
        absent++;
      }
    }

    const manifestNames = new Set(manifests.map((x) => x.name));
    for (const r of results) {
      if (!manifestNames.has(r.name) && !seen.has(r.name)) {
        fail("manifest: verified file " + safeName(r.name) + " is not listed in " + safeName(mf));
      }
    }

    const summary = absent > 0
      ? checked + " listed file(s) verified, " + absent + " optional batch file(s) not present, not checked"
      : checked + " listed file(s) present and matching";
    console.log("Manifest OK: " + safeName(mf) + " (" + summary + ")");
  }
}

// RT4 L6: release signatures cover "QSG-RELEASE-V2\n" || fileBytes and do not bind the file
// name. In single-file mode, when a signed release manifest sits beside the file, the file
// name must match a manifest entry (with matching byte count, SHA-256, and SHA-512). The
// manifest itself must verify. With no manifest beside the file, the file name is not bound,
// and a clear warning is printed.
async function bindSingleFileToManifest(dir, r, keys, opts, mlDsa) {
  // Returns the verified manifest results so main() can compose their status with the file's.
  const manifestResults = [];
  if (isManifestName(r.name) || parseManifestCandidate(r.name, r.bytes, false)) return manifestResults;
  const candidates = [];
  for (const n of fs.readdirSync(dir).sort()) {
    if (n === r.name || !isManifestName(n)) continue;
    const mp = path.join(dir, n);
    const st = lstatOrNull(mp);
    if (!st || !st.isFile() || st.isSymbolicLink()) fail("manifest: " + safeName(n) + " is not a regular file");
    candidates.push(n);
  }
  if (candidates.length === 0) {
    console.log("WARNING: no release manifest beside " + safeName(r.name) + "; the signature covers the file bytes only and does not bind the file name. Verify the signed release manifest to confirm this file name.");
    return manifestResults;
  }
  let listed = false;
  for (const mf of candidates) {
    const mres = await checkOne(path.join(dir, mf), keys, opts, mlDsa);
    manifestResults.push(mres);
    const m = parseManifestCandidate(mf, mres.bytes, true);
    const { rows } = validateManifestStructure(mf, m);
    const hit = rows.find((x) => x.n === r.name);
    if (!hit) continue;
    listed = true;
    if (hit.row.bytes !== r.bytes.length) fail("manifest: " + safeName(r.name) + " byte count mismatch");
    if (hit.row.sha256 !== r.sha256) fail("manifest: " + safeName(r.name) + " SHA-256 does not match manifest");
    if (hit.row.sha512 !== r.sha512) fail("manifest: " + safeName(r.name) + " SHA-512 does not match manifest");
    console.log((mres.legacy ? "LEGACY  " : "OK  ") + "manifest entry " + safeName(r.name) + " in " + safeName(mf) + " (file name bound" + (mres.legacy ? ", manifest is legacy Ed25519-only" : "") + ")");
  }
  if (!listed) fail("manifest: " + safeName(r.name) + " is not listed in the release manifest beside it (file name not bound; possible rename)");
  return manifestResults;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const target = path.resolve(opts.target);
  assertSafeEntryName(path.basename(target));
  const targetStat = inspectEntry(target, path.basename(target));
  if (!targetStat) fail("not found: " + safeName(opts.target));
  if (!targetStat.isFile() && !targetStat.isDirectory()) {
    fail(safeName(opts.target) + ": not a regular file or folder");
  }
  const dirMode = targetStat.isDirectory();
  if (opts.complete && !dirMode) {
    fail("--complete applies only to folder mode");
  }
  const targetDir = dirMode ? target : path.dirname(target);
  const found = findKeysDir(opts, targetDir);
  const keys = loadKeys(found.dir, found.trusted);
  console.log(keys.legacyPin
    ? "Legacy pin: Ed25519 public key OK (" + PIN_ED25519.slice(0, 16) + "), no ML-DSA-65 key"
    : !keys.ml
      ? "Pinned Ed25519 public key OK (" + PIN_ED25519.slice(0, 16) + "); no ML-DSA-65 key loaded"
      : "Pinned public keys OK (Ed25519 " + PIN_ED25519.slice(0, 16) + ", ML-DSA-65 " + PIN_MLDSA65.slice(0, 16) + ")");

  const { ml_dsa65 } = await import(new URL("./vendor/node_modules/@noble/post-quantum/ml-dsa.js", import.meta.url));

  let files;
  if (dirMode) {
    files = scanFolder(target, opts).map((n) => path.join(target, n));
    if (files.length === 0) fail("no release files found in " + safeName(opts.target));
  } else {
    files = [target];
  }

  const results = [];
  for (const f of files) {
    const r = await checkOne(f, keys, opts, ml_dsa65);
    results.push(r);
    const label = r.mode === "hybrid" ? "SHA-256, SHA-512, Ed25519, ML-DSA-65"
      : r.mode === "ml-dsa-65" ? "SHA-256, SHA-512, ML-DSA-65" : "SHA-256, SHA-512, Ed25519 (legacy)";
    console.log((r.legacy ? "LEGACY  " : "OK  ") + safeName(r.name) + "  (" + label + ")");
  }
  if (dirMode) {
    checkManifests(target, results, opts);
  } else {
    const r = results[0];
    if (isManifestName(r.name) || parseManifestCandidate(r.name, r.bytes, false)) {
      console.log("NOTE: manifest signature only; listed files not checked");
    } else {
      // RT5 M1: the binding manifest is part of the composed result (worst of parts).
      for (const mres of await bindSingleFileToManifest(targetDir, r, keys, opts, ml_dsa65)) results.push(mres);
    }
  }

  const legacyCount = results.filter((r) => r.legacy).length;
  if (legacyCount > 0) {
    console.log("LEGACY: " + legacyCount + " of " + results.length + " file(s) are legacy Ed25519-only releases. This is not a post-quantum PASS.");
    process.exit(EXIT_LEGACY);
  }
  const modes = [...new Set(results.map((r) => r.mode))].map((m) => m === "hybrid" ? "hybrid Ed25519 + ML-DSA-65" : "ML-DSA-65-only").join(", ");
  console.log("VERIFIED: " + results.length + " file(s) passed " + modes + " verification.");
  process.exit(0);
}

main().catch((e) => {
  const code = e instanceof Fail && typeof e.exitCode === "number" ? e.exitCode : EXIT_FAIL;
  console.error("FAILED: " + (e instanceof Fail ? e.message : (e && e.stack) || e));
  process.exit(code);
});
