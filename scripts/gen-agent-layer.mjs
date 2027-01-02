#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { SOURCE_PATH, FINGERPRINT_PATH, splitCatalog, makeFingerprints } from "./agent-layer-privacy.mjs";
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import { loadExports, exportDir, normalizeNpmExamples, qualifyMicroPurchase, NPM_EXAMPLES } from "./agent-layer-exports.mjs";
import { pricingTitle } from "./agent-layer-polish.mjs";
import { applyPaymentOptions, htmlFiles } from "./payment-options.mjs";
import { STATION_OPENAPI_URL, STATION_PATHS, HTML_STATION_PATHS, STATION_INDEX_PATH, loadStationIndex, stationOperationRef } from "./agent-layer-station-openapi.mjs";
import { COMMERCIAL_TOOLS, isCommercialHtml } from "./agent-layer-content-checks.mjs";
import { recommendsProductHtml, recommendationDisclosureViolations } from "./agent-layer-recommendations.mjs";
import { applyPaidChecks } from "./agent-layer-paid-checks.mjs";
import { GOLIVE_DATE } from "./agent-layer-paid-checks.mjs";
import { applyWayfinding } from "./agent-layer-wayfinding.mjs";
import { applyLiveCopy, restoreFrozenFiles, applyReceiptsPage, applyAgentFrontdoor } from "./agent-layer-live-copy.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_SITE_DIR = path.resolve(__dirname, "..");

export const BEGIN_MARKER = "<!-- GENERATED:AGENT-LAYER:BEGIN -->";
export const END_MARKER = "<!-- GENERATED:AGENT-LAYER:END -->";
const ALT_LINK_TAG = '<link rel="alternate" type="text/plain" href="/llms.txt" title="LLMs.txt">';

export const SERVICE_HTML_PAGES = [
  "pricing/index.html",
  "watchdog/index.html",
  "sealsign/index.html",
  "agentcage/index.html",
  "modelseal/index.html",
  "depfreeze/index.html",
  "buildgate/index.html",
  "evidence-vault/index.html",
  "toolguard/index.html",
  "government/index.html",
  "compliance/index.html",
  "keys/index.html",
  "verify/index.html"
];

function escHtml(s) {
  return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}
function formatUsd(n) { return "$" + Number(n).toLocaleString("en-US"); }

function replaceMarkedSection(existing, generatedBlock, prependIfMissing = true) {
  const block = BEGIN_MARKER + "\n" + generatedBlock.trim() + "\n" + END_MARKER;
  const startIdx = existing.indexOf(BEGIN_MARKER);
  const endIdx = existing.indexOf(END_MARKER);
  if (startIdx !== -1 && endIdx !== -1 && endIdx > startIdx) {
    return existing.slice(0, startIdx) + block + existing.slice(endIdx + END_MARKER.length);
  }
  return prependIfMissing ? block + "\n\n" + existing.trimStart() : existing.trimEnd() + "\n\n" + block + "\n";
}

// Government paths carry no ledger wording; this short line is the published government notice.
export const GOVERNMENT_BOUNDARY_LINE = "Installed products never call any network. Optional public timestamps contain no customer data.";

export function stationLinks(catalog) {
  return catalog.station_references || {
    examples: "https://qsgcyber.com/examples",
    errors: "https://qsgcyber.com/errors",
    changelog: "https://qsgcyber.com/changelog"
  };
}

export function stationJsonLinks(catalog) {
  const refs = stationLinks(catalog);
  const paths = new Set((catalog.station_contract?.endpoints || []).map((e) => e.path));
  return Object.fromEntries(["examples", "errors", "changelog"].map((name) => {
    if (!paths.has("/" + name + ".json")) throw new Error("Station contract export is incomplete: missing endpoint /" + name + ".json");
    return [name, refs[name] + ".json"];
  }));
}

export function mcpSummary(catalog, tool) {
  const summary = catalog.check_guide?.mcp_summaries?.[tool.name];
  if (summary) return summary;
  // New exported tools still appear, using the first sentence of their exported description.
  return String(tool.description).split(/(?<=[.!?])\s+(?=[A-Z])/, 1)[0];
}

export function governmentSection(catalog) {
  const gov = catalog.government_buyers;
  if (!gov) return "";
  const lines = ["## " + gov.heading, ""];
  for (const line of gov.lines) lines.push("- " + line);
  if (gov.state_and_local) {
    for (const route of gov.state_and_local.routes) lines.push("- " + gov.state_and_local.heading + " — " + route.label + ": " + route.text);
  }
  return lines.join("\n");
}

export function applyExports(catalog, exports) {
  const next = structuredClone(catalog);
  const mcp = exports.mcp;
  next.mcp = {
    ...next.mcp,
    tools: mcp.tools.map((t) => ({
      name: t.name,
      ...(t.title ? { title: t.title } : {}),
      description: t.description,
      annotations: {
        ...(t.annotations.title ? { title: t.annotations.title } : {}),
        readOnlyHint: Boolean(t.annotations.readOnlyHint),
        destructiveHint: Boolean(t.annotations.destructiveHint),
        idempotentHint: Boolean(t.annotations.idempotentHint),
        openWorldHint: Boolean(t.annotations.openWorldHint)
      },
      checkout_tool: Boolean(t.checkout_tool),
      ...(t.inputSchema ? { inputSchema: t.inputSchema } : {})
    })),
    server_name: mcp.server.name,
    server_version: mcp.server.version,
    display_name: next.mcp.display_name || "Quorum Seal Group — Verification & Procurement MCP",
    tool_count: mcp.tool_count,
    read_only_tool_count: mcp.read_only_tool_count,
    checkout_tool_count: mcp.checkout_tool_count
  };
  const station = exports.station;
  const paths = new Set(station.endpoints.map((e) => e.path));
  for (const needed of ["/examples", "/errors", "/changelog"]) {
    if (!paths.has(needed)) throw new Error("Station contract export is incomplete: missing endpoint " + needed);
  }
  next.station_references = {
    examples: "https://qsgcyber.com/examples",
    errors: "https://qsgcyber.com/errors",
    changelog: "https://qsgcyber.com/changelog"
  };
  next.station_contract = {
    station_version: station.doc.station_version,
    result_statuses: station.doc.result_statuses,
    error_codes: station.doc.error_codes,
    endpoints: station.doc.endpoints,
    ...(station.doc.verification_results ? {
      verification_results: station.doc.verification_results,
      result_statuses_deprecation: station.doc.result_statuses_deprecation
    } : {}),
    ...(station.doc.sales_disclosure ? { sales_disclosure: station.doc.sales_disclosure } : {})
  };
  const check = next.services.find((svc) => svc.id === "check");
  if (check) {
    check.how_it_works = Object.fromEntries(station.doc.result_statuses.map((row) => [row.status, row.status === "matched" ? row.meaning + " " + next.result_guidance.matched_clarification : row.meaning + " " + row.fix]));
  }
  for (const tool of next.mcp.tools) {
    if (COMMERCIAL_TOOLS.includes(tool.name) || tool.checkout_tool) tool.disclosure = next.sales_disclosure;
    if (["qsg_verify_artifact", "qsg_verify_release_digest", "qsg_get_release_attestation"].includes(tool.name)) tool.result_guidance = next.result_guidance.matched_clarification;
  }
  next.station_contract = normalizeNpmExamples(next.station_contract);
  next.mcp.tools = normalizeNpmExamples(next.mcp.tools).map((t) => ({ ...t, description: qualifyMicroPurchase(t.description) }));
  next.check_guide.npm_examples = NPM_EXAMPLES;
  delete next.export_sha256;
  next.export_sha256 = Object.fromEntries(["mcp-tools.json", "station-contract.json"].map((name) => [
    name, crypto.createHash("sha256").update(fs.readFileSync(path.join(exportDir(), name))).digest("hex")
  ]));
  return next;
}

