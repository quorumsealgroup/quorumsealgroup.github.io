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
# A verified match with a CISA KEV hit never passes. One with OSV records or
# matching advisories passes only with --allow-advisories (you reviewed them).
# Exit codes: 0 installed, 1 not verified (not installed), 2 check unreachable
# or usage error (not installed).
set -euo pipefail
SPEC="${1:-}"; shift || true
WANT_RECEIPT=""; ALLOW_ADV=0
for a in "$@"; do case "$a" in --receipt) WANT_RECEIPT="--receipt";; --allow-advisories) ALLOW_ADV=1;; *) echo "unknown option $a" >&2; exit 2;; esac; done
[ -n "$SPEC" ] || { echo "usage: qsg-npm-gate.sh <name>@<version> [--receipt] [--allow-advisories]" >&2; exit 2; }
PROJECT="$PWD"; WORK="$(mktemp -d)"; trap 'rm -rf "$WORK"' EXIT
cd "$WORK"
PACK="$(npm pack "$SPEC" --json --ignore-scripts 2>/dev/null)" || { echo "npm pack failed: not installing" >&2; exit 2; }
read -r NAME VERSION TGZ < <(printf '%s' "$PACK" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const j=JSON.parse(s)[0];console.log(j.name,j.version,j.filename)})')
SHA256="$(sha256sum "$TGZ" | cut -d' ' -f1)"
SHA512="$(sha512sum "$TGZ" | cut -d' ' -f1)"
BODY="$(printf '{"sha256":"%s","sha512":"%s","npm":"%s@%s"}' "$SHA256" "$SHA512" "$NAME" "$VERSION")"
RES="$(curl -fsS -m 30 -X POST https://qsgcyber.com/api/verify \
  -H 'content-type: application/json' -d "$BODY")" || { echo "QSG check unreachable: not installing" >&2; exit 2; }
printf '%s\n' "$RES" > "$PROJECT/.qsg-check-$NAME-$VERSION.json"
VERDICT="$(printf '%s' "$RES" | ALLOW_ADV="$ALLOW_ADV" node -e '
let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{
  let j; try { j=JSON.parse(s) } catch { console.log("FAIL bad-response"); return }
  const ok = (j.results||[]).filter(r => r.matched === true &&
    (r.source === "npm_registry" || r.source === "qsg_epoch2"));
  const a = j.also_worth_knowing || {};
  const next = a.next_step || "";
  const kev = (a.cisa_kev && a.cisa_kev.hit_count) || 0;
  const adv = (a.matching_advisories || []).length;
  const osv = (a.osv && a.osv.count) || 0;
  const allow = process.env.ALLOW_ADV === "1";
  if (ok.length && (kev > 0 || ((adv > 0 || osv > 0) && !allow))) console.log("FAIL known advisories (kev=" + kev + ", osv=" + osv + ", advisories=" + adv + ")");
  else if (ok.length) console.log("PASS " + ok.map(r=>r.source).join(","));
  else console.log("FAIL status=" + j.status + " (no verified source)");
  if (next) console.error("Also worth knowing: " + next);
})')"
echo "QSG check for $NAME@$VERSION: $VERDICT (sha256 $SHA256)"
case "$VERDICT" in
  PASS*) ;;
  *) echo "Not installing. Saved the full result to .qsg-check-$NAME-$VERSION.json" >&2; exit 1 ;;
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
  curl -sS -m 30 -X POST https://pay.quorumsealgroup.com/paid/v1/package-receipt \
    -H 'content-type: application/json' -d "$BODY" \
    -o "$PROJECT/.qsg-invoice-$NAME-$VERSION.json" -w 'invoice HTTP %{http_code}\n'
  echo "Invoice saved. Pay it from your own wallet, then fetch the receipt."
fi
