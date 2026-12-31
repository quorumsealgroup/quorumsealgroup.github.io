import fs from "node:fs";
import path from "node:path";

export const DEFAULT_EXPORT_DIR = "/workspace/qsg-agent-layer/exports";
export const RESULT_STATUSES = ["matched", "partial", "no_match", "source_unavailable", "review_required", "placeholder_hash"];
export const LEGACY_STATUSES = ["matched_signature_verified", "matched_with_advisory", "mismatch", "not_found", "partial_or_source_unavailable"];

export function exportDir() {
  return process.env.QSG_AGENT_LAYER_EXPORTS
    ? path.resolve(process.env.QSG_AGENT_LAYER_EXPORTS)
    : DEFAULT_EXPORT_DIR;
}

function readJson(file, label) {
  if (!fs.existsSync(file)) {
    throw new Error(label + " is missing: " + file + ". The Station builder writes this export. Wait for it, or set QSG_AGENT_LAYER_EXPORTS to the directory that contains it.");
  }
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (err) {
    throw new Error(label + " is not valid JSON: " + file + " (" + err.message + ")");
  }
}

function incomplete(label, detail) {
  throw new Error(label + " is incomplete: " + detail);
}

export function loadMcpExport(dir = exportDir()) {
  const file = path.join(dir, "mcp-tools.json");
  const doc = readJson(file, "MCP tools export");
  if (!Array.isArray(doc.tools) || doc.tools.length === 0) incomplete("MCP tools export", "tools array is missing");
  if (doc.tool_count !== doc.tools.length) incomplete("MCP tools export", "tool_count does not match tools.length");
  if (!doc.server || typeof doc.server.name !== "string" || typeof doc.server.version !== "string") {
    incomplete("MCP tools export", "server.name and server.version are required");
  }
  const names = new Set();
  for (const tool of doc.tools) {
    if (!tool || typeof tool.name !== "string" || typeof tool.description !== "string") {
      incomplete("MCP tools export", "each tool needs a name and description");
    }
    if (names.has(tool.name)) incomplete("MCP tools export", "duplicate tool " + tool.name);
    names.add(tool.name);
    const a = tool.annotations || {};
    if (typeof a.readOnlyHint !== "boolean" || typeof a.destructiveHint !== "boolean" || typeof a.openWorldHint !== "boolean") {
      incomplete("MCP tools export", "annotations are incomplete for " + tool.name);
    }
    if (typeof tool.checkout_tool !== "boolean") incomplete("MCP tools export", "checkout_tool is missing for " + tool.name);
  }
  const checkout = doc.tools.filter((t) => t.checkout_tool);
  if (doc.checkout_tool_count !== checkout.length) incomplete("MCP tools export", "checkout_tool_count does not match checkout tools");
  if (doc.read_only_tool_count !== doc.tools.length - checkout.length) incomplete("MCP tools export", "read_only_tool_count does not match read-only tools");
  return doc;
}

function asList(value) {
  if (Array.isArray(value)) return value;
  if (value && typeof value === "object") return Object.entries(value).map(([key, item]) => (
    item && typeof item === "object" ? { id: key, ...item } : { id: key, value: item }
  ));
  return null;
}

function statusValues(doc) {
  const candidates = [
    doc.result_statuses,
    doc.statuses,
    doc.result_status,
    doc.verification_statuses,
    doc.status_vocabulary
  ];
  for (const candidate of candidates) {
    if (Array.isArray(candidate) && candidate.every((x) => typeof x === "string")) return candidate;
    if (Array.isArray(candidate) && candidate.every((x) => x && typeof x.status === "string")) return candidate.map((x) => x.status);
    if (candidate && typeof candidate === "object" && !Array.isArray(candidate)) {
      const values = Object.keys(candidate);
      if (values.length) return values;
    }
  }
  return null;
}

function errorCodes(doc) {
  const list = asList(doc.error_codes || doc.errors || doc.errorCodes);
  if (!list) return null;
  return list.map((item) => {
    if (typeof item === "string") return { code: item };
    const code = item.code || item.error_code || item.id;
    return { ...item, code };
  }).filter((item) => typeof item.code === "string");
}