export function buildMarkdownOpening(catalog) {
  const refs = stationLinks(catalog);
  const statuses = (catalog.station_contract?.result_statuses || []).map((row) => row.status);
  const lines = [];
  lines.push("# Quorum Seal Group (QSG) — Start here");
  lines.push("");
  lines.push("What QSG is: " + catalog.organization.one_line);
  lines.push("");
  lines.push("Canonical catalog: " + catalog.canonical_url + ". " + catalog.platforms.statement);
  lines.push("");
  lines.push("| Service | Use it to | Endpoint |");
  lines.push("|---|---|---|");
  for (const svc of catalog.services) {
    const ep = svc.endpoints[0]?.url || catalog.canonical_url;
    lines.push("| " + String.fromCharCode(96) + svc.id + String.fromCharCode(96) + " | " + svc.capability + " | " + ep + " |");
  }
  lines.push("");
  lines.push("Result statuses: " + statuses.map((status) => String.fromCharCode(96) + status + String.fromCharCode(96)).join(", ") + ". " + catalog.result_guidance.matched_clarification + " Continue only on " + String.fromCharCode(96) + "matched" + String.fromCharCode(96) + ", and only after reading also_worth_knowing.next_step.");
  lines.push("");
  lines.push(catalog.mcp.access_scope + " " + catalog.mcp.purchase_policy);
  lines.push("");
  const receiptExpiry = (catalog.services.find((svc) => svc.id === "receipt")?.what_to_expect || []).find((item) => item.startsWith("Weigh Station receipts expire"));
  if (receiptExpiry) {
    lines.push(receiptExpiry);
    lines.push("");
  }
  lines.push("XRPL boundary: " + catalog.boundary_line);
  lines.push("");
  lines.push("Station references: [examples](" + refs.examples + ") · [errors](" + refs.errors + ") · [changelog](" + refs.changelog + ").");
  lines.push("");
  lines.push(catalog.sku_summary.statement + " " + catalog.discounts.launch20.statement + " " + catalog.discounts.partner15.statement + " " + catalog.discounts.stacking);
  lines.push("");
  lines.push(NPM_EXAMPLES);
  return lines.join("\n");
}
export function buildLlmsFull(catalog) {
  const lines = [buildMarkdownOpening(catalog), "", governmentSection(catalog), ""];
  lines.push("## Full Service Specifications");
  lines.push("");
  for (const s of catalog.services) {
    lines.push("### Service `" + s.id + "` — " + s.human_label + " (" + s.federal_label + ")");
    lines.push("- **Capability:** " + s.capability);
    lines.push("- **Cost:** " + s.cost);
    lines.push("- **Limits:** " + s.limits);
    lines.push("- **Endpoints:** " + s.endpoints.map((e) => e.method + " " + e.url).join(" | "));
    lines.push("- **What to expect:**");
    for (const item of s.what_to_expect) lines.push("  - " + item);
    lines.push("");
  }
  lines.push("## Product Recommendations (27 Perpetual SKUs)");
  lines.push("");
  lines.push("QSG ToolGuard: Controls for approved MCP tools. It does not inspect npm install scripts.");
  lines.push("");
  lines.push("Disclosure: " + catalog.recommendations_policy.disclosure + " " + catalog.recommendations_policy.purchase_policy);
  lines.push("Lowest-tier rule: " + catalog.recommendations_policy.lowest_tier_rule);
  lines.push("Explicit no-recommendation outcome: `" + catalog.recommendations_policy.when_no_product_is_needed.outcome + "` — " + catalog.recommendations_policy.when_no_product_is_needed.when);
  lines.push("");
  lines.push("| SKU | Product | Tier | Lowest Tier | Platforms | Price (USD) | Stripe Checkout | Does Not Address | Gap Referrals |");
  lines.push("|---|---|---|---|---|---|---|---|---|");
  for (const r of catalog.recommendations) {
    lines.push("| `" + r.sku + "` | " + r.product + " | " + r.tier + " | " + r.lowest_tier_mapping + " | " + r.platforms.join(", ") + " | " + formatUsd(r.price_usd) + " | " + r.stripe_payment_link + " | " + r.does_not_address + " | " + r.gap_referrals.join(", ") + " |");
  }
  lines.push("");
  lines.push("## Neutral Public Referrals (No Affiliate Links)");
  lines.push("");
  for (const ref of catalog.referrals) lines.push("- **" + ref.name + "** (" + ref.url + "): " + ref.description);
  lines.push("");
  lines.push("## MCP Tools");
  lines.push("");
  lines.push("- Endpoint: " + catalog.mcp.endpoint);
  lines.push("- " + catalog.mcp.access_scope);
  lines.push("- " + catalog.mcp.purchase_policy);
  lines.push("- Discovery: " + catalog.mcp.discovery_url);
  lines.push("- Server: " + (catalog.mcp.server_name || "quorum-seal-group-mcp") + " " + (catalog.mcp.server_version || ""));
  lines.push("- Main-site manifest: https://quorumsealgroup.com/mcp.json and https://quorumsealgroup.com/.well-known/mcp.json");
  for (const t of catalog.mcp.tools) {
    lines.push("- " + String.fromCharCode(96) + t.name + String.fromCharCode(96) + " (checkout helper: " + String(Boolean(t.checkout_tool)) + ", readOnlyHint=" + t.annotations.readOnlyHint + ", destructiveHint=" + t.annotations.destructiveHint + ", openWorldHint=" + t.annotations.openWorldHint + "): " + t.description + (t.disclosure && !t.description.includes(t.disclosure) ? " " + t.disclosure : ""));
  }
  lines.push("");
  if (catalog.agent_document?.releaseSigning?.latest_anchor) {
    const a = catalog.agent_document.releaseSigning.latest_anchor;
    lines.push("## XRPL Anchor Registry");
    lines.push("");
    lines.push("- Live registry: " + "https://verify.qsgcyber.com/anchors.json");
    lines.push("- Current Epoch " + a.epoch + " (Launch, December 29, 2026): " + a.bundle_url);
    lines.push("- " + a.description);
    lines.push("- Validated XRPL Mainnet transaction: " + a.explorer_url + " (Ledger " + a.ledger_index + "), chained to Epoch 2 by prev_tx_hash " + a.prev_tx_hash + ".");
    lines.push("- merkle_sha256: " + a.merkle_sha256);
    lines.push("- merkle_sha512: " + a.merkle_sha512);
    lines.push("- Epoch 2 product release archives: https://verify.qsgcyber.com/anchors/assurance-root-v2.json (Ledger 109308853). The MCP tool qsg_get_xrpl_anchors returns the Epoch 1, Epoch 2, and current Epoch 3 records, plus the daily receipt-stream anchors.");
    lines.push("- Epoch 1 (historical): https://verify.qsgcyber.com/anchors/assurance-root-v1.json");
    lines.push("- " + a.boundary);
    lines.push("");
  }
  lines.push("## Result statuses");
  lines.push("");
  lines.push(catalog.result_guidance.matched_clarification);
  lines.push("");
  for (const row of catalog.station_contract.result_statuses) {
    lines.push("- " + String.fromCharCode(96) + row.status + String.fromCharCode(96) + ": " + row.meaning + " " + row.fix);
  }
  lines.push("");
  lines.push("## Station error codes");
  lines.push("");
  for (const row of catalog.station_contract.error_codes) {
    lines.push("- " + String.fromCharCode(96) + row.code + String.fromCharCode(96) + " (HTTP " + (row.http_status || []).join(", ") + ", retryable: " + String(row.retryable) + "): " + row.meaning);
  }
  return BEGIN_MARKER + "\n" + lines.join("\n") + "\n" + END_MARKER + "\n";
}

// Product images match the Google Merchant feed, keyed by SKU.
const PRODUCT_FEED_IMAGES = {
  "QSG-WD-SOLO-101": "https://quorumsealgroup.com/assets/feed/watchdog.png",
  "QSG-WD-TEAM-101": "https://quorumsealgroup.com/assets/feed/watchdog.png",
  "QSG-SS-SOLO-100": "https://quorumsealgroup.com/assets/feed/sealsign.png",
  "QSG-SS-TEAM-100": "https://quorumsealgroup.com/assets/feed/sealsign.png",
  "QSG-BUNDLE-SOLO-100": "https://quorumsealgroup.com/assets/feed/complete-bundle.png",
  "QSG-BUNDLE-TEAM-100": "https://quorumsealgroup.com/assets/feed/complete-bundle.png",
  "QSG-WD-ENCLAVE-103": "https://quorumsealgroup.com/assets/feed/watchdog.png",
  "QSG-SUITE-ENCLAVE-103": "https://quorumsealgroup.com/assets/feed/complete-suite-enclave.png",
  "QSG-AC-SOLO-100": "https://quorumsealgroup.com/assets/feed/agentcage.png",
  "QSG-AC-TEAM-100": "https://quorumsealgroup.com/assets/feed/agentcage.png",
  "QSG-AC-ENCLAVE-100": "https://quorumsealgroup.com/assets/feed/agentcage.png",
  "QSG-MS-SOLO-100": "https://quorumsealgroup.com/assets/feed/modelseal.png",
  "QSG-MS-TEAM-100": "https://quorumsealgroup.com/assets/feed/modelseal.png",
  "QSG-MS-ENCLAVE-100": "https://quorumsealgroup.com/assets/feed/modelseal.png",
  "QSG-DF-SOLO-100": "https://quorumsealgroup.com/assets/feed/depfreeze.png",
  "QSG-DF-TEAM-100": "https://quorumsealgroup.com/assets/feed/depfreeze.png",
  "QSG-DF-ENCLAVE-100": "https://quorumsealgroup.com/assets/feed/depfreeze.png",
  "QSG-BG-SOLO-100": "https://quorumsealgroup.com/assets/feed/buildgate.png",
  "QSG-BG-TEAM-100": "https://quorumsealgroup.com/assets/feed/buildgate.png",
  "QSG-BG-ENCLAVE-100": "https://quorumsealgroup.com/assets/feed/buildgate.png",
  "QSG-EV-SOLO-100": "https://quorumsealgroup.com/assets/feed/evidence-vault.png",
  "QSG-EV-TEAM-100": "https://quorumsealgroup.com/assets/feed/evidence-vault.png",
  "QSG-EV-ENCLAVE-100": "https://quorumsealgroup.com/assets/feed/evidence-vault.png",
  "QSG-FULL-SUITE-ENCLAVE-100": "https://quorumsealgroup.com/assets/feed/full-7-product-enclave.png",
  "QSG-TG-SOLO-100": "https://quorumsealgroup.com/assets/feed/toolguard.png",
  "QSG-TG-TEAM-100": "https://quorumsealgroup.com/assets/feed/toolguard.png",
  "QSG-TG-ENCLAVE-100": "https://quorumsealgroup.com/assets/feed/toolguard.png",
};

function productFeedImage(sku) {
  const image = PRODUCT_FEED_IMAGES[sku];
  if (!image) throw new Error("Missing product image for SKU: " + sku);
  return image;
}

const PRODUCT_RETURN_POLICY = {"@type": "MerchantReturnPolicy", "applicableCountry": "US", "returnPolicyCategory": "https://schema.org/MerchantReturnNotPermitted", "merchantReturnLink": "https://quorumsealgroup.com/terms/"};
const PRODUCT_SHIPPING = {"@type": "OfferShippingDetails", "shippingRate": {"@type": "MonetaryAmount", "value": 0, "currency": "USD"}, "shippingDestination": {"@type": "DefinedRegion", "addressCountry": "US"}, "deliveryTime": {"@type": "ShippingDeliveryTime", "handlingTime": {"@type": "QuantitativeValue", "minValue": 0, "maxValue": 0, "unitCode": "DAY"}, "transitTime": {"@type": "QuantitativeValue", "minValue": 0, "maxValue": 0, "unitCode": "DAY"}}};

