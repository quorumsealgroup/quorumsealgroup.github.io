// Live-copy templates (QW regen, 2027-01-01).
// Hand edits that were made directly to the generated files on main are kept here as
// generator templates, so regeneration reproduces the live text byte for byte:
// the Guides and Fitting rooms sections, the post-quantum status sections, the
// /for-agents/ map items, fitting-room rules, PQ line, and the MCP setup and
// "verify before you trust" block, plus the llms.txt code formatting.
import fs from "node:fs";
import { htmlFiles } from "./payment-options.mjs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "agent-layer-live");
const tpl = (name) => fs.readFileSync(path.join(DIR, name), "utf8");

const HELLO = "Hello from Quorum Seal Group (QSG).";
const DEMO_OLD_MD = "- **Demo (see it working):** [K9 board](https://k9.quorumsealgroup.com/)";
const DEMO_NEW_MD = "- **Demo (see it working):** [Fitting rooms: try before you buy](https://quorumsealgroup.com/try/) ([JSON index](https://quorumsealgroup.com/try/rooms.json)) · [K9 board](https://k9.quorumsealgroup.com/)";

function replaceOnce(text, from, to, what) {
  const i = text.indexOf(from);
  if (i === -1) throw new Error("Live copy: anchor not found for " + what);
  if (text.indexOf(from, i + from.length) !== -1) throw new Error("Live copy: anchor not unique for " + what);
  return text.slice(0, i) + to + text.slice(i + from.length);
}

function insertGuides(text, template) {
  if (text.includes("\n### Guides\n")) return text;
  return replaceOnce(text, "\n" + HELLO, "\n" + template + HELLO, "Guides section");
}

function addDemoFittingRooms(text) {
  if (text.includes("[Fitting rooms: try before you buy]")) return text;
  return replaceOnce(text, DEMO_OLD_MD, DEMO_NEW_MD, "Demo map line");
}

// llms.txt code formatting (d06e4b0): SKU codes and the checkout URL pattern in code font.
function codeFormatLlms(text) {
  return text
    .replace(/\((QSG-[A-Z]{2}-[A-Z]+-\d{3})\)/g, "(`$1`)")
    .split("opens https://quorumsealgroup.com/crypto-checkout/?sku=<SKU> with")
    .join("opens `https://quorumsealgroup.com/crypto-checkout/?sku=<SKU>` with")
    .split("links to https://quorumsealgroup.com/crypto-checkout/?sku=<SKU>)")
    .join("links to `https://quorumsealgroup.com/crypto-checkout/?sku=<SKU>`)");
}

function stripLlmsMarkers(text) {
  return text
    .replace(/^<!-- GENERATED:AGENT-LAYER:BEGIN -->\n/, "")
    .replace(/\n<!-- GENERATED:AGENT-LAYER:END -->\n/, "\n");
}

function appendPq(text) {
  if (text.includes("## Post-quantum cryptography status")) return text;
  return text.trimEnd() + "\n" + tpl("pq-status.md");
}

