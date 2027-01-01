import { recommendationDisclosureViolations, toolGuardViolations } from "./agent-layer-recommendations.mjs";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import { checkStationReferences } from "./agent-layer-station-openapi.mjs";
import { exportDir } from "./agent-layer-exports.mjs";

export const MATCHED_CLARIFICATION = "matched means the bytes match the published release; it does not mean the software is safe. Read also_worth_knowing.next_step in every successful check result and act on it before installing or running the software. For errors, read next_step in the error response and act on it.";
export const SALES_DISCLOSURE = "QSG sells this product.";
export const LAUNCH20 = "LAUNCH20 takes 20% off; ends Jan 4, 2027 at 11:59 PM CT.";
export const COMMERCIAL_TOOLS = [
  "qsg_list_catalog", "qsg_get_sku", "qsg_recommend_architecture",
  "qsg_evaluate_compliance_fit", "qsg_check_federal_eligibility",
  "qsg_create_xrp_quote", "qsg_verify_xrp_settlement"
];
const PRODUCT_PAGES = ["index.html", "pricing/index.html", "government/index.html", "watchdog/index.html", "sealsign/index.html", "agentcage/index.html", "modelseal/index.html", "depfreeze/index.html", "buildgate/index.html", "evidence-vault/index.html", "toolguard/index.html"];
const COMMERCIAL_SECTIONS = new Set([
  "Products", "Phase 2: AI Defense & Supply-Chain Suite (Available Now)", "Compare & Security Review",
  "Enterprise & Air-Gap Custody Engagements", "Federal & Defense COTS Procurement", "Partner Program",
  "Product Stack & Perpetual Pricing", "Machine-Readable Catalog", "For government buyers",
  "Product Recommendations (27 Perpetual SKUs)", "Service " + String.fromCharCode(96) + "recommendation" + String.fromCharCode(96) + " — recommendation (Product options)"
]);

