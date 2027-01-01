import fs from "node:fs";
const DISCLOSURE = "QSG sells this product.";
const PRODUCT = /\b(?:Watchdog|ToolGuard|SealSign|AgentCage|ModelSeal|DepFreeze|BuildGate|Evidence Vault|Complete Suite|Full Suite|Full 7-Product(?: Enclave)? Suite|Complete Bundle)\b/i;
const PRODUCT_LINK = /^(?:https?:\/\/(?:www\.)?quorumsealgroup\.com)?(?:\.{0,2}\/)*(?:(?:\.\.?)\/)*(?:watchdog|toolguard|sealsign|agentcage|modelseal|depfreeze|buildgate|evidence-vault)(?:\/(?:index\.html)?|(?=[#?]|$))(?:[?#].*)?$/i;
const PRICING_LINK = /(?:^|\/)(?:pricing|crypto-checkout)(?:\/(?:index\.html)?|(?=[?#]|$))|(?:^|\/)(?:watchdog|toolguard|sealsign|agentcage|modelseal|depfreeze|buildgate|evidence-vault)\/(?:index\.html)?#pricing/i;
const RECOMMENDATION = /\b(?:recommend(?:s|ed)?|suggest(?:s|ed)?|suggestion points to|consider(?: using)?|explore|buy|choose|pair with|use QSG|try QSG|install QSG|deploy QSG|QSG provides|install the following QSG products|evaluating QSG|editions and pricing|editions & pricing|from \$\d)\b/i;

function decode(s) {
  return String(s)
    .replace(/&#(?:x([0-9a-f]+)|([0-9]+));/gi, (_, hex, dec) => String.fromCodePoint(parseInt(hex || dec, hex ? 16 : 10)))
    .replace(/&amp;/g, "&").replace(/&nbsp;/g, " ").replace(/&quot;/g, '"');
}
function normalize(s) { return decode(s).replace(/\s+/g, " ").trim(); }
function visibleText(html) {
  return normalize(html.replace(/<[^>]*>/g, ""));
}
function mainContent(html) {
  const m = html.match(/<main\b[^>]*>([\s\S]*?)<\/main>/i);
  return (m ? m[1] : html)
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<(head|script|style|nav|header|footer)\b[^>]*>[\s\S]*?<\/\1>/gi, "");
}
function hrefs(html) {
  return [...html.matchAll(/<a\b[^>]*\bhref\s*=\s*["']([^"']+)["']/gi)].map((m) => decode(m[1]));
}
function blocks(html) {
  return html.split(/<\/?(?:p|li|ul|ol|tr|h[1-6]|article|div|section|table|td|th|dt|dd|figcaption|aside|summary|br)\b[^>]*>/i)
    .map((b) => normalize(b.replace(/<[^>]*>/g, " "))).filter(Boolean);
}
// Frozen signed fitting-room pages say "QSG sells these products." and cannot change before the key ceremony.
const FROZEN_DISCLOSURE = "QSG sells these products.";
let frozenPages = null;
function isFrozenPage(rel) {
  if (!frozenPages) {
    try {
      const manifest = JSON.parse(fs.readFileSync(new URL("../keys/fitting-rooms-v1.json", import.meta.url), "utf8"));
      frozenPages = new Set((manifest.files || []).map((f) => f.path.replace(/^\//, "")));
    } catch { frozenPages = new Set(); }
  }
  return frozenPages.has(rel);
}
function hasDisclosure(html, rel = "") {
  const text = visibleText(html);
  return text.includes(DISCLOSURE) || (isFrozenPage(rel) && text.includes(FROZEN_DISCLOSURE));
}
function blockRecommends(text) {
  return PRODUCT.test(text) && (RECOMMENDATION.test(text) || /\$\s?\d/.test(text));
}
function isPurchaseLink(url) {
  return /buy\.stripe\.com/i.test(url) || (/#pricing$/i.test(url) && PRICING_LINK.test(url)) ||
    /(?:^|\/)(?:pricing|crypto-checkout)(?:\/|$|[?#])/i.test(url);
}

// Site navigation and footers are excluded; only the page's own content counts.
export function recommendsProductHtml(html, rel = "") {
  if (rel === "404.html") return false; // Error navigation, not a product recommendation.
  const main = mainContent(html);
  const links = hrefs(main);
  if (links.some((u) => PRODUCT_LINK.test(u))) return true;
  const text = visibleText(main);
  if (PRODUCT.test(text) && links.some(isPurchaseLink) && rel !== "privacy/index.html" && rel !== "terms/index.html") return true;
  // Legal terms describe existing licenses rather than recommending a purchase.
  if (rel === "terms/index.html" || rel === "privacy/index.html") {
    return blocks(main).some((b) => PRODUCT.test(b) && RECOMMENDATION.test(b) && /\b(?:explore|buy|choose QSG|recommend(?:s|ed)? QSG)\b/i.test(b));
  }
  return blocks(main).some(blockRecommends);
}

// Editorial insights must disclose each recommendation where the reader sees it.
function editorialRecommendations(main) {
  const found = [];
  const sections = main.split(/(?=<section\b|<h2\b)/i);
  for (const section of sections) {
    if (/<h2\b[^>]*>\s*References/i.test(section)) continue;
    const editorial = blocks(section).filter((b) =>
      PRODUCT.test(b) && (
        /\b(?:recommend(?:s|ed)?|suggest(?:s|ed)?|suggestion points to|consider using|QSG provides|install the following QSG products|evaluating QSG|explore|buy|pair with|use QSG|try QSG|install QSG|deploy QSG)\b/i.test(b) ||
        /\b(?:Solo|Team|Enclave)\b[^.]{0,80}\$\s?\d/i.test(b)
      )
    );
    const purchase = hrefs(section).some(isPurchaseLink) && PRODUCT.test(visibleText(section));
    if (editorial.length || purchase) found.push({ section, example: editorial[0] || "link to product pricing" });
  }
  return found;
}

export function recommendationDisclosureViolations(rel, text) {
  const errors = [];
  const missing = (where) => errors.push("Missing sales disclosure in " + rel + ": " + where);
  if (/\.html?$/i.test(rel)) {
    const main = mainContent(text);
    if (recommendsProductHtml(text, rel) && !hasDisclosure(main, rel)) missing("page presents or recommends a QSG product");
    if (rel.startsWith("insights/")) {
      for (const item of editorialRecommendations(main)) {
        if (!hasDisclosure(item.section)) missing(item.example.slice(0, 120));
      }
      // Each individually recommended product must carry its own disclosure.
      for (const m of main.matchAll(/<li\b[^>]*>((?:(?!<li\b|<\/li>)[\s\S])*)<\/li>/gi)) {
        const b = visibleText(m[1]);
        if (/^(?:QSG\s+)?(?:Watchdog|ToolGuard|SealSign|AgentCage|ModelSeal|DepFreeze|BuildGate|Evidence Vault)\b[^:]{0,40}:/i.test(b) && !b.includes(DISCLOSURE)) {
          const before = main.slice(0, m.index);
          const parent = before.lastIndexOf("<ul");
          const intro = visibleText(before.slice(Math.max(0, parent - 500))).slice(-350);
          if (/install the following QSG products|Add Continuous Enforcement With QSG/i.test(visibleText(before.slice(Math.max(0, parent - 1200), parent)))) missing(b.slice(0, 120));
        }
      }
    }
  } else if (/\.xml$/i.test(rel) && rel !== "sitemap.xml") {
    for (const m of text.matchAll(/<(entry|item)\b[^>]*>([\s\S]*?)<\/\1>/gi)) {
      const entry = normalize(decode(m[2].replace(/<link\b[^>]*>/gi, " ").replace(/<[^>]*>/g, " ")));
      if (PRODUCT.test(entry) && /\$\s?\d/.test(entry) && !entry.includes(DISCLOSURE)) {
        missing("feed entry " + (m[2].match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || ""));
      }
    }
  } else if (/\.(txt|md)$/i.test(rel)) {
    // llms.txt and llms-full.txt already have section-level checks.
    if (rel === "llms.txt" || rel === "llms-full.txt") return errors;
    if (text.split(/\r?\n/).some((line) => PRODUCT.test(line) && RECOMMENDATION.test(line) && /\b(?:QSG|Quorum Seal Group)\b/.test(line)) && !text.includes(DISCLOSURE)) {
      missing("text recommends a QSG product");
    }
  } else if (/\.json$/i.test(rel)) {
    // Check other public JSON documents; catalogs and manifests have structured checks.
    let doc;
    try { doc = JSON.parse(text); } catch { return errors; }
    let recommends = false;
    const walk = (v) => {
      if (typeof v === "string") {
        if (PRODUCT.test(v) && /\b(?:we recommend|recommend(?:s|ed)? QSG|suggest(?:s|ed)? QSG|explore QSG|buy QSG)\b/i.test(v)) recommends = true;
      } else if (v && typeof v === "object") Object.values(v).forEach(walk);
    };
    walk(doc);
    if (recommends && !text.includes(DISCLOSURE)) missing("JSON recommends a QSG product");
  } else if (/\.js$/i.test(rel)) {
    if (/QSG (?:Watchdog|ToolGuard|SealSign|AgentCage|ModelSeal|DepFreeze|BuildGate|Evidence Vault)/.test(text) &&
        /\$\s?\d/.test(text) && !text.includes(DISCLOSURE)) {
      missing("script presents paid QSG product recommendations");
    }
  }
  return errors;
}

export function toolGuardViolations(rel, text) {
  const errors = [];
  const plain = decode(text.replace(/<\/?(?:p|li|div|section|tr|h[1-6])\b[^>]*>/gi, ". ").replace(/<[^>]*>/g, ""));
  const install = /\b(?:(?:install(?:ation)?|lifecycle|life-cycle|package|npm|dependency)[\s-]+(?:scripts?|hooks?)|postinstall|preinstall)\b/i;
  const tgLines = plain.split(/\r?\n|\\n/);
  for (let tgIndex = 0; tgIndex < tgLines.length; tgIndex++) {
    const line = tgLines[tgIndex];
    for (const sentence of line.split(/(?<=[.!?])\s+|;/)) {
      if (!/\bToolGuard\b/i.test(sentence) || !install.test(sentence)) continue;
      const tgAfter = line.slice(line.indexOf(sentence) + sentence.length) + "\n" + tgLines.slice(tgIndex + 1, tgIndex + 4).join("\n");
      if (/\?["'.,\s]*$/.test(sentence) && /^[\s.]*(?:"acceptedAnswer"\s*:\s*\{\s*"@type"\s*:\s*"Answer"\s*,\s*"text"\s*:\s*")?No\b/.test(tgAfter)) continue;
      if (/\b(?:does not|doesn't|do not|never|cannot|can not|won't)\s+(?:inspect|scan|check|analy[sz]e|handle|block|monitor|detect)[^.;]{0,50}\b(?:scripts?|hooks?|postinstall|preinstall)\b/i.test(sentence)) continue;
      if (/\b(?:scripts?|hooks?)\s+(?:findings?\s+)?do(?:es)? not point to\s+(?:QSG\s+)?ToolGuard\b/i.test(sentence)) continue;
      errors.push("ToolGuard install-script claim in " + rel + ": " + sentence.trim().slice(0, 180));
    }
  }
  return errors;
}
