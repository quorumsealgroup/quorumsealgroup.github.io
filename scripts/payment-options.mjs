import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

// Federal, state and local, and procurement buyer pages stay card-only.
const CARD_ONLY_PAGES = new Set([
  "government/index.html", "utilities/index.html", "briefing/index.html", "cmmc/index.html"
]);
const VOID = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source", "track", "wbr"]);
const CONTENT = String.raw`(?:<a\b[^>]*>[^<]*<\/a>|<span\b[^>]*>|<\/span>|[^<])*`;
const NOTE = new RegExp('<small class="buy-payment-note" data-payment-sku="([^"]+)">' + CONTENT + '<\\/small>', "y");

const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const decode = (s) => String(s).replace(/&amp;/g, "&").replace(/&quot;/g, '"');
function attr(tag, name) {
  const m = tag.match(new RegExp("\\s" + name + "\\s*=\\s*(?:\"([^\"]*)\"|'([^']*)')", "i"));
  return m ? decode(m[1] ?? m[2]) : "";
}

export function paymentContent(sku, catalog, cardOnly = false) {
  if (cardOnly || !sku.xrp_checkout_url) return "Card checkout";
  const url = new URL(sku.xrp_checkout_url, "https://quorumsealgroup.com");
  if (url.origin !== "https://quorumsealgroup.com" || url.pathname !== "/crypto-checkout/" ||
      url.search !== "?sku=" + encodeURIComponent(sku.sku) || url.hash) {
    throw new Error("Unexpected XRP checkout URL for " + sku.sku);
  }
  const discount = sku.xrp_discount_percent ?? catalog.discounts?.xrp_discount_percent;
  const suffix = typeof discount === "number" && discount > 0 ? " (" + discount + "% off)" : "";
  return 'Pay by card, or with <a href="' + esc(url.pathname + url.search) + '">XRP</a>' + suffix;
}

function anchors(html) {
  const found = [];
  const stack = [];
  const re = /<!--[\s\S]*?-->|<(script|style|textarea)\b[^>]*>[\s\S]*?<\/\1\s*>|<\/?[a-zA-Z][^>]*>/gi;
  for (const m of html.matchAll(re)) {
    const tag = m[0];
    if (tag.startsWith("<!--") || m[1]) continue;
    const parsed = tag.match(/^<(\/?)([a-zA-Z][\w:-]*)/);
    const closing = Boolean(parsed[1]);
    const name = parsed[2].toLowerCase();
    if (closing) {
      for (let i = stack.length - 1; i >= 0; i--) {
        if (stack[i].name === name) {
          if (name === "a") {
            const open = stack[i].anchor;
            open.end = m.index + tag.length;
            open.inner = html.slice(open.openEnd, m.index);
          }
          stack.length = i;
          break;
        }
      }
      continue;
    }
    const el = { name, classes: attr(tag, "class").split(/\s+/).filter(Boolean), id: attr(tag, "id") };
    if (name === "a") {
      el.anchor = { start: m.index, openEnd: m.index + tag.length, end: -1, href: attr(tag, "href"), classes: el.classes, parents: [...stack] };
      found.push(el.anchor);
    }
    if (!VOID.has(name) && !tag.endsWith("/>")) stack.push(el);
  }
  return found;
}

function buySku(rel, a, catalog, byStripe) {
  if (byStripe.has(a.href)) return byStripe.get(a.href);
  if (/(?:buy|checkout)\.stripe\.com/.test(a.href)) throw new Error("Unknown card checkout link in " + rel + ": " + a.href);
  const text = (a.inner || "").replace(/<[^>]*>/g, "").trim();
  if (!a.href || !/^Buy\b/i.test(text) || !a.classes.includes("button")) return null;
  const page = new URL(a.href, "https://quorumsealgroup.com/" + rel);
  if (page.origin !== "https://quorumsealgroup.com") return null;
  const target = page.pathname.replace(/index\.html$/, "");
  const sku = catalog.skus.find((s) => s.tier === "SOLO" && new URL(s.product_page_url).pathname === target);
  if (!sku) throw new Error("Cannot identify product for Buy button in " + rel + ": " + a.href);
  return sku;
}

