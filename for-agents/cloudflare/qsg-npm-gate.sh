#!/usr/bin/env bash
# qsg-npm-gate.sh: check an npm package with the free QSG Weigh Station
# before installing it, then install only the exact tarball that was checked.
# Usage: qsg-npm-gate.sh <name>@<version> [--receipt] [--allow-advisories]
# This calls an online service. It sends only the package name, version and
# the tarball's SHA-256 and SHA-512. Allow egress to qsgcyber.com and your npm
# registry (registry.npmjs.org by default), plus pay.quorumsealgroup.com if
# you use --receipt. --receipt requests a mainnet invoice only; the
# operator's own wallet pays it.
# A pass means the bytes match what was published, not that the package is
# safe or free of advisories. Dependencies are not checked.
# Passes only on a verified source: an npm registry integrity match or a
# signed QSG release. An unverified transparency-log index hit never passes.
# A verified match with a CISA KEV hit never passes. A verified match whose
# reply lists any OSV record, or lists other advisories, passes only with
# --allow-advisories (you reviewed them).
# If the check cannot be completed, the script stops before installing:
# the Weigh Station is unreachable or replies with a non-200 status, the
# reply is not JSON, the reply status is couldnt_check, or the reply has no
# OSV record count or no CISA KEV hit count (missing, null or not a number),
# or marks the OSV or KEV data as unavailable.
# Saved files: .qsg-check-<name>-<version>.json and, with --receipt,
# .qsg-invoice-<name>-<version>.json. For a scoped name, the leading "@" is
# dropped and "/" becomes "__", so @scope/pkg@1.0.0 gives
# .qsg-check-scope__pkg-1.0.0.json.
# Exit codes: 0 installed and pinned (with --receipt, invoice saved),
# 1 not verified (not installed), 2 check unreachable, check not completed,
# usage error, or npm pack failed (nothing installed), 3 only with
# --receipt: installed and pinned, but no invoice saved (no HTTP 402 with
# an invoice id). "Invoice saved" appears only when one was.
set -euo pipefail
SPEC="${1:-}"; shift || true
WANT_RECEIPT=""; ALLOW_ADV=0
for a in "$@"; do case "$a" in --receipt) WANT_RECEIPT="--receipt";; --allow-advisories) ALLOW_ADV=1;; *) echo "unknown option $a" >&2; exit 2;; esac; done
[ -n "$SPEC" ] || { echo "usage: qsg-npm-gate.sh <name>@<version> [--receipt] [--allow-advisories]" >&2; exit 2; }
PROJECT="$PWD"; WORK="$(mktemp -d)"; trap 'rm -rf "$WORK"' EXIT
cd "$WORK"
PACK="$(npm pack "$SPEC" --json --ignore-scripts 2>/dev/null)" || { echo "npm pack failed: not installing" >&2; exit 2; }
read -r NAME VERSION TGZ < <(printf '%s' "$PACK" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const j=JSON.parse(s)[0];console.log(j.name,j.version,j.filename)})')
# File-safe form of the name: drop a leading "@" and replace "/" with "__".
SAFE_NAME="${NAME#@}"; SAFE_NAME="${SAFE_NAME//\//__}"
CHECK_FILE=".qsg-check-$SAFE_NAME-$VERSION.json"
SHA256="$(sha256sum "$TGZ" | cut -d' ' -f1)"
SHA512="$(sha512sum "$TGZ" | cut -d' ' -f1)"
BODY="$(printf '{"sha256":"%s","sha512":"%s","npm":"%s@%s"}' "$SHA256" "$SHA512" "$NAME" "$VERSION")"
HTTP="$(curl -sS -m 30 -X POST https://qsgcyber.com/api/verify \
  -H 'content-type: application/json' -d "$BODY" -o "$WORK/verify-reply" -w '%{http_code}')" \
  || { echo "QSG check unreachable: not installing" >&2; exit 2; }
RES="$(cat "$WORK/verify-reply" 2>/dev/null || true)"
printf '%s\n' "$RES" > "$PROJECT/$CHECK_FILE"
if [ "$HTTP" != "200" ]; then
  echo "QSG check not completed: the Weigh Station replied HTTP $HTTP. Not installing. Saved the reply to $CHECK_FILE" >&2
  exit 2
