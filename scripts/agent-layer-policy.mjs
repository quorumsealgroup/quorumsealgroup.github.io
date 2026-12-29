import fs from "node:fs";
import path from "node:path";

export const PURCHASE_POLICY = "No tool charges or completes a purchase; two checkout tools create a payment quote or check a payment a person already made.";
export const MCP_SCOPE = "The MCP server is read-only except for two checkout helpers.";
const CMD = ["doc", "tor"].join("");

function decode(content) {
  return String(content)
    .replace(/&#(?:x([0-9a-f]+)|([0-9]+));/gi, (_, hex, dec) => String.fromCodePoint(parseInt(hex || dec, hex ? 16 : 10)))
    .replace(new RegExp(String.fromCharCode(92, 92) + "u([0-9a-f]{4})", "gi"), (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/&apos;/g, "'").replace(/&nbsp;/g, " ");
}

function linesOf(content) {
  const decoded = decode(content);
  try {
    const parsed = JSON.parse(decoded);
    const out = [];
    const walk = (v) => {
      if (Array.isArray(v)) v.forEach(walk);
      else if (v && typeof v === "object") {
        for (const [k, x] of Object.entries(v)) {
          // Keep changelog entries together so their type supplies context.
          if ((k === "description" || k === "field") && (v.type || v.replacement)) continue;
          out.push(k);
          walk(x);
        }
        if ((v.type || v.replacement) && (v.description || v.field)) out.push(JSON.stringify(v));
      } else if (typeof v === "string") out.push(...v.split(/\r?\n/));
    };
    walk(parsed);
    return out;
  } catch {
    return decoded.split(/\r?\n/).flatMap((l) => l.split(new RegExp(String.fromCharCode(92, 92) + "[nr]")));
  }
}

function commandPattern() {
  return new RegExp("(?:node[ \\t]+(?:[\\w./-]+/)?cli\\.mjs|watchdog)[ \\t]+" + CMD + "(?![\\w'-])", "g");
}

function stripCommandCode(inner) {
  const plain = inner.replace(/<[^>]+>/g, "");
  if (plain.trim() === CMD) return " ";
  const cleaned = plain.replace(commandPattern(), " ");
  // Only mask code that consists of command examples.
  const commandStart = /^(?:\$\s*)?(?:node\s+(?:[\w./-]+\/)?cli\.mjs|watchdog)\s+/;
  const originalLines = plain.split("\n").filter((l) => l.includes(CMD));
  if (originalLines.length && originalLines.every((l) => commandStart.test(l.trim()))) return cleaned;
  return inner;
}

export function prohibitedWording(content, wordingRe) {
  const tick = String.fromCharCode(96);
  let s = decode(content);
  s = s.replace(new RegExp(String.fromCharCode(92, 92) + "[nrt]", "g"), "\n");
  s = s.split("the built-in self-test command (" + tick + CMD + tick + ")").join(" ");

  const fence = tick.repeat(3);
  s = s.replace(new RegExp(fence + "[^\\n]*\\n([\\s\\S]*?)" + fence, "g"), (all, inner) => stripCommandCode(inner));
  s = s.replace(/<(code|pre|samp)\b[^>]*>([\s\S]*?)<\/\1\s*>/gi, (all, tag, inner) => stripCommandCode(inner));
  s = s.replace(new RegExp(tick + "([^" + tick + "\\n]+)" + tick, "g"), (all, inner) => stripCommandCode(inner));
  s = s.replace(commandPattern(), " ");
  return [...new Set([...s.matchAll(wordingRe)].map((m) => m[0]))];
}

export function invalidRetiredField(content, rel = "") {
  const retired = new RegExp("provenance(?:[_ -]?)(he" + "alth)", "i");
  const bad = [];
  for (const line of linesOf(content)) {
    if (!retired.test(line)) continue;
    const plain = line.replace(/<[^>]+>/g, "");
    const deprecated = /\bdeprecat(?:ed|ion)\b/i.test(plain) && /provenance_status/.test(plain);
    const changelogFile = /changelog/i.test(path.basename(rel));
    const changelogEntry = /["']?type["']?\s*:\s*["'](?:changed|deprecated|removed)["']/.test(plain)
      && /provenance_status/.test(plain);
    if (!deprecated && !changelogEntry && !changelogFile) bad.push(plain.trim());
  }
  // Structured deprecation list: field and replacement are separate source lines.
  if (bad.length) {
    const raw = linesOf(content);
    return bad.filter((line) => {
      const i = raw.findIndex((x) => x.replace(/<[^>]+>/g, "").trim() === line);
      if (i < 0) return true;
      const near = raw.slice(Math.max(0, i - 3), i + 5).join("\n");
      return !(/field["']?\s*:/.test(line) && /replacement["']?\s*:\s*["'][^"']*provenance_status/.test(near) && /deprecated_in/.test(near));
    });
  }
  return bad;
}

export function purchaseViolations(content) {
  const out = [];
  for (const line of linesOf(content)) {
    const old = [
      /\bno[ _-]tool(?:s)?\s+(?:(?:ever|can)\s+)?(?:starts?|initiates?|begins?)\s+(?:a\s+|any\s+)?purchases?\b/ig,
      /\b(?:never|does\s+not|doesn't|cannot|can't)\s+starts?\s+(?:a\s+|any\s+)?purchases?\b/ig
    ];
    for (const re of old) for (const m of line.matchAll(re)) out.push(m[0]);
    const rest = line.split(MCP_SCOPE).join(" ");
    const blanket = [
      /\bread[ _-]?only\s+(?:remote\s+)?MCP\b(?!\s+(?:server\s+)?discovery\s+manifest)/ig,
      /\bMCP(?:\s+server)?\s+(?:is|:|-|—)\s+(?:an?\s+)?(?:fully\s+|entirely\s+)?read[ _-]?only\b/ig,
      /\bread[ _-]?only\s+(?:verification\s*(?:&|and)\s*catalog\s+MCP)\b/ig,
      /\ball\s+(?:of\s+)?(?:the\s+|its\s+|our\s+)?(?:MCP\s+)?tools\s+are\s+read[ _-]?only\b/ig
    ];
    for (const re of blanket) for (const m of rest.matchAll(re)) out.push(m[0]);
  }
  return [...new Set(out)];
}

const N = "(?:\\d+(?:,\\d{3})*|one|two|three|four|five|six|seven|eight|nine|ten|twenty|thirty|forty|fifty)";
const U = "(?:(?:signed|opt-in|new|check|api|verification|artifact)\\s+)*(?:checks?|requests?|receipts?|calls?|queries|lookups|attempts?)";
const P = "(?:(?:UTC\\s+)?(?:minutes?|mins?|days?|hours?|seconds?|secs?)\\b)";
const LIMITS = [
  new RegExp("\\b" + N + "\\s+" + U + "\\s*(?:/|per\\b|every\\b|each\\b|a\\b|in\\b)\\s*(?:\\d+\\s*)?" + P, "ig"),
  new RegExp("\\b\\d+\\s*(?:/|per\\s+)\\s*(?:UTC\\s+)?(?:minutes?|mins?|days?|hours?)\\b", "ig"),
  /\b(?:daily|per[- ]minute|minute|burst|receipt|rate)[ -]?(?:limits?|caps?|quotas?)\b\s*(?:(?:is|of|are|at|=|:)\s*)?\d+\b/ig,
  new RegExp("\\b(?:limit(?:ed)?(?:\\s+to)?|maximum(?:\\s+of)?|at most|up to)\\s*[:=]?\\s*\\d+\\s+" + U + "\\b", "ig"),
  /\b(?:daily|hourly|per[- ]minute)\s+(?:checks?|requests?|receipts?)\s*(?:is|are|:|=)\s*\d+\b/ig
];

export function limitViolations(content) {
  const out = [];
  for (const line of linesOf(content)) {
    for (const re of LIMITS) for (const m of line.matchAll(re)) out.push(m[0]);
    if (/\b(?:CHECKS_PER_(?:MINUTE|DAY)|RECEIPTS_PER_DAY(?:_PER_IP|_GLOBAL)?)\b/.test(line)
        && /["']/.test(line) && !/^\s*import\b/.test(line)) out.push(line.trim().slice(0, 160));
  }
  return [...new Set(out)];
}

export function htmlLimitViolations(content) {
  const plain = decode(content)
    .replace(/<\/?(?:strong|b|em|code|span|a|small|i|u|mark|abbr)\b[^>]*>/gi, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/[ \t]+/g, " ");
  // Join source line breaks within the same rendered paragraph as well.
  const joined = plain.replace(/\s*\n\s*/g, " ");
  return [...new Set([...limitViolations(content), ...limitViolations(plain), ...limitViolations(joined)])];
}

export function jsonLimitViolations(doc) {
  const out = [];
  const walk = (v, p) => {
    if (Array.isArray(v)) return v.forEach((x, i) => walk(x, p + "[" + i + "]"));
    if (!v || typeof v !== "object") return;
    for (const [k, x] of Object.entries(v)) {
      const key = k.toLowerCase();
      if (/per_?(?:minute|day|hour|second)|(?:daily|minute|burst|rate|receipt)[_-]?(?:limit|cap|quota)|(?:limit|quota)[_-]?(?:minute|day|daily)/.test(key)
          && (typeof x === "number" || (typeof x === "string" && /^\d+$/.test(x)))) out.push(p + "." + k);
      walk(x, p + "." + k);
    }
  };
  walk(doc, "$");
  return out;
}

// Reconstruct the resulting lines represented by a unified patch; deleted lines are obsolete.
export function patchResultLines(content) {
  const files = new Map();
  let current = "unknown";
  let inHunk = false;
  for (const line of content.split(/\r?\n/)) {
    if (line.startsWith("diff --git ")) { inHunk = false; continue; }
    if (!inHunk && line.startsWith("+++ ")) { current = line.slice(4).replace(/^b\//, ""); continue; }
    if (!inHunk && line.startsWith("--- ")) continue;
    if (line.startsWith("@@")) { inHunk = true; continue; }
    if (!inHunk) continue;
    if (line.startsWith("+") || line.startsWith(" ") || line === "") {
      if (!files.has(current)) files.set(current, []);
      files.get(current).push(line.slice(1));
    }
  }
  return new Map([...files].map(([f, lines]) => [f, lines.join("\n")]));
}

export function findPatchDir(siteDir) {
  const args = process.argv.slice(2);
  const i = args.indexOf("--patches");
  if (i >= 0) {
    if (!args[i + 1]) throw new Error("--patches requires a directory");
    return path.resolve(args[i + 1]);
  }
  if (process.env.QSG_AGENT_LAYER_PATCHES) return path.resolve(process.env.QSG_AGENT_LAYER_PATCHES);
  const sibling = path.resolve(siteDir, "..", "patches");
  if (fs.existsSync(path.join(sibling, "station-services-catalog.patch")) || fs.existsSync(path.join(sibling, "mcp-server-services-catalog.patch"))) return sibling;
  return null;
}
