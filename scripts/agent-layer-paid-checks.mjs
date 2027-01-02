import { X402, X402_MD, patchX402OpenApi } from "./agent-layer-x402.mjs";
// QSG Witness: launch copy for the agent layer.
// Applied by scripts/gen-agent-layer.mjs after the catalog outputs are built, so regeneration keeps this section.
// The QSG Witness receipt key is separate from the release keys. Its fingerprint is the SHA-256 of the 32 raw public-key bytes.

export const BOUNDARY = "QSG's installed products never call any network. The hosted Weigh Station is an online service. No customer data is on-chain: only QSG release milestones and salted, one-way daily fingerprints of opt-in station receipts. An anchor proves when something existed, not that it is secure.";

export const WELCOME = "Welcome to QSG. Everyone is welcome here, and the basic check is free. QSG Witness (formerly paid checks): proof, witnessed. Every Witness is proof your agent can keep. QSG Witness is Agent Witnessing: we check it, sign what we saw, and you keep the proof. The QSG Witness service holds no key that can spend from QSG's receiving wallet. Abuse is rate-limited, blocked and may be reported.";

export const DISCLAIMER = "This receipt records exactly what was checked and the result at that time. It is not a security guarantee.";

export const PAYMENT_DISCLOSURE = "A buyer's payment is the buyer's own public XRPL transaction, and the receipt includes its transaction hash.";

export const REFUND = "QSG Witness payments are not refunded. Any sufficient payment to a valid invoice gets its signed receipt whenever it arrives, even after the invoice's 15-minute expiry: the payment must go to the invoice's destination with the invoice's destination_tag, be in a validated XRPL mainnet ledger, and is credited by the delivered amount only. There is no late-payment cutoff. Invoice records are kept, so a later payment can still be matched. If you paid less than the price, no receipt is issued yet; payments with the same destination_tag add up, so send the remaining amount with the same destination_tag, whenever you like, and then fetch the receipt. The only exception is an overpayment: if you paid more than the price, you get the receipt, and if you ask, QSG returns just the extra amount above the price to the account that sent the payment, in the same coin. To ask, email hello@quorumsealgroup.com with the transaction hash and invoice id. Lost a receipt? Try fetching it again at no cost with your invoice id. If it doesn't come back, send the invoice id and transaction hash to hello@quorumsealgroup.com. Save your own copy when you receive it: each receipt is valid for 90 days from issue, so verify or archive it within that window.";

// Go-live date for v4 QSG Witness receipts. Set this once, at go-live, then regenerate the agent layer.
// The generator writes it into the /keys/ sentence "New receipts issued from ... carry two signatures".
export const GOLIVE_DATE = "January 1, 2027";

export const KEY_ID = "qsg-paid-checks-production-1";
export const KEY_FP = "efa751b5a125a24b7b32fca614d8712d6a2e89fdfb8384cd71b56f6d98f308f1";
export const KEY_PUBLIC_HEX = "15b4d64266304451e26360031d3ed15be89eb6e0201cfdc55eb3030740ec6e69";
export const ADDRESS = "rB2ZkwfjXtTfoUPYDp2jHrv6iTsfCWszdw";
export const DESTINATION_TAG_NOTE = "Every payment must include the invoice's destination tag, because QSG's receiving wallet rejects payments without one.";
export const LATE_PAYMENT = "After that, a sufficient payment still gets its receipt whenever it arrives; there is no late-payment cutoff. The XRP quote stays the one held at invoice creation.";

const BASE = "https://pay.quorumsealgroup.com";

export const PAID_MCP_URL = BASE + "/mcp";
export const PAID_MCP_DESCRIPTION = "QSG Witness: signed receipts for five checks (package, tool-change, tool-manifest, model-seal, and containment-event), 5 cents each, payable in XRP or RLUSD on XRPL mainnet, at full price. Receipts are qsg-paid-check-receipt/v4, signed with both Ed25519 and ML-DSA-65 (NIST FIPS 204 algorithm).";
export const MAIN_MCP_UNCHANGED = "The main MCP server at https://mcp.qsgcyber.com/mcp is unchanged. The paid tools run only on the separate QSG Witness MCP server at " + PAID_MCP_URL + ".";

export function paidMcpServer() {
  return {
    name: "QSG Witness MCP server",
    endpoint: PAID_MCP_URL,
    transport: "streamable-http",
    auth: "none",
    description: PAID_MCP_DESCRIPTION.replace("QSG Witness:", "QSG Witness (formerly paid checks):") + " This receipt records exactly what was checked and the result at that time. It is not a security guarantee. A Witness is not an endorsement. A Witness is a signed technical record, not a legal or notarized attestation.",
    tools: ["qsg_paid_package_receipt", "qsg_paid_tool_change_receipt", "qsg_paid_tool_manifest_receipt", "qsg_paid_model_seal_receipt", "qsg_paid_containment_event_receipt", "qsg_paid_get_receipt"],
    note: MAIN_MCP_UNCHANGED,
    xrpl_boundary: BOUNDARY,
    payment_privacy: PAYMENT_DISCLOSURE,
    documentation: "https://quorumsealgroup.com/for-agents/#paid-checks"
  };
}