function applyForAgents(html) {
  let next = html;
  const desc = "Canonical agent entry point for Quorum Seal Group (QSG): five services (check, monitor, recommendation, referral, receipt), pricing, and referrals.";
  next = next.replace(/<meta name="description" content="[^"]*">/, () => '<meta name="description" content="' + desc + '">');
  next = next.replace(/<title>[^<]*<\/title>/, () => "<title>For AI Agents | Quorum Seal Group (QSG)</title>");
  next = next.replace(/<meta property="og:title" content="[^"]*">/, () => '<meta property="og:title" content="For AI Agents | Quorum Seal Group (QSG)">');
  if (!next.includes('property="og:type"')) {
    const social = [
      '  <meta property="og:type" content="website">',
      '  <meta property="og:site_name" content="Quorum Seal Group (QSG)">',
      '  <meta property="og:description" content="' + desc + '">',
      '  <meta property="og:url" content="https://quorumsealgroup.com/for-agents/">',
      '  <meta property="og:image" content="https://quorumsealgroup.com/assets/og-card.png">',
      '  <meta property="og:image:width" content="1200">',
      '  <meta property="og:image:height" content="630">',
      '  <meta property="og:image:alt" content="Quorum Seal Group">',
      '  <meta name="twitter:card" content="summary_large_image">',
      '  <meta name="twitter:title" content="For AI Agents | Quorum Seal Group (QSG)">',
      '  <meta name="twitter:description" content="' + desc + '">',
      '  <meta name="twitter:image" content="https://quorumsealgroup.com/assets/og-card.png">',
    ].join("\n") + "\n";
    next = replaceOnce(next, '  <link rel="alternate" type="text/plain" href="/llms.txt" title="LLMs.txt">', social + '  <link rel="alternate" type="text/plain" href="/llms.txt" title="LLMs.txt">', "social tags");
  }
  // Map: Demo line with fitting rooms, Guides list in place of the Agent guides list, fitting-room rules.
  const demoRe = / *<li><strong>Demo \(see it working\):<\/strong>.*?<\/li>\n/;
  if (!next.includes("Fitting rooms (try before you buy)")) next = next.replace(demoRe, () => tpl("for-agents-map-demo.html.txt"));
  const guidesRe = / *<li><strong>Agent guides:<\/strong>.*?<\/li>\n/;
  if (guidesRe.test(next)) next = next.replace(guidesRe, () => tpl("for-agents-map-guides.html.txt"));
  if (!next.includes("<strong>Fitting rooms (first release, static JSON):</strong>")) {
    const q = /( *<li><strong>Questions:<\/strong> Email <a href="mailto:hello@quorumsealgroup\.com">)/;
    if (!q.test(next)) throw new Error("Live copy: Questions line not found in for-agents map");
    next = next.replace(q, (m, line) => tpl("for-agents-fitting-rules.html.txt") + line);
  }
  // Endpoint labels in the service chooser table.
  const labels = {
    "https://qsgcyber.com/api/verify": "Free verification API: ",
    "https://github.com/quorumsealgroup/qsg-weigh-station-action": "Weigh Station GitHub Action: ",
    "https://quorumsealgroup.com/services.json": "QSG service catalog: ",
    "https://osv.dev/": "OSV vulnerability database: ",
    "https://qsgcyber.com/api/receipt": "Receipt API: ",
  };
  for (const [url, label] of Object.entries(labels)) {
    next = next.split('<td data-label="Endpoint"><a href="' + url + '">' + url + "</a></td>")
      .join('<td data-label="Endpoint"><a href="' + url + '">' + label + url + "</a></td>");
  }
  // Post-quantum status line for paid receipts.
  const pqOld = "            <li>Format: <code>qsg-paid-check-receipt/v4</code>, signed with both Ed25519 and ML-DSA-65 (NIST FIPS 204 algorithm). Both signatures must verify. Older v3 receipts still verify with the Ed25519 key and are reported as LEGACY. The free Weigh Station receipt formats are separate and unchanged.</li>\n";
  if (!next.includes('id="post-quantum-status"')) next = replaceOnce(next, pqOld, tpl("for-agents-pq-line.html.txt"), "PQ line");
  // MCP setup and "verify before you trust" guide, kept exactly as published.
  if (!next.includes("<!-- QSG-VERIFY-BEFORE-YOU-TRUST:BEGIN -->")) {
    next = replaceOnce(next, "    <!-- GENERATED:AGENT-LAYER:END -->", tpl("for-agents-verify.html.txt") + "    <!-- GENERATED:AGENT-LAYER:END -->", "verify guide");
  }
  return next;
}


// v1.1.0 verify-it-yourself page link on /for-agents/.
function addV110Link(html) {
  if (html.includes('href="../v1.1.0/"')) return html;
  const needle = 'Read <a href="https://quorumsealgroup.com/insights/post-quantum-transition-response/">our post-quantum transition status</a>.';
  if (!html.includes(needle)) throw new Error("Live copy: post-quantum status link not found in for-agents");
  return html.replace(needle, () => needle + ' Verify the v1.1.0 release signatures yourself: <a href="../v1.1.0/">v1.1.0: verify it yourself</a>.');
}

// Cloudflare agent quickstart link on /for-agents/.
function addCloudflareLink(html) {
  if (html.includes('href="../for-agents/cloudflare/"')) return html;
  const guides = /( *<li><strong>Guides:<\/strong>.*?)<\/li>/;
  if (!guides.test(html)) throw new Error("Live copy: guides list not found in for-agents");
  return html.replace(guides, (m, start) => start + ' · <a href="../for-agents/cloudflare/">Cloudflare agent quickstart: check npm packages before installing</a></li>');
}

