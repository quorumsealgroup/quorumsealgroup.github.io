import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import crypto from "node:crypto";

export const SOURCE_PATH = "agent-layer/catalog.src.json";
export const FINGERPRINT_PATH = "scripts/agent-layer-fingerprints.json";
export const PRIVATE_STATUS = ["pending_owner", "approval"].join("_");
export const STAGING_STATUS = ["staging", "only"].join("_");

const PUBLIC_TOP_LEVEL = [
  "schema_version", "version", "updated", "canonical_url", "signature",
  "organization", "boundary_line", "data_handling_line", "what_this_does_not_check",
  "limits", "services", "recommendations_policy", "recommendations", "referrals",
  "cross_links", "mcp", "start_here_order", "action", "check_guide", "llms_document", "agent_document",
  "platforms", "sku_summary", "discounts", "government_buyers", "result_guidance", "sales_disclosure", "export_sha256", "catalog_delivery"
];

export function isPrivateKey(key) {
  const k = String(key).toLowerCase().replace(/[-_\s]/g, "");
  return ["support", "gov", "internal", "private", "nonpublic", "sourcedraft", "pendingconfirmations"].includes(k)
    || /^(internal|private|non[_-]?public)[_-]/i.test(String(key)) || String(key).startsWith("_");
}

function isPrivateObject(v) {
  if (!v || typeof v !== "object" || Array.isArray(v)) return false;
  return v.public === false
    || [PRIVATE_STATUS, STAGING_STATUS].includes(v.status)
    || ["private", "internal", "non_public", "non-public"].includes(v.visibility);
}

function clean(entry, removed, where = "$") {
  if (Array.isArray(entry)) {
    return entry.flatMap((item, i) => {
      if (isPrivateObject(item)) { removed.push({ path: where + "[" + i + "]", value: item }); return []; }
      return [clean(item, removed, where + "[" + i + "]")];
    });
  }
  if (entry && typeof entry === "object") {
    const out = {};
    for (const [k, item] of Object.entries(entry)) {
      if (isPrivateKey(k) || isPrivateObject(item)) {
        removed.push({ path: where + "." + k, value: item });
      } else {
        out[k] = clean(item, removed, where + "." + k);
      }
    }
    return out;
  }
  return entry;
}

export function splitCatalog(source) {
  const removed = [];
  const selected = {};
  for (const [k, v] of Object.entries(source)) {
    if (PUBLIC_TOP_LEVEL.includes(k)) selected[k] = v;
    else removed.push({ path: "$." + k, value: v });
  }
  return { publicCatalog: clean(selected, removed), removed };
}

