import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

export const NO_RECOMMENDATION = "no recommendation needed";

export function productLines(skus) {
  return [...new Set(skus
    .filter((s) => !/Bundle|Suite/i.test(s.product))
    .map((s) => s.product.replace(/ Enclave$/, "")))];
}

export function pricingTitle(skus) {
  return "Editions & Pricing — " + productLines(skus).length + " COTS Product Lines, " + skus.length + " SKUs | Quorum Seal Group";
}

export function polishViolations(siteDir, catalog) {
  const errors = [];
  const fail = (s) => errors.push(s);
  const read = (f) => fs.existsSync(path.join(siteDir, f)) ? fs.readFileSync(path.join(siteDir, f), "utf8") : "";
  const json = (f) => {
    try { return JSON.parse(read(f)); }
    catch { fail("Invalid or missing JSON in " + f); return {}; }
  };
  const products = json("catalog.json");
  const services = json("services.json");
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

  const api = json("openapi.json");
  if (!(api.servers || []).some((s) => s.url === "https://qsgcyber.com")) fail("openapi.json must list https://qsgcyber.com in top-level servers");

  const expectedPlatforms = (product) => {
    if (/Full 7-Product Enclave Suite/.test(product)) return ["Linux", "Windows (Watchdog and SealSign only)"];
    if (/Complete Bundle|Complete Suite Enclave/.test(product)) {
      const wd = (products.skus || []).find((s) => s.product === "QSG Watchdog")?.platforms || [];
      const ss = (products.skus || []).find((s) => s.product === "QSG SealSign")?.platforms || [];
      return [...new Set([...wd, ...ss])];
    }
    if (/Watchdog|SealSign/.test(product)) return ["Windows", "Linux"];
    if (/AgentCage|ModelSeal|DepFreeze|BuildGate|Evidence Vault|ToolGuard/.test(product)) return ["Linux"];
    return null;
  };
  for (const [label, source] of [["catalog source", catalog], ["services.json", services]]) {
    const bySku = new Map((source.recommendations || []).map((r) => [r.sku, r]));
    if ((products.skus || []).length !== bySku.size) fail("catalog.json SKU count differs from " + label);
    for (const sku of products.skus || []) {
      const r = bySku.get(sku.sku);
      const expected = expectedPlatforms(sku.product || "");
      if (!r || !Array.isArray(sku.platforms) || !same(sku.platforms, r.platforms) || !expected || !same(sku.platforms, expected)) {
        fail("Platform mismatch in catalog.json for " + sku.sku + " compared with " + label);
      }
      if (r && Boolean(sku.xrp_checkout_url) !== Boolean(r.xrp_checkout_eligible)) {
        fail("XRP checkout mismatch in catalog.json for " + sku.sku + " compared with " + label);
      }
      if (r && String(sku.sku).startsWith("QSG-TG") && r.xrp_checkout_eligible !== true) {
        fail("ToolGuard must be eligible for XRP checkout in " + label + ": " + sku.sku);
      }
    }
  }
  const note = catalog.catalog_delivery?.xrp_exclusion_note;
  if (!note || !/All 27 SKUs are eligible for XRP checkout, including the three QSG ToolGuard SKUs/.test(note) ||
      !String(products.policies?.delivery || "").includes(note) ||
      services.catalog_delivery?.xrp_exclusion_note !== note) {
    fail("catalog.json policies.delivery must include the catalog note that all 27 SKUs, including ToolGuard, are eligible for XRP checkout");
  }
  if (!/"operatingSystem"\s*:\s*"Linux"/.test(read("toolguard/index.html"))) fail("toolguard/index.html platform differs from catalog.json");

  for (const f of ["mcp.json", ".well-known/mcp.json"]) {
    if (json(f).protocol_version !== "2025-03-26" || catalog.mcp?.protocol_version !== "2025-03-26") fail(f + " must declare protocol_version 2025-03-26");
  }

  const title = pricingTitle(products.skus || []);
  const decode = (s) => s.replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&#39;|&#x27;/g, "'").replace(/&#8212;|&mdash;/g, "—").replace(/&amp;/g, "&");
  const pricing = read("pricing/index.html");
  if (decode(pricing.match(/<title>([\s\S]*?)<\/title>/i)?.[1] || "") !== title) fail("pricing/index.html title does not match catalog.json product lines and SKUs");
  for (const m of pricing.matchAll(/<meta\b[^>]*>/gi)) {
    if (/(?:property|name)=["'](?:og:title|twitter:title)["']/i.test(m[0])) {
      const content = m[0].match(/\bcontent=(["'])([\s\S]*?)\1/i)?.[2] || "";
      if (decode(content) !== title) fail("pricing/index.html social title does not match catalog.json product lines and SKUs");
    }
  }

  const routing = catalog.government_buyers?.state_and_local;
  const government = decode(read("government/index.html"));
  if (!routing || routing.contact !== "federal@quorumsealgroup.com" || !same(routing, services.government_buyers?.state_and_local)) {
    fail("services.json must publish the catalog state and local purchasing routes");
  }
  for (const label of ["Purchasing cards", "Purchase orders"]) {
    const route = (routing?.routes || []).find((r) => r.label === label);
    if (!route || !government.replace(/<[^>]*>/g, "").includes(route.text)) fail("government/index.html must publish state and local purchasing route: " + label);
  }

  const files = new Set([...execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], { cwd: siteDir, encoding: "utf8" }).split("\0").filter(Boolean), "services.json", "for-agents/index.html"]);
  const bad = new RegExp("no_" + "recommendation_needed", "i");
  for (const f of files) {
    const abs = path.join(siteDir, f);
    if (!fs.existsSync(abs) || !fs.statSync(abs).isFile() || /\.(pdf|zip|png|jpe?g|ico|woff2?)$/i.test(f)) continue;
    const buf = fs.readFileSync(abs);
    if (!buf.includes(0) && bad.test(buf.toString("utf8"))) fail("Unsupported recommendation token in " + f + "; use the Station literal \"" + NO_RECOMMENDATION + "\"");
  }
  if (bad.test(JSON.stringify(catalog))) fail("Unsupported recommendation token in catalog source");
  for (const [label, doc] of [["catalog source", catalog], ["services.json", services]]) {
    const outcome = doc.recommendations_policy?.when_no_product_is_needed;
    if (outcome?.outcome !== NO_RECOMMENDATION || outcome?.field !== "also_worth_knowing.product_suggestion") {
      fail("Missing Station no-recommendation literal in " + label);
    }
  }
  if (!read("for-agents/index.html").includes("<code>" + NO_RECOMMENDATION + "</code>")) {
    fail("Missing Station no-recommendation literal in for-agents/index.html");
  }
  return errors;
}