fi
VERDICT="$(printf '%s' "$RES" | ALLOW_ADV="$ALLOW_ADV" node -e '
let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{
  let j; try { j=JSON.parse(s) } catch { console.log("ERROR the reply is not JSON"); return }
  if (!j || typeof j !== "object" || Array.isArray(j)) { console.log("ERROR the reply is not a JSON object"); return }
  if (j.status === "couldnt_check") { console.log("ERROR the Weigh Station reported couldnt_check"); return }
  const awk0 = j.also_worth_knowing || {};
  if ((awk0.osv && awk0.osv.status === "couldnt_check") || (awk0.cisa_kev && awk0.cisa_kev.status === "couldnt_check")) { console.log("ERROR the Weigh Station reported couldnt_check for OSV or CISA KEV"); return }
  const a = j.also_worth_knowing || {};
  const osvObj = a.osv, kevObj = a.cisa_kev;
  const osv = osvObj ? osvObj.count : undefined;
  const kev = kevObj ? kevObj.hit_count : undefined;
  if (typeof osv !== "number" || !Number.isFinite(osv)) { console.log("ERROR the reply has no OSV record count"); return }
  if (typeof kev !== "number" || !Number.isFinite(kev)) { console.log("ERROR the reply has no CISA KEV hit count"); return }
  if (osvObj.status === "source_unavailable") { console.log("ERROR the reply marks OSV data as unavailable"); return }
  if (kevObj.status === "source_unavailable") { console.log("ERROR the reply marks CISA KEV data as unavailable"); return }
  const ok = (j.results||[]).filter(r => r.matched === true &&
    (r.source === "npm_registry" || r.source === "qsg_epoch2"));
  const next = a.next_step || "";
  const adv = (a.matching_advisories || []).length;
  const allow = process.env.ALLOW_ADV === "1";
  if (ok.length && (kev > 0 || ((adv > 0 || osv > 0) && !allow))) console.log("FAIL known advisories (kev=" + kev + ", osv=" + osv + ", advisories=" + adv + ")");
  else if (ok.length) console.log("PASS " + ok.map(r=>r.source).join(","));
  else console.log("FAIL status=" + j.status + " (no verified source)");
  if (next) console.error("Also worth knowing: " + next);
})')"
case "$VERDICT" in
  ERROR*) echo "QSG check not completed for $NAME@$VERSION: ${VERDICT#ERROR }. Not installing. Saved the reply to $CHECK_FILE" >&2; exit 2 ;;
esac
echo "QSG check for $NAME@$VERSION: $VERDICT (sha256 $SHA256)"
case "$VERDICT" in
  PASS*) ;;
  *) echo "Not installing. Saved the full result to $CHECK_FILE" >&2; exit 1 ;;
esac
# Install by exact name and version (no temp path in package.json or the
# lockfile). npm enforces the registry's SHA-512 integrity on download, and the
# gate then confirms the lockfile integrity equals the checked tarball.
cd "$PROJECT" && npm install --ignore-scripts --save-exact "$NAME@$VERSION"
WANT_INT="sha512-$(H="$SHA512" node -e 'console.log(Buffer.from(process.env.H,"hex").toString("base64"))')"
GOT_INT="$(NAME="$NAME" node -e 'const l=require("./package-lock.json");const p=l.packages&&l.packages["node_modules/"+process.env.NAME];console.log(p&&p.integrity||"")')"
if [ "$GOT_INT" != "$WANT_INT" ]; then
  echo "Lockfile integrity for $NAME does not match the checked tarball. Removing it." >&2
  npm uninstall --ignore-scripts "$NAME" >/dev/null 2>&1 || true; exit 1
fi
echo "Pinned $NAME@$VERSION; lockfile integrity matches the checked tarball."
if [ "$WANT_RECEIPT" = "--receipt" ]; then
  # Requests an invoice only. Paying is done from the operator's own wallet.
  INVOICE_FILE=".qsg-invoice-$SAFE_NAME-$VERSION.json"
  INV_HTTP="$(curl -sS -m 30 -X POST https://pay.quorumsealgroup.com/paid/v1/package-receipt \
    -H 'content-type: application/json' -d "$BODY" \
    -o "$PROJECT/$INVOICE_FILE" -w '%{http_code}')" \
    || { echo "Warning: invoice request failed: pay.quorumsealgroup.com unreachable. No invoice saved. $NAME@$VERSION is installed and pinned." >&2; exit 3; }
  echo "invoice HTTP $INV_HTTP"
  INV_ID="$(node -e 'let s="";require("fs").readFile(process.argv[1],"utf8",(e,d)=>{if(e)return;try{const j=JSON.parse(d);if(j&&typeof j.invoice_id==="string")console.log(j.invoice_id)}catch{}})' "$PROJECT/$INVOICE_FILE")"
  if [ "$INV_HTTP" != "402" ] || [ -z "$INV_ID" ]; then
    echo "Warning: invoice request failed: expected HTTP 402 with an invoice id, got HTTP $INV_HTTP${INV_ID:+ with an invoice id}. No invoice saved. $NAME@$VERSION is installed and pinned. Reply saved to $INVOICE_FILE" >&2
    exit 3
  fi
  echo "Invoice saved. Pay it from your own wallet, then fetch the receipt."
fi