export const RECEIPT_KEY = {
  purpose: "Signs QSG Witness receipts from the hosted QSG Witness service only. It is not a release-signing key and does not sign QSG software releases.",
  algorithm: "Ed25519 and ML-DSA-65 (NIST FIPS 204 algorithm)",
  key_id: KEY_ID,
  public_key_hex: KEY_PUBLIC_HEX,
  sha256_fingerprint: KEY_FP,
  fingerprint_method: "SHA-256 of the 32 raw public-key bytes, obtained by decoding public_key_hex. The fingerprint is not computed over the hexadecimal text.",
  receipt_format: "qsg-paid-check-receipt/v4",
  mldsa65_public_key: "https://quorumsealgroup.com/keys/paid-receipt-mldsa65-public.b64u",
  mldsa65_sha256_fingerprint: "e1ff6adc6f35d513b29018e4220f5861bba61aacfd52342284626b9b02666c11",
  hybrid_sha256_fingerprint: "e260975cf3a9e86bc92a2fd7c1cc2fe72f970cd045247570008bd023883013d2",
  public_keys_json: "https://quorumsealgroup.com/keys/paid-receipt-keys.json",
  published_at: "https://quorumsealgroup.com/keys/#paid-receipt-key",
  verify: "Verify a paid receipt only against this published key id and fingerprint. Do not trust a key that arrives inside the receipt itself. Recompute result_hash from fixed_result and compare it with the result_hash returned before payment."
};

const CHECKS = [
  {
    tool: "qsg_paid_package_receipt",
    endpoint: "POST " + BASE + "/paid/v1/package-receipt",
    what: "Runs the QSG Weigh Station package check on a file digest and returns a signed receipt of the result: whether the digest matches a published release recorded by a verified source, and whether it appears on the known-bad lists the Weigh Station consults.",
    inputs: "sha256 (required, 64 hex); sha512, npm, github, tag (optional); currency (optional, RLUSD or XRP).",
    does_not: "Whether the software contains vulnerabilities or malicious behavior, or who published it.",
    fields: "Package receipt fields (qsg-paid-check-receipt/v4): verified_sources lists the verified sources that recorded a matching release for the digest; each entry is npm_registry or qsg_epoch2. The headline result is MATCHED only when verified_sources is not empty. If an index recorded a match that no verified source backs, the headline is MATCHED_UNVERIFIED and matched is false; MATCHED_UNVERIFIED is not a pass. known_bad_list.osv_records is the count of OSV records seen at check time for the supplied npm package and version; it is null for GitHub-only and hash-only checks. known_bad_list.listed is true when the digest or package is listed, including when OSV records were seen at check time. A match means the bytes match a published release; it does not mean the software is safe.",
  },
  {
    tool: "qsg_paid_tool_change_receipt",
    endpoint: "POST " + BASE + "/paid/v1/tool-change-receipt",
    what: "Checks whether an MCP tool definition has changed since the fingerprint your team saved, and returns a signed receipt of the result: UNCHANGED or CHANGED. It compares fingerprints only; it does not check what the tool does when called.",
    inputs: "tool (required object); saved_fingerprint (required, 64 hex); saved_tool (optional object); currency (optional, RLUSD or XRP).",
    does_not: "What the tool does when called; it compares fingerprints only."
  },
  {
    tool: "qsg_paid_tool_manifest_receipt",
    endpoint: "POST " + BASE + "/paid/v1/tool-manifest-receipt",
    what: "Records the manifest hash and whether the MCP tool manifest matches a signed ToolGuard 1.1.0 lockfile you supply, verified against the public keys you supply: matched, mismatched, or unverifiable.",
    inputs: "manifest (required); manifest_hash, lockfile, public_keys, allow_legacy, require_pq, currency (optional).",
    does_not: "What any tool does when called, who runs the MCP server, whether the supplied keys belong to the publisher, or whether the server will serve the same manifest later."
  },
  {
    tool: "qsg_paid_model_seal_receipt",
    endpoint: "POST " + BASE + "/paid/v1/model-seal-receipt",
    what: "Records whether the ModelSeal manifest's signatures verify against the supplied public keys and whether the submitted file hashes match the manifest entries. Send file hashes only, never model weights or dataset data.",
    inputs: "manifest, submitted_hashes, and public_keys (required); allow_legacy, require_pq, currency (optional).",
    does_not: "Model behavior, weight quality, training-data provenance, licensing, or whether the supplied keys belong to the publisher."
  },
  {
    tool: "qsg_paid_containment_event_receipt",
    endpoint: "POST " + BASE + "/paid/v1/containment-event-receipt",
    what: "Records that QSG received these signed Watchdog or AgentCage ledger records at the stated time and whether their signatures and hash chain verify against the supplied keys.",
    inputs: "product (watchdog or agentcage), records (1 to 50 signed ledger records), and public_keys (required); public_key_pin, allow_legacy, require_pq, currency (optional).",
    does_not: "That any event occurred, that any process or host was contained, who generated the key, or whether earlier or later ledger entries exist."
  }
];

const FLOW = [
  "Request a Witness (for example, witness a package). The check runs first, and its result is fixed and hashed before any payment is requested.",
  "Receive HTTP 402 payment_required with price, currency, network (mainnet), destination, destination_tag, invoice_id, expires_utc, result_hash and fixed_result. Keep the result_hash.",
  "Send an XRPL mainnet Payment in the invoice currency to destination, QSG's receiving wallet, with exactly that destination_tag, delivering at least the price. Every payment must include the invoice's destination tag, because QSG's receiving wallet rejects payments without one. Your own wallet signs; QSG never holds your keys.",
  "Fetch GET " + BASE + "/paid/v1/receipts/{invoice_id}, or call qsg_paid_get_receipt with invoice_id. Once the payment is in a validated ledger, you receive the signed receipt.",
  "Verify the receipt signature against the published QSG Witness receipt key, then recompute result_hash from fixed_result and compare it with the result_hash you received before paying."
];