function buildJsonLd(catalog) {
  const orgId = catalog.organization["@id"];
  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "Organization", "@id": orgId, name: catalog.organization.name,
        alternateName: catalog.organization.alternate_name, url: catalog.organization.url,
        email: catalog.organization.contact_email,
        sameAs: ["https://qsgcyber.com/", "https://github.com/quorumsealgroup", "https://x.com/QuorumSealGroup"]
      },
      {
        "@type": "WebApplication", "@id": "https://qsgcyber.com/#weigh-station", name: "QSG Weigh Station",
        url: "https://qsgcyber.com/check", applicationCategory: "SecurityApplication", operatingSystem: "Any",
        isAccessibleForFree: true, provider: { "@id": orgId },
        description: catalog.services.find((s) => s.id === "check").capability,
        offers: { "@type": "Offer", price: "0", priceCurrency: "USD" }
      },
      {
        "@type": "SoftwareApplication", "@id": "https://github.com/quorumsealgroup/qsg-weigh-station-action#app",
        name: catalog.action.name, url: "https://github.com/quorumsealgroup/qsg-weigh-station-action",
        applicationCategory: "DeveloperApplication", operatingSystem: "Linux, Windows (GitHub Actions runner)",
        isAccessibleForFree: true, provider: { "@id": orgId },
        description: catalog.services.find((s) => s.id === "monitor").capability,
        offers: { "@type": "Offer", price: "0", priceCurrency: "USD" }
      },
      {
        "@type": "BreadcrumbList", "@id": "https://quorumsealgroup.com/for-agents/#breadcrumb",
        itemListElement: [
          { "@type": "ListItem", position: 1, name: "Quorum Seal Group", item: "https://quorumsealgroup.com/" },
          { "@type": "ListItem", position: 2, name: "For Agents", item: "https://quorumsealgroup.com/for-agents/" }
        ]
      },
      {
        "@type": "ItemList", "@id": "https://quorumsealgroup.com/for-agents/#recommendations",
        name: "Quorum Seal Group Perpetual Software SKUs", numberOfItems: catalog.recommendations.length,
        itemListElement: catalog.recommendations.map((r, idx) => ({
          "@type": "ListItem", position: idx + 1,
          item: {
            "@type": "Product", name: r.name, sku: r.sku, mpn: r.sku, url: r.product_url, image: productFeedImage(r.sku), description: r.addresses, disambiguatingDescription: catalog.sales_disclosure, brand: {"@type": "Brand", "name": "Quorum Seal Group"},
            offers: { "@type": "Offer", price: String(r.price_usd), priceCurrency: r.currency || "USD", url: r.stripe_payment_link || r.product_url, availability: "https://schema.org/InStock", itemCondition: "https://schema.org/NewCondition", seller: { "@id": orgId }, hasMerchantReturnPolicy: structuredClone(PRODUCT_RETURN_POLICY), shippingDetails: structuredClone(PRODUCT_SHIPPING) }
          }
        }))
      }
    ]
  };
}

