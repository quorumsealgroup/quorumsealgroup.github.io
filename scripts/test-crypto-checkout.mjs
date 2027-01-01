import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const site = path.resolve(process.env.QSG_SITE_DIR || path.join(path.dirname(fileURLToPath(import.meta.url)), ".."));
const out = process.env.QSG_SCREENSHOT_DIR || "";
const catalog = JSON.parse(fs.readFileSync(path.join(site, "catalog.json"), "utf8"));
const eligible = catalog.skus.filter((s) => Boolean(s.xrp_checkout_url));
const toolguard = catalog.skus.filter((s) => String(s.sku).startsWith("QSG-TG-"));
const notEligible = catalog.skus.filter((s) => !s.xrp_checkout_url);
assert.equal(catalog.skus.length, 27);
assert.equal(eligible.length, 27);
assert.equal(notEligible.length, 0);
assert.equal(toolguard.length, 3);
for (const s of toolguard) assert.equal(s.xrp_checkout_url, "https://quorumsealgroup.com/crypto-checkout/?sku=" + s.sku);
const MESSAGE = "That product isn't available for XRP checkout. Choose a product or use card checkout.";

const require = createRequire(import.meta.url);
function loadPlaywright() {
  const candidates = [process.env.QSG_PLAYWRIGHT_MODULE, "playwright", "playwright-core"].filter(Boolean);
  for (const c of candidates) {
    try { return require(c); } catch (e) { if (e.code !== "MODULE_NOT_FOUND") throw e; }
  }
  for (const py of ["python3"]) {
    try {
      const dir = execFileSync(py, ["-c", "import pathlib, playwright; print(pathlib.Path(playwright.__file__).parent / 'driver' / 'package')"], { encoding: "utf8" }).trim();
      return require(dir);
    } catch (e) {
      if (!e.status && e.code !== "ENOENT") throw e;
    }
  }
  throw new Error("Playwright is required. Set QSG_PLAYWRIGHT_MODULE to its module path.");
}
const { chromium } = loadPlaywright();

