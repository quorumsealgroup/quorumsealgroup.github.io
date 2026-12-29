import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const STATION_OPENAPI_URL = "https://qsgcyber.com/openapi.json";
export const STATION_PATHS = ["/api/verify", "/api/receipt", "/examples", "/errors", "/changelog", "/examples.json", "/errors.json", "/changelog.json"];
export const HTML_STATION_PATHS = ["/examples", "/errors", "/changelog"];
export const STATION_INDEX_PATH = "scripts/station-openapi-index.json";
const here = path.dirname(fileURLToPath(import.meta.url));

const enc = (s) => String(s).replace(/~/g, "~0").replace(/\//g, "~1");
export function stationOperationRef(p, method) {
  return STATION_OPENAPI_URL + "#/paths/" + enc(p) + "/" + enc(method);
}

export function resolveLocal(doc, ref) {
  if (typeof ref !== "string" || !ref.startsWith("#/")) return undefined;
  return walk(doc, ref.slice(2));
}
function walk(doc, pointer) {
  let cur = doc;
  let parts;
  try { parts = decodeURIComponent(pointer).split("/").map((s) => s.replace(/~1/g, "/").replace(/~0/g, "~")); }
  catch { return undefined; }
  for (const part of parts) {
    if (cur === null || typeof cur !== "object" || !Object.prototype.hasOwnProperty.call(cur, part)) return undefined;
    cur = cur[part];
  }
  return cur;
}
export function resolveExternal(doc, ref) {
  if (typeof ref !== "string" || !ref.startsWith(STATION_OPENAPI_URL + "#/")) return undefined;
  return walk(doc, ref.slice((STATION_OPENAPI_URL + "#/").length));
}

let source;
if (process.env.QSG_STATION_OPENAPI) {
  source = JSON.parse(fs.readFileSync(process.env.QSG_STATION_OPENAPI, "utf8"));
} else {
  const local = "/workspace/qsg-weigh-station/src/agent-docs.js";
  if (fs.existsSync(local)) {
    const mod = await import(pathToFileURL(local).href);
    source = typeof mod.OPENAPI_JSON === "string" ? JSON.parse(mod.OPENAPI_JSON) : mod.OPENAPI_JSON;
  }
}

function compact(doc) {
  const paths = {};
  const seenRefs = new Set();
  function checkRefs(v, where) {
    if (!v || typeof v !== "object") return;
    if (typeof v.$ref === "string" && v.$ref.startsWith("#/")) {
      const target = resolveLocal(doc, v.$ref);
      if (target === undefined) throw new Error("Station OpenAPI contains an unresolved reference " + v.$ref + " at " + where);
      if (!seenRefs.has(v.$ref)) {
        seenRefs.add(v.$ref);
        checkRefs(target, v.$ref);
      }
    } else if (typeof v.$ref === "string") {
      throw new Error("Unsupported Station OpenAPI reference " + v.$ref + " at " + where);
    }
    for (const x of Object.values(v)) checkRefs(x, where);
  }
  for (const p of STATION_PATHS.filter((x) => !HTML_STATION_PATHS.includes(x))) {
    const item = doc.paths?.[p];
    if (!item) continue;
    paths[p] = {};
    for (const method of ["get", "post", "put", "patch", "delete"]) {
      const op = item[method];
      if (!op) continue;
      checkRefs(op, method + " " + p);
      paths[p][method] = {
        parameters: (op.parameters || []).length,
        requestBody: Boolean(op.requestBody),
        responses: Object.keys(op.responses || {})
      };
    }
  }
  return { source: STATION_OPENAPI_URL, paths };
}

let index;
if (source) index = compact(source);
else if (process.env.CI === "true" && fs.existsSync(path.resolve(here, "..", STATION_INDEX_PATH))) {
  index = JSON.parse(fs.readFileSync(path.resolve(here, "..", STATION_INDEX_PATH), "utf8"));
}

export function loadStationIndex() {
  if (!index) throw new Error("Station OpenAPI is unavailable locally. Set QSG_STATION_OPENAPI to a copy of https://qsgcyber.com/openapi.json.");
  return index;
}

export function checkStationReferences(doc) {
  const errors = [];
  const idx = loadStationIndex();
  const fail = (s) => errors.push("Invalid Station OpenAPI reference: " + s);
  if (idx.source !== STATION_OPENAPI_URL) fail("reference index names a different Station document");
  const expected = new Set();
  for (const [p, methods] of Object.entries(idx.paths)) {
    for (const m of Object.keys(methods)) expected.add(m + " " + p);
  }
  for (const p of HTML_STATION_PATHS) expected.add("get " + p);
  for (const p of STATION_PATHS) {
    for (const m of Object.keys(doc.paths?.[p] || {})) {
      if (!expected.has(m + " " + p)) fail("unexpected operation " + m.toUpperCase() + " " + p);
    }
  }
  for (const entry of expected) {
    const [m, p] = entry.split(" ");
    const label = m.toUpperCase() + " " + p;
    const op = doc.paths?.[p]?.[m];
    if (!op) { fail("missing operation " + label); continue; }
    const html = HTML_STATION_PATHS.includes(p);
    const targetPath = html ? p + ".json" : p;
    const target = idx.paths[targetPath]?.[m];
    const ref = stationOperationRef(targetPath, m);
    if (!target) { fail(label + " target does not exist"); continue; }
    if (op.externalDocs?.url !== STATION_OPENAPI_URL || op["x-station-openapi"] !== STATION_OPENAPI_URL ||
        op["x-station-operation"] !== ref || !String(op.description || "").includes(ref)) {
      fail(label + " must point to " + ref);
    }
    if (JSON.stringify(op.servers) !== JSON.stringify([{ url: "https://qsgcyber.com" }])) fail(label + " must use the Station server");
    if (html) continue;
    const compare = (actual, wanted, part) => {
      if (JSON.stringify(actual ?? null) !== JSON.stringify(wanted ?? null)) fail(label + " has incorrect or missing " + part);
    };
    compare(op.requestBody?.["$ref"], target.requestBody ? ref + "/requestBody" : undefined, "request body");
    compare((op.parameters || []).map((x) => x["$ref"]), Array.from({ length: target.parameters }, (_, i) => ref + "/parameters/" + i), "parameters");
    compare(op.responses || {}, Object.fromEntries(target.responses.map((code) => [code, { "$ref": ref + "/responses/" + enc(code) }])), "responses");
    if (source) {
      const refs = [
        ...(op.requestBody ? [op.requestBody["$ref"]] : []),
        ...(op.parameters || []).map((x) => x["$ref"]),
        ...Object.values(op.responses || {}).map((x) => x["$ref"]),
        op["x-station-operation"]
      ];
      for (const r of refs) if (resolveExternal(source, r) === undefined) fail(label + " cannot resolve " + r);
    }
  }
  return errors;
}