const RULES = [
  "Price: 5 cents (USD-equivalent) per signed receipt, payable in XRP or RLUSD on XRPL mainnet. RLUSD is 0.05 RLUSD. XRP is the XRP equivalent quoted when the invoice is created and held until the invoice expires.",
  "Paying never changes the answer. The signed receipt records the result that was fixed before payment.",
  "A check that can't finish costs nothing: the answer is \"couldn't check, don't install\", free, and no invoice is created. Invalid input is also free.",
  "No account, no signup.",
  "Only payments in validated ledgers count, matched by destination and destination_tag. If you paid less than the price, payments with the same destination_tag add up until the price is met; send the rest with the same tag whenever you like.",
  DESTINATION_TAG_NOTE,
  "An invoice\'s quoted price is held for 15 minutes. " + LATE_PAYMENT,
  "Invoices are single-use. Fetching the receipt for a paid invoice again returns the same receipt and never charges again.",
  "The invoice_id works like a claim ticket: anyone who has it can fetch the receipt after payment. Keep it out of shared logs.",
  "Limits: fair use, may change. When a limit is reached, the service returns HTTP 429 with Retry-After.",
  "QSG's server only watches QSG's receiving wallet. It holds no key that can spend from it."
];

export function paidChecksMarkdown(full) {
  const L = [];
  L.push("## QSG Witness (QSG Weigh Station)");
  L.push("");
  L.push("- [Verify before you trust](https://quorumsealgroup.com/for-agents/#verify-before-you-trust): short guide for agents. Free: the basic yes/no check and connecting to either MCP server. 5 cents each: an optional signed receipt for one of five Witness types (package, tool-change, tool-manifest, model-seal, and containment-event), paid in XRP or RLUSD at full price. Explains what the agent gets back and how a person re-checks a receipt. Copy-paste MCP setup for Claude Desktop, Cursor, and generic MCP or HTTP clients: https://quorumsealgroup.com/for-agents/#mcp-setup.");
  L.push("");
  L.push(WELCOME);
  L.push("");
  L.push("The basic yes/no check stays free at https://qsgcyber.com/api/verify and through the existing MCP tools. Five Witness types return a signed receipt: a QSG-signed record of exactly what was checked and what the result was, which an agent can keep and show to the people it works for. The signed receipt is what is paid for.");
  L.push("");
  L.push("- Service base: " + BASE);
  L.push("- Price: 5 cents (USD-equivalent) per signed receipt, payable in XRP or RLUSD on XRPL mainnet.");
  L.push("- Payment destination: QSG's receiving wallet, " + ADDRESS + ". Always use the destination and destination_tag from the 402 reply. " + DESTINATION_TAG_NOTE);
  L.push("- Separate QSG Witness MCP server: " + PAID_MCP_URL + ". " + PAID_MCP_DESCRIPTION + " " + MAIN_MCP_UNCHANGED);
  L.push("- Endpoints: POST " + BASE + "/paid/v1/package-receipt, POST " + BASE + "/paid/v1/tool-change-receipt, POST " + BASE + "/paid/v1/tool-manifest-receipt, POST " + BASE + "/paid/v1/model-seal-receipt, POST " + BASE + "/paid/v1/containment-event-receipt, GET " + BASE + "/paid/v1/receipts/{invoice_id}, GET " + BASE + "/paid/v1/prices, GET " + BASE + "/paid/v1/. OpenAPI: https://quorumsealgroup.com/openapi.json (paths under /paid/v1/).");
  L.push("");
  for (const c of CHECKS) {
    L.push("### " + c.tool + " (paid, 5 cents)");
    L.push("");
    L.push(c.what);
    if (c.does_not) { L.push(""); L.push("What this does NOT establish: " + c.does_not); }
    if (c.fields) { L.push(""); L.push(c.fields); }
    L.push("");
    L.push("- Endpoint: " + c.endpoint);
    if (full) L.push("- Inputs: " + c.inputs);
    L.push("");
  }
  L.push("### qsg_paid_get_receipt (free to call)");
  L.push("");
  L.push("Returns the signed receipt for an invoice once its payment is confirmed. Input: invoice_id. Endpoint: GET " + BASE + "/paid/v1/receipts/{invoice_id}.");
  L.push("");
  L.push("### How to pay");
  L.push("");
  FLOW.forEach((s, i) => L.push((i + 1) + ". " + s));
  L.push("");
  L.push(X402_MD);
  L.push("### Rules");
  L.push("");
  for (const r of RULES) L.push("- " + r);
  L.push("");
  L.push("### Receipts");
  L.push("");
  L.push("- Format: qsg-paid-check-receipt/v4, signed with both Ed25519 and ML-DSA-65 (NIST FIPS 204 algorithm). Both signatures must verify. Older v3 receipts still verify with the Ed25519 key and are reported as LEGACY. The free Weigh Station receipt formats are separate and unchanged.");
  L.push("- ML-DSA-65 SHA-256 fingerprint: e1ff6adc6f35d513b29018e4220f5861bba61aacfd52342284626b9b02666c11. Combined key fingerprint (SHA-256): e260975cf3a9e86bc92a2fd7c1cc2fe72f970cd045247570008bd023883013d2. Public keys: https://quorumsealgroup.com/keys/#paid-receipt-key.");
  L.push("- How to verify: use the published keys, never a key that arrives inside the receipt. Verify signature with the Ed25519 public key, and mldsa65_signature with the ML-DSA-65 public key and context qsg-paid-check-receipt-mldsa65-v4. Both are over QSG-PAID-CHECK-RECEIPT-V4| followed by the receipt object as canonical JSON (sorted keys, no whitespace). Older v3 receipts use an Ed25519 signature over QSG-PAID-CHECK-RECEIPT-V3| plus canonical JSON.");
  L.push("- Privacy: receipts are private and delivered to the buyer. Only salted daily fingerprints go on-chain. Keep the invoice_id private. Save your receipt when you get it; it verifies offline against our published key.");
  L.push("- Disclaimer on every paid receipt: \"" + DISCLAIMER + "\" A Witness is not an endorsement. A Witness is a signed technical record, not a legal or notarized attestation.");
  L.push("- Trusted receipt key: key id " + KEY_ID + ", Ed25519 public key (hex) " + KEY_PUBLIC_HEX + ", SHA-256 fingerprint " + KEY_FP + " (SHA-256 of the 32 raw public-key bytes), published at https://quorumsealgroup.com/keys/#paid-receipt-key. This key is separate from the QSG release-signing keys.");
  L.push("- " + RECEIPT_KEY.verify);
  L.push("");
  L.push("### Payments and overpayments");
  L.push("");
  L.push(REFUND);
  L.push("");
  L.push("### Payment privacy");
  L.push("");
  L.push(PAYMENT_DISCLOSURE + " Customer identities and purchases are never written to any public ledger by QSG. A Witness stores the invoice id, destination tag, ledger transaction hash, and the payment's dollar value on the day it arrives for bookkeeping. It stores no identity. See https://quorumsealgroup.com/privacy/.");
  L.push("");
  L.push("XRPL boundary: " + BOUNDARY + " " + PAYMENT_DISCLOSURE);
  return L.join("\n");
}

