#!/usr/bin/env node
import { contentViolations, LAUNCH20 } from "./agent-layer-content-checks.mjs";
import { PURCHASE_POLICY, MCP_SCOPE, prohibitedWording, invalidRetiredField, purchaseViolations, limitViolations, jsonLimitViolations, patchResultLines, findPatchDir } from "./agent-layer-policy.mjs";
import fs from "node:fs";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildOutputs, loadCatalog } from "./gen-agent-layer.mjs";
import { frozenFittingRoomFiles } from "./agent-layer-live-copy.mjs";
import crypto from "node:crypto";
import { SOURCE_PATH, FINGERPRINT_PATH, PRIVATE_STATUS, STAGING_STATUS, splitCatalog, findLeaks } from "./agent-layer-privacy.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SITE_DIR = path.resolve(__dirname, "..");
const errors = [];
const fail = (msg) => errors.push(msg);

const loaded = loadCatalog(SITE_DIR);
const catalog = splitCatalog(loaded.catalog).publicCatalog;
const skuCatalog = JSON.parse(fs.readFileSync(path.join(SITE_DIR, "catalog.json"), "utf8"));

const REQUIRED_IDS = ["check", "monitor", "recommendation", "referral", "receipt"];
const actualIds = (catalog.services || []).map((s) => s.id);
if (JSON.stringify(actualIds) !== JSON.stringify(REQUIRED_IDS)) fail("Service IDs mismatch: " + actualIds.join(","));
if (!/^\d+\.\d+\.\d+$/.test(catalog.version || "")) fail("Invalid semver version: " + catalog.version);
if (!/^\d{4}-\d{2}-\d{2}$/.test(catalog.updated || "")) fail("Invalid ISO updated date: " + catalog.updated);

if ((catalog.recommendations || []).length !== skuCatalog.skus.length) fail("SKU count mismatch");
const skuByCode = new Map(skuCatalog.skus.map((s) => [s.sku, s]));
const PHASE2 = new Set(["QSG AgentCage","QSG AgentCage Enclave","QSG ModelSeal","QSG ModelSeal Enclave","QSG DepFreeze","QSG DepFreeze Enclave","QSG BuildGate","QSG BuildGate Enclave","QSG Evidence Vault","QSG Evidence Vault Enclave","QSG ToolGuard","QSG ToolGuard Enclave"]);
for (const r of catalog.recommendations) {
  const src = skuByCode.get(r.sku);
  if (!src) { fail("Unknown SKU: " + r.sku); continue; }
  if (Number(r.price_usd) !== Number(src.price_usd)) fail("Price mismatch for " + r.sku);
  const srcLink = src.stripe_checkout_url || src.stripe_payment_link || src.checkout_url;
  if (r.stripe_payment_link !== srcLink) fail("Stripe link mismatch for " + r.sku);
  if (r.provider !== "QSG" || r.disclosure !== "QSG sells this product." || r.auto_purchase !== false) fail("Disclosure/policy mismatch on " + r.sku);
  if (PHASE2.has(r.product) && (r.platforms || []).join(",") !== "Windows,Linux") fail("Phase 2 platform must be Windows and Linux on " + r.sku);
}

// Files listed in the signed fitting-rooms manifest are frozen until the key ceremony.
const FROZEN = frozenFittingRoomFiles(SITE_DIR);
for (const [rel, sha] of FROZEN) {
  const abs = path.join(SITE_DIR, rel);
  if (!fs.existsSync(abs)) { fail("Missing frozen fitting-room file: " + rel); continue; }
  if (crypto.createHash("sha256").update(fs.readFileSync(abs)).digest("hex") !== sha) fail("Frozen fitting-room file differs from keys/fitting-rooms-v1.json: " + rel);
}
const expectedOutputs = buildOutputs(SITE_DIR);
for (const [rel, expected] of expectedOutputs.entries()) {
  const abs = path.join(SITE_DIR, rel);
  if (!fs.existsSync(abs)) { fail("Missing file: " + rel); continue; }
  if (FROZEN.has(rel)) continue; // Frozen signed fitting-room file: verified by manifest sha256 above.
  if (fs.readFileSync(abs, "utf8") !== expected) fail("Drift detected in " + rel);
}