export function applyLiveCopy(outputs) {
  for (const [rel, template] of [["llms.txt", "guides-fitting-llms.md"], ["llms-full.txt", "guides-fitting-llms-full.md"]]) {
    let text = outputs.get(rel);
    text = addDemoFittingRooms(text);
    text = insertGuides(text, tpl(template));
    outputs.set(rel, text);
  }
  let llms = stripLlmsMarkers(outputs.get("llms.txt"));
  llms = codeFormatLlms(llms);
  outputs.set("llms.txt", appendPq(llms));
  outputs.set("llms-full.txt", appendPq(outputs.get("llms-full.txt")));
  outputs.set("for-agents/index.html", addCloudflareLink(addV110Link(applyForAgents(outputs.get("for-agents/index.html")))));
  return outputs;
}

// Files hashed in the signed fitting-rooms manifest are frozen until the key ceremony.
export function frozenFittingRoomFiles(siteDir) {
  const manifest = JSON.parse(fs.readFileSync(path.join(siteDir, "keys/fitting-rooms-v1.json"), "utf8"));
  return new Map((manifest.files || []).map((f) => [f.path.replace(/^\//, ""), f.sha256]));
}

export function restoreFrozenFiles(outputs, siteDir) {
  for (const rel of frozenFittingRoomFiles(siteDir).keys()) {
    if (outputs.has(rel)) outputs.delete(rel);
  }
  return outputs;
}

export const RECEIPT_HELP = ["Lost a receipt? Try fetching it again at no cost with your invoice id. If it doesn't come back, send the invoice id and transaction hash to hello@quorumsealgroup.com. Save your own copy when you receive it: each receipt is valid for 90 days from issue, so verify or archive it within that window.", "Paid less than the price? No receipt is issued yet. Payments with the same destination tag add up until the price is met, even after the invoice's 15-minute expiry, so send the rest with the same destination tag whenever you like, then fetch the receipt.", "Paid more than the price? You get the receipt. If you ask, QSG returns just the extra amount above the price to the account that sent the payment, in the same coin. Email hello@quorumsealgroup.com with the transaction hash and invoice id.", "No refunds: QSG Witness payments are not refunded. A sufficient payment gets its signed receipt whenever it arrives.", "Destination tag: each QSG Witness invoice has its own destination tag, and QSG's receiving wallet rejects payments without one. A payment with a destination tag that matches no invoice can't be matched automatically. If you sent one, email hello@quorumsealgroup.com with the transaction hash and the invoice id you meant to pay, and QSG will review it.", "A receipt records what was checked and the result at that time. It is not a security guarantee. A Witness is not an endorsement. A Witness is a signed technical record, not a legal or notarized attestation."];
const RECEIPTS_URL = "https://quorumsealgroup.com/receipts/";
const RECEIPTS_LINK_MD = "- [QSG Witness receipts](" + RECEIPTS_URL + "): " + "Independent integrity checks for packages and MCP tools. Free basic check; signed receipts for 5 cents, payable in XRP or RLUSD. Lists the receipt types live today, how to verify a receipt offline, and receipt help.";

function helpMarkdown() {
  return "### Receipt help\n\nReceipt types, offline verification, and help: [QSG Witness receipts](" + RECEIPTS_URL + ").\n\n" + RECEIPT_HELP.map((l) => "- " + l).join("\n") + "\n";
}

function addReceiptsToLlms(text) {
  let next = text;
  if (!next.includes("](" + RECEIPTS_URL + ")")) {
    next = replaceOnce(next, "\n## QSG Witness (QSG Weigh Station)\n\n", "\n## QSG Witness (QSG Weigh Station)\n\n" + RECEIPTS_LINK_MD + "\n", "receipts link");
  }
  if (!next.includes("### Receipt help")) {
    next = replaceOnce(next, "\n### Payment privacy\n", "\n" + helpMarkdown() + "\n### Payment privacy\n", "receipt help");
  }
  return next;
}

function escHtml2(s) {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function addReceiptsToForAgents(html) {
  let next = html;
  if (!next.includes('id="receipt-help"')) {
    const items = RECEIPT_HELP.map((l) => "            <li>" + escHtml2(l).replace("hello@quorumsealgroup.com", '<a href="mailto:hello@quorumsealgroup.com">hello@quorumsealgroup.com</a>') + "</li>").join("\n");
    const section = [
      '    <section class="section" id="receipt-help" aria-labelledby="sec-receipt-help">',
      '      <div class="wrap">',
      '        <p class="eyebrow">QSG Witness receipts</p>',
      '        <h2 id="sec-receipt-help">Receipt help</h2>',
      '        <div class="panel">',
      '          <p>Independent integrity checks for packages and MCP tools. Free basic check; signed receipts for 5 cents, payable in XRP or RLUSD. Receipt types live today, offline verification steps, and the public key: <a href="../receipts/">QSG Witness receipts</a>.</p>',
      '          <ul>',
      items,
      '          </ul>',
      '        </div>',
      '      </div>',
      '    </section>',
      '',
    ].join("\n");
    next = replaceOnce(next, "    <!-- QSG-VERIFY-BEFORE-YOU-TRUST:BEGIN -->", section + "    <!-- QSG-VERIFY-BEFORE-YOU-TRUST:BEGIN -->", "for-agents receipt help");
  }
  return next;
}

export function applyReceiptsPage(outputs) {
  outputs.set("llms.txt", addReceiptsToLlms(outputs.get("llms.txt")));
  outputs.set("llms-full.txt", addReceiptsToLlms(outputs.get("llms-full.txt")));
  outputs.set("for-agents/index.html", addReceiptsToForAgents(outputs.get("for-agents/index.html")));
  return outputs;
}

// Central starting list for agents. Every listed host keeps its own role.
const AGENT_HOSTS = [
  ["quorumsealgroup.com", "Canonical starting point: company guide, product catalog, and agent documentation."],
  ["qsgcyber.com", "Weigh Station: free software integrity checks."],
  ["mcp.qsgcyber.com", "Remote MCP server for agents."],
  ["pay.quorumsealgroup.com", "Optional QSG Witness and signed receipts."],
  ["downloads.quorumsealgroup.com", "Delivery of purchased releases through order-specific links."],
  ["k9.quorumsealgroup.com", "K9 Checkpoint board."],
  ["verify.qsgcyber.com", "Independent second-domain mirror of pinned release digests."],
  ["preflight.qsgcyber.com", "In-browser checksum verification."],
  ["gpc.qsgcyber.com", "Procurement information for Government Purchase Card buyers."],
  ["proof.qsgcustody.com", "Summary of offline and non-custodial boundaries."],
  ["qsgcustody.com", "Redirect to quorumsealgroup.com."]
];

export function applyAgentFrontdoor(outputs, siteDir) {
  const frozen = frozenFittingRoomFiles(siteDir);
  for (const rel of htmlFiles(siteDir)) {
    if (!rel.endsWith(".html") || frozen.has(rel)) continue;
    const abs = path.join(siteDir, rel);
    const current = outputs.has(rel) ? outputs.get(rel) : (fs.existsSync(abs) ? fs.readFileSync(abs, "utf8") : null);
    if (current === null) continue;
    const next = current.replaceAll("free VIN Check", "free software check");
    if (next !== current) outputs.set(rel, next);
  }
  for (const [rel, current] of outputs) {
    if (!frozen.has(rel) && typeof current === "string" && current.includes("free VIN Check")) {
      outputs.set(rel, current.replaceAll("free VIN Check", "free software check"));
    }
  }
  let html = outputs.get("for-agents/index.html");
  if (!html.includes('id="where-agents-start"')) {
    const items = AGENT_HOSTS.map(([host, role]) => '            <li><a href="https://' + host + '/">' + host + '</a>: ' + role + '</li>').join("\n");
    const section = [
      '    <section class="section" id="where-agents-start" aria-labelledby="sec-where-agents-start">',
      '      <div class="wrap">',
      '        <h2 id="sec-where-agents-start">Where agents start</h2>',
      '        <p>Start at quorumsealgroup.com: read <a href="https://quorumsealgroup.com/llms.txt">llms.txt</a> or use this page. Each QSG host has its own role:</p>',
      '        <ul>',
      items,
      '        </ul>',
      '      </div>',
      '    </section>',
      ''
    ].join("\n");
    const anchor = '    <section class="section" aria-labelledby="sec-what">';
    html = replaceOnce(html, anchor, section + anchor, "where agents start");
    outputs.set("for-agents/index.html", html);
  }
  return outputs;
}