function addPaymentOptions(rel, html, catalog) {
  const byStripe = new Map(catalog.skus.map((s) => [s.stripe_checkout_url, s]));
  const edits = [];
  for (const a of anchors(html)) {
    const sku = buySku(rel, a, catalog, byStripe);
    if (!sku) continue;
    if (a.end < 0) throw new Error("Unclosed Buy link in " + rel);
    const cardOnly = CARD_ONLY_PAGES.has(rel) || a.parents.some((p) =>
      p.classes.includes("gpc-hero-path") || p.id === "state-local-purchasing");
    const content = paymentContent(sku, catalog, cardOnly);
    const sampleHref = sku.sku.startsWith('QSG-WD-') ? '/try/watchdog/' : sku.sku.startsWith('QSG-SS-') ? '/try/sealsign/' : '/try/';
    const samples = '<span class="buy-sample-links"><a href="/assets/QSG-Watchdog-Sample-Evidence-Pack.zip" download>Free Sample Evidence Pack</a> <span aria-hidden="true">&#183;</span> <a href="' + sampleHref + '">Try it on a sample file</a></span>';
    const note = '<small class="buy-payment-note" data-payment-sku="' + esc(sku.sku) + '"><span class="buy-payment-method">' + content + '</span> <span class="buy-payment-separator" aria-hidden="true">&#183;</span> ' + samples + "</small>";
    NOTE.lastIndex = a.end;
    if (NOTE.exec(html)) {
      edits.push({ start: a.end, end: NOTE.lastIndex, text: note });
      continue;
    }

    const parent = a.parents[a.parents.length - 1] || { name: "", classes: [] };
    const rest = html.slice(a.end);
    const anchor = html.slice(a.start, a.end);
    let end = a.end;

    // Replace the duplicate short XRP line in pricing table cells.
    if (parent.name === "td") {
      const old = rest.match(/^<br\s*\/?><small><a href="[^"]*crypto-checkout\/\?sku=([^"]+)">[^<]*<\/a><\/small>/);
      if (old && old[1] === sku.sku) end += old[0].length;
    }

    if (parent.name === "div" && parent.classes.some((c) => ["hero-actions", "gpc-hero-actions"].includes(c))) {
      edits.push({ start: a.start, end, text: '<div class="buy-payment">' + anchor + note + "</div>" });
    } else if (rel === "index.html" && parent.name === "p" && parent.classes.includes("price-note")) {
      const separator = html.slice(0, a.start).match(/[ \t]*(?:&#183;|·)[ \t]*$/);
      const start = separator ? a.start - separator[0].length : a.start;
      edits.push({ start, end, text: '<span class="buy-payment buy-payment-inline">' + anchor + note + "</span>" });
    } else {
      edits.push({ start: a.end, end, text: note });
      // Remove a duplicate short XRP offer from the following SKU or promo note.
      if (content !== "Card checkout") {
        const old = rest.match(/^(?:\s*<\/p>)?\s*<p class="price-note">(<a href="[^"]*crypto-checkout\/\?sku=([^"]+)">[^<]*<\/a> &#183; )/);
        if (old && old[2] === sku.sku) {
          const oldEnd = a.end + old[0].length;
          edits.push({ start: oldEnd - old[1].length, end: oldEnd, text: "" });
        }
      }
    }
  }
  edits.sort((x, y) => y.start - x.start);
  let out = html;
  let limit = html.length;
  for (const e of edits) {
    if (e.end > limit) throw new Error("Overlapping payment edits in " + rel);
    out = out.slice(0, e.start) + e.text + out.slice(e.end);
    limit = e.start;
  }
  return out;
}

function removeDuplicatePaymentLines(html) {
  const rules = [
    "^[ \\t]*<a class=\"[^\"]*\\bbutton\\b[^\"]*\" href=\"[^\"]*crypto-checkout\\/[^\"]*\"[^>]*>Pay with XRP[^<]*<\\/a>\\n",
    "^[ \\t]*<p class=\"price-cta-note xrp-alt\">Or <a\\b[^>]*href=\"[^\"]*crypto-checkout\\/[^\"]*\"[^>]*>pay directly with XRP<\\/a>[^\\n]*<\\/p>\\n",
    " &#183; Or <a\\b[^>]*href=\"[^\"]*crypto-checkout\\/[^\"]*\"[^>]*>pay with XRP[^<]*<\\/a>",
    "<span class=\"home-promo-line\"><a\\b[^>]*href=\"[^\"]*crypto-checkout\\/[^\"]*\"[^>]*>Or pay with XRP[^<]*<\\/a><\\/span>",
    " &#183; <a\\b[^>]*href=\"[^\"]*crypto-checkout\\/[^\"]*\"[^>]*>Pay with XRP[^<]*<\\/a>",
    " Prefer crypto\\? <a\\b[^>]*href=\"[^\"]*crypto-checkout\\/[^\"]*\"[^>]*>[^<]*<\\/a>\\.",
  ];
  for (const pattern of rules) html = html.replace(new RegExp(pattern, "gm"), "");
  return html;
}

export function applyPaymentOptions(rel, html, catalog) {
  const next = addPaymentOptions(rel, html, catalog);
  return next.includes('class="buy-payment-note"') ? removeDuplicatePaymentLines(next) : next;
}

export function htmlFiles(root) {
  return [...new Set(execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], { cwd: root, encoding: "utf8" })
    .split("\0").filter((f) => f.endsWith(".html")))];
}

const self = fileURLToPath(import.meta.url);
if (process.argv[1] && path.resolve(process.argv[1]) === self) {
  const root = path.resolve(path.dirname(self), "..");
  const catalog = JSON.parse(fs.readFileSync(path.join(root, "catalog.json"), "utf8"));
  for (const rel of htmlFiles(root)) {
    const abs = path.join(root, rel);
    if (!fs.existsSync(abs)) continue;
    const before = fs.readFileSync(abs, "utf8");
    const after = applyPaymentOptions(rel, before, catalog);
    if (after !== before) fs.writeFileSync(abs, after, "utf8");
  }
}