const AGENT_OUTPUTS = ["services.json","llms.txt","llms-full.txt","for-agents/index.html",".well-known/agent-card.json",".well-known/agent.json","openapi.json","mcp.json"];
const BANNED = [
  { name: "daemon", re: /\bdaemons?\b/i },
  { name: "military-grade", re: /\bmilitary-grade\b/i },
  { name: "certified", re: /\bcertified\b/i },
  { name: "guarantee", re: /\bguarantees?\b/i },
  { name: "FIPS-validated", re: /\bFIPS(?:\s+140-3)?[-\s]+validated\b/i },
  { name: "aggregateRating", re: /\baggregateRating\b/ },
  { name: "blockchain security", re: /\bblockchain\s+security\b/i },
  { name: "external tracker/CDN", re: /(fonts\.googleapis\.com|googletagmanager|cloudflareinsights|cdn\.jsdelivr|unpkg\.com)/i }
];
// Private name/location terms are kept outside the public repo.
// Set QSG_PRIVATE_TERMS_FILE to a local file with lines like "label|regex".
{
  const termsFile = process.env.QSG_PRIVATE_TERMS_FILE;
  if (termsFile && fs.existsSync(termsFile)) {
    for (const line of fs.readFileSync(termsFile, "utf8").split(/\r?\n/)) {
      const i = line.indexOf("|");
      if (i > 0) BANNED.push({ name: line.slice(0, i), re: new RegExp(line.slice(i + 1), "i") });
    }
  } else {
    console.warn("Note: QSG_PRIVATE_TERMS_FILE not set; private-term scan skipped.");
  }
}
const BOUNDARY = catalog.boundary_line;
for (const rel of AGENT_OUTPUTS) {
  const content = expectedOutputs.get(rel) || "";
  const scanned = content.replace(/\bnot\s+FIPS(?:\s+140-3)?[-\s]+validated\b/gi, "")
    .replace(/\bnot a security guarantee\b/gi, "");
    for (const bp of BANNED) if (bp.re.test(scanned)) fail("Banned (" + bp.name + ") in " + rel);
  if (/An anchor proves|installed products never call/i.test(content) && !content.includes(BOUNDARY)) fail("Paraphrased boundary line in " + rel);
}

{
  const fingerprintFile = path.join(SITE_DIR, FINGERPRINT_PATH);
  if (!fs.existsSync(fingerprintFile)) throw new Error("Missing draft-text fingerprint file: " + FINGERPRINT_PATH);
  const fingerprintDocs = [JSON.parse(fs.readFileSync(fingerprintFile, "utf8"))];
  const generatedFingerprints = expectedOutputs.get(FINGERPRINT_PATH);
  if (generatedFingerprints && generatedFingerprints !== fs.readFileSync(fingerprintFile, "utf8")) {
    fingerprintDocs.push(JSON.parse(generatedFingerprints));
  }
  const checked = new Set([...expectedOutputs.keys(), "for-agents/for-agents.css", "scripts/gen-agent-layer.mjs", "scripts/check-agent-layer.mjs", "scripts/agent-layer-privacy.mjs", ".github/workflows/agent-layer-drift.yml", ".gitignore"]);

  let tracked = [];
  try {
    tracked = execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], { cwd: SITE_DIR, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).split("\0").filter(Boolean);
  } catch {
    fail("Unable to list repository files for publication leak check");
  }
  for (const rel of tracked) {
    if (rel === SOURCE_PATH || rel.startsWith("agent-layer/") || rel.endsWith(".src.json")) {
      fail("Local-only catalog source would be published: " + rel);
    }
  }
  const ignoreFile = path.join(SITE_DIR, ".gitignore");
  if (!fs.existsSync(ignoreFile) || !fs.readFileSync(ignoreFile, "utf8").split(/\r?\n/).includes("/agent-layer/")) {
    fail(".gitignore must exclude /agent-layer/");
  }

  // Scan every tracked or untracked publishable text file so a stray copy is also detected.
  for (const rel of new Set([...checked, ...tracked])) {
    const abs = path.join(SITE_DIR, rel);
    const contents = [];
    if (fs.existsSync(abs) && fs.statSync(abs).isFile()) {
      const buf = fs.readFileSync(abs);
      if (!buf.includes(0)) contents.push(buf.toString("utf8"));
    }
    if (expectedOutputs.has(rel)) contents.push(expectedOutputs.get(rel));
    const leaks = new Set();
    for (const content of contents) {
      if (checked.has(rel)) {
        for (const doc of fingerprintDocs) for (const leak of findLeaks(content, doc)) leaks.add(leak);
      } else {
        // Existing site pages may contain ordinary public wording; still reject markers and gated keys.
        if (content.includes(PRIVATE_STATUS) || content.includes(STAGING_STATUS)) leaks.add("non-public status marker");
        for (const leak of findLeaks(content, { lengths: {} })) leaks.add(leak);
      }
    }
    for (const leak of leaks) fail("Non-public content (" + leak + ") in " + rel);
  }
}

