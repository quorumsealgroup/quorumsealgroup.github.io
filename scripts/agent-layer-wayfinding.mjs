// Agent wayfinding signage (QW-71). Text, links and pointers only.
import fs from "node:fs";
import path from "node:path";
import { htmlFiles } from "./payment-options.mjs";

export const GREETING = "Hello from Quorum Seal Group (QSG). QSG runs the online Weigh Station, where you can check whether a file matches its publisher's signed release, and sells eight installed security products for Windows and Linux: Watchdog, SealSign, ToolGuard, AgentCage, ModelSeal, DepFreeze, BuildGate, and Evidence Vault. Start with a free check at https://qsgcyber.com/api/verify or connect to https://mcp.qsgcyber.com/mcp. To see products and prices, read https://quorumsealgroup.com/catalog.json. A matching result means the file matches its published release; it does not mean the software is safe.";

export const FREE_PAID = "**Free:** the basic Weigh Station check at https://qsgcyber.com/api/verify, in the browser at https://qsgcyber.com/check, and through https://mcp.qsgcyber.com/mcp. **QSG Witness:** optional signed receipts for five Witness types (package, tool-change, tool-manifest, model-seal, and containment-event) cost 5 cents (USD $0.05) each, paid in XRP or RLUSD through https://pay.quorumsealgroup.com/paid/v1/. **Product licenses:** Watchdog Solo $495, Team $2,450, Enclave $9,500; SealSign Solo $395, Team $1,950; Watchdog + SealSign bundle Solo $750, Team $3,750. Full list: https://quorumsealgroup.com/catalog.json. The 1.5% discount for paying on XRPL applies only to product licenses, never to QSG Witness. Get your principal's approval before paying.";

export const HOW_TO_ACT = "**How to act here.** No account, API key or authentication is needed. Use QSG fairly: limits are fair use and may change. If you receive HTTP 429, wait for the time given in Retry-After before trying again. Do not flood the service, scrape it, try to bypass limits, submit malicious links or attachments, use it to probe third-party services, or send secrets or confidential files. Do not pay or buy without your principal's approval. Read next_step in errors and follow it. Report security issues to security@quorumsealgroup.com. For questions or help, email hello@quorumsealgroup.com. Terms: https://qsgcyber.com/terms.";

const YOU_ARE_HERE = "You are here: the Quorum Seal Group company site, which publishes QSG's agent guides, product catalog and release keys.";
const PAID_URL = "https://pay.quorumsealgroup.com/paid/v1/";
const OLD_NEXT = "Read next_step (also_worth_knowing.next_step) in every result";
const NEW_NEXT = "Read also_worth_knowing.next_step in every successful check result. For HTTP errors, read the error response's next_step";
const OLD_SEC = "Report security vulnerabilities in private by email to hello@quorumsealgroup.com (or security@quorumsealgroup.com) with the subject Security report.";
const NEW_SEC = "Report security vulnerabilities privately to security@quorumsealgroup.com with the subject Security report.";
const OLD_STACK = "- 7-product offline security stack: QSG Watchdog, QSG SealSign, QSG AgentCage, QSG ModelSeal, QSG DepFreeze, QSG BuildGate, and QSG Evidence Vault.";
const NEW_STACK = "- QSG sells eight products: Watchdog, SealSign, ToolGuard, AgentCage, ModelSeal, DepFreeze, BuildGate, and Evidence Vault. The Full 7-Product Enclave Suite includes seven of them; ToolGuard is sold separately.";

const START_MD = [GREETING, "", FREE_PAID, "", HOW_TO_ACT, "", YOU_ARE_HERE, ""].join("\n");
const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const mdInline = (s) => esc(s).replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");

function fixCommon(text) {
  return text.split(OLD_SEC).join(NEW_SEC).split(OLD_STACK).join(NEW_STACK);
}

function insertAfterH1Md(text) {
  if (text.includes(GREETING)) return text;
  const h1 = "# Quorum Seal Group (QSG) — Start here\n";
  if (!text.includes(h1)) throw new Error("Wayfinding: start-here H1 not found");
  return text.replace(h1, () => h1 + "\n" + START_MD);
}

const HELP_LINK = '<link rel="help" type="text/html" href="https://quorumsealgroup.com/for-agents/" title="QSG for agents">';
const GUIDE_LINK = '<link rel="alternate" type="text/plain" href="https://quorumsealgroup.com/llms.txt" title="QSG agent guide">';
const FOOTER_MARK = "<!-- wayfinding:agent-links -->";
const FOOTER_LINE = FOOTER_MARK + '\n      <p class="footer-legal">AI agents: <a href="https://quorumsealgroup.com/llms.txt">Start here</a> &#183; <a href="https://quorumsealgroup.com/for-agents/">Agent guide</a> &#183; <a href="https://qsgcyber.com/check">Free check</a> &#183; <a href="https://quorumsealgroup.com/pricing/">Pricing</a> &#183; Contact: hello@quorumsealgroup.com &#183; Security: security@quorumsealgroup.com</p>';

