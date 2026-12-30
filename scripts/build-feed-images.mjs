#!/usr/bin/env node
// Build the product-feed cards and the Watchdog social preview locally.
// Requires sharp and Python 3 with Pillow. Usage:
//   NODE_PATH=/path/to/node_modules node scripts/build-feed-images.mjs
// Or set SHARP_MODULE to the absolute path of a sharp installation.
// Fonts: local Inter and IBM Plex Mono (Liberation Sans / Mono are fallbacks).
import fs from "node:fs";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const sharp = require(process.env.SHARP_MODULE || "sharp");
const dir = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(dir, "..");
const assets = path.join(dir, "feed-images");
const read = (p) => fs.readFileSync(p, "utf8");

const families = [
  ["watchdog", "QSG Watchdog"],
  ["sealsign", "QSG SealSign"],
  ["toolguard", "QSG ToolGuard"],
  ["agentcage", "QSG AgentCage"],
  ["modelseal", "QSG ModelSeal"],
  ["depfreeze", "QSG DepFreeze"],
  ["buildgate", "QSG BuildGate"],
  ["evidence-vault", "QSG Evidence Vault"],
  ["complete-bundle", "QSG Complete Bundle", ["QSG Complete", "Bundle"]],
  ["complete-suite-enclave", "QSG Complete Suite Enclave", ["QSG Complete", "Suite Enclave"]],
  ["full-7-product-enclave", "QSG Full 7-Product Enclave Suite", ["QSG Full 7-Product", "Enclave Suite"]]
];

const css = read(path.join(root, "styles.css"));
const colors = {};
for (const key of ["obsidian", "charcoal", "panel-2", "text", "brass", "brass-bright", "brass-dim"]) {
  const match = css.match(new RegExp("--" + key + ":\\s*(#[0-9a-fA-F]{3,8})\\s*;"));
  if (!match) throw new Error("Missing CSS color: " + key);
  colors[key] = match[1];
}
const escape = (s) => String(s).replace(/[&<>"']/g, (c) => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;"
}[c]));

const catalog = JSON.parse(read(path.join(root, "catalog.json")));
for (const [slug, name] of families) {
  const entries = catalog.skus.filter((s) => s.product === name);
  if (!entries.length) throw new Error("Product missing from catalog.json: " + name);
  if (fs.existsSync(path.join(root, slug, "index.html"))) {
    if (!entries.some((s) => s.product_page_url === "https://quorumsealgroup.com/" + slug + "/")) {
      throw new Error("Product slug does not match catalog: " + slug);
    }
  } else if (!["complete-bundle", "complete-suite-enclave", "full-7-product-enclave"].includes(slug)) {
    throw new Error("Product page missing: " + slug);
  }
}

// The original 1024 x 1024 logo that the live site logo was exported from.
// Crop the surrounding margin and fade its edge, as in the original export.
const source = await sharp(path.join(assets, "qsg-logo-official.png"))
  .extract({ left: 140, top: 122, width: 744, height: 744 })
  .ensureAlpha().raw().toBuffer({ resolveWithObject: true });
const { width: sw, height: sh } = source.info;
for (let y = 0; y < sh; y++) {
  for (let x = 0; x < sw; x++) {
    const d = Math.hypot(x + 0.5 - sw / 2, y + 0.5 - sh / 2);
    const t = Math.max(0, Math.min(1, (d - 350) / 20));
    source.data[(y * sw + x) * 4 + 3] = Math.round(255 * (1 - t * t * (3 - 2 * t)));
  }
}

async function render(template, values, output) {
  const svg = template.replace(/\{\{([a-z0-9-]+)\}\}/g, (_, key) => {
    if (key in colors) return colors[key];
    if (!(key in values)) throw new Error("Unknown template value: " + key);
    return key === "title" ? values[key] : escape(values[key]);
  });
  const imageTag = svg.match(/<image\b[^>]*\/>/)[0];
  const attr = (name) => Number(imageTag.match(new RegExp("\\b" + name + '="([0-9]+)"'))[1]);
  const size = attr("width");
  if (size > sw || size !== attr("height")) throw new Error("Logo would be upscaled");
  const logo = await sharp(source.data, { raw: { width: sw, height: sh, channels: 4 } })
    .resize(size, size, { kernel: "lanczos3" }).png().toBuffer();

  // Render the logo separately so the original raster is downscaled exactly once.
  // All template foreground elements follow the image; preceding elements are background.
  const split = svg.indexOf(imageTag);
  const header = svg.slice(0, svg.indexOf(">") + 1);
  const background = svg.slice(0, split) + "</svg>";
  const foreground = header + svg.slice(split + imageTag.length);
  const overlays = [
    { input: logo, left: attr("x"), top: attr("y") },
    { input: await sharp(Buffer.from(foreground)).png().toBuffer(), left: 0, top: 0 }
  ];
  const composed = await sharp(Buffer.from(background)).composite(overlays).png().toBuffer();
  const rgb = await sharp(composed).removeAlpha().png().toBuffer();
  // Pillow compresses the subtle texture of the original logo more efficiently.
  const optimized = execFileSync("python3", ["-c", [
    "import io, sys",
    "from PIL import Image",
    "im = Image.open(io.BytesIO(sys.stdin.buffer.read())).convert('RGB')",
    "q = im.quantize(colors=128, method=Image.Quantize.FASTOCTREE, dither=Image.Dither.NONE)",
    "out = io.BytesIO()",
    "q.save(out, 'PNG', optimize=True)",
    "sys.stdout.buffer.write(out.getvalue())"
  ].join("\n")], { input: rgb, maxBuffer: 20 * 1024 * 1024 });
  const result = optimized;
  if (result.length > 200 * 1000) throw new Error(output + " exceeds 200 KB: " + result.length);
  fs.mkdirSync(path.dirname(path.join(root, output)), { recursive: true });
  fs.writeFileSync(path.join(root, output), result);
  const meta = await sharp(result).metadata();
  console.log(output + " " + meta.width + "x" + meta.height + " " + result.length + " bytes");
}

const card = read(path.join(assets, "product-card.svg"));
for (const [slug, name, wrapped] of families) {
  const lines = wrapped || [name];
  const fontSize = lines.length > 1 ? 88 : Math.min(104, Math.floor(1400 / name.length));
  const first = lines.length > 1 ? 880 : 928;
  const title = '<text text-anchor="middle" font-family="Inter, Liberation Sans, sans-serif" font-size="' +
    fontSize + '" font-weight="700" letter-spacing="-1.5" fill="' + colors.text + '">' +
    lines.map((line, i) => '<tspan x="600" y="' + (first + i * 104) + '">' + escape(line) + "</tspan>").join("") +
    "</text>";
  await render(card, {
    name,
    title,
    divider: lines.length > 1 ? 1030 : 986,
    "platform-y": lines.length > 1 ? 1100 : 1064
  }, "assets/feed/" + slug + ".png");
}
await render(read(path.join(assets, "watchdog-social.svg")), { name: "QSG Watchdog" }, "watchdog/og-watchdog.png");