export function buildForAgentsHtml(catalog) {
  const jsonLd = JSON.stringify(buildJsonLd(catalog), null, 2);
  const serviceRows = catalog.services.map((s) => {
    const ep = s.endpoints[0]?.url || catalog.canonical_url;
    return "              <tr><th scope=\"row\"><code>" + escHtml(s.id) + "</code></th>"
      + "<td data-label=\"Name\">" + escHtml(s.human_label) + "</td>"
      + "<td data-label=\"Federal / OT label\">" + escHtml(s.federal_label) + "</td>"
      + "<td data-label=\"Capability\">" + escHtml(s.capability) + "</td>"
      + "<td data-label=\"Endpoint\"><a href=\"" + escHtml(ep) + "\">" + escHtml(ep) + "</a></td>"
      + "<td data-label=\"Cost\">" + escHtml(s.cost) + "</td></tr>";
  }).join("\n");

  const flowCards = catalog.services.map((s) => {
    const items = Object.entries(s.how_it_works).map(([k, v]) => {
      let display = v;
      if (s.id === "check" && k === "matched") {
        const row = catalog.station_contract.result_statuses.find((r) => r.status === "matched");
        const rest = String(row?.meaning || "").replace(/^matched means [^.]*\.\s*/i, "").trim();
        display = (rest + " " + catalog.result_guidance.matched_clarification).trim();
      }
      return "              <li><strong>" + escHtml(k) + ":</strong> " + escHtml(display) + "</li>";
      }).join("\n");
    const nextLinks = s.next_steps.map((n) => "<a href=\"" + escHtml(n.url) + "\">" + escHtml(n.label) + "</a>").join(" &#183; ");
    return [
      "          <article class=\"panel card\">",
      "            <p class=\"card-index\"><code>" + escHtml(s.id) + "</code> &#183; " + escHtml(s.human_label) + " / " + escHtml(s.federal_label) + "</p>",
      "            <h3>" + escHtml(s.human_label) + "</h3>",
      "            <ul>", items, "            </ul>",
      "            <p class=\"small\"><strong>Next steps:</strong> " + nextLinks + "</p>",
      "          </article>"
    ].join("\n");
  }).join("\n");

  const alsoSeeItems = catalog.cross_links.map((l) => "            <li><a href=\"" + escHtml(l.url) + "\">" + escHtml(l.label) + "</a></li>").join("\n");
  const referralItems = catalog.referrals.map((r) => "            <li><a href=\"" + escHtml(r.url) + "\" rel=\"noopener noreferrer\">" + escHtml(r.name) + "</a> &#8212; " + escHtml(r.description) + "</li>").join("\n");
  const recRows = catalog.recommendations.map((r) =>
    "              <tr><th scope=\"row\"><code>" + escHtml(r.sku) + "</code></th>"
    + "<td data-label=\"Product\"><a href=\"" + escHtml(r.product_url) + "\">" + escHtml(r.product) + "</a></td>"
    + "<td data-label=\"Tier\">" + escHtml(r.tier) + " (lowest: " + escHtml(r.lowest_tier_mapping) + ")</td>"
    + "<td data-label=\"Platforms\">" + escHtml(r.platforms.join(", ")) + "</td>"
    + "<td data-label=\"Price\">" + escHtml(formatUsd(r.price_usd)) + " USD</td>"
    + "<td data-label=\"Checkout\"><a href=\"" + escHtml(r.stripe_payment_link) + "\" rel=\"noopener noreferrer\">Stripe link</a></td></tr>"
  ).join("\n");

  const mcpRows = catalog.mcp.tools.map((t) =>
    "              <tr><th scope=\"row\"><code>" + escHtml(t.name) + "</code></th>"
    + "<td data-label=\"Type\">" + (t.checkout_tool ? "Checkout helper" : t.annotations.readOnlyHint ? "Read-only" : "Utility") + "</td>"
    + "<td data-label=\"What it does\">" + escHtml(mcpSummary(catalog, t))
    + (t.disclosure ? " " + escHtml(t.disclosure) : "") + "</td></tr>"
  ).join("\n");
  const refsJson = stationJsonLinks(catalog);

  return [
    "<!doctype html>",
    "<html lang=\"en\">",
    "<head>",
    "  <meta charset=\"utf-8\">",
    "  <meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; upgrade-insecure-requests\">",
    "  <meta name=\"referrer\" content=\"no-referrer\">",
    "  <meta name=\"color-scheme\" content=\"dark\">",
    "  <meta name=\"theme-color\" content=\"#0b0d10\">",
    "  <meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">",
    "  <meta name=\"description\" content=\"Canonical agent entry point for Quorum Seal Group (QSG): five services (check, monitor, recommendation, referral, receipt), exact Stripe pricing, neutral public referrals, and cross-domain links to the Weigh Station.\">",
    "  <title>For AI Agents | Quorum Seal Group (QSG)</title>",
    "  <meta property=\"og:title\" content=\"For AI Agents | Quorum Seal Group (QSG)\">",
    "  <link rel=\"icon\" href=\"../favicon.ico\" sizes=\"16x16 32x32 48x48\">",
    "  <link rel=\"icon\" type=\"image/png\" sizes=\"32x32\" href=\"../assets/favicon-32x32.png\">",
    "  <link rel=\"apple-touch-icon\" sizes=\"180x180\" href=\"../assets/apple-touch-icon.png\">",
    "  <link rel=\"stylesheet\" href=\"../styles.css\">",
    "  <link rel=\"stylesheet\" href=\"for-agents.css\">",
    "  <link rel=\"canonical\" href=\"https://quorumsealgroup.com/for-agents/\">",
    "  " + ALT_LINK_TAG,
    "  <link rel=\"alternate\" type=\"application/json\" href=\"/services.json\" title=\"QSG Canonical Service Catalog\">",
    "  <script type=\"application/ld+json\">",
    jsonLd,
    "  </script>",
    "</head>",
    "<body class=\"for-agents-page\">",
    "  <a class=\"skip-link\" href=\"#main\">Skip to main content</a>",
    "  <header class=\"site-header\">",
    "    <div class=\"header-inner\">",
    "      <a class=\"brand-link\" href=\"../\" aria-label=\"Quorum Seal Group home\"><span class=\"emblem emblem-compact\"><img class=\"brand-seal\" src=\"../assets/qsg-logo-mark.png\" alt=\"\" width=\"38\" height=\"38\" decoding=\"async\"><span class=\"emblem-wordmark\"><span class=\"emblem-name\">Quorum Seal Group</span><span class=\"emblem-abbr\">QSG</span></span></span></a>",
    "      <nav class=\"desktop-nav\" aria-label=\"Primary\">",
    "        <a href=\"../#capabilities\">Capabilities</a>",
    "        <a class=\"nav-product\" href=\"../watchdog/\">Watchdog</a>",
    "        <a class=\"nav-product\" href=\"../sealsign/\">SealSign</a>",
    "        <a class=\"nav-product\" href=\"../pricing/\">Pricing</a>",
    "        <a href=\"../government/\">Government</a>",
    "        <a href=\"../videos/\">Videos</a>",
    "        <a href=\"../briefings/\">Briefings</a>",
    "        <div class=\"nav-resources\">",
    "          <button class=\"nav-resources-toggle\" type=\"button\" aria-expanded=\"false\" aria-controls=\"nav-resources-list\">Resources<span class=\"nav-resources-chevron\" aria-hidden=\"true\"></span></button>",
    "          <ul class=\"nav-resources-list\" id=\"nav-resources-list\" hidden>",
    "            <li><a href=\"../guides/\">Guides</a></li>",
    "            <li><a href=\"../tools/\">Tools</a></li>",
    "            <li><a href=\"../assessment/\">Assessment</a></li>",
    "            <li><a href=\"https://qsgcyber.com/check\">Weigh Station: free software check</a></li>",
    "            <li><a href=\"../insights/weigh-station-whitepaper/\">Weigh Station Whitepaper</a></li>",
    "            <li><a href=\"../insights/\">QSG Insights</a></li>",
    "          </ul>",
    "        </div>",
    "      </nav>",
    "      <div class=\"header-actions\">",
    "        <a class=\"button button-brass\" href=\"../pricing/#full-enclave-suite\">7-Product Suite</a>",
    "        <details class=\"mobile-menu\">",
    "          <summary class=\"menu-toggle\"><span class=\"sr-only\">Open menu</span><span aria-hidden=\"true\">Menu</span></summary>",
    "          <div class=\"mobile-nav\">",
    "            <nav aria-label=\"Mobile\">",
    "              <a href=\"../#capabilities\">Capabilities</a>",
    "              <a class=\"nav-product\" href=\"../watchdog/\">QSG Watchdog</a>",
    "              <a class=\"nav-product\" href=\"../sealsign/\">QSG SealSign</a>",
    "              <a class=\"nav-product\" href=\"../agentcage/\">QSG AgentCage</a>",
    "              <a class=\"nav-product\" href=\"../modelseal/\">QSG ModelSeal</a>",
    "              <a class=\"nav-product\" href=\"../depfreeze/\">QSG DepFreeze</a>",
    "              <a class=\"nav-product\" href=\"../buildgate/\">QSG BuildGate</a>",
    "              <a class=\"nav-product\" href=\"../evidence-vault/\">QSG Evidence Vault</a>",
    "              <a href=\"../pricing/\">All Editions &amp; Pricing</a>",
    "              <a href=\"../government/\">Government &amp; GPC</a>",
    "              <a href=\"../videos/\">Videos</a>",
    "              <a href=\"../briefings/\">Briefings</a>",
    "              <a class=\"button button-brass\" href=\"../pricing/#full-enclave-suite\">Full 7-Product Suite ($14,500)</a>",
    "            </nav>",
    "          </div>",
    "        </details>",
    "      </div>",
    "    </div>",
    "  </header>",
    "  <main id=\"main\">",
    "    " + BEGIN_MARKER,
    "    <section class=\"section hero\">",
    "      <div class=\"wrap\">",
    "        <p class=\"eyebrow\">Agent Start Here &#183; Catalog v" + escHtml(catalog.version) + " (" + escHtml(catalog.updated) + ")</p>",
    "        <h1>Quorum Seal Group for AI Agents</h1>",
    "        <p class=\"lede\">" + escHtml(catalog.organization.one_line) + "</p>",
    "        <p>" + escHtml(catalog.check_guide.hero_retention) + "</p>",
    "        <div class=\"hero-actions\">",
    "          <a class=\"button button-brass\" href=\"https://quorumsealgroup.com/services.json\">Read services.json</a>",
    "          <a class=\"button button-ghost\" href=\"https://qsgcyber.com/for-agents\">Weigh Station Agent Guide</a>",
    "          <a class=\"button button-ghost\" href=\"https://quorumsealgroup.com/llms.txt\">Company llms.txt</a>",
    "        </div>",
    "      </div>",
    "    </section>",
    "    <section class=\"section\" aria-labelledby=\"sec-what\">",
    "      <div class=\"wrap\">",
    "        <p class=\"eyebrow\">1 &#183; Overview</p>",
    "        <h2 id=\"sec-what\">What QSG is</h2>",
    "        <p>" + escHtml(catalog.organization.scope) + "</p>",
    "        <div class=\"panel\"><p><strong>XRPL boundary:</strong> " + escHtml(catalog.boundary_line) + "</p></div>",
    "      </div>",
    "    </section>",
    "    <section class=\"section\" aria-labelledby=\"sec-chooser\">",
    "      <div class=\"wrap\">",
    "        <p class=\"eyebrow\">2 &#183; Service Map</p>",
    "        <h2 id=\"sec-chooser\">Tool chooser across 5 services</h2>",
    "        <div class=\"table-wrap docs-table\" tabindex=\"0\" role=\"region\" aria-label=\"QSG five-service tool chooser\">",
    "          <table>",
    "            <thead><tr><th scope=\"col\">Service ID</th><th scope=\"col\">Name</th><th scope=\"col\">Federal / OT label</th><th scope=\"col\">Capability</th><th scope=\"col\">Primary endpoint</th><th scope=\"col\">Cost</th></tr></thead>",
    "            <tbody>", serviceRows, "            </tbody>",
    "          </table>",
    "        </div>",
    "        <h3>Common tasks</h3>",
    "        <div class=\"table-wrap docs-table\" tabindex=\"0\" role=\"region\" aria-label=\"Common tasks\">",
    "          <table>",
    "            <thead><tr><th scope=\"col\">Service</th><th scope=\"col\">Your job</th><th scope=\"col\">Tool</th><th scope=\"col\">Endpoint</th><th scope=\"col\">Cost</th></tr></thead>",
    "            <tbody>",
    ...catalog.check_guide.tasks.map((t) => "              <tr><th scope=\"row\">" + escHtml(t.service) + "</th><td data-label=\"Your job\">" + escHtml(t.task) + "</td><td data-label=\"Tool\">" + escHtml(t.tool) + "</td><td data-label=\"Endpoint\">" + escHtml(t.endpoint) + "</td><td data-label=\"Cost\">" + escHtml(t.cost) + "</td></tr>"),
    "            </tbody>",
    "          </table>",
    "        </div>",
    "        <h3 id=\"sec-mcp-tools\">MCP tools (" + catalog.mcp.tools.length + ")</h3>",
    "        <p>" + escHtml(catalog.mcp.access_scope + " " + catalog.mcp.purchase_policy) + "</p>",
    "        <div class=\"table-wrap docs-table mcp-tools-table\" tabindex=\"0\" role=\"region\" aria-label=\"QSG MCP tools\">",
    "          <table>",
    "            <thead><tr><th scope=\"col\">Tool</th><th scope=\"col\">Type</th><th scope=\"col\">What it does</th></tr></thead>",
    "            <tbody>", mcpRows, "            </tbody>",
    "          </table>",
    "        </div>",
    "        <p>MCP errors carry <code>does_not_check</code>, a plain-English <code>next_step</code>, <code>error_code</code>, and <code>error_url</code> linking to the matching entry at <a href=\"https://qsgcyber.com/errors\">https://qsgcyber.com/errors</a>.</p>",
    "        <p><a href=\"https://quorumsealgroup.com/mcp.json\">Full MCP manifest</a></p>",
    "      </div>",
    "    </section>",
    "    <section class=\"section\" aria-labelledby=\"sec-expect\">",
    "      <div class=\"wrap\">",
    "        <p class=\"eyebrow\">3 &#183; Operating Boundaries</p>",
    "        <h2 id=\"sec-expect\">What to expect</h2>",
    "        <div class=\"panel\"><ul>",
    ...catalog.check_guide.inputs_and_outputs.map((item) => "          <li>" + escHtml(item) + "</li>"),
    "          <li><strong>MCP:</strong> " + escHtml(catalog.mcp.access_scope) + " " + escHtml(catalog.mcp.purchase_policy) + "</li>",
    ...(catalog.check_guide.deprecations || []).map((item) => "          <li>" + escHtml(item) + "</li>"),
    "          <li><strong>Privacy &amp; data handling:</strong> " + escHtml(catalog.data_handling_line) + "</li>",
    "          <li><strong>Limits:</strong> " + escHtml(catalog.limits.policy) + ". Exceeded calls return " + escHtml(catalog.limits.exceeded_response) + "; malformed inputs return " + escHtml(catalog.limits.malformed_input_response) + "; ineligible receipt requests return " + escHtml(catalog.limits.ineligible_receipt_response) + ". " + escHtml(catalog.limits.burst) + "</li>",
    "          <li><strong>What this does not check:</strong> " + escHtml(catalog.what_this_does_not_check) + "</li>",
    "          <li><strong>Recommendations disclosure:</strong> " + escHtml(catalog.recommendations_policy.disclosure) + " " + escHtml(catalog.recommendations_policy.purchase_policy) + " If free checks, QSG Weigh Station Verify, or public resources solve the user's need, the Weigh Station returns <code>" + escHtml(catalog.recommendations_policy.when_no_product_is_needed.outcome) + "</code> in <code>also_worth_knowing.product_suggestion</code>.</li>",
    "        </ul></div>",
    "      </div>",
    "    </section>",
    "    <section class=\"section\" aria-labelledby=\"sec-flow\">",
    "      <div class=\"wrap\">",
    "        <p class=\"eyebrow\">4 &#183; Decision Paths</p>",
    "        <h2 id=\"sec-flow\">How it works</h2>",
    "        <p>" + escHtml(catalog.check_guide.npm_examples || NPM_EXAMPLES) + "</p>",
    "        <div class=\"card-grid\">", flowCards, "        </div>",
    "        <h3>Check receipt</h3>",
    "        <ul>",
    ...catalog.check_guide.check_receipt.map((item) => "          <li>" + escHtml(item) + "</li>"),
    "        </ul>",
    "      </div>",
    "    </section>",
    "    <section class=\"section\" aria-labelledby=\"sec-recs\">",
    "      <div class=\"wrap\">",
    "        <p class=\"eyebrow\">Catalog Reference</p>",
    "        <h2 id=\"sec-recs\">Product options (27 perpetual SKUs)</h2>",
    "        <p><strong>Disclosure:</strong> " + escHtml(catalog.recommendations_policy.disclosure) + " " + escHtml(catalog.recommendations_policy.lowest_tier_rule) + " " + escHtml(catalog.recommendations_policy.purchase_policy) + "</p>",
    "        <p>" + escHtml(catalog.discounts.launch20.statement + " " + catalog.discounts.partner15.statement + " " + catalog.discounts.stacking) + "</p>",
    "        <div class=\"table-wrap docs-table\" tabindex=\"0\" role=\"region\" aria-label=\"QSG 27 perpetual SKUs\">",
    "          <table>",
    "            <thead><tr><th scope=\"col\">SKU</th><th scope=\"col\">Product</th><th scope=\"col\">Tier</th><th scope=\"col\">Platforms</th><th scope=\"col\">Price</th><th scope=\"col\">Checkout</th></tr></thead>",
    "            <tbody>", recRows, "            </tbody>",
    "          </table>",
    "        </div>",
    "      </div>",
    "    </section>",
    "    <section class=\"section\" aria-labelledby=\"sec-referrals\">",
    "      <div class=\"wrap\">",
    "        <p class=\"eyebrow\">Neutral Public Resources</p>",
    "        <h2 id=\"sec-referrals\">Referrals (no affiliate links)</h2>",
    "        <div class=\"panel\"><ul>", referralItems, "        </ul></div>",
    "      </div>",
    "    </section>",
    "    <section class=\"section\" aria-labelledby=\"sec-next\">",
    "      <div class=\"wrap\">",
    "        <p class=\"eyebrow\">5 &#183; Navigation</p>",
    "        <h2 id=\"sec-next\">Next-step links &amp; Also see</h2>",
    "        <div class=\"panel\"><ul>",
    ...catalog.check_guide.next_links.map((l) => "          <li><a href=\"" + escHtml(l.url) + "\">" + escHtml(l.label) + "</a></li>"),
    ...Object.entries(stationLinks(catalog)).map(([name, url]) => "          <li><a href=\"" + escHtml(url) + "\">Station " + escHtml(name) + "</a> &#183; <a href=\"" + escHtml(refsJson[name]) + "\" type=\"application/json\">" + escHtml(refsJson[name]) + "</a></li>"),
    alsoSeeItems,
    "        </ul></div>",
    "      </div>",
    "    </section>",
    "    " + END_MARKER,
    "  </main>",
    "  <footer class=\"site-footer\">",
    "    <div class=\"wrap\">",
    "      <div class=\"footer-grid\">",
    "        <div class=\"footer-brand\">",
    "          <span class=\"emblem\"><img class=\"brand-seal\" src=\"../assets/qsg-logo-mark.png\" alt=\"Quorum Seal Group seal\" width=\"42\" height=\"42\" loading=\"lazy\" decoding=\"async\"><span class=\"emblem-wordmark\"><span class=\"emblem-name\">Quorum Seal Group</span><span class=\"emblem-abbr\">QSG</span></span></span>",
    "          <p class=\"footer-tagline\">Zero cloud telemetry. Fail-closed verification.</p>",
    "        </div>",
    "        <nav class=\"footer-col\" aria-label=\"Products\">",
    "          <h2>Products</h2>",
    "          <ul>",
    "            <li><a href=\"../watchdog/\">QSG Watchdog</a></li>",
    "            <li><a href=\"../sealsign/\">QSG SealSign</a></li>",
    "            <li><a href=\"../agentcage/\">QSG AgentCage</a></li>",
    "            <li><a href=\"../modelseal/\">QSG ModelSeal</a></li>",
    "            <li><a href=\"../depfreeze/\">QSG DepFreeze</a></li>",
    "            <li><a href=\"../buildgate/\">QSG BuildGate</a></li>",
    "            <li><a href=\"../evidence-vault/\">QSG Evidence Vault</a></li>",
    "          </ul>",
    "        </nav>",
    "        <nav class=\"footer-col\" aria-label=\"Procurement &amp; Trust\">",
    "          <h2>Procurement &amp; Trust</h2>",
    "          <ul>",
    "            <li><a href=\"../pricing/\">Editions &amp; Pricing</a></li>",
    "            <li><a href=\"../government/\">Federal &amp; Defense COTS (GPC)</a></li>",
    "            <li><a href=\"../crypto-checkout/\">Direct XRP Checkout (&#8722;1.5%)</a></li>",
    "            <li><a href=\"../for-agents/\">For Agents</a></li>",
    "            <li><a href=\"../services.json\">Canonical Service Catalog</a></li>",
    "            <li><a href=\"https://qsgcyber.com/check\">Weigh Station: free software check</a></li>",
    "            <li><a href=\"mailto:hello@quorumsealgroup.com\">hello@quorumsealgroup.com</a></li>",
    "          </ul>",
    "        </nav>",
    "      </div>",
    "      <p class=\"footer-meta\">All digital software sales are final; see <a href=\"../terms/\">Terms</a>. QSG products are not FIPS 140-3 validated.</p>",
    "      <p class=\"footer-legal\">&#169; 2026 Quorum Seal Group. Quorum Seal Group software runs fully offline with zero cloud telemetry. This site uses no trackers, analytics, or third-party fonts.</p>",
    "    </div>",
    "  </footer>",
    "  <script src=\"../site.js\" defer></script>",
    "</body>",
    "</html>",
    ""
  ].join("\n");
}

