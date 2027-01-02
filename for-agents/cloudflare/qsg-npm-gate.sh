#!/usr/bin/env bash
# qsg-npm-gate.sh: check an npm package with the free QSG Weigh Station
# before installing it, then install only the exact tarball that was checked.
# Usage: qsg-npm-gate.sh <name>@<version> [--receipt]
# This calls an online service. It sends only the package name, version and
# the tarball's SHA-256 and SHA-512. Allow egress to qsgcyber.com (and
# pay.quorumsealgroup.com if you use --receipt).
# Passes only on a verified source: an npm registry integrity match or a
# signed QSG release. An unverified transparency-log index hit never passes.
# A verified match with a CISA KEV hit or a matching advisory does not pass.
# Exit codes: 0 installed, 1 not verified (not installed), 2 check unreachable
# or usage error (not installed).
set -euo pipefail
SPEC="${1:-}"; WANT_RECEIPT="${2:-}"
[ -n "$SPEC" ] || { echo "usage: qsg-npm-gate.sh <name>@<version> [--receipt]" >&2; exit 2; }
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
VERDICT="$(printf '%s' "$RES" | node -e '
let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{
  let j; try { j=JSON.parse(s) } catch { console.log("FAIL bad-response"); return }
  const ok = (j.results||[]).filter(r => r.matched === true &&
    (r.source === "npm_registry" || r.source === "qsg_epoch2"));
  const a = j.also_worth_knowing || {};
  const next = a.next_step || "";
  const kev = (a.cisa_kev && a.cisa_kev.hit_count) || 0;
  const adv = (a.matching_advisories || []).length;
  if (ok.length && (kev > 0 || adv > 0)) console.log("FAIL known advisories (kev=" + kev + ", advisories=" + adv + ")");
  else if (ok.length) console.log("PASS " + ok.map(r=>r.source).join(","));
  else console.log("FAIL status=" + j.status + " (no verified source)");
  if (next) console.error("Also worth knowing: " + next);
})')"
echo "QSG check for $NAME@$VERSION: $VERDICT (sha256 $SHA256)"
case "$VERDICT" in
  PASS*) ;;
  *) echo "Not installing. Saved the full result to .qsg-check-$NAME-$VERSION.json" >&2; exit 1 ;;
esac
cd "$PROJECT" && npm install --ignore-scripts "$WORK/$TGZ"
if [ "$WANT_RECEIPT" = "--receipt" ]; then
  # Requests an invoice only. Paying is done from the operator's own wallet.
  curl -sS -m 30 -X POST https://pay.quorumsealgroup.com/paid/v1/package-receipt \
    -H 'content-type: application/json' -d "$BODY" \
    -o "$PROJECT/.qsg-invoice-$NAME-$VERSION.json" -w 'invoice HTTP %{http_code}\n'
  echo "Invoice saved. Pay it from your own wallet, then fetch the receipt."
fi
