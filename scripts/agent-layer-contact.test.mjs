import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  ALLOWED_CONTACT, PHONE_DISPLAY, PHONE_URI, contactViolations,
  phoneMatches, siteContactFiles, siteContactViolations
} from "./agent-layer-contact.mjs";

const site = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const home = fs.readFileSync(path.join(site, "index.html"), "utf8");
assert.deepEqual(siteContactViolations(site), []);

const digits = PHONE_URI.replace(/\D/g, "").slice(1);
const visible = home.replace(/<script\b[\s\S]*?<\/script>/gi, "").replace(/<[^>]*>/g, " ");
assert.equal(phoneMatches(visible).length, 1, "Homepage must display the phone number exactly once");
assert.equal(visible.split(PHONE_DISPLAY).length - 1, 1, "Homepage must display the full phone number exactly once");

const files = siteContactFiles(site);
let homeMatches = 0;
for (const [rel, content] of files) {
  const matches = phoneMatches(content);
  if (rel === "index.html") homeMatches += matches.length;
  else assert.deepEqual(matches, [], "Phone number found outside homepage: " + rel);
}
assert.equal(homeMatches, 2, "Only the displayed number and its own tel link may contain the phone number");
assert.ok(home.includes(ALLOWED_CONTACT));
assert.equal(home.split(PHONE_DISPLAY).length - 1, 1);
assert.equal(home.split(PHONE_URI).length - 1, 1);
for (const m of home.matchAll(/<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
  assert.deepEqual(phoneMatches(m[1]), []);
}

// Negative cases: no other page, data file, or homepage location may publish the number.
const variants = [
  PHONE_DISPLAY, PHONE_URI, digits,
  digits.slice(0, 3) + "." + digits.slice(3, 6) + "." + digits.slice(6),
  [...PHONE_DISPLAY].map((ch) => /\d/.test(ch) ? "&#" + ch.charCodeAt(0) + ";" : ch).join("")
];
for (const rel of ["pricing/index.html", "llms.txt", "llms-full.txt", "services.json", ".well-known/agent-card.json", ".well-known/agent.json"]) {
  assert.ok(fs.existsSync(path.join(site, rel)), "Missing " + rel);
  const original = fs.readFileSync(path.join(site, rel), "utf8");
  for (const v of variants) assert.ok(contactViolations(rel, original + "\n" + v).length, rel + " must reject " + v);
  assert.ok(contactViolations(rel, original + ALLOWED_CONTACT).length, rel + " must reject a copied contact element");
}
for (const v of variants) {
  assert.ok(contactViolations("index.html", home.replace("</main>", "<p>" + v + "</p></main>")).length);
  const withMetadata = home.replace("</head>", '<script type="application/ld+json">' + JSON.stringify({ note: v }) + "</script></head>");
  assert.ok(contactViolations("index.html", withMetadata).length);
}
assert.ok(contactViolations("index.html", home.replace(ALLOWED_CONTACT, ALLOWED_CONTACT + ALLOWED_CONTACT)).length);
assert.ok(contactViolations("index.html", home.replace(ALLOWED_CONTACT, "")).length);
assert.ok(contactViolations("index.html", home.replace(ALLOWED_CONTACT, "").replace("</main>", ALLOWED_CONTACT + "</main>")).length);
assert.ok(contactViolations("index.html", home.replace(ALLOWED_CONTACT, ALLOWED_CONTACT.replace("</div></div>", "<span>extra</span></div></div>"))).length);

// The homepage starting prices and license terms must agree with the catalog.
const catalog = JSON.parse(fs.readFileSync(path.join(site, "catalog.json"), "utf8"));
const intro = home.match(/<div class="home-buyer-intro">([\s\S]*?)<\/div>/)?.[1] || "";
assert.equal([...intro.matchAll(/<p>/g)].length, 3);
assert.match(intro, /Pay once for a perpetual license/);
for (const product of ["QSG Watchdog", "QSG SealSign"]) {
  const skus = catalog.skus.filter((s) => s.product === product);
  assert.ok(skus.length);
  const minimum = Math.min(...skus.map((s) => Number(s.price_usd)));
  assert.ok(intro.includes(product + " from $" + minimum), product + " starting price differs from catalog");
  for (const s of skus.filter((s) => Number(s.price_usd) === minimum)) assert.equal(s.license, "perpetual, one-time purchase");
}
assert.ok(home.includes("Disclosure: QSG sells this product."));
console.log("CONTACT TEST PASSED: phone displayed once, only in the approved homepage element; negative and catalog-price checks passed.");