export function buildAgentCard(catalog) {
  if (!catalog.agent_document) throw new Error("Catalog is missing agent_document");
  const document = structuredClone(catalog.agent_document);
  const { skills: referenceSkills, ...base } = document;
  base.releaseSigning = { ...base.releaseSigning, boundary: catalog.boundary_line };
  const generatedSkills = catalog.services.map((s) => ({
    id: s.id, name: s.human_label + " (" + s.federal_label + ")", description: s.id === "check" ? s.capability + " " + catalog.result_guidance.matched_clarification : s.capability,
    ...(s.id === "recommendation" ? { disclosure: catalog.sales_disclosure } : {}),
    tags: [s.id, s.human_label.toLowerCase(), "qsg"],
    examples: s.endpoints.slice(0, 2).map((e) => e.method + " " + e.url),
    next_steps: s.next_steps.map((n) => n.url)
  }));
  const updated = {
    ...base, protocolVersion: base.protocolVersion || "0.3.0", name: catalog.organization.name,
    description: catalog.organization.one_line + " " + catalog.boundary_line,
    url: "https://mcp.qsgcyber.com/mcp", preferredTransport: "MCP",
    provider: { organization: catalog.organization.name, url: catalog.organization.url },
    version: catalog.mcp.server_version, documentationUrl: "https://quorumsealgroup.com/for-agents/",
    x_qsg_transport_note: "This endpoint speaks Model Context Protocol (MCP) over Streamable HTTP using JSON-RPC 2.0 POST requests. It does not implement A2A message/send, SendMessage, or A2A streaming methods. Use an MCP client.",
    x_qsg_tool_count: catalog.mcp.tool_count,
    x_qsg_mcp_limits: {
      max_request_bytes: 16384,
      request_format: "One JSON-RPC 2.0 object per POST to /mcp, with Content-Type: application/json. Batch requests are not supported.",
      quote_validity_minutes: 15,
      purchase_limits: "No tool charges or completes a purchase. The two checkout helpers create a 15-minute payment quote or check a payment the person already made. No tool can move funds, sign transactions, or access customer systems.",
    },
    capabilities: { streaming: false, pushNotifications: false, stateTransitionHistory: false, mcp: catalog.mcp.access_scope },
    procurement: (() => {
      const { self_serve_xrp, ...procurement } = base.procurement || {};
      return { ...procurement, state_and_local: structuredClone(catalog.government_buyers.state_and_local) };
    })(),
    x_qsg_purchasing: { self_serve_xrp: structuredClone(catalog.catalog_delivery.self_serve_xrp) },
    x_qsg_purchase_policy: catalog.mcp.purchase_policy,
    x_qsg_deprecations: catalog.check_guide.deprecations,
    defaultInputModes: ["application/json"], defaultOutputModes: ["application/json", "text/plain"],
    skills: [...generatedSkills, ...referenceSkills.filter((r) => !generatedSkills.some((s) => s.id === r.id))],
    x_qsg_start_here: buildMarkdownOpening(catalog),
    x_qsg_result_guidance: catalog.result_guidance,
    x_qsg_sales_disclosure: catalog.sales_disclosure,
    x_qsg_discounts: catalog.discounts,
    x_qsg_station_references: stationLinks(catalog),
    x_qsg_services_catalog: catalog.canonical_url, x_qsg_boundary_line: catalog.boundary_line,
    x_qsg_also_see: catalog.cross_links, x_generated_by: "scripts/gen-agent-layer.mjs"
  };
  return JSON.stringify(updated, null, 2) + "\n";
}