function esc(s) {
  return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}
function code(s) { return "<code>" + esc(s) + "</code>"; }

export function paidChecksHtml() {
  const L = [];
  L.push('    <section class="section" id="paid-checks" aria-labelledby="sec-paid-checks">');
  L.push('      <div class="wrap">');
  L.push('        <p class="eyebrow">QSG Witness</p>');
  L.push('        <h2 id="sec-paid-checks">QSG Witness (QSG Weigh Station)</h2>');
  L.push('        <div class="panel">');
  L.push("          <p>" + esc(WELCOME) + "</p>");
  L.push("          <p>The basic yes/no check stays free at <a href=\"https://qsgcyber.com/api/verify\">https://qsgcyber.com/api/verify</a> and through the existing MCP tools. Five Witness types return a signed receipt: a QSG-signed record of exactly what was checked and what the result was, which an agent can keep and show to the people it works for. The signed receipt is what is paid for. Price: 5 cents (USD-equivalent) per signed receipt, payable in XRP or RLUSD on XRPL mainnet. No account, no signup.</p>");
  L.push("          <p>Service base: <a href=\"" + BASE + "/paid/v1/\">" + BASE + "</a>. Payment destination: QSG's receiving wallet, " + code(ADDRESS) + ". Always use the destination and destination_tag from the 402 reply. " + esc(DESTINATION_TAG_NOTE) + "</p>");
  L.push(paidMcpParagraph());
  L.push("        </div>");
  L.push('        <div class="table-wrap docs-table" tabindex="0" role="region" aria-label="QSG Witness">');
  L.push("          <table>");
  L.push('            <thead><tr><th scope="col">Witness</th><th scope="col">Endpoint</th><th scope="col">What it records</th><th scope="col">Inputs</th></tr></thead>');
  L.push("            <tbody>");
  for (const c of CHECKS) {
    L.push('              <tr><th scope="row">' + code(c.tool) + '</th><td data-label="Endpoint">' + esc(c.endpoint) + '</td><td data-label="What it records">' + esc(c.what) + (c.fields ? " " + esc(c.fields) : "") + '</td><td data-label="Inputs">' + esc(c.inputs) + "</td></tr>");
  }
  L.push('              <tr><th scope="row">' + code("qsg_paid_get_receipt") + '</th><td data-label="Endpoint">GET ' + BASE + '/paid/v1/receipts/{invoice_id}</td><td data-label="What it records">Returns the signed receipt for an invoice once its payment is confirmed. Free to call.</td><td data-label="Inputs">invoice_id</td></tr>');
  L.push("            </tbody>");
  L.push("          </table>");
  L.push("        </div>");
  L.push('        <div class="panel">');
  L.push("          <h3>How to pay</h3>");
  L.push("          <ol>");
  for (const s of FLOW) L.push("            <li>" + esc(s) + "</li>");
  L.push("          </ol>");
  L.push("          <h3>Rules</h3>");
  L.push("          <ul>");
  for (const r of RULES) L.push("            <li>" + esc(r) + "</li>");
  L.push("          </ul>");
  L.push("          <h3>Receipts</h3>");
  L.push("          <ul>");
  L.push("            <li>Format: " + code("qsg-paid-check-receipt/v4") + ", signed with both Ed25519 and ML-DSA-65 (NIST FIPS 204 algorithm). Both signatures must verify. Older v3 receipts still verify with the Ed25519 key and are reported as LEGACY. The free Weigh Station receipt formats are separate and unchanged.</li>");
          L.push("            <li>ML-DSA-65 SHA-256 fingerprint: " + code("e1ff6adc6f35d513b29018e4220f5861bba61aacfd52342284626b9b02666c11") + ". Combined key fingerprint (SHA-256): " + code("e260975cf3a9e86bc92a2fd7c1cc2fe72f970cd045247570008bd023883013d2") + ".</li>");
          L.push("            <li>How to verify: use the published keys, never a key that arrives inside the receipt. Verify <code>signature</code> with the Ed25519 public key, and <code>mldsa65_signature</code> with the ML-DSA-65 public key and context <code>qsg-paid-check-receipt-mldsa65-v4</code>. Both are over <code>QSG-PAID-CHECK-RECEIPT-V4|</code> followed by the receipt object as canonical JSON (sorted keys, no whitespace).</li>");
          L.push("            <li>Privacy: receipts are private and delivered to the buyer. Only salted daily fingerprints go on-chain. Keep the invoice_id private. Save your receipt when you get it; it verifies offline against our published key.</li>");
  L.push("            <li>Disclaimer on every paid receipt: &#8220;" + esc(DISCLAIMER) + "&#8221; A Witness is not an endorsement. A Witness is a signed technical record, not a legal or notarized attestation.</li>");
  L.push("            <li>Trusted receipt key: key id " + code(KEY_ID) + ", Ed25519 public key (hex) " + code(KEY_PUBLIC_HEX) + ", SHA-256 fingerprint " + code(KEY_FP) + " (SHA-256 of the 32 raw public-key bytes), published at <a href=\"https://quorumsealgroup.com/keys/#paid-receipt-key\">quorumsealgroup.com/keys/#paid-receipt-key</a>. This key is separate from the QSG release-signing keys.</li>");
  L.push("            <li>" + esc(RECEIPT_KEY.verify) + "</li>");
  L.push("          </ul>");
  L.push("          <h3>Payments and overpayments</h3>");
  L.push("          <p>" + esc(REFUND) + "</p>");
  L.push("          <h3>Payment privacy</h3>");
  L.push("          <p>" + esc(PAYMENT_DISCLOSURE) + " Customer identities and purchases are never written to any public ledger by QSG. A Witness stores the invoice id, destination tag, ledger transaction hash, and the payment's dollar value on the day it arrives for bookkeeping. It stores no identity. See <a href=\"../privacy/\">the privacy policy</a>.</p>");
  L.push("          <p>" + esc(BOUNDARY) + " " + esc(PAYMENT_DISCLOSURE) + "</p>");
  L.push("        </div>");
  L.push("      </div>");
  L.push("    </section>");
  return L.join("\n");
}