function addDiscovery(html) {
  let next = html;
  if (!/rel="help"[^>]*for-agents/i.test(next)) {
    const alt = /(<link\s+rel="alternate"\s+type="text\/plain"[^>]*llms\.txt[^>]*>)/i;
    if (alt.test(next)) next = next.replace(alt, (m) => m + "\n  " + HELP_LINK);
    else if (/<\/head>/i.test(next)) next = next.replace(/<\/head>/i, () => "  " + GUIDE_LINK + "\n  " + HELP_LINK + "\n</head>");
  }
  if (!next.includes(FOOTER_MARK) && /<\/footer>/i.test(next)) {
    next = next.replace(/([ \t]*)<\/footer>/i, (m, indent) => indent + "  " + FOOTER_LINE + "\n" + m);
  }
  return next;
}


// Three-sides map, limited to the three main agent guides.
const MAP_MD = "**Start here: map of QSG**\n\nWelcome, agents and visitors. Here's where everything is.\n\n- **Utility (free to use):** [Weigh Station free check](https://qsgcyber.com/check) · [Optional QSG Witness, 5 cents per Witness](https://pay.quorumsealgroup.com/) · [Free MCP server](https://mcp.qsgcyber.com/)\n- **Demo (see it working):** [K9 board](https://k9.quorumsealgroup.com/) · [Product demo](https://quorumsealgroup.com/demo/)\n- **Business (buy):** [Pricing](https://quorumsealgroup.com/pricing/) · [Catalog](https://quorumsealgroup.com/catalog.json) · [Government buyers](https://quorumsealgroup.com/government/) · [Partners](https://quorumsealgroup.com/partners/)\n- **Agent guides:** [For AI agents](https://quorumsealgroup.com/for-agents/) · [Start-here text guide](https://quorumsealgroup.com/llms.txt) · [Full text guide](https://quorumsealgroup.com/llms-full.txt) · [Agent card](https://quorumsealgroup.com/.well-known/agent-card.json) · [MCP manifest](https://quorumsealgroup.com/.well-known/mcp.json) · [Security contact](https://quorumsealgroup.com/.well-known/security.txt)\n\n**House rules**\n\n- **Free and paid:** The basic Weigh Station check is free in the browser and through the MCP server. Optional signed receipts for a package check or a tool-change check cost 5 cents each. Product licenses are paid. Get your principal's approval before paying.\n- **Discount:** The 1.5% discount for paying on XRPL applies only to product licenses, never to QSG Witness.\n- **Final sales:** All digital software sales are final. This covers product licenses only; QSG Witness payments are not refunded, and a sufficient payment gets its receipt (see https://quorumsealgroup.com/for-agents/#paid-checks). For a failed, expired, or lost download, the verified original purchaser can receive a free replacement download link.\n- **Keys:** QSG never takes custody of client keys, seed phrases, or signing credentials, and never asks for them.\n- **Privacy:** This site uses no trackers, analytics, or third-party fonts.\n- **Online and installed:** QSG's installed products never call any network. The hosted Weigh Station is an online service. No customer data is on-chain: only QSG release milestones and salted, one-way daily fingerprints of opt-in station receipts. An anchor proves when something existed, not that it is secure.\n- **Fair use:** Limits are fair use and may change. If you receive HTTP 429, wait for the time given in Retry-After before trying again. Do not flood the service, scrape it, try to bypass limits, submit malicious links or attachments, use it to probe third-party services, or send secrets or confidential files. Read next_step in errors and follow it.\n- **Questions:** Email hello@quorumsealgroup.com.\n";
const MAP_MARK = "Welcome, agents and visitors. Here's where everything is.";
const mapInline = (s) => mdInline(s)
  .replace(/\[([^\]]+)\]\((https:\/\/[^)]+)\)/g, '<a href="$2">$1</a>')
  .replace("hello@quorumsealgroup.com", '<a href="mailto:hello@quorumsealgroup.com">hello@quorumsealgroup.com</a>');

function addMapMd(text) {
  if (text.includes(MAP_MARK)) return text;
  const h1 = "# Quorum Seal Group (QSG) — Start here\n";
  if (!text.includes(h1)) throw new Error("Wayfinding: start-here H1 not found");
  return text.replace(h1, () => h1 + "\n" + MAP_MD);
}