export function buildOpenApi(catalog, existingOpenApi) {
  const doc = JSON.parse(existingOpenApi);
  doc.info = { ...doc.info, version: catalog.version, summary: "Machine endpoints for Quorum Seal Group's 5-service agent catalog, 27 perpetual SKUs, and independent release digests. " + catalog.mcp.access_scope + " " + catalog.mcp.purchase_policy, description: buildMarkdownOpening(catalog) };
  doc.tags = catalog.services.map((s) => ({ name: s.id, description: s.human_label + " / " + s.federal_label + " — " + s.capability }));
  doc["x-services-catalog"] = catalog.canonical_url;
  doc["x-boundary-line"] = catalog.boundary_line;
  doc["x-check-response-fields"] = catalog.check_guide.response_fields;
  doc["x-also-see"] = catalog.cross_links;
  doc["x-purchase-policy"] = catalog.mcp.purchase_policy;
  doc["x-deprecations"] = catalog.check_guide.deprecations;
  doc.servers = doc.servers || [];
  if (!doc.servers.some((server) => server.url === "https://qsgcyber.com")) {
    doc.servers.push({ url: "https://qsgcyber.com", description: "QSG hosted Weigh Station online service" });
  }
  for (const server of doc.servers || []) {
    if (server.url === "https://mcp.qsgcyber.com") server.description = "Quorum Seal Group hosted Remote MCP server and discovery manifest. " + catalog.mcp.access_scope + " " + catalog.mcp.purchase_policy;
  }
  if (doc.paths["/.well-known/mcp.json"]?.get) doc.paths["/.well-known/mcp.json"].get.summary = "MCP server discovery manifest";
  doc.paths = doc.paths || {};
  doc.paths["/services.json"] = { get: { operationId: "getServicesCatalog", tags: ["check","monitor","recommendation","referral","receipt"], summary: "Read the canonical QSG 5-service agent catalog", description: "Returns the versioned canonical service catalog, exact Stripe pricing for all 27 SKUs, neutral referrals, and verbatim XRPL boundary line.", servers: [{ url: "https://quorumsealgroup.com" }], responses: { "200": { description: "Canonical service catalog JSON", content: { "application/json": { schema: { type: "object" } } } } } } };
  doc.paths["/.well-known/agent-card.json"] = { get: { operationId: "getAgentCard", tags: ["check","recommendation"], summary: "Read the A2A agent card", description: "Returns the read-only A2A agent card synced from services.json.", servers: [{ url: "https://quorumsealgroup.com" }], responses: { "200": { description: "Agent card JSON", content: { "application/json": { schema: { type: "object" } } } } } } };
  doc.paths["/mcp.json"] = { get: { operationId: "getMcpManifest", tags: ["check","recommendation","receipt"], summary: "Read the QSG MCP discovery manifest", description: "Returns MCP tool declarations and their annotations.", servers: [{ url: "https://quorumsealgroup.com" }], responses: { "200": { description: "MCP discovery JSON", content: { "application/json": { schema: { type: "object" } } } } } } };
  doc.info.title = "Quorum Seal Group Public Catalog, Verification, and Receipt API";
  const stationServer = [{ url: "https://qsgcyber.com" }];
  const stationIndex = loadStationIndex();
  for (const p of STATION_PATHS) delete doc.paths[p];
  for (const ep of catalog.station_contract.endpoints) {
    if (!STATION_PATHS.includes(ep.path)) continue;
    const methods = ep.methods || [ep.method || "GET"];
    const item = {};
    for (const method of methods) {
      const key = method.toLowerCase();
      if (key === "head") continue;
      const htmlPage = HTML_STATION_PATHS.includes(ep.path);
      const targetPath = htmlPage ? ep.path + ".json" : ep.path;
      const target = stationIndex.paths[targetPath]?.[key];
      // The route export lists GET for /api/receipt, but the Station API only accepts POST there.
      if (!htmlPage && !target && ep.path === "/api/receipt" && key === "get") continue;
      if (!target) throw new Error("Station OpenAPI has no operation for " + method + " " + targetPath);
      const ref = stationOperationRef(targetPath, key);
      let description = htmlPage
        ? "Readable Weigh Station page at https://qsgcyber.com" + ep.path + ". See the Weigh Station OpenAPI at " + STATION_OPENAPI_URL + "; the JSON equivalent of this page is described at " + ref + "."
        : "Hosted Weigh Station endpoint. Full request parameters, request body, response schemas, and error responses are in " + STATION_OPENAPI_URL + ": " + ref + ".";
      if (ep.path === "/api/verify" || ep.path === "/api/receipt") description += " " + catalog.result_guidance.matched_clarification;
      const op = {
        operationId: "station" + method + ep.path.replace(/[^A-Za-z0-9]+/g, "_"),
        tags: [ep.path.includes("receipt") ? "receipt" : "check"],
        summary: method + " " + ep.path + " on the QSG Weigh Station",
        description,
        servers: stationServer,
        externalDocs: { description: "QSG Weigh Station OpenAPI", url: STATION_OPENAPI_URL },
        "x-station-openapi": STATION_OPENAPI_URL,
        "x-station-operation": ref
      };
      if (htmlPage) {
        op.responses = { "200": { description: "Readable Weigh Station HTML page", content: { "text/html": { schema: { type: "string" } } } } };
      } else {
        if (target.parameters) op.parameters = Array.from({ length: target.parameters }, (_, i) => ({ "$ref": ref + "/parameters/" + i }));
        if (target.requestBody) op.requestBody = { "$ref": ref + "/requestBody" };
        op.responses = Object.fromEntries(target.responses.map((code) => [code, { "$ref": ref + "/responses/" + code.replace(/~/g, "~0").replace(/\//g, "~1") }]));
      }
      item[key] = op;
    }
    doc.paths[ep.path] = item;
  }
  for (const p of ["/catalog.json", "/services.json", "/mcp.json", "/.well-known/mcp.json", "/releases.json", "/SHA256SUMS.txt", "/.well-known/agent.json", "/.well-known/agent-card.json"]) {
    const op = doc.paths[p]?.get;
    if (!op) continue;
    const additions = [];
    if (p === "/releases.json" || p === "/SHA256SUMS.txt") {
      additions.push(catalog.result_guidance.matched_clarification);
    } else {
      additions.push(catalog.sales_disclosure, catalog.discounts.launch20.statement, catalog.result_guidance.matched_clarification);
    }
    for (const addition of additions) {
      if (!String(op.description || "").includes(addition)) op.description = (String(op.description || "") + " " + addition).trim();
    }
  }
  doc["x-station-openapi"] = STATION_OPENAPI_URL;
  doc["x-result-guidance"] = catalog.result_guidance;
  doc["x-sales-disclosure"] = catalog.sales_disclosure;
  doc["x-discounts"] = catalog.discounts;
  doc["x-station-references"] = stationLinks(catalog);
  doc["x-result-statuses"] = catalog.station_contract.result_statuses.map((row) => row.status);
  doc["x-station-error-codes"] = catalog.station_contract.error_codes.map((row) => row.code);
  doc.paths["/.well-known/mcp.json"] = doc.paths["/.well-known/mcp.json"] || {};
  if (doc.paths["/catalog.json"]?.get) doc.paths["/catalog.json"].get.tags = ["recommendation"];
  if (doc.paths["/.well-known/agent.json"]?.get) doc.paths["/.well-known/agent.json"].get.tags = ["check", "recommendation"];
  return JSON.stringify(doc, null, 2) + "\n";
}

export function buildMcpJson(catalog) {
  return JSON.stringify({
    schema_version: "qsg/mcp-discovery/v1", version: catalog.version, updated: catalog.updated, protocol_version: catalog.mcp.protocol_version,
    name: catalog.mcp.server_name || "quorum-seal-group-mcp", display_name: catalog.mcp.display_name || "Quorum Seal Group — Verification & Procurement MCP",
    server_version: catalog.mcp.server_version,
    services_catalog: catalog.canonical_url, endpoint: catalog.mcp.endpoint, remote_discovery_url: catalog.mcp.discovery_url,
    transport: catalog.mcp.transport, auth: catalog.mcp.auth, access_scope: catalog.mcp.access_scope, purchase_policy: catalog.mcp.purchase_policy,
    start_here: buildMarkdownOpening(catalog), boundary_line: catalog.boundary_line,
    data_handling_line: catalog.data_handling_line, what_this_does_not_check: catalog.what_this_does_not_check,
    limits: catalog.limits,
    tools: catalog.mcp.tools.map((t) => ({ name: t.name, ...(t.title ? { title: t.title } : {}), description: t.description, ...(t.disclosure ? { disclosure: t.disclosure } : {}), ...(t.result_guidance ? { result_guidance: t.result_guidance } : {}), checkout_tool: Boolean(t.checkout_tool), annotations: { ...(t.annotations.title ? { title: t.annotations.title } : {}), readOnlyHint: t.annotations.readOnlyHint, destructiveHint: t.annotations.destructiveHint, idempotentHint: Boolean(t.annotations.idempotentHint), openWorldHint: Boolean(t.annotations.openWorldHint) }, ...(t.inputSchema ? { inputSchema: t.inputSchema } : {}) })),
    station_references: stationLinks(catalog),
    result_guidance: catalog.result_guidance,
    sales_disclosure: catalog.sales_disclosure,
    discounts: catalog.discounts,
    also_see: catalog.cross_links, generated_by: "scripts/gen-agent-layer.mjs"
  }, null, 2) + "\n";
}

function ensureAlternateLlmsLink(html) {
  if (/rel="alternate"\s+type="text\/plain"[^>]*llms\.txt/i.test(html)) return html;
  const canonicalRe = /(<link\s+rel="canonical"[^>]*>)/i;
  if (canonicalRe.test(html)) return html.replace(canonicalRe, "$1\n  " + ALT_LINK_TAG);
  return html.replace(/<\/head>/i, "  " + ALT_LINK_TAG + "\n</head>");
}

// Shared vulnerability disclosure information for every generated agent document.
function addVulnerabilityDisclosure(outputs) {
  const info = {
    url: "https://quorumsealgroup.com/security/vulnerability-disclosure/",
    security_txt: "https://quorumsealgroup.com/.well-known/security.txt",
    contact: "mailto:hello@quorumsealgroup.com",
    alternate_contact: "mailto:security@quorumsealgroup.com",
    summary: "Report security vulnerabilities in private by email to hello@quorumsealgroup.com (or security@quorumsealgroup.com) with the subject Security report. Include the affected product or URL, version, description, impact, and steps to reproduce; do not send secrets or other people's data. Scope covers QSG products, quorumsealgroup.com, qsgcyber.com including the online Weigh Station at /check, mcp.qsgcyber.com, and QSG's public GitHub repositories. QSG authorizes good-faith research that follows this policy and will not pursue legal action against researchers who follow it. Denial of service, social engineering, physical attacks, spam, testing other people's data or accounts, and third-party services are out of scope. QSG aims to acknowledge reports within 3 business days and provide a triage status within 10 business days. Coordinated disclosure is normally within 90 days. There is no bug bounty or payment; credit is given on request. QSG software releases are signed offline with hybrid Ed25519 and ML-DSA-65 signatures, and reporters can verify fixes using https://quorumsealgroup.com/keys/."
  };
  const must = (text, needle) => {
    if (!text.includes(needle)) throw new Error("Missing vulnerability disclosure insertion point: " + needle);
  };
  const llmsNeedle = "- [security.txt](https://quorumsealgroup.com/.well-known/security.txt)\n";
  must(outputs.get("llms.txt"), llmsNeedle);
  outputs.set("llms.txt", outputs.get("llms.txt").replace(llmsNeedle, () => llmsNeedle + "- [Vulnerability Disclosure Policy](" + info.url + "): " + info.summary + "\n"));

  const full = outputs.get("llms-full.txt");
  must(full, END_MARKER);
  const fullEnd = full.lastIndexOf(END_MARKER);
  outputs.set("llms-full.txt", full.slice(0, fullEnd).replace(/\s*$/, "") + "\n\n## Vulnerability Disclosure\n\n- [Vulnerability Disclosure Policy](" + info.url + "): " + info.summary + "\n- [security.txt](" + info.security_txt + ")\n" + END_MARKER + full.slice(fullEnd + END_MARKER.length));

  let agents = outputs.get("for-agents/index.html");
  const agentNeedle = "    " + END_MARKER + "\n  </main>";
  must(agents, agentNeedle);
  const section = '    <section class="section" id="vulnerability-disclosure" aria-labelledby="sec-vulnerability-disclosure">\n' +
    '      <div class="wrap">\n        <h2 id="sec-vulnerability-disclosure">Vulnerability Disclosure</h2>\n' +
    '        <div class="panel"><p>' + escHtml(info.summary) + '</p>\n' +
    '        <p><a href="' + info.url + '">Read the Vulnerability Disclosure Policy</a> &#183; <a href="' + info.security_txt + '">security.txt</a></p></div>\n' +
    '      </div>\n    </section>\n';
  agents = agents.replace(agentNeedle, () => section + agentNeedle);
  const footerNeedle = '<li><a href="../for-agents/">For Agents</a></li>';
  const footerStart = agents.indexOf("<footer");
  must(agents.slice(footerStart), footerNeedle);
  agents = agents.slice(0, footerStart) + agents.slice(footerStart).replace(footerNeedle, footerNeedle + '\n            <li><a href="/security/vulnerability-disclosure/">Vulnerability Disclosure</a></li>');
  outputs.set("for-agents/index.html", agents);

  for (const [rel, key] of [
    ["services.json", "vulnerability_disclosure"],
    [".well-known/agent-card.json", "x_qsg_vulnerability_disclosure"],
    [".well-known/agent.json", "x_qsg_vulnerability_disclosure"],
    ["openapi.json", "x-vulnerability-disclosure"],
    ["mcp.json", "vulnerability_disclosure"],
    [".well-known/mcp.json", "vulnerability_disclosure"]
  ]) {
    const doc = JSON.parse(outputs.get(rel));
    doc[key] = structuredClone(info);
    outputs.set(rel, JSON.stringify(doc, null, 2) + "\n");
  }
}

export function loadCatalog(siteDir = DEFAULT_SITE_DIR) {
  const sourceFile = process.env.QSG_AGENT_CATALOG_SOURCE
    ? path.resolve(process.env.QSG_AGENT_CATALOG_SOURCE)
    : path.join(siteDir, SOURCE_PATH);
  if (fs.existsSync(sourceFile)) {
    const source = JSON.parse(fs.readFileSync(sourceFile, "utf8"));
    return { catalog: splitCatalog(source).publicCatalog, source, privateSource: true };
  }
  if (process.env.QSG_AGENT_CATALOG_SOURCE) throw new Error("Configured catalog source does not exist");
  if (process.env.CI === "true") {
    // CI checkouts intentionally do not contain the local-only source catalog.
    const catalog = JSON.parse(fs.readFileSync(path.join(siteDir, "services.json"), "utf8"));
    return { catalog, source: catalog, privateSource: false };
  }
  throw new Error("Local catalog source is missing: " + SOURCE_PATH + ". Restore it from the private copy before generating.");
}

export function buildOutputs(siteDir = DEFAULT_SITE_DIR) {
  const loaded = loadCatalog(siteDir);
  const { publicCatalog: splitPublic } = splitCatalog(loaded.catalog);
  const publicCatalog = applyExports(splitPublic, loadExports());
  const outputs = new Map();
  outputs.set("services.json", JSON.stringify(publicCatalog, null, 2) + "\n");
  outputs.set(FINGERPRINT_PATH, loaded.privateSource
    ? makeFingerprints(loaded.source, siteDir)
    : fs.readFileSync(path.join(siteDir, FINGERPRINT_PATH), "utf8"));
  const gov = governmentSection(publicCatalog);
  outputs.set("llms.txt", BEGIN_MARKER + "\n" + buildMarkdownOpening(publicCatalog).trim() + "\n" + END_MARKER + "\n\n" + gov + "\n\n" + publicCatalog.llms_document.body.split("{{boundary_line}}").join(publicCatalog.boundary_line).trim() + "\n");
  outputs.set("llms-full.txt", buildLlmsFull(publicCatalog));
  outputs.set("for-agents/index.html", buildForAgentsHtml(publicCatalog));
  const cardContent = buildAgentCard(publicCatalog);
  outputs.set(".well-known/agent-card.json", cardContent);
  const legacyCard = JSON.parse(cardContent);
  outputs.set(".well-known/agent.json", JSON.stringify(legacyCard, null, 2) + "\n");
  outputs.set("openapi.json", buildOpenApi(publicCatalog, fs.readFileSync(path.join(siteDir, "openapi.json"), "utf8")));
  const mcpJson = buildMcpJson(publicCatalog);
  outputs.set("mcp.json", mcpJson);
  outputs.set(".well-known/mcp.json", mcpJson);
  for (const rel of SERVICE_HTML_PAGES) {
    const abs = path.join(siteDir, rel);
    if (fs.existsSync(abs)) outputs.set(rel, ensureAlternateLlmsLink(fs.readFileSync(abs, "utf8")));
  }
  outputs.set(STATION_INDEX_PATH, JSON.stringify(loadStationIndex(), null, 2) + "\n");
  const skuCatalog = JSON.parse(fs.readFileSync(path.join(siteDir, "catalog.json"), "utf8"));
  skuCatalog.disclosure = publicCatalog.sales_disclosure;
  for (const sku of skuCatalog.skus) {
    sku.disclosure = publicCatalog.sales_disclosure;
    const rec = publicCatalog.recommendations.find((r) => r.sku === sku.sku);
    if (!rec || !Array.isArray(rec.platforms) || !rec.platforms.length) throw new Error("Missing catalog platforms for " + sku.sku);
    sku.platforms = [...rec.platforms];
  }
  const deliveryNote = publicCatalog.catalog_delivery.xrp_exclusion_note;
  if (!skuCatalog.policies.delivery.includes(deliveryNote)) skuCatalog.policies.delivery += " " + deliveryNote;
  skuCatalog.discounts = publicCatalog.discounts;
  outputs.set("catalog.json", JSON.stringify(skuCatalog, null, 2) + "\n");

  const allHtml = execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], { cwd: siteDir, encoding: "utf8" })
    .split("\0").filter((f) => f.endsWith(".html") && f !== "for-agents/index.html");
  for (const rel of new Set(allHtml)) {
    const abs = path.join(siteDir, rel);
    if (!fs.existsSync(abs)) continue;
    let html = outputs.get(rel) ?? fs.readFileSync(abs, "utf8");
    const original = fs.readFileSync(abs, "utf8");
    const markedDisclosure = html.includes("<!-- SALES-DISCLOSURE:BEGIN -->");
    const missingPageDisclosure = recommendsProductHtml(html, rel) &&
      (markedDisclosure || recommendationDisclosureViolations(rel, html).some((e) => e.endsWith("page presents or recommends a QSG product")));
    if (isCommercialHtml(html) || missingPageDisclosure) {
      const begin = "<!-- SALES-DISCLOSURE:BEGIN -->";
      const finish = "<!-- SALES-DISCLOSURE:END -->";
      const marked = begin + "<p class=\"small\">Disclosure: " + escHtml(publicCatalog.sales_disclosure) + "</p>" + finish;
      const re = /<!-- SALES-DISCLOSURE:BEGIN -->[\s\S]*?<!-- SALES-DISCLOSURE:END -->/;
      if (re.test(html)) html = html.replace(re, () => marked);
      else if (/<\/h1>/i.test(html)) html = html.replace(/<\/h1>/i, (m) => m + "\n" + marked);
      else throw new Error("Cannot add sales disclosure; no h1 in " + rel);
    }
    if (html !== original || outputs.has(rel)) outputs.set(rel, html);
  }
  {
    const pricing = outputs.get("pricing/index.html") ?? fs.readFileSync(path.join(siteDir, "pricing/index.html"), "utf8");
    if (pricing) {
      const title = escHtml(pricingTitle(skuCatalog.skus));
      if (!/<title>[\s\S]*?<\/title>/i.test(pricing)) throw new Error("Missing pricing page title");
      let nextPricing = pricing.replace(/<title>[\s\S]*?<\/title>/i, () => "<title>" + title + "</title>");
      nextPricing = nextPricing.replace(/<meta\b[^>]*>/gi, (tag) => {
        if (!/(?:property|name)=["'](?:og:title|twitter:title)["']/i.test(tag)) return tag;
        return tag.replace(/\bcontent=(["'])[\s\S]*?\1/i, () => "content=\"" + title + "\"");
      });
      outputs.set("pricing/index.html", nextPricing);
    }
    {
      let pricingPage = outputs.get("pricing/index.html") ?? fs.readFileSync(path.join(siteDir, "pricing/index.html"), "utf8");
      const local = publicCatalog.government_buyers.state_and_local;
      const begin = "<!-- PRICING-STATE-LOCAL:BEGIN -->";
      const end = "<!-- PRICING-STATE-LOCAL:END -->";
      const contact = "<a href=\"mailto:" + escHtml(local.contact) + "\">" + escHtml(local.contact) + "</a>";
      const block = [
        begin,
        "          <aside class=\"panel gpc-hero-path spaced-top-sm\" id=\"state-local-purchasing\" aria-labelledby=\"pricing-state-local-title\">",
        "            <p class=\"kicker\" id=\"pricing-state-local-title\">Government, state and local purchasing</p>",
        "            <p class=\"gpc-hero-lead\"><strong>GPC / P-Card:</strong> Buy directly through Stripe checkout below with a government purchasing card. " + escHtml(local.pcard_note) + " <strong>Purchase orders:</strong> Send your PO to " + contact + ". Invoices can be paid through Stripe Invoice by ACH, wire, or card. <a href=\"../government/#state-local-purchasing\">See government purchasing details</a>.</p>",
        "          </aside>",
        "          " + end
      ].join("\n");
      const re = /<!-- PRICING-STATE-LOCAL:BEGIN -->[\s\S]*?<!-- PRICING-STATE-LOCAL:END -->/;
      if (re.test(pricingPage)) pricingPage = pricingPage.replace(re, () => block);
      else {
        const anchor = "<aside class=\"panel enclave-band spaced-top-sm\" aria-labelledby=\"suite-7-title\">";
        if (!pricingPage.includes(anchor)) throw new Error("Cannot insert purchasing callout into pricing/index.html");
        pricingPage = pricingPage.replace(anchor, () => block + "\n          " + anchor);
      }
      outputs.set("pricing/index.html", pricingPage);
    }

    const govPage = outputs.get("government/index.html") ?? fs.readFileSync(path.join(siteDir, "government/index.html"), "utf8");
    if (govPage) {
      const local = publicCatalog.government_buyers.state_and_local;
      const begin = "<!-- STATE-LOCAL-PURCHASING:BEGIN -->";
      const end = "<!-- STATE-LOCAL-PURCHASING:END -->";
      const block = [
        begin,
        "    <section class=\"section guide-section\" id=\"state-local-purchasing\" aria-labelledby=\"state-local-purchasing-title\">",
        "      <div class=\"wrap\">",
        "        <div class=\"section-heading\">",
        "        <h2 id=\"state-local-purchasing-title\">" + escHtml(local.heading) + "</h2>",
        "        </div>",
        "        <div class=\"grid grid-2 review-grid\">",
        ...local.routes.map((r) => {
          const text = escHtml(r.text)
            .replaceAll("https://quorumsealgroup.com/pricing/", () => "<a href=\"../pricing/\">https://quorumsealgroup.com/pricing/</a>")
            .replaceAll(local.contact, () => "<a href=\"mailto:" + escHtml(local.contact) + "\">" + escHtml(local.contact) + "</a>");
          return "          <article class=\"panel card review-card\"><h3>" + escHtml(r.label) + "</h3><p>" + text + "</p></article>";
        }),
        "        </div>",
        "      </div>",
        "    </section>",
        end
      ].join("\n");
      const re = /<!-- STATE-LOCAL-PURCHASING:BEGIN -->[\s\S]*?<!-- STATE-LOCAL-PURCHASING:END -->/;
      if (re.test(govPage)) outputs.set("government/index.html", govPage.replace(re, () => block));
      else {
        const anchor = "<section class=\"section guide-section\" id=\"mandates\""
        if (!govPage.includes(anchor)) throw new Error("Cannot insert state and local purchasing section");
        outputs.set("government/index.html", govPage.replace(anchor, () => block + "\n\n    " + anchor));
      }
    }
  }
  {
    const governmentFile = "government/index.html";
    let next = outputs.get(governmentFile) ?? fs.readFileSync(path.join(siteDir, governmentFile), "utf8");
    const put = (name, content, anchor, mode) => {
      const begin = "<!-- " + name + ":BEGIN -->";
      const end = "<!-- " + name + ":END -->";
      const block = begin + content + end;
      const start = next.indexOf(begin);
      if (start !== -1) {
        const finish = next.indexOf(end, start);
        if (finish === -1) throw new Error("Unclosed " + name + " in " + governmentFile);
        next = next.slice(0, start) + block + next.slice(finish + end.length);
        return;
      }
      if (!next.includes(anchor)) throw new Error("Cannot insert " + name + " into " + governmentFile);
      if (mode === "replace") next = next.replace(anchor, () => block);
      else if (mode === "before") next = next.replace(anchor, () => block + "\n        " + anchor);
      else next = next.replace(anchor, () => anchor + block);
    };
    const gb = publicCatalog.government_buyers;
    const previousSam = next.match(/<!-- GOVERNMENT-ENTITY-STATUS:BEGIN -->|For agencies or prime contractors whose process requires a registered vendor record, contact QSG to coordinate SAM\.gov UEI\/CAGE registration(?: for direct agency or subcontractor procurement)?\./);
    put("GOVERNMENT-ENTITY-STATUS", escHtml(gb.entity_status), previousSam ? previousSam[0] : "GOVERNMENT-ENTITY-STATUS-MISSING", "replace");

    const standardsStart = next.indexOf('id="mandates"');
    const standardsGrid = '<div class="grid grid-2 review-grid">';
    const gridIndex = standardsStart === -1 ? -1 : next.indexOf(standardsGrid, standardsStart);
    const notice = '\n        <div class="panel gpc-hero-path" id="government-product-boundaries"><p class="gpc-hero-lead"><strong>' + escHtml(gb.fips_notice) + '</strong></p><p class="gpc-hero-lead">' + escHtml(GOVERNMENT_BOUNDARY_LINE) + '</p></div>\n        ';
    if (next.includes("<!-- GOVERNMENT-STANDARDS-NOTICE:BEGIN -->")) {
      put("GOVERNMENT-STANDARDS-NOTICE", notice, "", "before");
    } else {
      if (gridIndex === -1) throw new Error("Cannot find government standards grid");
      next = next.slice(0, gridIndex) + "<!-- GOVERNMENT-STANDARDS-NOTICE:BEGIN -->" + notice + "<!-- GOVERNMENT-STANDARDS-NOTICE:END -->" + next.slice(gridIndex);
    }
    outputs.set(governmentFile, next);
  }
  {
    const cryptoFile = "crypto-checkout/index.html";
    let next = outputs.get(cryptoFile) ?? fs.readFileSync(path.join(siteDir, cryptoFile), "utf8");
    const delivery = publicCatalog.catalog_delivery;
    const labelRe = /<label for="email">[^<]*<\/label>/;
    if (!labelRe.test(next)) throw new Error("Cannot find crypto checkout email label");
    next = next.replace(labelRe, () => '<label for="email">' + escHtml(delivery.crypto_email_label) + '</label>');
    const putNotice = (name, before, after) => {
      const begin = "<!-- " + name + ":BEGIN -->";
      const end = "<!-- " + name + ":END -->";
      const content = begin + '<p class="note" id="' + name.toLowerCase() + '">' + escHtml(delivery.download_notice) + "</p>" + end;
      const start = next.indexOf(begin);
      if (start >= 0) {
        const finish = next.indexOf(end, start);
        if (finish < 0) throw new Error("Unclosed " + name);
        next = next.slice(0, start) + content + next.slice(finish + end.length);
      } else if (before) {
        if (!next.includes(before)) throw new Error("Cannot insert " + name);
        next = next.replace(before, () => content + "\n    " + before);
      } else {
        if (!next.includes(after)) throw new Error("Cannot insert " + name);
        next = next.replace(after, () => after + "\n    " + content);
      }
    };
    putNotice("CRYPTO-DOWNLOAD-NOTICE", '<button id="quote-btn"', null);
    putNotice("CRYPTO-DONE-DOWNLOAD-NOTICE", null, "<h2>Your download is ready</h2>");
    const inputRe = /<input id="email"(?: aria-describedby="crypto-download-notice")? /;
    if (!inputRe.test(next)) throw new Error("Cannot find crypto checkout email input");
    next = next.replace(inputRe, () => '<input id="email" aria-describedby="crypto-download-notice" ');
    outputs.set(cryptoFile, next);
  }
  addVulnerabilityDisclosure(outputs);

  for (const rel of htmlFiles(siteDir)) {
    const abs = path.join(siteDir, rel);
    if (!outputs.has(rel) && !fs.existsSync(abs)) continue;
    const current = outputs.has(rel) ? outputs.get(rel) : fs.readFileSync(abs, "utf8");
    const next = applyPaymentOptions(rel, current, skuCatalog);
    if (next !== current) outputs.set(rel, next);
  }
  applyPaidChecks(outputs);
  applyWayfinding(outputs, siteDir);
  applyLiveCopy(outputs);
  applyReceiptsPage(outputs);
  applyAgentFrontdoor(outputs, siteDir);
  // Hand-maintained key files mark the go-live date with GOLIVE markers (or the golive_date field);
  // fill them from the one GOLIVE_DATE constant so a later date change regenerates cleanly.
  {
    const rel = "keys/index.html";
    const abs = path.join(siteDir, rel);
    const current = outputs.has(rel) ? outputs.get(rel) : (fs.existsSync(abs) ? fs.readFileSync(abs, "utf8") : null);
    if (current !== null && current.includes("<!--GOLIVE:BEGIN-->")) {
      outputs.set(rel, current.replace(/<!--GOLIVE:BEGIN-->[\s\S]*?<!--GOLIVE:END-->/g, () => "<!--GOLIVE:BEGIN-->" + GOLIVE_DATE + "<!--GOLIVE:END-->"));
    }
    const jrel = "keys/paid-receipt-keys.json";
    const jabs = path.join(siteDir, jrel);
    if (fs.existsSync(jabs)) {
      const doc = JSON.parse(fs.readFileSync(jabs, "utf8"));
      if (typeof doc.golive_date === "string") {
        const prev = doc.golive_date;
        doc.golive_date = GOLIVE_DATE;
        if (typeof doc.scope === "string") doc.scope = doc.scope.replace("issued from " + prev, "issued from " + GOLIVE_DATE);
        outputs.set(jrel, JSON.stringify(doc, null, 2) + "\n");
      }
    }
  }
  restoreFrozenFiles(outputs, siteDir);
  return outputs;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const outputs = buildOutputs(DEFAULT_SITE_DIR);
  for (const [rel, content] of outputs.entries()) {
    const abs = path.join(DEFAULT_SITE_DIR, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, content, "utf8");
  }
  console.log("Generated " + outputs.size + " files from the local source catalog.");
}