function decode(text) {
  let s = String(text);
  try {
    const parsed = JSON.parse(s);
    const parts = [];
    const walk = (v) => {
      if (Array.isArray(v)) v.forEach(walk);
      else if (v && typeof v === "object") {
        for (const [k, x] of Object.entries(v)) { parts.push(k); walk(x); }
      } else parts.push(String(v));
    };
    walk(parsed);
    return parts.join("\n");
  } catch {}
  s = s.replace(/\\u([0-9a-f]{4})/gi, (_, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/\\n/g, "\n").replace(/\\"/g, '"');
  s = s.replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#([0-9]+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
  return s;
}

function tokens(text) {
  return decode(text).toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];
}

const hash = (s) => crypto.createHash("sha256").update(s).digest("hex");

function fragments(value, out = []) {
  if (Array.isArray(value)) value.forEach((v) => fragments(v, out));
  else if (value && typeof value === "object") Object.values(value).forEach((v) => fragments(v, out));
  else if (typeof value === "string") {
    if (value === PRIVATE_STATUS || value === STAGING_STATUS) return out;
    for (const line of value.split(/\n+/)) {
      const t = tokens(line);
      if (t.length >= 6) {
        for (let i = 0; i + 6 <= t.length; i++) out.push(t.slice(i, i + 6));
      } else if (t.length >= 3 && line.trim().length >= 10) {
        out.push(t);
      }
    }
  }
  return out;
}

function baselineText(siteDir, commit) {
  if (!siteDir || !commit) return "";
  const listing = execFileSync("git", ["ls-tree", "-r", commit], { cwd: siteDir, encoding: "utf8", maxBuffer: 20 * 1024 * 1024 });
  const ids = new Set();
  for (const line of listing.trim().split("\n")) {
    const tab = line.indexOf("\t");
    const file = line.slice(tab + 1);
    if (/\.(html|txt|json|js|mjs|css|xml|md)$/i.test(file)) ids.add(line.slice(0, tab).split(" ")[2]);
  }
  const input = Buffer.from([...ids].join("\n") + "\n");
  const out = execFileSync("git", ["cat-file", "--batch"], { cwd: siteDir, input, maxBuffer: 100 * 1024 * 1024 });
  let pos = 0;
  const result = [];
  while (pos < out.length) {
    const end = out.indexOf(10, pos);
    const size = Number(out.subarray(pos, end).toString("utf8").split(" ")[2]);
    if (!Number.isFinite(size)) throw new Error("Unable to read baseline public content");
    result.push(out.subarray(end + 1, end + 1 + size).toString("utf8"));
    pos = end + 1 + size + 1;
  }
  return result.join("\n");
}

export function makeFingerprints(source, siteDir) {
  const { publicCatalog, removed } = splitCatalog(source);
  const publicTokens = tokens(JSON.stringify(publicCatalog));
  for (const token of tokens(baselineText(siteDir, source._baseline_commit))) publicTokens.push(token);
  const exportDir = process.env.QSG_AGENT_LAYER_EXPORTS || "/workspace/qsg-agent-layer/exports";
  for (const name of ["mcp-tools.json", "station-contract.json"]) {
    const exportFile = path.join(exportDir, name);
    if (fs.existsSync(exportFile)) publicTokens.push(...tokens(fs.readFileSync(exportFile, "utf8")));
  }
  // The approved public Action name linked to its public repository is not draft content.
  if (publicCatalog.action) {
    const a = publicCatalog.action;
    for (const token of tokens(a.name + " " + a.url + " " + a.uses)) publicTokens.push(token);
  }
  const cache = new Map();
  const publicWindows = (n) => {
    if (!cache.has(n)) {
      const set = new Set();
      for (let i = 0; i + n <= publicTokens.length; i++) set.add(publicTokens.slice(i, i + n).join(" "));
      cache.set(n, set);
    }
    return cache.get(n);
  };
  const groups = new Map();
  for (const item of removed) {
    for (const t of fragments(item.value)) {
      const phrase = t.join(" ");
      if (publicWindows(t.length).has(phrase)) continue;
      if (!groups.has(t.length)) groups.set(t.length, new Set());
      groups.get(t.length).add(hash(phrase));
    }
  }
  const result = { algorithm: "sha256", lengths: {} };
  for (const n of [...groups.keys()].sort((a, b) => a - b)) {
    result.lengths[String(n)] = [...groups.get(n)].sort();
  }
  return JSON.stringify(result, null, 2) + "\n";
}

export function findLeaks(content, fingerprintDoc) {
  const found = new Set();
  const decoded = decode(content);
  for (const marker of [PRIVATE_STATUS, STAGING_STATUS]) {
    if (content.includes(marker) || decoded.includes(marker)) found.add("non-public status marker");
  }
  const keyRe = /(?:\\*["']|&quot;|&#34;)\s*(support|gov)\s*(?:\\*["']|&quot;|&#34;)\s*:/i;
  if (keyRe.test(content) || keyRe.test(decoded)) found.add("support or gov key");

  const inspect = (v) => {
    if (Array.isArray(v)) { for (const child of v) inspect(child); return; }
    if (v && typeof v === "object") {
      for (const [k, x] of Object.entries(v)) {
        if (/^(support|gov)$/i.test(k)) found.add("support or gov key");
        inspect(x);
      }
    } else if (typeof v === "string") {
      if (keyRe.test(v)) found.add("support or gov key");
      const trimmed = v.trim();
      if ((trimmed.startsWith("{") && trimmed.endsWith("}")) || (trimmed.startsWith("[") && trimmed.endsWith("]"))) {
        try { inspect(JSON.parse(trimmed)); } catch {}
      }
    }
  };
  try { inspect(JSON.parse(content)); } catch {}
  for (const m of content.matchAll(/<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    try { inspect(JSON.parse(m[1])); } catch {}
  }

  const t = tokens(content);
  // Public copy that is also kept in the private support section. A fingerprint window
  // counts only when it is not fully covered by one of these published sentences.
  const PUBLIC_COPY = [
    "how to buy",
    "qsg never asks for card details",
    "payment is confirmed when stripe confirms a card order or when an xrp payment is verified on the xrp ledger",
    "before you buy download the free sample evidence pack to see the exact output format",
    "each download comes with its sha 256 and sha 512 values check your file before you install it",
    "the output must match the sha 256 on your receipt exactly if it doesn t match do not install it contact support",
    "your order also includes a signed license file license qsg json plus detached signatures which is your proof of purchase",
  ].map((phrase) => " " + tokens(phrase).join(" ") + " ");
  const coveredByPublicCopy = (windowTokens) => {
    const w = " " + windowTokens.join(" ") + " ";
    return PUBLIC_COPY.some((phrase) => phrase.includes(w));
  };
  for (const [length, hashes] of Object.entries(fingerprintDoc.lengths || {})) {
    const n = Number(length);
    const set = new Set(hashes);
    for (let i = 0; i + n <= t.length; i++) {
      if (set.has(hash(t.slice(i, i + n).join(" "))) && !coveredByPublicCopy(t.slice(i, i + n))) {
        found.add("draft or staging text");
        break;
      }
    }
  }
  return [...found];
}