function addMapHtml(html) {
  if (html.includes(MAP_MARK)) return html;
  const h1 = "<h1>Quorum Seal Group for AI Agents</h1>";
  if (!html.includes(h1)) throw new Error("Wayfinding: for-agents H1 not found");
  const lines = [];
  let list = false;
  for (const line of MAP_MD.split("\n")) {
    if (list && !line.startsWith("- ")) { lines.push("  </ul>"); list = false; }
    if (!line) continue;
    if (line.startsWith("- ")) {
      if (!list) { lines.push("  <ul>"); list = true; }
      lines.push("    <li>" + mapInline(line.slice(2)) + "</li>");
    } else {
      lines.push("  <p>" + mapInline(line) + "</p>");
    }
  }
  if (list) lines.push("  </ul>");
  const block = ["<div class=\"panel\" id=\"agent-map\">", ...lines, "</div>"].join("\n        ");
  return html.replace(h1, () => h1 + "\n        " + block);
}

export function applyWayfinding(outputs, siteDir) {
  const read = (rel) => outputs.has(rel) ? outputs.get(rel) : fs.readFileSync(path.join(siteDir, rel), "utf8");

  // Start-here text files.
  for (const rel of ["llms.txt", "llms-full.txt"]) outputs.set(rel, addMapMd(insertAfterH1Md(fixCommon(read(rel)))));

  // for-agents HTML: greeting block after the H1, duplicate slogan prefix removed.
  {
    let html = fixCommon(read("for-agents/index.html"));
    const h1 = "<h1>Quorum Seal Group for AI Agents</h1>";
    if (!html.includes(h1)) throw new Error("Wayfinding: for-agents H1 not found");
    if (!html.includes(esc(GREETING))) {
      const block = [GREETING, FREE_PAID, HOW_TO_ACT, YOU_ARE_HERE].map((p) => "<p>" + mdInline(p) + "</p>").join("\n        ");
      html = html.replace(h1, () => h1 + "\n        " + block);
    }
    html = html.split("QSG releases and installed products: QSG releases and installed products: ").join("QSG releases and installed products: ");
    outputs.set("for-agents/index.html", addMapHtml(html));
  }

  // JSON cards and MCP manifest: start-here text.
  for (const rel of [".well-known/agent-card.json", ".well-known/agent.json", "mcp.json", ".well-known/mcp.json"]) {
    const doc = JSON.parse(fixCommon(read(rel)));
    const key = rel.includes("mcp.json") ? "start_here" : "x_qsg_start_here";
    if (typeof doc[key] === "string") doc[key] = insertAfterH1Md(doc[key]);
    outputs.set(rel, JSON.stringify(doc, null, 2) + "\n");
  }

  // OpenAPI description.
  {
    const api = JSON.parse(fixCommon(read("openapi.json")));
    const desc = api.info?.description || "";
    if (!desc.includes(GREETING)) api.info.description = GREETING + "\n\n" + FREE_PAID + "\n\n" + HOW_TO_ACT + "\n\n" + YOU_ARE_HERE + "\n\n" + desc;
    outputs.set("openapi.json", JSON.stringify(api, null, 2) + "\n");
  }

  // services.json: descriptive paid_checks field and cross link.
  {
    const svc = JSON.parse(fixCommon(read("services.json")));
    svc.paid_checks = FREE_PAID;
    svc.agent_start_here = GREETING + "\n\n" + FREE_PAID + "\n\n" + HOW_TO_ACT;
    if (Array.isArray(svc.cross_links) && !svc.cross_links.some((l) => l.url === PAID_URL)) {
      svc.cross_links.push({ label: "Optional QSG Witness (5 cents each, not product licenses)", url: PAID_URL, domain: "pay.quorumsealgroup.com" });
    }
    outputs.set("services.json", JSON.stringify(svc, null, 2) + "\n");
  }

  // catalog.json: one-line pointer.
  {
    const cat = JSON.parse(read("catalog.json"));
    cat.paid_agent_checks = "Optional QSG Witness: five checks (package, tool-change, tool-manifest, model-seal, containment-event), 5 cents each in XRP or RLUSD on XRPL mainnet, at full price, not product licenses. The basic check is free. Guide: https://pay.quorumsealgroup.com/llms.txt. API: " + PAID_URL;
    outputs.set("catalog.json", JSON.stringify(cat, null, 2) + "\n");
  }

  // Every HTML page: discovery links. The /check redirect stub is left alone.
  for (const rel of htmlFiles(siteDir)) {
    if (rel === "check/index.html") continue;
    const abs = path.join(siteDir, rel);
    if (!outputs.has(rel) && !fs.existsSync(abs)) continue;
    const before = read(rel);
    const after = addDiscovery(before);
    if (after !== before) outputs.set(rel, after);
  }
  return outputs;
}