export function isCommercialHtml(html) {
  if (/buy\.stripe\.com|crypto-checkout\/\?(?:amp;)?sku=/.test(html)) return true;
  for (const m of html.matchAll(/<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    let data;
    try { data = JSON.parse(m[1]); } catch { continue; }
    let found = false;
    const walk = (v) => {
      if (!v || typeof v !== "object") return;
      if ((v["@type"] === "Offer" || v["@type"] === "Product") && (v.sku || Number(v.price || 0) > 0 || v["@type"] === "Product")) found = true;
      Object.values(v).forEach(walk);
    };
    walk(data);
    if (found) return true;
  }
  return false;
}

function isStatusList(text) {
  const count = ["no_match", "source_unavailable", "review_required", "placeholder_hash"]
    .filter((s) => new RegExp("\\b" + s + "\\b").test(text)).length;
  return count >= 3 || (count >= 2 && /\bmatched\b/.test(text));
}
const clarified = (text) => String(text || "").includes(MATCHED_CLARIFICATION);

function directContext(v) {
  if (typeof v === "string") return v;
  if (!v || typeof v !== "object") return "";
  let out = (Array.isArray(v) ? v : Object.entries(v).filter(([k]) => k !== "llms_document").map(([, x]) => x))
    .filter((x) => typeof x === "string").join("\n");
  for (const key of ["result_guidance", "x-result-guidance", "x_qsg_result_guidance"]) {
    if (v[key]?.matched_clarification) out += "\n" + v[key].matched_clarification;
  }
  return out;
}

function markdownStatuses(text, report) {
  const sections = text.split(/(?=^#{1,6} .*$)/m);
  for (const section of sections) {
    const lines = section.split(/\r?\n/);
    let single = false;
    for (const line of lines) {
      if (isStatusList(line)) {
        single = true;
        if (!clarified(line)) report("text");
      }
    }
    if (!single && isStatusList(section) && !clarified(section)) report("section");
    if (single) {
      // A section can also contain a separate multiline list.
      const listed = lines.filter((l) => !isStatusList(l) && /(?:^|\W)(no_match|source_unavailable|review_required|placeholder_hash)(?:\W|$)/.test(l)).join("\n");
      if (isStatusList(listed) && !clarified(section)) report("section");
    }
  }
}

function jsonStatuses(doc, report) {
  const walk = (v, p, parent) => {
    if (typeof v === "string") {
      if (isStatusList(v)) markdownStatuses(v, (where) => report(p + " (" + where + ")"));
      return;
    }
    if (!v || typeof v !== "object") return;
    if (Array.isArray(v)) {
      const names = v.map((x) => typeof x === "string" ? x : x && typeof x === "object" && typeof x.status === "string" ? x.status : x && typeof x === "object" && typeof x.code === "string" ? x.code : "");
      // Individual long strings are checked on their own.
      const listed = v.map((x, i) => typeof x === "string" && isStatusList(x) ? "" : names[i]).join(" ");
      if (isStatusList(listed) && !((p === "/station_contract/result_statuses" || p === "/station_contract/verification_results") && clarified(doc.result_guidance?.matched_clarification)) && !clarified(directContext(parent)) && !v.some((x) => x && typeof x === "object" && clarified(directContext(x)))) report(p);
      v.forEach((x, i) => walk(x, p + "/" + i, v));
    } else {
      if (isStatusList(Object.keys(v).join(" ")) && !clarified(directContext(v))) report(p);
      for (const [k, x] of Object.entries(v)) walk(x, p + "/" + k, v);
    }
  };
  walk(doc, "", null);
}

export function statusViolations(rel, text) {
  const errors = [];
  const report = (where) => {
    const msg = "Missing matched clarification beside result statuses in " + rel + ": " + where;
    if (!errors.includes(msg)) errors.push(msg);
  };
  if (rel.endsWith(".json")) {
    let doc;
    try { doc = JSON.parse(text); } catch { return ["Invalid JSON in " + rel]; }
    jsonStatuses(doc, report);
  } else if (/\.html?$/i.test(rel)) {
    let i = 0;
    for (const m of text.matchAll(/<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
      try { jsonStatuses(JSON.parse(m[1]), (w) => report("JSON-LD " + i + w)); }
      catch { errors.push("Invalid JSON-LD in " + rel); }
      i++;
    }
    const body = text.replace(/<script\b[\s\S]*?<\/script>/gi, "");
    for (const [n, block] of body.split(/<\/?(?:section|article)\b[^>]*>/i).entries()) {
      const visible = block.replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&");
      if (isStatusList(visible) && !clarified(visible)) report("HTML block " + n);
    }
  } else markdownStatuses(text, report);
  return errors;
}

export function contentViolations(siteDir, catalog) {
  const errors = [];
  const fail = (s) => errors.push(s);
  const read = (rel) => fs.existsSync(path.join(siteDir, rel)) ? fs.readFileSync(path.join(siteDir, rel), "utf8") : "";
  const json = (rel) => {
    try { return JSON.parse(read(rel)); }
    catch { fail("Invalid or missing JSON in " + rel); return {}; }
  };
  const layers = ["services.json", "llms.txt", "llms-full.txt", "for-agents/index.html", ".well-known/agent-card.json", ".well-known/agent.json", "openapi.json", "mcp.json", ".well-known/mcp.json"];

  if (catalog.result_guidance?.matched_clarification !== MATCHED_CLARIFICATION) fail("Missing matched clarification beside result statuses in catalog source");
  if (catalog.sales_disclosure !== SALES_DISCLOSURE) fail("Missing sales disclosure in catalog source");
  for (const e of statusViolations("catalog-source.json", JSON.stringify(catalog))) fail(e.replaceAll("catalog-source.json", "catalog source"));

  const files = new Set([...layers, "catalog.json", ...execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], { cwd: siteDir, encoding: "utf8" })
    .split("\0").filter((f) => /\.(html?|txt|json)$/i.test(f) && !f.startsWith("scripts/") && !f.startsWith("agent-layer/"))]);
  for (const rel of files) {
    const abs = path.join(siteDir, rel);
    if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) continue;
    const text = read(rel);
    for (const e of statusViolations(rel, text)) fail(e);

    if (text.includes("LAUNCH20")) {
      const plain = text.replace(/<[^>]+>/g, "");
      const outdated = [...plain.matchAll(/LAUNCH20/g)].some((m) => /through\s+(?:Jan(?:uary)?)(?:\s|&nbsp;)*4/i.test(plain.slice(m.index, m.index + 150).split(/\n|\\n|PARTNER15/)[0]));
      if (outdated) fail("Outdated LAUNCH20 cutoff in " + rel);
      const onlyPlaceholder = rel === "crypto-checkout/index.html";
      if (!onlyPlaceholder && !text.includes("Jan 4, 2027 at 11:59 PM CT")) fail("Missing LAUNCH20 cutoff in " + rel);
    }
    if (/\.html?$/i.test(rel) && (PRODUCT_PAGES.includes(rel) || isCommercialHtml(text))) {
      const visible = text.replace(/<script\b[\s\S]*?<\/script>/gi, "").replace(/<!--[\s\S]*?-->/g, "");
      if (!visible.includes(SALES_DISCLOSURE)) fail("Missing sales disclosure in " + rel);
    }
  }

  const launch = catalog.discounts?.launch20 || {};
  if (launch.code !== "LAUNCH20" || launch.discount_percent !== 20 || launch.statement !== LAUNCH20 ||
      launch.ends !== "Jan 4, 2027 at 11:59 PM CT" || launch.ends_at !== "2027-01-04T23:59:00-06:00" ||
      launch.time_zone !== "America/Chicago") fail("LAUNCH20 cutoff does not match the confirmed terms in catalog source");

  for (const rel of [...layers, "catalog.json"]) {
    const text = read(rel);
    if (!text.includes(LAUNCH20)) fail("Missing LAUNCH20 cutoff in " + rel);
    if (rel !== "catalog.json" && !clarified(text)) fail("Missing matched clarification in " + rel);
    if (!text.includes(SALES_DISCLOSURE)) fail("Missing sales disclosure in " + rel);
  }

  const need = (rel, condition, what) => {
    if (!condition) fail("Missing sales disclosure in " + rel + ": " + what);
  };
  const has = (v) => JSON.stringify(v ?? null).includes(SALES_DISCLOSURE);
  const checkCatalog = (rel, doc) => {
    const rec = (doc.services || []).find((s) => s.id === "recommendation");
    need(rel, rec?.capability?.includes(SALES_DISCLOSURE), "recommendation service");
    for (const r of doc.recommendations || []) need(rel, r.disclosure === SALES_DISCLOSURE, r.sku);
    need(rel, has(doc.government_buyers), "government buyers");
  };
  checkCatalog("catalog source", catalog);
  const services = json("services.json");
  checkCatalog("services.json", services);
  need("services.json", services.sales_disclosure === SALES_DISCLOSURE, "sales_disclosure");

  const products = json("catalog.json");
  need("catalog.json", products.disclosure === SALES_DISCLOSURE, "catalog");
  for (const sku of products.skus || []) need("catalog.json", sku.disclosure === SALES_DISCLOSURE, sku.sku);

  for (const rel of ["mcp.json", ".well-known/mcp.json", "services.json"]) {
    const doc = rel === "services.json" ? services : json(rel);
    const tools = rel === "services.json" ? doc.mcp?.tools : doc.tools;
    for (const t of tools || []) {
      if (COMMERCIAL_TOOLS.includes(t.name) || t.checkout_tool) need(rel, t.disclosure === SALES_DISCLOSURE, t.name);
    }
  }
  for (const rel of [".well-known/agent-card.json", ".well-known/agent.json"]) {
    const doc = json(rel);
    for (const id of ["recommendation", "catalog-discovery"]) {
      const skill = (doc.skills || []).find((s) => s.id === id);
      need(rel, skill?.description?.includes(SALES_DISCLOSURE), id + " skill");
    }
  }

  for (const rel of ["llms.txt", "llms-full.txt"]) {
    const text = read(rel);
    const sections = text.split(/(?=^#{1,3} .*$)/m);
    for (const section of sections) {
      const heading = section.match(/^#{1,3} (.*)$/m)?.[1]?.trim() || "";
      if (/Neutral Public Referrals|Referrals \(no affiliate/i.test(heading)) continue;
      if (COMMERCIAL_SECTIONS.has(heading) || /buy\.stripe\.com|Machine-readable marketplace catalog:/.test(section)) {
        need(rel, section.includes(SALES_DISCLOSURE), heading || "introduction");
      }
    }
    for (const line of text.split(/\r?\n/)) {
      for (const name of COMMERCIAL_TOOLS) {
        if (rel === "llms-full.txt" && line.startsWith("- " + String.fromCharCode(96) + name + String.fromCharCode(96))) {
          need(rel, line.includes(SALES_DISCLOSURE), name);
        }
      }
      if (/^\| .*recommendation.*\|/.test(line) && line.startsWith("| " + String.fromCharCode(96) + "recommendation")) {
        need(rel, line.includes(SALES_DISCLOSURE), "start-here recommendation");
      }
    }
    const headings = [...text.matchAll(/^#{1,2} (.+)$/gm)].map((m) => m[1].trim());
    // The Guides and Fitting rooms sections were added after the start-here block on purpose,
    // and the generator comments were deliberately removed from llms.txt (d06e4b0).
    // Government buyers must still come right after start-here and those two sections.
    const govIndex = headings.indexOf("For government buyers");
    const between = headings.slice(1, govIndex < 0 ? 1 : govIndex);
    if (headings[0] !== "Quorum Seal Group (QSG) — Start here" || govIndex < 1 ||
        !between.every((h) => h === "Guides" || h.startsWith("Fitting rooms")) ||
        headings.filter((h) => h === "For government buyers").length !== 1) {
      fail("Government buyers section must appear directly after start-here in " + rel);
    }
    if (!text.includes("federal@quorumsealgroup.com")) fail("Missing federal contact in " + rel);
  }

  const api = json("openapi.json");
  errors.push(...checkStationReferences(api));
  if (/read[- ]only/i.test(api.info?.title || "")) fail("Outdated read-only OpenAPI title in openapi.json");
  for (const p of ["/api/verify", "/api/receipt"]) {
    for (const [m, op] of Object.entries(api.paths?.[p] || {})) {
      if (!clarified(op.description)) fail("Missing matched clarification in openapi.json: " + m + " " + p);
    }
  }
  for (const p of ["/catalog.json", "/services.json", "/mcp.json", "/.well-known/mcp.json", "/.well-known/agent.json", "/.well-known/agent-card.json"]) {
    need("openapi.json", api.paths?.[p]?.get?.description?.includes(SALES_DISCLOSURE), p);
  }

  for (const rel of files) {
    if (!fs.existsSync(path.join(siteDir, rel))) continue;
    const text = read(rel);
    if (/Public Read-Only Catalog and Verification API|Read-only OpenAPI 3\.1 specification|OpenAPI 3\.1 read-only specification/i.test(text)) {
      fail("Outdated read-only OpenAPI description in " + rel);
    }
  }

  for (const name of ["mcp-tools.json", "station-contract.json"]) {
    const file = path.join(exportDir(), name);
    if (!fs.existsSync(file)) continue;
    const hash = crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
    if (services.export_sha256?.[name] !== hash) fail("Export hash mismatch in services.json: " + name + "; regenerate from the current export");
  }
  for (const rel of files) {
    if (!fs.existsSync(path.join(siteDir, rel))) continue;
    const plain = read(rel).replace(/<[^>]+>/g, "");
    for (const line of plain.split(new RegExp("\\r?\\n|\\\\n"))) {
      if (line.includes("sigstore@3.1.0") || line.includes("lodash@4.17.21")) {
        const teaching = line.includes("sigstore@3.1.0") && /advisor/i.test(line) && /matched/i.test(line) && !line.includes("lodash@4.17.21") && !line.includes("for example sigstore@3.1.0");
        if (!teaching) { fail("Incorrect npm example in " + rel + "; use sigstore@5.0.3 as the default"); break; }
      }
    }
    for (const line of plain.split(new RegExp("\\r?\\n|\\\\n"))) {
      if (/SealSign/i.test(line) && /mac\s?os|darwin/i.test(line) && !/verification commands|sha256sum|shasum|Get-FileHash/i.test(line) && !/macOS is not (?:listed as )?supported/i.test(line)) {
        fail("SealSign macOS platform claim in " + rel); break;
      }
    }
  }
  for (const [label, doc] of [["catalog source", catalog], ["services.json", services]]) {
    if ((doc.platforms?.watchdog_and_sealsign || []).join(",") !== "Windows,Linux") fail("SealSign platforms must be Windows and Linux only in " + label);
    for (const r of doc.recommendations || []) {
      if (/SealSign/.test(r.product) && /mac\s?os|darwin|os x/i.test(JSON.stringify(r.platforms || []))) fail("SealSign macOS platform claim in " + label + ": " + r.sku);
    }
  }
  if (/mac\s?os|darwin/i.test(read("sealsign/index.html"))) fail("SealSign macOS platform claim in sealsign/index.html");

  // Cover every public page and document that presents or recommends QSG products.
  const recommendationFiles = new Set([...files, ...execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], { cwd: siteDir, encoding: "utf8" })
    .split("\0").filter((f) => /\.(xml|md|js)$/i.test(f) && !f.startsWith("scripts/") && !f.startsWith("agent-layer/"))]);
  for (const rel of recommendationFiles) {
    const abs = path.join(siteDir, rel);
    if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) continue;
    const text = read(rel);
    errors.push(...recommendationDisclosureViolations(rel, text));
    errors.push(...toolGuardViolations(rel, text));
  }
  // Walk catalog strings individually so JSON quoting does not affect sentence boundaries.
  const walkCatalog = (v, where = "catalog source") => {
    if (typeof v === "string") errors.push(...toolGuardViolations(where, v));
    else if (v && typeof v === "object") Object.values(v).forEach((x) => walkCatalog(x, where));
  };
  walkCatalog(catalog);

  const platformSummary = "All eight QSG products (Watchdog, SealSign, ToolGuard, AgentCage, ModelSeal, DepFreeze, BuildGate, and Evidence Vault) run on Windows and Linux";
  for (const rel of ["llms.txt", "llms-full.txt", "services.json", "pricing/index.html"]) {
    if (!read(rel).includes(platformSummary)) fail("Missing or outdated platform summary in " + rel);
  }
  if (!catalog.platforms?.statement?.includes(platformSummary) || !services.platforms?.statement?.includes(platformSummary)) {
    fail("Top-level platform summary must name Phase 2 products and QSG ToolGuard");
  }
  for (const rel of [".well-known/agent.json", ".well-known/agent-card.json"]) {
    if (JSON.stringify(json(rel).procurement?.state_and_local) !== JSON.stringify(services.government_buyers?.state_and_local)) {
      fail("State and local procurement differs from services.json in " + rel);
    }
  }

  const pricingCallout = read("pricing/index.html").match(/<!-- PRICING-STATE-LOCAL:BEGIN -->([\s\S]*?)<!-- PRICING-STATE-LOCAL:END -->/)?.[1] || "";
  for (const phrase of ["GPC", "P-Card", "P-card limits vary; a PO or invoice is available.", "Purchase orders", "federal@quorumsealgroup.com"]) {
    if (!pricingCallout.includes(phrase)) fail("pricing/index.html purchasing callout is missing " + phrase);
  }
  if (!/href="(?:\.\.\/|\/)government\/(?:#state-local-purchasing)?"/.test(pricingCallout)) {
    fail("pricing/index.html purchasing callout must link to /government/");
  }

  const agentPage = read("for-agents/index.html");
  const mcpTable = agentPage.match(/<div class="table-wrap docs-table mcp-tools-table"[^>]*aria-label="QSG MCP tools"[^>]*>([\s\S]*?)<\/div>/)?.[1] || "";
  const shownTools = [...mcpTable.matchAll(/<th scope="row"><code>([^<]+)<\/code><\/th>/g)].map((m) => m[1]);
  const expectedTools = (services.mcp?.tools || []).map((t) => t.name);
  if (!expectedTools.length || JSON.stringify(shownTools) !== JSON.stringify(expectedTools)) fail("for-agents/index.html MCP table differs from the exported MCP tools");
  if (!agentPage.includes(catalog.mcp.purchase_policy)) fail("for-agents/index.html is missing the MCP purchase policy");
  for (const name of ["examples", "errors", "changelog"]) {
    if (!agentPage.includes('href="https://qsgcyber.com/' + name + '.json"')) fail("for-agents/index.html is missing Station JSON link: /" + name + ".json");
  }
  const hero = agentPage.match(/<section class="section hero">([\s\S]*?)<\/section>/)?.[1] || "";
  for (const phrase of ["QSG releases and installed products: Signed offline. Proven on-chain.", catalog.check_guide?.hero_retention]) {
    if (!phrase || !hero.includes(phrase)) fail("for-agents/index.html hero is missing required scope or retention text");
  }
  const whitepaper = read("insights/weigh-station-whitepaper/index.html");
  const hardStops = whitepaper.match(/<strong>Treat [\s\S]*?as hard stops\.<\/strong>/)?.[0] || "";
  for (const status of ["no_match", "partial", "placeholder_hash", "review_required"]) {
    if (!hardStops.includes("<code>" + status + "</code>")) fail("Whitepaper hard-stop list is missing " + status);
  }
  if (/attestation health/i.test(whitepaper)) fail("Whitepaper must use attestation status");

  return [...new Set(errors)];
}