function endpoints(doc) {
  const list = asList(doc.endpoints || doc.paths || doc.routes);
  if (!list) return null;
  return list.map((item) => {
    if (typeof item === "string") {
      const m = item.match(/^(GET|POST|PUT|PATCH|DELETE)\s+(\S+)$/i);
      return m ? { method: m[1].toUpperCase(), path: m[2] } : { method: "GET", path: item };
    }
    const p = item.path || item.url || item.endpoint || item.id;
    const method = String(item.method || "GET").toUpperCase();
    return { ...item, method, path: p };
  }).filter((item) => typeof item.path === "string");
}

function referenceLinks(doc) {
  const bag = doc.reference_links || doc.links || doc.docs || doc.references || {};
  const found = {};
  const scan = (value) => {
    if (typeof value === "string") {
      for (const name of ["examples", "errors", "changelog"]) {
        const re = new RegExp("https://qsgcyber\\.com/" + name + "(?:\\.json)?");
        const m = value.match(re);
        if (m && !found[name]) found[name] = m[0];
      }
    } else if (Array.isArray(value)) value.forEach(scan);
    else if (value && typeof value === "object") Object.values(value).forEach(scan);
  };
  scan(bag);
  scan(doc);
  return found;
}

export function loadStationContract(dir = exportDir()) {
  const file = path.join(dir, "station-contract.json");
  const doc = readJson(file, "Station contract export");
  const statuses = statusValues(doc);
  if (!statuses) incomplete("Station contract export", "result statuses are missing");
  const errors = errorCodes(doc);
  if (!errors || errors.length === 0) incomplete("Station contract export", "error codes are missing");
  const eps = endpoints(doc);
  if (!eps || eps.length === 0) incomplete("Station contract export", "endpoints are missing");
  const links = referenceLinks(doc);
  return { doc, statuses, errors, endpoints: eps, links };
}

export function loadExports(dir = exportDir()) {
  return { dir, mcp: loadMcpExport(dir), station: loadStationContract(dir) };
}

export function stationReferenceUrls(station) {
  const links = station.links || {};
  return {
    examples: links.examples || "https://qsgcyber.com/examples",
    errors: links.errors || "https://qsgcyber.com/errors",
    changelog: links.changelog || "https://qsgcyber.com/changelog"
  };
}

export const DEFAULT_NPM_EXAMPLE = "sigstore@5.0.3";
export const NPM_EXAMPLES = "Default npm example: sigstore@5.0.3. Teaching case: sigstore@3.1.0 matches its published release but has advisories, which shows that matched does not mean the software is safe.";
export function normalizeNpmExamples(value) {
  if (typeof value === "string") {
    return value.split("for example sigstore@3.1.0").join("for example " + DEFAULT_NPM_EXAMPLE)
      .split("e.g. lodash@4.17.21").join("e.g. " + DEFAULT_NPM_EXAMPLE);
  }
  if (Array.isArray(value)) return value.map(normalizeNpmExamples);
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, normalizeNpmExamples(v)]));
  return value;
}

export const MICRO_PURCHASE_QUALIFICATION = "Federal micro-purchase threshold: $15,000 (FAR 2.101). Higher limits apply only under special emergency procurement authority determined by the agency.";

const LEGACY_MICRO_PURCHASE_QUALIFICATION = "The $25,000 micro-purchase threshold applies only when the agency head determines the purchase supports defense against or recovery from a cyber attack (FAR 2.101).";

// The Station export remains unchanged; published website text carries the FAR condition.
export function qualifyMicroPurchase(description) {
  let text = String(description).split(LEGACY_MICRO_PURCHASE_QUALIFICATION).join(MICRO_PURCHASE_QUALIFICATION);
  const phrase = "FAR 2.101 $15,000 / $25,000 micro-purchase checks";
  if (text.includes(phrase)) {
    text = text.split(phrase).join("FAR 2.101 $15,000 micro-purchase checks");
    return text.includes(MICRO_PURCHASE_QUALIFICATION) ? text : text + " " + MICRO_PURCHASE_QUALIFICATION;
  }
  if (text.includes(MICRO_PURCHASE_QUALIFICATION)) return text;
  if (text.includes("FAR 2.101 $15,000 micro-purchase checks") || /\$(?:25,000|40,000)/.test(text)) {
    return text + " " + MICRO_PURCHASE_QUALIFICATION;
  }
  return text;
}