for (const rel of ["services.json",".well-known/agent-card.json",".well-known/agent.json","openapi.json","mcp.json"]) {
  const parsed = JSON.parse(expectedOutputs.get(rel));
  if (rel === "mcp.json") {
    for (const t of parsed.tools || []) {
      const checkout = ["qsg_create_xrp_quote", "qsg_verify_xrp_settlement"].includes(t.name);
      const expectedReadOnly = !checkout;
      if (t.annotations?.readOnlyHint !== expectedReadOnly || typeof t.annotations?.destructiveHint !== "boolean" || typeof t.annotations?.openWorldHint !== "boolean") fail("Invalid MCP annotations on " + t.name);
    }
    for (const name of ["qsg_create_xrp_quote", "qsg_verify_xrp_settlement"]) {
      if (!(parsed.tools || []).some((t) => t.name === name)) fail("Missing MCP checkout tool: " + name);
    }
  }
}

const html = expectedOutputs.get("for-agents/index.html");
if (/<style\b/i.test(html) || /\sstyle="/i.test(html)) fail("Inline style in for-agents/index.html");
if (/\son[a-z]+=/i.test(html)) fail("Inline event handler in for-agents/index.html");
const scripts = [...html.matchAll(/<script([^>]*)>([\s\S]*?)<\/script>/gi)];
let ldCount = 0;
for (const m of scripts) {
  const attrs = m[1] || "";
  const body = (m[2] || "").trim();
  if (/type="application\/ld\+json"/i.test(attrs)) {
    ldCount++;
    const ld = JSON.parse(body);
    const graph = ld["@graph"] || [ld];
    if (!graph.find((n) => n["@type"] === "Organization" && n["@id"] === "https://quorumsealgroup.com/#org")) fail("JSON-LD missing Organization @id");
    if (!graph.find((n) => n["@type"] === "WebApplication" && n.isAccessibleForFree === true)) fail("JSON-LD missing WebApplication isAccessibleForFree");
    if (!graph.find((n) => n["@type"] === "SoftwareApplication")) fail("JSON-LD missing SoftwareApplication");
    if (!graph.find((n) => n["@type"] === "BreadcrumbList")) fail("JSON-LD missing BreadcrumbList");
    const list = graph.find((n) => n["@type"] === "ItemList");
    if (!list || list.numberOfItems !== 27) fail("JSON-LD ItemList must have 27 Product+Offer items");
    if (/"(aggregateRating|review|certification|hasCredential)"/i.test(JSON.stringify(ld))) fail("Forbidden Schema.org property in JSON-LD");
  } else if (body.length > 0) {
    fail("Inline executable script in for-agents/index.html");
  }
}
if (ldCount === 0) fail("No JSON-LD in for-agents/index.html");


// Match whole words and snake_case identifiers; unrelated words such as website visitors are allowed.
const wordingPattern = Buffer.from("KD86ZG9jdG9ycz8oPzpbJ+KAmV1zfHNbJ+KAmV18WyfigJldKT8oPzpccytub3Rlcz8pP3xjbGluaWNzP3xjbGluaWNhbCg/Omx5KT98Y2xpbmljaWFucz98dmlzaXRzP3x2aXNpdGVkfHZpc2l0aW5nfGNoZWNrKD86dXBzP3xbXHNfLV0rdXBzPyl8Y2hlY2tpbmdbXHNfLV0rdXB8cHJlc2NyaXB0aW9ucz98cHJlc2NyaWIoPzplfGVzfGVkfGluZyl8cHJlc2NyaXB0aXZlfGRpYWdub3MoPzppc3xlc3xlfGVkfGluZyl8aGVhbHRoeXx1bmhlYWx0aHl8aGVhbHRoaWVyfGhlYWx0aGllc3R8cGF0aWVudHM/fG5vdGVzP1xzK2Zyb21ccysoPzp0aGVccyspP2RvY3RvcnM/KQ==", "base64").toString("utf8");
const wordingRe = new RegExp("(?<![A-Za-z0-9])" + wordingPattern + "(?![A-Za-z0-9])", "gi");
if (catalog.check_guide?.response_fields?.provenance_status !== "also_worth_knowing.provenance_status" ||
    !JSON.stringify(catalog.check_guide.inputs_and_outputs).includes("also_worth_knowing.provenance_status")) {
  fail("Catalog must document also_worth_knowing.provenance_status");
}
{
  const files = new Set([...expectedOutputs.keys(), ...execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], { cwd: SITE_DIR, encoding: "utf8" }).split("\0").filter(Boolean)]);
  for (const rel of files) {
    const abs = path.join(SITE_DIR, rel);
    const values = [];
    if (fs.existsSync(abs) && fs.statSync(abs).isFile()) {
      const buf = fs.readFileSync(abs);
      if (!buf.includes(0) && !rel.toLowerCase().endsWith(".pdf")) values.push(buf.toString("utf8"));
    }
    if (expectedOutputs.has(rel)) values.push(expectedOutputs.get(rel));
    const words = new Set();
    const retired = new Set();
    for (const value of values) {
      for (const w of prohibitedWording(value, wordingRe)) words.add(w);
      for (const r of invalidRetiredField(value, rel)) retired.add(r);
    }
    if (words.size) fail("Prohibited wording in " + rel + ": " + [...words].join(", "));
    if (retired.size) fail("Retired provenance field; use provenance_status in " + rel);
  }
  if (invalidRetiredField(JSON.stringify(catalog)).length) fail("Retired provenance field in catalog source; use provenance_status");
}