export function paidChecksJson() {
  return {
    welcome: WELCOME,
    summary: "The basic yes/no check stays free at https://qsgcyber.com/api/verify and through the existing MCP tools. Five Witness types return a signed receipt of the result. The check runs first, and its result is fixed and hashed before any payment is requested, so paying never changes the answer. A check that can't finish costs nothing. No account, no signup.",
    service_base: BASE,
    price: "5 cents (USD-equivalent) per signed receipt",
    currencies: ["XRP", "RLUSD"],
    network: "mainnet",
    payment_destination: { label: "QSG's receiving wallet", address: ADDRESS, destination_tag_required: true, destination_tag_note: DESTINATION_TAG_NOTE },
    mcp_server: paidMcpServer(),
    endpoints: {
      package_receipt: "POST " + BASE + "/paid/v1/package-receipt",
      tool_change_receipt: "POST " + BASE + "/paid/v1/tool-change-receipt",
      tool_manifest_receipt: "POST " + BASE + "/paid/v1/tool-manifest-receipt",
      model_seal_receipt: "POST " + BASE + "/paid/v1/model-seal-receipt",
      containment_event_receipt: "POST " + BASE + "/paid/v1/containment-event-receipt",
      get_receipt: "GET " + BASE + "/paid/v1/receipts/{invoice_id}",
      prices: "GET " + BASE + "/paid/v1/prices",
      index: "GET " + BASE + "/paid/v1/"
    },
    tools: ["qsg_paid_package_receipt", "qsg_paid_tool_change_receipt", "qsg_paid_tool_manifest_receipt", "qsg_paid_model_seal_receipt", "qsg_paid_containment_event_receipt", "qsg_paid_get_receipt"],
    limits: "fair use, may change. When a limit is reached, the service returns HTTP 429 with Retry-After.",
    receipt_format: "qsg-paid-check-receipt/v4",
    receipt_signature: "Ed25519 and ML-DSA-65 (NIST FIPS 204 algorithm). Both signatures must verify. Older v3 receipts still verify with the Ed25519 key.",
    receipt_disclaimer: DISCLAIMER,
    receipt_key: RECEIPT_KEY,
    refunds: REFUND,
    payment_privacy: PAYMENT_DISCLOSURE + " Customer identities and purchases are never written to any public ledger by QSG.",
    xrpl_boundary: BOUNDARY,
    documentation: "https://quorumsealgroup.com/for-agents/#paid-checks",
    openapi: "https://quorumsealgroup.com/openapi.json",
    verify_before_you_trust_guide: "https://quorumsealgroup.com/for-agents/#verify-before-you-trust",
    mcp_setup: "https://quorumsealgroup.com/for-agents/#mcp-setup",
    mcp_setup_note: "Copy-paste MCP configs for Claude Desktop, Cursor, and generic MCP or HTTP clients. Free QSG MCP server: https://mcp.qsgcyber.com/mcp (12 tools, Streamable HTTP, no authentication). Paid tools run only on https://pay.quorumsealgroup.com/mcp."
  };
}

const PAY_SERVER = [{ url: BASE, description: "QSG Witness, hosted online service" }];
const RATE = { description: "Limit reached (fair use, may change). Retry after the time in the Retry-After header." };

function paymentRequiredSchema() {
  return {
    type: "object",
    required: ["status", "price", "currency", "network", "destination", "destination_tag", "invoice_id", "expires_utc", "result_hash"],
    properties: {
      welcome: { type: "string", description: WELCOME },
      status: { type: "string", enum: ["payment_required", "awaiting_payment", "underpaid"] },
      check: { type: "string", enum: ["package_receipt", "tool_change_receipt", "tool_manifest_receipt", "model_seal_receipt", "containment_event_receipt"] },
      price: { type: "string", description: "Amount due in the invoice currency: drops for XRP, a decimal amount for RLUSD." },
      price_display: { type: "string", description: "Human-readable price, for example 0.05 RLUSD." },
      currency: { type: "string", enum: ["XRP", "RLUSD"] },
      issuer: { type: "string", description: "RLUSD issuer. Present for RLUSD invoices; pay RLUSD issued by this issuer." },
      network: { type: "string", enum: ["mainnet"] },
      destination: { type: "string", description: "QSG's receiving wallet: " + ADDRESS },
      destination_tag: { type: "integer", description: "Tag for this invoice. Include exactly this destination_tag in the payment. " + DESTINATION_TAG_NOTE },
      invoice_id: { type: "string", description: "Claim ticket for the receipt. Keep it out of shared logs." },
      expires_utc: { type: "string", format: "date-time" },
      result_hash: { type: "string", pattern: "^[0-9a-f]{64}$", description: "SHA-256 digest of the fixed result, serialized as canonical JSON. Keep it and compare after payment." },
      fixed_result: { type: "object", description: "The result, fixed before payment was requested." },
      receipt_url: { type: "string" },
      refund_policy: { type: "string", description: REFUND }
    }
  };
}