const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".png": "image/png", ".svg": "image/svg+xml", ".ico": "image/x-icon", ".woff2": "font/woff2" };
const server = http.createServer((req, res) => {
  try {
    const u = new URL(req.url, "http://localhost");
    if (u.pathname.startsWith("/api/")) { res.writeHead(500); res.end("API requests must be intercepted"); return; }
    let file = path.resolve(site, "." + decodeURIComponent(u.pathname));
    if (file !== site && !file.startsWith(site + path.sep)) { res.writeHead(403); res.end(); return; }
    if (fs.statSync(file).isDirectory()) file = path.join(file, "index.html");
    res.writeHead(200, { "content-type": types[path.extname(file)] || "application/octet-stream" });
    fs.createReadStream(file).pipe(res);
  } catch { if (!res.headersSent) res.writeHead(404); res.end(); }
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${server.address().port}`;

let passed = 0, failed = 0, assertions = 0;
const browserOptions = { headless: true };
if (process.env.QSG_CHROME) browserOptions.executablePath = process.env.QSG_CHROME;
else if (fs.existsSync("/usr/bin/google-chrome")) browserOptions.executablePath = "/usr/bin/google-chrome";
const browser = await chromium.launch(browserOptions);
const contexts = new Map();
const incidents = [];

function check(actual, expected, label) {
  assertions++;
  assert.deepEqual(actual, expected, label);
}
function ok(v, label) {
  assertions++;
  assert.ok(v, label);
}

async function context(width = 1280) {
  if (contexts.has(width)) return contexts.get(width);
  const ctx = await browser.newContext({
    viewport: { width, height: width === 390 ? 844 : 900 },
    reducedMotion: "reduce",
    serviceWorkers: "block"
  });
  await ctx.route("**/*", (route) => {
    incidents.push("Unexpected unblocked request outside page handler: " + route.request().url().slice(0, 150));
    return route.abort();
  });
  contexts.set(width, ctx);
  return ctx;
}

const priced = (s) => ({
  ok: true, sku: s.sku, name: s.name,
  listUsd: s.price_usd.toFixed(2), subtotalUsd: s.price_usd.toFixed(2),
  xrpDiscountUsd: (Math.floor(s.price_usd * 100 * 0.015) / 100).toFixed(2),
  totalUsd: ((s.price_usd * 100 - Math.floor(s.price_usd * 100 * 0.015)) / 100).toFixed(2),
  asset: "XRP"
});

async function open(query, options = {}) {
  const ctx = await context(options.width || 1280);
  const p = await ctx.newPage();
  const state = { page: p, quotes: [], orders: [], errors: [], unexpected: [] };
  p.on("pageerror", (e) => state.errors.push(String(e)));
  p.on("dialog", async (d) => { state.errors.push("Unexpected dialog"); await d.dismiss(); });
  await p.route("**/*", async (route) => {
    const req = route.request();
    const u = new URL(req.url());
    const json = (body, status = 200) => route.fulfill({
      status, contentType: "application/json", body: JSON.stringify(body),
      headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "content-type", "access-control-allow-methods": "GET,POST,OPTIONS" }
    });
    const apiPath =
      u.origin === base && u.pathname.startsWith("/api/") ? u.pathname.slice(4) :
      u.origin === "https://downloads.quorumsealgroup.com" && u.pathname.startsWith("/crypto/") ? u.pathname.slice(7) : null;

    if (apiPath !== null) {
      if (req.method() === "OPTIONS") return json({});
      if (apiPath === "/catalog") {
        if (options.catalogFails) return route.abort();
        const list = options.omitToolguard ? eligible.filter((s) => !String(s.sku).startsWith("QSG-TG-")) : eligible;
        return json({
          ok: true, checkoutEnabled: !options.disabled,
          skus: list.map((s) => ({ sku: s.sku, name: s.name, product: s.product, priceUsd: s.price_usd.toFixed(2) })),
          paymentOptions: options.disabled ? [] : [{ value: "XRP", label: "XRP" }],
          assets: options.disabled ? [] : ["XRP"]
        });
      }
      if (apiPath === "/quote") {
        const sku = u.searchParams.get("sku");
        state.quotes.push(sku);
        if (options.delayQuote) await options.delayQuote(sku);
        const s = eligible.find((x) => x.sku === sku);
        return s ? json(priced(s)) : json({ ok: false, reason: "unknown sku" }, 400);
      }
      if (apiPath === "/order") {
        const body = JSON.parse(req.postData() || "{}");
        state.orders.push(body);
        if (options.delayOrder) await options.delayOrder;
        const s = eligible.find((x) => x.sku === body.sku);
        if (!s) return json({ ok: false, reason: "unknown sku" }, 400);
        const responseSku = options.mismatch ? eligible.find((x) => x.sku !== s.sku).sku : s.sku;
        return json({
          ...priced(s), sku: responseSku, orderId: "mock-order", payTo: "mock-address",
          expiresAt: Math.floor(Date.now() / 1000) + 900, paymentUri: "mock:payment",
          amountXrp: "1", destinationTag: 1, xrpUsd: "1", qrSvg: ""
        });
      }
      return json({ ok: true, paid: false });
    }

    if (u.pathname === "/catalog.json" && options.publicFails) return json({}, 503);

    if (options.remote && u.hostname === "quorumsealgroup.com") {
      const response = await route.fetch({ url: base + u.pathname + u.search });
      return route.fulfill({ response });
    }
    if (u.origin === base) return route.continue();
    state.unexpected.push(req.url().slice(0, 200));
    return route.abort();
  });
  const url = (options.remote ? "https://quorumsealgroup.com" : base) + "/crypto-checkout/" + query;
  await p.goto(url, { waitUntil: "networkidle" });
  return state;
}

async function close(s) {
  try {
    check(s.errors, [], "page errors");
    check(s.unexpected, [], "unexpected external requests");
  } finally { await s.page.close(); }
}

async function run(name, fn) {
  try {
    await fn();
    passed++;
    console.log("PASS " + name);
  } catch (e) {
    failed++;
    console.error("FAIL " + name + ": " + (e.stack || e));
    for (const ctx of contexts.values()) for (const p of ctx.pages()) await p.close();
  }
}

const skuQuery = (v) => "?sku=" + encodeURIComponent(v);

async function forceActions(s) {
  await s.page.evaluate(() => {
    for (const id of ["quote-btn", "order-btn"]) {
      const b = document.getElementById(id);
      b.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      if (typeof b.onclick === "function") b.onclick.call(b, new Event("click"));
    }
  });
  await s.page.waitForLoadState("networkidle");
}

async function assertUnselected(s, error) {
  const v = await s.page.evaluate(() => ({
    value: document.getElementById("sku").value,
    text: document.getElementById("sku").selectedOptions[0]?.textContent,
    quoteDisabled: document.getElementById("quote-btn").disabled,
    orderDisabled: document.getElementById("order-btn").disabled,
    preview: document.getElementById("preview").textContent,
    paymentHidden: document.getElementById("pay-card").hidden,
    status: document.getElementById("sku-status")?.textContent,
    role: document.getElementById("sku-status")?.getAttribute("role"),
    link: document.querySelector("#sku-status a")?.getAttribute("href"),
    links: [...document.querySelectorAll("#sku-status a")].map((a) => a.getAttribute("href"))
  }));
  check(v.value, "", "no SKU selected");
  check(v.text, "Choose a product", "placeholder");
  check(v.quoteDisabled, true, "quote disabled");
  check(v.orderDisabled, true, "order disabled");
  check(v.preview, "", "no price displayed");
  check(v.paymentHidden, true, "payment hidden");
  check(v.role, "status", "accessible status region");
  check(v.status, error ? MESSAGE : "", "status message");
  if (error) check(v.link, "../pricing/", "card checkout link");
  else check(v.links, [], "no error link");
  check(s.quotes, [], "no automatic quote");
  await forceActions(s);
  check(s.quotes, [], "no forced quote");
  check(s.orders, [], "no forced order");
  check(await s.page.locator("#pay-card").isHidden(), true, "payment still hidden");
}

async function assertSelected(s, item) {
  const p = s.page;
  await p.waitForFunction((name) => document.getElementById("preview").textContent.startsWith(name + ": "), item.name);
  check(await p.locator("#sku").inputValue(), item.sku, "selected SKU");
  check(await p.locator("#sku option:checked").textContent(), item.name + " — $" + item.price_usd.toFixed(2), "selected product and price");
  const preview = await p.locator("#preview").textContent();
  ok(preview.includes("$" + item.price_usd.toFixed(2)), "preview contains list price: " + preview);
  ok(preview.includes("$" + priced(item).totalUsd), "preview contains total: " + preview);
  check(s.quotes.at(-1), item.sku, "quote SKU");
  check(await p.locator("#order-btn").isEnabled(), true, "order enabled");
  check(await p.locator("#quote-btn").isEnabled(), true, "quote enabled");
  check(await p.evaluate(() => document.getElementById("sku-status")?.textContent || ""), "", "no error");
}

async function createOrder(s, item) {
  const p = s.page;
  await p.locator("#email").fill("buyer@example.invalid");
  await p.locator("#order-btn").click();
  await p.locator("#pay-card").waitFor({ state: "visible" });
  check(s.orders.at(-1).sku, item.sku, "order SKU");
  check(await p.locator("#pay-product").textContent(), item.name, "order product");
  check(await p.locator("#pay-list").textContent(), "$" + item.price_usd.toFixed(2), "order price");
  check(await p.locator("#pay-usd").textContent(), "$" + priced(item).totalUsd, "order total");
}

try {
  await run("no sku parameter", async () => {
    const s = await open("");
    await assertUnselected(s, false);
    await close(s);
  });
  await run("other parameters do not choose a product", async () => {
    const s = await open("?product=" + eligible[0].sku + "&promo=TEST&id=" + eligible[0].sku);
    await assertUnselected(s, false);
    await close(s);
  });
  await run("unknown sku", async () => {
    const s = await open(skuQuery("QSG-UNKNOWN-999"));
    await assertUnselected(s, true);
    await close(s);
  });
  for (const item of toolguard) {
    await run("ToolGuard XRP-eligible " + item.sku, async () => {
      const s = await open(skuQuery(item.sku));
      await assertSelected(s, item);
      check(s.orders.length, 0, "no automatic order");
      await createOrder(s, item);
      check(s.orders.length, 1, "one mocked order");
      await close(s);
    });
    await run("ToolGuard lowercase SKU " + item.sku, async () => {
      const s = await open(skuQuery(item.sku.toLowerCase()));
      await assertSelected(s, item);
      await close(s);
    });
  }
  await run("payment catalog without ToolGuard does not offer ToolGuard", async () => {
    const s = await open(skuQuery(toolguard[0].sku), { omitToolguard: true });
    await assertUnselected(s, true);
    await close(s);
  });

  const malformed = [
    ["script tag", skuQuery("<script>")],
    ["script payload", skuQuery("<script>window.__injected=1</script>")],
    ["image payload", skuQuery('<img src=x onerror="window.__injected=1">')],
    ["empty", "?sku="],
    ["bare sku", "?sku"],
    ["very long", skuQuery("A".repeat(10000))],
    ["valid sku with suffix", skuQuery(eligible[1].sku + "A".repeat(1000))],
    ["whitespace", skuQuery(" ")],
    ["padded valid sku", skuQuery(" " + eligible[1].sku + " ")],
    ["null character", skuQuery("\0")],
    ["invalid percent encoding", "?sku=%E0%A4%A"],
    ["double encoding", skuQuery(encodeURIComponent("<script>"))],
    ["prototype constructor", skuQuery("constructor")],
    ["prototype proto", skuQuery("__proto__")],
    ["conflicting duplicate parameters", skuQuery(eligible[1].sku) + "&sku=unknown"],
    ["mistyped sku", skuQuery(eligible[2].sku.replace("0", "O") + "-bad")]
  ];
  for (const [name, query] of malformed) {
    await run("malformed: " + name, async () => {
      const s = await open(query);
      await assertUnselected(s, true);
      check(await s.page.evaluate(() => !!window.__injected), false, "no injected execution");
      check(await s.page.locator('#form-card script, #form-card img').count(), 0, "no injected elements");
      const overflow = await s.page.evaluate(() => Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - innerWidth);
      ok(overflow <= 0, "no overflow");
      await close(s);
    });
  }

  for (const item of eligible) {
    await run("valid XRP SKU " + item.sku, async () => {
      const s = await open(skuQuery(item.sku));
      await assertSelected(s, item);
      check(s.orders.length, 0, "no automatic order");
      await createOrder(s, item);
      check(s.orders.length, 1, "one mocked order");
      await close(s);
    });
  }

  await run("lowercase valid SKU remains supported", async () => {
    const item = eligible[2];
    const s = await open(skuQuery(item.sku.toLowerCase()));
    await assertSelected(s, item);
    await close(s);
  });

  await run("production host uses mocked payment endpoints", async () => {
    const bad = await open(skuQuery("QSG-UNKNOWN-999"), { remote: true });
    await assertUnselected(bad, true);
    await close(bad);
    const tg = await open(skuQuery(toolguard[2].sku), { remote: true });
    await assertSelected(tg, toolguard[2]);
    await createOrder(tg, toolguard[2]);
    await close(tg);
    const good = await open(skuQuery(eligible[2].sku), { remote: true });
    await assertSelected(good, eligible[2]);
    await createOrder(good, eligible[2]);
    await close(good);
  });

  for (const [name, query] of [["missing", ""], ["invalid", skuQuery("unknown")]]) {
    await run("buyer can explicitly choose after " + name + " SKU", async () => {
      const s = await open(query);
      const p = s.page;
      check(await p.locator("#sku option").evaluateAll((os) => os.map((o) => o.value)), ["", ...eligible.map((x) => x.sku)]);
      await p.locator("#sku").selectOption(eligible[3].sku);
      await assertSelected(s, eligible[3]);
      await p.locator("#sku").selectOption("");
      s.quotes.length = 0;
      await assertUnselected(s, name === "invalid");

      // Even a tampered select value cannot create a quote or order.
      await p.evaluate((sku) => {
        const o = new Option("Tampered", sku);
        const sel = document.getElementById("sku");
        sel.appendChild(o);
        sel.value = sku;
      }, "QSG-UNKNOWN-999");
      await p.evaluate(() => {
        document.getElementById("quote-btn").onclick();
        document.getElementById("order-btn").onclick();
      });
      await p.waitForLoadState("networkidle");
      check(s.quotes, []);
      check(s.orders, []);

      await p.locator("#sku").selectOption(eligible[4].sku);
      await assertSelected(s, eligible[4]);
      await createOrder(s, eligible[4]);
      await close(s);
    });
  }

  await run("reload restores only the SKU from the URL", async () => {
    const s = await open("");
    await s.page.locator("#sku").selectOption(eligible[1].sku);
    await s.page.reload({ waitUntil: "networkidle" });
    s.quotes.length = 0;
    await assertUnselected(s, false);
    await close(s);
  });

  await run("late quote cannot overwrite the newly chosen product", async () => {
    let release;
    const gate = new Promise((r) => { release = r; });
    const ctxPromise = open(skuQuery(eligible[0].sku), {
      delayQuote: async (sku) => { if (sku === eligible[0].sku) await gate; }
    });
    let p;
    try {
      const ctx = await context();
      for (let i = 0; i < 100 && !p; i++) {
        p = ctx.pages().at(-1);
        if (!p) await new Promise((r) => setTimeout(r, 20));
      }
      ok(p, "checkout page opened");
      await p.waitForFunction(() => document.getElementById("sku").options.length === 28, null, { timeout: 5000 });
      await p.locator("#sku").selectOption("");
    } finally {
      release();
    }
    const s = await ctxPromise;
    await p.waitForLoadState("networkidle");
    s.quotes.length = 0;
    await assertUnselected(s, false);
    await close(s);
  });

  await run("mismatched order response does not show payment details", async () => {
    const s = await open(skuQuery(eligible[2].sku), { mismatch: true });
    await s.page.locator("#email").fill("buyer@example.invalid");
    await s.page.locator("#order-btn").click();
    await s.page.waitForFunction(() => document.getElementById("preview").textContent.includes("did not match"));
    check(await s.page.locator("#pay-card").isHidden(), true);
    await close(s);
  });

  await run("selection is locked while an order is pending", async () => {
    let release;
    const delayOrder = new Promise((r) => { release = r; });
    const s = await open(skuQuery(eligible[2].sku), { delayOrder });
    await s.page.locator("#order-btn").click();
    check(await s.page.locator("#sku").isDisabled(), true);
    await s.page.evaluate(() => document.getElementById("order-btn").onclick());
    release();
    await s.page.locator("#pay-card").waitFor({ state: "visible" });
    check(s.orders.length, 1);
    check(await s.page.locator("#sku").isEnabled(), true);
    await close(s);
  });

  for (const [name, options] of [
    ["checkout disabled", { disabled: true }],
    ["payment catalog failure", { catalogFails: true }],
    ["public catalog failure", { publicFails: true }]
  ]) {
    await run(name, async () => {
      const s = await open(skuQuery(eligible[2].sku), options);
      check(await s.page.locator("#order-btn").isDisabled(), true);
      check(await s.page.locator("#quote-btn").isDisabled(), true);
      if (options.disabled) {
        await s.page.locator("#sku").selectOption(eligible[3].sku);
        check(await s.page.locator("#order-btn").isDisabled(), true);
      } else {
        check(await s.page.locator("#sku").inputValue(), "");
      }
      await forceActions(s);
      check(s.orders, []);
      check(s.quotes, []);
      await close(s);
    });
  }

  await run("email field, receipt notices, and CSP-safe markup remain", async () => {
    const s = await open(skuQuery("unknown"));
    const html = fs.readFileSync(path.join(site, "crypto-checkout/index.html"), "utf8");
    check(await s.page.locator("#email").count(), 1);
    for (const id of ["crypto-download-notice", "crypto-done-download-notice"]) {
      ok((await s.page.locator("#" + id).textContent()).includes("Save or bookmark that page."), id);
    }
    check(await s.page.locator("#sku-status a").getAttribute("href"), "../pricing/");
    check(await s.page.locator("[style], script:not([src]):not([type='application/ld+json'])").count(), 0);
    check(await s.page.evaluate(() => [...document.querySelectorAll("*")].flatMap((e) => [...e.attributes].filter((a) => /^on/i.test(a.name)).map((a) => a.name))), []);
    ok(html.includes('id="email"'));
    await s.page.locator("#sku-status a").click();
    await s.page.waitForURL((u) => new URL(u).pathname === "/pricing/");
    await close(s);
  });

  for (const width of [1440, 1280, 1100, 390]) {
    for (const [stateName, query] of [
      ["error", skuQuery("QSG-UNKNOWN-999")],
      ["valid", skuQuery(eligible[2].sku)],
      ["missing", ""],
      ["long", skuQuery("X".repeat(10000))]
    ]) {
      await run(`layout ${width}px ${stateName}`, async () => {
        const s = await open(query, { width });
        const m = await s.page.evaluate(() => {
          const nav = [...document.querySelectorAll(".desktop-nav > a, .desktop-nav > .nav-resources > button")];
          const rects = nav.map((e) => e.getBoundingClientRect()).filter((r) => r.width > 0 && r.height > 0);
          const centers = rects.map((r) => r.top + r.height / 2);
          return {
            overflow: Math.max(0, Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - innerWidth),
            count: rects.length,
            single: rects.every((r) => r.height <= 44) && (centers.length === 0 || Math.max(...centers) - Math.min(...centers) < 8)
          };
        });
        check(m.overflow, 0, "overflow pixels");
        if (width >= 1100) {
          ok(m.count > 0, "desktop navigation visible");
          ok(m.single, "single-line navigation");
        }
        console.log(`  width=${width} state=${stateName} overflow=${m.overflow}px navItems=${m.count} singleLine=${m.single}`);
        if (out && (stateName === "error" || stateName === "valid")) {
          fs.mkdirSync(out, { recursive: true });
          await s.page.screenshot({ path: path.join(out, `checkout-${stateName}-${width}.png`), fullPage: true });
          await s.page.locator("#form-card").screenshot({ path: path.join(out, `checkout-${stateName}-${width}-form.png`) });
        }
        await close(s);
      });
    }
  }
} finally {
  await browser.close();
  await new Promise((r) => server.close(r));
}
if (incidents.length) {
  failed++;
  console.error(incidents);
}
console.log(`Checkout tests: ${passed} passed, ${failed} failed, ${passed + failed} total; ${assertions} assertions.`);
process.exitCode = failed ? 1 : 0;