{
  const checkPolicy = (label, content) => {
    for (const v of purchaseViolations(content)) fail("Blanket purchase or MCP claim in " + label + ": " + v);
    for (const v of limitViolations(content)) fail("Published numeric usage limit in " + label + ": " + v);
  };
  for (const rel of AGENT_OUTPUTS) {
    const abs = path.join(SITE_DIR, rel);
    const values = new Set([expectedOutputs.get(rel) || ""]);
    if (fs.existsSync(abs)) values.add(fs.readFileSync(abs, "utf8"));
    for (const value of values) {
      checkPolicy(rel, value);
      if (!value.includes(PURCHASE_POLICY)) fail("Missing approved purchase policy in " + rel);
      if (!value.includes(MCP_SCOPE)) fail("Missing MCP access scope in " + rel);
    }
    if (rel.endsWith(".json")) {
      try {
        const doc = JSON.parse(fs.existsSync(abs) ? fs.readFileSync(abs, "utf8") : expectedOutputs.get(rel));
        for (const v of jsonLimitViolations(doc)) fail("Published numeric usage limit in " + rel + ": " + v);
      } catch (e) { fail("Invalid JSON in " + rel + ": " + e.message); }
    }
  }
  if (catalog.recommendations_policy.purchase_policy !== PURCHASE_POLICY ||
      catalog.mcp.purchase_policy !== PURCHASE_POLICY || catalog.mcp.access_scope !== MCP_SCOPE) {
    fail("Catalog must use the approved purchase policy and MCP access scope");
  }
  const deprecations = catalog.check_guide?.deprecations || [];
  if (!deprecations.some((d) => /deprecat/i.test(d) && /provenance_status/.test(d) && /provenance[_ -]?(he)alth/i.test(d))) {
    fail("Catalog must include the provenance field deprecation note");
  }

  const patchDir = findPatchDir(SITE_DIR);
  if (patchDir) {
    if (!fs.existsSync(patchDir) || !fs.statSync(patchDir).isDirectory()) {
      fail("Patch directory does not exist: " + patchDir);
    } else {
      for (const name of fs.readdirSync(patchDir).filter((n) => /\.(patch|diff)$/.test(n)).sort()) {
        const content = fs.readFileSync(path.join(patchDir, name), "utf8");
        for (const [rel, result] of patchResultLines(content)) {
          const label = "patch " + name + " (" + rel + ")";
          checkPolicy(label, result);
          const words = prohibitedWording(result, wordingRe);
          if (words.length) fail("Prohibited wording in " + label + ": " + words.join(", "));
          if (invalidRetiredField(result, rel).length) fail("Retired provenance field; use provenance_status in " + label);
        }
      }
    }
  }
}

