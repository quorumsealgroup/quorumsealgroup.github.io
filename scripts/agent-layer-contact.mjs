import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { execFileSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

// Split the number so the checker itself does not publish another copy.
const [AREA, PREFIX, LINE] = [203, 729, 5948].map((n) => String(n).split("").reverse().join(""));
export const PHONE_DISPLAY = "+1 (" + AREA + ") " + PREFIX + "-" + LINE;
export const PHONE_URI = ["te", "l:+1"].join("") + AREA + PREFIX + LINE;
const BEGIN = "<!-- " + "HOME-TALK-TO-US" + ":BEGIN -->";
const END = "<!-- " + "HOME-TALK-TO-US" + ":END -->";
export const ALLOWED_CONTACT =
  BEGIN + '<div class="hero-actions home-talk"><div class="button button-ghost home-talk-contact" role="group" aria-label="Talk to us"><strong>Talk to us</strong>' +
  '<a href="mailto:hello@quorumsealgroup.com">hello@quorumsealgroup.com</a>' +
  '<a href="' + PHONE_URI + '">' + PHONE_DISPLAY + '</a></div></div>' + END;

const SITE_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const count = (text, needle) => text.split(needle).length - 1;

function decode(content) {
  let s = String(content);
  for (let i = 0; i < 2; i++) {
    s = s.replace(/&#(?:x([0-9a-f]+)|([0-9]+));?/gi, (all, hex, dec) => {
      const n = parseInt(hex || dec, hex ? 16 : 10);
      return n <= 0x10ffff ? String.fromCodePoint(n) : all;
    })
      .replace(/\\u([0-9a-f]{4})/gi, (_, h) => String.fromCharCode(parseInt(h, 16)))
      .replace(/\\x([0-9a-f]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16)))
      .replace(/%([0-9a-f]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16)))
      .replace(/&(?:nbsp|ndash|mdash|hyphen|lpar|rpar|lparen|rparen);/gi, " ")
      .replace(/&amp;/gi, "&");
  }
  return s;
}

export function phoneMatches(content) {
  const s = decode(content);
  const sep = "(?:[\\s\\p{P}\\p{S}]|<[^>]*>)*";
  const re = new RegExp("(?<![0-9A-Za-z])(?:(?:1" + sep + ")?" + AREA + sep + ")?" + PREFIX + sep + LINE + "(?![0-9A-Za-z])", "gu");
  return [...s.matchAll(re)].map((m) => m[0]);
}

export function contactViolations(rel, content) {
  let s = String(content);
  const errors = [];
  if (rel === "index.html") {
    const begins = count(s, BEGIN), ends = count(s, END);
    if (begins !== 1 || ends !== 1 || count(s, ALLOWED_CONTACT) !== 1) {
      errors.push("index.html must contain exactly one approved Talk to us contact element");
    } else {
      const at = s.indexOf(ALLOWED_CONTACT);
      const heroStart = s.search(/<section\b[^>]*\bid="top"[^>]*>/);
      const heroEnd = heroStart < 0 ? -1 : s.indexOf("</section>", heroStart);
      if (heroStart < 0 || at < heroStart || at + ALLOWED_CONTACT.length > heroEnd) {
        errors.push("Talk to us contact element must be inside the homepage hero");
      }
      s = s.slice(0, at) + s.slice(at + ALLOWED_CONTACT.length);
    }
  } else if (s.includes(BEGIN) || s.includes(END)) {
    errors.push("Homepage contact marker outside index.html: " + rel);
  }
  const decoded = decode(s);
  if (phoneMatches(s).length) errors.push("Phone number outside the approved homepage contact element: " + rel);
  if (/\btel\s*:\s*[+\d(]/i.test(decoded) || /["'](?:telephone|phone|phone_number|phoneNumber)["']\s*:/i.test(decoded)) {
    errors.push("Phone link or phone metadata outside the approved homepage contact element: " + rel);
  }
  return errors;
}

function zipEntries(buf) {
  const out = [];
  let end = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { end = i; break; }
  }
  if (end < 0) throw new Error("Invalid ZIP archive");
  const entries = buf.readUInt16LE(end + 10);
  let p = buf.readUInt32LE(end + 16);
  for (let i = 0; i < entries; i++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error("Invalid ZIP entry");
    const method = buf.readUInt16LE(p + 10);
    const size = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const extra = buf.readUInt16LE(p + 30);
    const comment = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const data = buf.subarray(start, start + size);
    if (method === 0) out.push(data);
    else if (method === 8) out.push(zlib.inflateRawSync(data));
    else throw new Error("Unsupported ZIP compression method " + method);
    p += 46 + nameLen + extra + comment;
  }
  return out;
}

function fileContents(abs, rel) {
  const buf = fs.readFileSync(abs);
  if (/\.pdf$/i.test(rel)) {
    const opts = { encoding: "utf8", maxBuffer: 50 * 1024 * 1024 };
    return [buf.toString("latin1"), execFileSync("pdftotext", [abs, "-"], opts), execFileSync("pdfinfo", [abs], opts)];
  }
  if (/\.gz$/i.test(rel)) return [zlib.gunzipSync(buf).toString("utf8")];
  if (/\.zip$/i.test(rel)) return zipEntries(buf).map((b) => b.toString("utf8"));
  return [buf.toString("utf8")];
}

export function siteContactFiles(siteDir = SITE_DIR, expectedOutputs = new Map()) {
  const tracked = execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], { cwd: siteDir, encoding: "utf8" }).split("\0").filter(Boolean);
  const entries = [];
  for (const rel of new Set([...tracked, ...expectedOutputs.keys()])) {
    const abs = path.join(siteDir, rel);
    if (fs.existsSync(abs) && fs.statSync(abs).isFile()) {
      for (const content of fileContents(abs, rel)) entries.push([rel, content]);
    } else if (rel === "index.html" && !expectedOutputs.has(rel)) {
      entries.push([rel, ""]);
    }
    if (expectedOutputs.has(rel)) entries.push([rel, expectedOutputs.get(rel)]);
  }
  return entries;
}

export function siteContactViolations(siteDir = SITE_DIR, expectedOutputs = new Map()) {
  const errors = [];
  try {
    for (const [rel, content] of siteContactFiles(siteDir, expectedOutputs)) errors.push(...contactViolations(rel, content));
  } catch (e) {
    errors.push("Unable to check contact information: " + e.message);
  }
  return [...new Set(errors)];
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const errors = siteContactViolations();
  if (errors.length) {
    console.error(errors.join("\n"));
    process.exit(1);
  }
  console.log("CONTACT CHECK PASSED");
}