function paidReceiptSchema() {
  return {
    type: "object",
    description: "Signed QSG Witness receipt envelope. Only the receipt object is signed. A v4 receipt is signed with both Ed25519 and ML-DSA-65 over \"QSG-PAID-CHECK-RECEIPT-V4|\" followed by the receipt in canonical JSON form. An older v3 receipt is signed with Ed25519 only over \"QSG-PAID-CHECK-RECEIPT-V3|\".",
    properties: {
      receipt: {
        type: "object",
        properties: {
          schema: { type: "string", enum: ["qsg-paid-check-receipt/v4", "qsg-paid-check-receipt/v3"] },
          receipt_type: { type: "string", enum: ["paid_check"] },
          check: { type: "string", enum: ["package_receipt", "tool_change_receipt", "tool_manifest_receipt", "model_seal_receipt", "containment_event_receipt"] },
          issued_utc: { type: "string", format: "date-time" },
          result: { type: "string" },
          invoice_id: { type: "string" },
          result_hash: { type: "string", pattern: "^[0-9a-f]{64}$" },
          fixed_result: { type: "object" },
          payment: {
            type: "object",
            properties: {
              network: { type: "string", enum: ["mainnet"] },
              tx_hashes: { type: "array", items: { type: "string" }, description: "XRPL transaction hashes of the payments that settled the invoice. " + PAYMENT_DISCLOSURE },
              delivered_amount: { type: "string" }
            }
          },
          signing_kid: { type: "string", description: "Key id of the QSG Witness receipt key: " + KEY_ID },
          signing_key_fingerprint: { type: "string", description: "SHA-256 fingerprint of the QSG Witness receipt key, computed over the 32 raw public-key bytes: " + KEY_FP },
          disclaimer: { type: "string", enum: [DISCLAIMER] },
          boundary: { type: "string", description: BOUNDARY }
        }
      },
      signature: { type: "string" },
      leaf_sha256: { type: "string" },
      algorithm: { type: "string", enum: ["Ed25519+ML-DSA-65", "Ed25519"], description: "v4 receipts use Ed25519+ML-DSA-65. Verify with the published keys at https://quorumsealgroup.com/keys/#paid-receipt-key. Ed25519 public key (hex): " + KEY_PUBLIC_HEX },
      mldsa65_signature: { type: "string", description: "ML-DSA-65 signature on v4 receipts." },
      mldsa65_context: { type: "string", description: "qsg-paid-check-receipt-mldsa65-v4" }
    }
  };
}

const COMMON_NOTE = " The check runs first, and its result is fixed and hashed before payment is requested; paying never changes the answer. If the check cannot complete, returns 200 with \"couldn't check, don't install\", free, with no invoice: a check that can't finish costs nothing. Invalid input returns 400, free. The basic yes/no check stays free at https://qsgcyber.com/api/verify.";

function paidPost(operationId, summary, description, bodySchema) {
  return {
    post: {
      operationId, tags: ["paid-checks"], summary, description: description + COMMON_NOTE,
      servers: PAY_SERVER,
      requestBody: { required: true, content: { "application/json": { schema: bodySchema } } },
      responses: {
        "402": { description: "Payment required. Body: status=payment_required, price, price_display, currency (XRP or RLUSD), network=mainnet, destination (QSG's receiving wallet), destination_tag, issuer (RLUSD only), invoice_id, expires_utc, result_hash, fixed_result.", content: { "application/json": { schema: { $ref: "#/components/schemas/PaidPaymentRequired" } } } },
        "200": { description: "couldn't check, don't install. Free. No invoice." },
        "400": { description: "Invalid input or placeholder hash. Free." },
        "413": { description: "Request body too large. Free." },
        "429": RATE
      }
    }
  };
}

const currencyProp = { type: "string", enum: ["RLUSD", "XRP"], description: "Payment currency. Default RLUSD." };