{
  const pages = new Set([
    ...[...expectedOutputs.keys()].filter((f) => /\.html?$/i.test(f)),
    ...execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], { cwd: SITE_DIR, encoding: "utf8" })
      .split("\0").filter((f) => /\.html?$/i.test(f))
  ]);
  for (const rel of pages) {
    const abs = path.join(SITE_DIR, rel);
    const values = [];
    if (fs.existsSync(abs)) values.push(fs.readFileSync(abs, "utf8"));
    if (expectedOutputs.has(rel)) values.push(expectedOutputs.get(rel));
    for (const value of values) {
      const decoded = value
        .replace(/&#(?:x([0-9a-f]+)|([0-9]+));/gi, (_, hex, dec) => String.fromCodePoint(parseInt(hex || dec, hex ? 16 : 10)))
        .replace(/&apos;/g, "'");
      if (/\bXRPL\b/i.test(decoded) && !decoded.includes(BOUNDARY)) {
        fail("Missing verbatim XRPL boundary line in " + rel);
        break;
      }
    }
  }
}

{
  let exports;
  try {
    const loadedExports = await import("./agent-layer-exports.mjs");
    exports = loadedExports.loadExports();
  } catch (err) {
    fail(err.message);
  }
  const { qualifyMicroPurchase } = await import("./agent-layer-exports.mjs");
  if (exports) {
    const exportNames = exports.mcp.tools.map((t) => t.name);
    for (const rel of ["mcp.json", ".well-known/mcp.json", "services.json"]) {
      const abs = path.join(SITE_DIR, rel);
      if (!fs.existsSync(abs)) { fail("Missing file: " + rel); continue; }
      let parsed = {};
      try { parsed = JSON.parse(fs.readFileSync(abs, "utf8")); }
      catch { fail(rel + " is not valid JSON"); continue; }
      const tools = rel === "services.json" ? parsed.mcp?.tools : parsed.tools;
      const names = (tools || []).map((t) => t.name);
      if (JSON.stringify(names) !== JSON.stringify(exportNames)) fail("MCP tool list does not match mcp-tools.json in " + rel);
      for (const tool of tools || []) {
        const src = exports.mcp.tools.find((t) => t.name === tool.name);
        if (!src) continue;
        if (tool.description !== qualifyMicroPurchase(src.description)) fail("MCP tool description does not match mcp-tools.json for " + tool.name + " in " + rel);
        for (const key of ["readOnlyHint", "destructiveHint", "openWorldHint"]) {
          if (tool.annotations?.[key] !== src.annotations?.[key]) fail("MCP annotation " + key + " does not match mcp-tools.json for " + tool.name + " in " + rel);
        }
      }
      if (rel !== "services.json" && parsed.server_version !== exports.mcp.server.version) fail("MCP server version does not match mcp-tools.json in " + rel);
    }
    let services = {};
    try { services = JSON.parse(fs.readFileSync(path.join(SITE_DIR, "services.json"), "utf8")); }
    catch { fail("services.json is not valid JSON"); }
    const contract = services.station_contract || {};
    const { normalizeNpmExamples } = await import("./agent-layer-exports.mjs");
    if (JSON.stringify(contract.result_statuses) !== JSON.stringify(normalizeNpmExamples(exports.station.doc.result_statuses))) fail("Result statuses do not match station-contract.json in services.json");
    for (const key of ["verification_results", "result_statuses_deprecation", "sales_disclosure"]) {
      if (JSON.stringify(contract[key]) !== JSON.stringify(normalizeNpmExamples(exports.station.doc[key]))) fail("Station contract " + key + " does not match station-contract.json in services.json");
    }
    if (JSON.stringify(contract.error_codes) !== JSON.stringify(normalizeNpmExamples(exports.station.doc.error_codes))) fail("Error codes do not match station-contract.json in services.json");
    if (JSON.stringify(contract.endpoints) !== JSON.stringify(normalizeNpmExamples(exports.station.doc.endpoints))) fail("Station endpoints do not match station-contract.json in services.json");
  }

  const legacy = /\b(matched_signature_verified|matched_with_advisory|partial_or_source_unavailable)\b/;
  const statusOutputs = ["services.json","llms.txt","llms-full.txt","for-agents/index.html",".well-known/agent-card.json",".well-known/agent.json","openapi.json","mcp.json",".well-known/mcp.json"];
  for (const rel of statusOutputs) {
    const abs = path.join(SITE_DIR, rel);
    if (!fs.existsSync(abs)) continue;
    const text = fs.readFileSync(abs, "utf8");
    if (legacy.test(text)) fail("Legacy result status in " + rel);
  }
  let servicesDoc = {};
  try { servicesDoc = JSON.parse(fs.readFileSync(path.join(SITE_DIR, "services.json"), "utf8")); }
  catch { fail("services.json is not valid JSON"); }
  const check = (servicesDoc.services || []).find((s) => s.id === "check");
  const allowed = new Set(["matched","partial","no_match","source_unavailable","review_required","placeholder_hash"]);
  for (const key of Object.keys(check?.how_it_works || {})) {
    if (!allowed.has(key)) fail("Unexpected check status word: " + key);
  }
  for (const status of allowed) {
    if (!check?.how_it_works?.[status]) fail("Missing check status: " + status);
  }

  const requiredGov = [
    "not FIPS 140-3 validated",
    "listed in",
    "commercial off-the-shelf (COTS)",
    "Installed products never call any network. Optional public timestamps contain no customer data.",
    "self-serve checkout, or contact federal@quorumsealgroup.com for a PO"
  ];
  for (const rel of ["llms.txt", "llms-full.txt"]) {
    const text = fs.readFileSync(path.join(SITE_DIR, rel), "utf8");
    if (!text.includes("## For government buyers")) fail("Missing government buyers section in " + rel);
    for (const phrase of requiredGov) if (!text.includes(phrase)) fail("Government section missing required phrase in " + rel + ": " + phrase);
    const starts = text.match(/^# .*Start here/gmi) || [];
    if (starts.length !== 1) fail("Expected one start-here block in " + rel + ", found " + starts.length);
  }

  const publicTextFiles = execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], { cwd: SITE_DIR, encoding: "utf8" })
    .split("\0").filter((f) => /\.(html?|txt|json|xml|md)$/i.test(f));
  for (const rel of publicTextFiles) {
    const abs = path.join(SITE_DIR, rel);
    if (!fs.existsSync(abs)) continue;
    const text = fs.readFileSync(abs, "utf8");
    if (/\bapproved by\b/i.test(text)) fail("Blocked phrase approved by in " + rel);
    if (/\b(veterans?|vosb|sdvosb)\b/i.test(text)) fail("Blocked veteran term in " + rel);
  }

  const sku = servicesDoc.sku_summary || {};
  if (sku.sku_count !== 27 || (servicesDoc.recommendations || []).length !== 27) fail("SKU count must be 27");
  const eligible = (servicesDoc.recommendations || []).filter((r) => r.xrp_checkout_eligible);
  const excluded = (servicesDoc.recommendations || []).filter((r) => !r.xrp_checkout_eligible);
  if (eligible.length !== 27 || sku.xrp_eligible_count !== 27) fail("XRP-eligible SKU count must be 27");
  if (excluded.length !== 0) fail("No SKU may be excluded from XRP checkout");

  const phase2 = /AgentCage|ModelSeal|DepFreeze|BuildGate|Evidence Vault|ToolGuard/;
  for (const rec of servicesDoc.recommendations || []) {
    const platforms = (rec.platforms || []).join(", ");
    if (/Watchdog|SealSign|Complete Bundle|Complete Suite/.test(rec.product) && !/Windows/.test(platforms)) fail("Watchdog and SealSign must list Windows and Linux on " + rec.sku);
    if (phase2.test(rec.product) && !/Complete/.test(rec.product) && (platforms !== "Windows, Linux" || /macOS/i.test(platforms))) fail("Phase 2 platform must be Windows and Linux on " + rec.sku);
    if (String(rec.sku).startsWith("QSG-TG") && rec.addresses !== "Controls for approved MCP tools. It does not inspect npm install scripts.") {
      fail("ToolGuard description must match the approved sentence on " + rec.sku);
    }
  }
  for (const rel of ["llms.txt", "llms-full.txt", "services.json"]) {
    const text = fs.readFileSync(path.join(SITE_DIR, rel), "utf8");
    if (!text.includes("Controls for approved MCP tools. It does not inspect npm install scripts.")) fail("Missing exact ToolGuard description in " + rel);
    if (text.split(/\r?\n/).some((line) => /macOS/i.test(line) && /SealSign|Watchdog/.test(line) && !/verification commands|sha256sum|shasum|Get-FileHash/i.test(line) && !/macOS is not (?:listed as )?supported/i.test(line))) fail("macOS product platform claim in " + rel);
  }
  const discounts = servicesDoc.discounts || {};
  if (discounts.launch20?.statement !== LAUNCH20) fail("LAUNCH20 terms do not match the catalog");
  if (!String(discounts.partner15?.statement || "").includes("PARTNER15")) fail("PARTNER15 terms missing from catalog");
  for (const rel of ["llms.txt", "llms-full.txt"]) {
    const text = fs.readFileSync(path.join(SITE_DIR, rel), "utf8");
    if (!text.includes(LAUNCH20)) fail("Missing LAUNCH20 terms in " + rel);
    if (!text.includes("PARTNER15 takes 15% off")) fail("Missing PARTNER15 terms in " + rel);
    for (const url of ["https://qsgcyber.com/examples", "https://qsgcyber.com/errors", "https://qsgcyber.com/changelog"]) {
      if (!text.includes(url)) fail("Missing Station link " + url + " in " + rel);
    }
  }
  for (const rel of ["services.json", "for-agents/index.html"]) {
    const text = fs.readFileSync(path.join(SITE_DIR, rel), "utf8");
    for (const url of ["https://qsgcyber.com/examples", "https://qsgcyber.com/errors", "https://qsgcyber.com/changelog"]) {
      if (!text.includes(url)) fail("Missing Station link " + url + " in " + rel);
    }
  }
}
try {
  for (const e of contentViolations(SITE_DIR, catalog)) fail(e);
} catch (e) {
  fail("Content checks failed: " + e.message);
}