function applyOriginalPaidChecksOpenApi(doc) {
  // Drop earlier paid paths first so they are re-added at the end and regeneration stays stable.
  for (const p of Object.keys(doc.paths || {})) if (p === "/paid/v1/" || p.startsWith("/paid/v1/")) delete doc.paths[p];
  doc.tags = (doc.tags || []).filter((t) => t.name !== "paid-checks");
  doc.tags.push({ name: "paid-checks", description: "QSG Witness at " + BASE + ": signed receipts for five Witness types (package, tool-change, tool-manifest, model-seal, and containment-event), 5 cents (USD-equivalent) each, payable in XRP or RLUSD on XRPL mainnet. The basic yes/no check stays free." });
  doc.paths["/paid/v1/"] = { get: { operationId: "paidIndex", tags: ["paid-checks"], summary: "List the QSG Witness endpoints, price and how to pay.", description: WELCOME, servers: PAY_SERVER, responses: { "200": { description: "QSG Witness index." } } } };
  doc.paths["/paid/v1/package-receipt"] = paidPost("paidPackageReceipt", "Paid (5 cents, XRP or RLUSD, XRPL mainnet): run the package check, fix and hash the result, and request payment for a signed receipt.",
    "Checks whether the digest matches a published release recorded by a verified source and whether it appears on the known-bad lists the Weigh Station consults. " + "Package receipt fields (qsg-paid-check-receipt/v4): verified_sources lists the verified sources that recorded a matching release for the digest; each entry is npm_registry or qsg_epoch2. The headline result is MATCHED only when verified_sources is not empty. If an index recorded a match that no verified source backs, the headline is MATCHED_UNVERIFIED and matched is false; MATCHED_UNVERIFIED is not a pass. known_bad_list.osv_records is the count of OSV records seen at check time for the supplied npm package and version; it is null for GitHub-only and hash-only checks. known_bad_list.listed is true when the digest or package is listed, including when OSV records were seen at check time. A match means the bytes match a published release; it does not mean the software is safe.",
    { type: "object", required: ["sha256"], additionalProperties: false, properties: { sha256: { type: "string", pattern: "^[0-9a-fA-F]{64}$" }, sha512: { type: "string", pattern: "^[0-9a-fA-F]{128}$" }, npm: { type: "string", maxLength: 200 }, github: { type: "string", maxLength: 200 }, tag: { type: "string", maxLength: 200 }, currency: currencyProp } });
  doc.paths["/paid/v1/tool-change-receipt"] = paidPost("paidToolChangeReceipt", "Paid (5 cents, XRP or RLUSD, XRPL mainnet): compare an MCP tool definition's fingerprint with the saved fingerprint and request payment for a signed receipt.",
    "Computes the SHA-256 fingerprint of the full tool definition, serialized as canonical JSON, and compares it with saved_fingerprint. Result UNCHANGED or CHANGED; changed top-level fields are listed when saved_tool is supplied and matches saved_fingerprint. Does not check what the tool does when called.",
    { type: "object", required: ["tool", "saved_fingerprint"], additionalProperties: false, properties: { tool: { type: "object" }, saved_fingerprint: { type: "string", pattern: "^[0-9a-fA-F]{64}$" }, saved_tool: { type: "object" }, currency: currencyProp } });
  doc.paths["/paid/v1/receipts/{invoice_id}"] = { get: {
    operationId: "paidGetReceipt", tags: ["paid-checks"], summary: "Get the signed receipt for a paid invoice (free to call).",
    description: "Confirms payment only from validated XRPL mainnet ledgers, matched by destination and destination_tag, crediting the delivered amount only. Not yet paid: 402 status=awaiting_payment. Underpaid: 402 status=underpaid with the remaining amount. A sufficient payment gets its receipt whenever it arrives, even after the invoice's 15-minute expiry; past expiry without a sufficient payment yet: 402 status=past_expiry. Underpayments with the same destination_tag add up until the price is met. Paid: 200 with the signed receipt (qsg-paid-check-receipt/v3). Repeat calls for a paid invoice return the same receipt and never charge again. Verify the receipt against the published QSG Witness receipt key (key id " + KEY_ID + ", SHA-256 fingerprint " + KEY_FP + " (SHA-256 of the 32 raw public-key bytes), Ed25519 public key (hex) " + KEY_PUBLIC_HEX + ", https://quorumsealgroup.com/keys/#paid-receipt-key), not against a key inside the receipt. " + REFUND,
    servers: PAY_SERVER,
    parameters: [{ name: "invoice_id", in: "path", required: true, schema: { type: "string", pattern: "^inv_[0-9a-f]{32}$" } }],
    responses: {
      "200": { description: "Signed paid receipt (qsg-paid-check-receipt/v4; older v3 receipts are still returned for invoices issued before v4) with result_hash, fixed_result, payment record and disclaimer.", content: { "application/json": { schema: { $ref: "#/components/schemas/PaidCheckReceipt" } } } },
      "400": { description: "Malformed invoice id." },
      "402": { description: "Awaiting payment, underpaid, or past_expiry (a sufficient payment still gets its receipt whenever it arrives)." },
      "404": { description: "Unknown invoice." },
      "409": { description: "Payment conflict. No receipt released. Do not pay again; email hello@quorumsealgroup.com with the invoice id and transaction hash, and QSG will review the payment and get your receipt to you." },
      "429": RATE,
      "503": { description: "Ledger could not be read or the scan did not finish. Retry; this is not a \"not paid\" answer." }
    }
  } };
  doc.paths["/paid/v1/prices"] = { get: { operationId: "paidPrices", tags: ["paid-checks"], summary: "Price list for QSG Witness: 5 cents (USD-equivalent) per signed receipt, in XRP or RLUSD on XRPL mainnet.", servers: PAY_SERVER, responses: { "200": { description: "Prices and accepted currencies (XRP, RLUSD), network=mainnet." } } } };
  doc.components = doc.components || {};
  doc.components.schemas = doc.components.schemas || {};
  doc.components.schemas.PaidPaymentRequired = paymentRequiredSchema();
  doc.components.schemas.PaidCheckReceipt = paidReceiptSchema();
  doc["x-qsg-paid-checks"] = paidChecksJson();
  return doc;
}