{
  const { htmlLimitViolations } = await import("./agent-layer-policy.mjs");
  const publicFiles = new Set([...expectedOutputs.keys(), ...execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], { cwd: SITE_DIR, encoding: "utf8" }).split("\0").filter(Boolean)]);
  for (const rel of publicFiles) {
    const abs = path.join(SITE_DIR, rel);
    const values = new Set();
    if (fs.existsSync(abs) && fs.statSync(abs).isFile()) {
      const buf = fs.readFileSync(abs);
      if (!buf.includes(0)) {
        // Binary PDFs and ZIP archives are exempt.
        if (/\.(html?|js|mjs|txt|json|xml|md|csv)$/i.test(rel)) values.add(buf.toString("utf8"));
      }
    }
    if (expectedOutputs.has(rel)) values.add(expectedOutputs.get(rel));
    for (const value of values) {
      if (/\.html?$/i.test(rel)) {
        for (const v of htmlLimitViolations(value)) fail("Published numeric usage limit in " + rel + ": " + v);
      }
      if (!rel.startsWith("scripts/") && !rel.startsWith(".github/")) {
        const decoded = value.replace(/<[^>]*>/g, "").replace(/&#46;|&#x2e;/gi, ".");
        if ([...decoded.matchAll(/QSG sells this product/gi)].some((m) => m[0] !== "QSG sells this product" || decoded[m.index + m[0].length] !== ".")) {
          fail('Sales disclosure must read exactly "QSG sells this product." in ' + rel);
        }
        if (/QSG sells this product\.\./.test(decoded)) fail('Sales disclosure must read exactly "QSG sells this product." in ' + rel);
      }
    }
  }
  const sourceText = JSON.stringify(catalog);
  if (/QSG sells this product(?!\.)/i.test(sourceText) || /QSG sells this product\.\./.test(sourceText)) {
    fail('Sales disclosure must read exactly "QSG sells this product." in catalog source');
  }
  const pricing = fs.readFileSync(path.join(SITE_DIR, "pricing/index.html"), "utf8");
  if (!pricing.includes("All eight QSG products (Watchdog, SealSign, ToolGuard, AgentCage, ModelSeal, DepFreeze, BuildGate, and Evidence Vault) run on Windows and Linux")) {
    fail("pricing/index.html must list all eight QSG products as running on Windows and Linux");
  }
}

{
  const { siteContactViolations } = await import("./agent-layer-contact.mjs");
  for (const e of siteContactViolations(SITE_DIR, expectedOutputs)) fail(e);
}

{
  const { polishViolations } = await import("./agent-layer-polish.mjs");
  for (const e of polishViolations(SITE_DIR, catalog)) fail(e);
}

if (errors.length > 0) {
  console.error("AGENT LAYER CHECK FAILED (" + errors.length + "):");
  for (const e of errors) console.error(" - " + e);
  process.exit(1);
}
console.log("AGENT LAYER CHECK PASSED: " + expectedOutputs.size + " files verified, 27 SKUs matched, JSON-LD valid, 0 drift, 0 policy violations.");