export function applyPaidChecksOpenApi(doc) {
  for (const p of ["/.well-known/x402", "/x402/package-receipt", "/x402/tool-change-receipt"]) delete doc.paths[p];
  const ready = applyOriginalPaidChecksOpenApi(doc);
  const phase2 = {
    "tool-manifest-receipt": ["paidToolManifestReceipt", "Paid (5 cents, XRP or RLUSD, XRPL mainnet): check an MCP tool manifest against a signed ToolGuard 1.1.0 lockfile and request payment for a signed receipt.", "Input: manifest (optional manifest_hash, lockfile, public_keys, allow_legacy, require_pq). The receipt states the manifest hash and whether the manifest matches the supplied signed lockfile: matched, mismatched, or unverifiable. It does not establish what any tool does when called, who runs the MCP server, whether the supplied keys belong to the publisher, or whether the server will serve the same manifest later.", ["manifest"]],
    "model-seal-receipt": ["paidModelSealReceipt", "Paid (5 cents, XRP or RLUSD, XRPL mainnet): verify a ModelSeal manifest and submitted file hashes and request payment for a signed receipt.", "Input: manifest, submitted_hashes, and public_keys. Send file hashes only, never model weights or dataset data. The receipt states whether the manifest signatures verify and whether the submitted hashes match. It does not establish model behavior, weight quality, training-data provenance, licensing, or whether the supplied keys belong to the publisher.", ["manifest", "submitted_hashes", "public_keys"]],
    "containment-event-receipt": ["paidContainmentEventReceipt", "Paid (5 cents, XRP or RLUSD, XRPL mainnet): record receipt and verification of signed Watchdog or AgentCage ledger records.", "Input: product (watchdog or agentcage), records (1 to 50), and public_keys. The receipt states that QSG received these ledger records at the stated time and whether their signatures and hash chain verify. It does not establish that any event occurred, that any process or host was contained, who generated the key, or whether earlier or later ledger entries exist.", ["product", "records", "public_keys"]]
  };
  for (const [suffix, [operationId, summary, description, required]] of Object.entries(phase2)) {
    ready.paths["/paid/v1/" + suffix] = paidPost(operationId, summary, description, { type: "object", required, additionalProperties: true, properties: { currency: currencyProp } });
  }
  for (const p of ["/.well-known/x402", "/x402/package-receipt", "/x402/tool-change-receipt", "/x402/tool-manifest-receipt", "/x402/model-seal-receipt", "/x402/containment-event-receipt"]) delete ready.paths[p];
  return patchX402OpenApi(ready);
}

function insertBefore(text, marker, addition) {
  const i = text.lastIndexOf(marker);
  if (i === -1) throw new Error("Marker not found: " + marker);
  return text.slice(0, i) + addition + text.slice(i);
}

function paidMcpParagraph() {
  return '        <p><strong>Separate QSG Witness MCP server:</strong> <a href="' + PAID_MCP_URL + '">' + PAID_MCP_URL + '</a>. ' + esc(PAID_MCP_DESCRIPTION) + " " + esc(MAIN_MCP_UNCHANGED) + " " + esc(BOUNDARY) + " " + esc(PAYMENT_DISCLOSURE) + "</p>";
}

function insertAfterLine(text, prefix, addition) {
  const lines = text.split("\n");
  const idx = lines.flatMap((l, i) => l.startsWith(prefix) ? [i] : []);
  if (idx.length !== 1) throw new Error("Expected one line starting with: " + prefix + " (found " + idx.length + ")");
  lines.splice(idx[0] + 1, 0, addition);
  return lines.join("\n");
}

function mcpMarkdownLine() {
  return "- Separate QSG Witness MCP server: " + PAID_MCP_URL + ". " + PAID_MCP_DESCRIPTION + " " + MAIN_MCP_UNCHANGED + " XRPL boundary: " + BOUNDARY + " " + PAYMENT_DISCLOSURE;
}

export function applyPaidChecks(outputs) {
  const END = "<!-- GENERATED:AGENT-LAYER:END -->";
  // llms.txt: append after the document body, outside the government buyers section.
  outputs.set("llms.txt", insertAfterLine(outputs.get("llms.txt"), "- Remote Streamable HTTP MCP Endpoint", mcpMarkdownLine()));
  outputs.set("llms.txt", outputs.get("llms.txt").trimEnd() + "\n\n" + paidChecksMarkdown(false) + "\n");
  outputs.set("llms-full.txt", insertAfterLine(outputs.get("llms-full.txt"), "- Endpoint: https://mcp.qsgcyber.com/mcp", mcpMarkdownLine()));
  outputs.set("llms-full.txt", insertBefore(outputs.get("llms-full.txt"), END, "\n" + paidChecksMarkdown(true) + "\n"));
  outputs.set("for-agents/index.html", insertAfterLine(outputs.get("for-agents/index.html"), '        <p><a href="https://quorumsealgroup.com/mcp.json">Full MCP manifest</a></p>', paidMcpParagraph()));
  outputs.set("for-agents/index.html", insertBefore(outputs.get("for-agents/index.html"), END, paidChecksHtml() + "\n    "));
  for (const rel of [".well-known/agent-card.json", ".well-known/agent.json"]) {
    const card = JSON.parse(outputs.get(rel));
    card["x_qsg_paid_checks"] = paidChecksJson();
    card["x_qsg_additional_mcp_servers"] = [paidMcpServer()];
    outputs.set(rel, JSON.stringify(card, null, 2) + "\n");
  }
  // Keep the main MCP manifest and its exported tools unchanged; list the paid server as a separate entry.
  for (const rel of ["mcp.json", ".well-known/mcp.json"]) {
    const manifest = JSON.parse(outputs.get(rel));
    manifest["additional_mcp_servers"] = [paidMcpServer()];
    outputs.set(rel, JSON.stringify(manifest, null, 2) + String.fromCharCode(10));
  }
  for (const rel of [".well-known/agent-card.json", ".well-known/agent.json"]) {
    const card = JSON.parse(outputs.get(rel));
    card.x_qsg_paid_checks.x402 = structuredClone(X402);
    outputs.set(rel, JSON.stringify(card, null, 2) + "\n");
  }
  for (const rel of ["mcp.json", ".well-known/mcp.json"]) {
    const manifest = JSON.parse(outputs.get(rel));
    manifest.additional_mcp_servers[0].x402 = { discovery: BASE + "/.well-known/x402", welcome: X402.welcome, documentation: X402.documentation };
    outputs.set(rel, JSON.stringify(manifest, null, 2) + "\n");
  }
  const api = JSON.parse(outputs.get("openapi.json"));
  outputs.set("openapi.json", JSON.stringify(applyPaidChecksOpenApi(api), null, 2) + "\n");
  return outputs;
}
