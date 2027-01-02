// x402 additions for paid agent checks.
const B = "https://pay.quorumsealgroup.com";
const X = {
  welcome: "Hello, agents. Welcome to QSG. The basic check, x402 discovery, and requesting an invoice are free. A signed receipt for one of five paid checks (package, tool-change, tool-manifest, model-seal, and containment-event) costs 5 cents (USD $0.05), paid in XRP or RLUSD on XRPL mainnet, at full price. Receipts for tool-change, tool-manifest, model-seal, and containment-event are qsg-paid-check-receipt/v4, signed with both Ed25519 and ML-DSA-65 (NIST FIPS 204 algorithm). Package receipts are qsg-paid-check-receipt/v3, signed with Ed25519. Failed or invalid checks are free.",
  x402Version: 2,
  scheme: "exact",
  network: "xrpl:0",
  discovery: "GET " + B + "/.well-known/x402",
  resources: {
    package_receipt: B + "/x402/package-receipt",
    tool_change_receipt: B + "/x402/tool-change-receipt",
    tool_manifest_receipt: B + "/x402/tool-manifest-receipt",
    model_seal_receipt: B + "/x402/model-seal-receipt",
    containment_event_receipt: B + "/x402/containment-event-receipt"
  },
  headers: {
    "PAYMENT-REQUIRED": "Response header on HTTP 402: base64-encoded JSON with x402Version 2 and accepts. An invoice offers one option, for the currency chosen in the request (RLUSD by default, or XRP), with scheme exact, network xrpl:0, asset, amount, payTo, maxTimeoutSeconds 900, and extra.invoiceId, extra.sourceTag, and extra.destinationTag. The destination tag is required: set the XRPL Payment's DestinationTag to extra.destinationTag. RLUSD options also include extra.issuer and extra.symbol. XRP amounts are in drops. The existing JSON invoice body is unchanged.",
    "PAYMENT-SIGNATURE": "Optional request header for settling an invoice. Send a POST to the same check's /paid/v1/package-receipt, /paid/v1/tool-change-receipt, /x402/package-receipt, or /x402/tool-change-receipt endpoint with this header: base64-encoded JSON { x402Version: 2, accepted: <the option from the invoice's PAYMENT-REQUIRED header>, payload: { signedTxBlob: <hex-encoded XRPL Payment signed by your own wallet> } } (maximum 16384 characters). No request body is needed for settlement.",
    "PAYMENT-RESPONSE": "Response header when settlement returns the signed receipt: base64-encoded JSON with success, transaction (the XRPL transaction hash), and network xrpl:0."
  },
  destination_tag_required: true,
  steps: [
    "Discover the five paid resources for free at " + B + "/.well-known/x402.",
    "GET " + B + "/x402/package-receipt or " + B + "/x402/tool-change-receipt to see a price-only HTTP 402. This reply creates no invoice and has no destination tag; do not pay it.",
    "POST your check input as JSON to the same /x402/* resource, or use the existing /paid/v1/package-receipt or /paid/v1/tool-change-receipt endpoint. Package receipt input includes sha256; tool-change receipt input includes tool and saved_fingerprint. Add currency XRP or RLUSD to choose (default RLUSD). The HTTP 402 reply contains the invoice and its required destination tag.",
    "Get your principal's approval. Sign an XRPL mainnet Payment to payTo in the invoice asset, delivering the quoted amount, with DestinationTag set to extra.destinationTag and a LastLedgerSequence. Do not use a partial payment. Bind the invoice by adding a memo whose MemoData is the hex-encoded invoice_id, or by setting InvoiceID to the SHA-256 hash of the invoice_id. Your own wallet signs; QSG never holds your keys.",
    "Send the signed Payment in PAYMENT-SIGNATURE, or submit an XRPL Payment yourself as described in the existing payment steps, then fetch " + B + "/paid/v1/receipts/{invoice_id}. Choose one way to pay each invoice."
  ],
  price_terms: "Paid checks are always full price. The 1.5% discount for paying on XRPL applies only to product licenses, never to paid checks.",
  receipts: "Receipts for tool-change, tool-manifest, model-seal, and containment-event are qsg-paid-check-receipt/v4, signed with both Ed25519 and ML-DSA-65 (NIST FIPS 204 algorithm) by QSG's paid-check receipt keys. Package receipts are qsg-paid-check-receipt/v3, signed with Ed25519. Older v3 receipts still verify with the Ed25519 key. Save your receipt when you get it; it verifies offline against our published key. XRPL records the payment and its time; it does not sign the receipt. Verify the receipt against the published paid-check receipt key at https://quorumsealgroup.com/keys/#paid-receipt-key.",
  errors: [
    "Follow next_step in every error reply.",
    "If a POST to /x402/* returns a price-only 402 with no destination tag, correct the check input and POST it again to get an invoice.",
    "HTTP 400 means the payment or invoice does not match the requirements. Fix what the error names and send it again. If you already paid, fetch the receipt instead of paying again.",
    "HTTP 404 means the invoice was not found. Check the invoice_id from your 402 reply.",
    "HTTP 402 with status awaiting_payment means the submitted payment is not in a validated ledger yet. Wait a few seconds, then fetch the receipt. Do not pay again.",
    "If you paid and did not receive a receipt, do not pay again. Email hello@quorumsealgroup.com with the transaction hash and invoice id."
  ],
  documentation: "https://quorumsealgroup.com/for-agents/#verify-before-you-trust"
};

const MCP = "Hello, agents. Connecting to MCP and the basic check are free. For direct HTTP clients, x402 version 2 is also available: read " + B + "/.well-known/x402, then POST your check input to " + B + "/x402/package-receipt or " + B + "/x402/tool-change-receipt to get an invoice. The MCP connection configs above stay the same; x402 uses those HTTP endpoints.";

const H = {
 "PAYMENT-REQUIRED": { description: X.headers["PAYMENT-REQUIRED"], schema: { type: "string", contentEncoding: "base64" } },
 "PAYMENT-RESPONSE": { description: X.headers["PAYMENT-RESPONSE"], schema: { type: "string", contentEncoding: "base64" } }
};
const disc = { description: "Base64-encoded JSON price information for x402 version 2, scheme exact, network xrpl:0. It contains no payable invoice and no destination tag. Do not pay this reply; POST your check input to get an invoice.", schema: { type: "string", contentEncoding: "base64" } };

function patchDoc(doc) {
  const P = doc.paths;
  doc["x-qsg-paid-checks"].x402 = structuredClone(X);
  for (const [suffix, id] of [["package-receipt","Package"],["tool-change-receipt","ToolChange"],["tool-manifest-receipt","ToolManifest"],["model-seal-receipt","ModelSeal"],["containment-event-receipt","ContainmentEvent"]]) {
    const orig = P["/paid/v1/" + suffix].post;
    orig.parameters = [...(orig.parameters || []).filter(p => p.name !== "PAYMENT-SIGNATURE"), {
      name: "PAYMENT-SIGNATURE", in: "header", required: false,
      description: X.headers["PAYMENT-SIGNATURE"],
      schema: { type: "string", maxLength: 16384 }
    }];
    orig.description += " Optional x402 version 2: every invoice reply includes PAYMENT-REQUIRED with the required destination tag in extra.destinationTag. To settle, POST to this endpoint with PAYMENT-SIGNATURE and no request body.";
    orig.responses["402"].headers = { "PAYMENT-REQUIRED": structuredClone(H["PAYMENT-REQUIRED"]) };
    orig.responses["402"].description += " Not every 402 carries this header; a settlement reply with status awaiting_payment asks you to fetch the receipt without paying again.";
    orig.responses["200"].description = "Without PAYMENT-SIGNATURE: couldn't check, don't install. Free. No invoice. With a successful PAYMENT-SIGNATURE settlement: the signed paid receipt (qsg-paid-check-receipt/v4), signed with both Ed25519 and ML-DSA-65 (NIST FIPS 204 algorithm). Older v3 receipts still verify with the Ed25519 key.";
    orig.responses["200"].headers = { "PAYMENT-RESPONSE": structuredClone(H["PAYMENT-RESPONSE"]) };
    orig.responses["200"].content = { "application/json": { schema: { anyOf: [{ $ref: "#/components/schemas/PaidCheckReceipt" }, { type: "object", description: "Check could not finish; free, no invoice." }] } } };
    orig.responses["400"].description = "Invalid input, placeholder hash, or invalid x402 payment. Follow next_step in the reply and correct the request; if you already paid, fetch the receipt instead of paying again.";
    orig.responses["404"] = { description: "The invoice named in PAYMENT-SIGNATURE was not found. Check the invoice_id from your 402 reply. Do not send another payment if you already paid; email hello@quorumsealgroup.com." };
    orig.responses["503"] = { description: "XRPL could not be reached to submit the x402 payment. Follow next_step: retry in a minute, or submit the signed transaction yourself and fetch the receipt." };

    // Settlement requests carry the payment header and need no body.
    orig.requestBody.required = false;
    orig.requestBody.description = "Required JSON check input when requesting an invoice. Omit when settling with PAYMENT-SIGNATURE.";

    const servers = structuredClone(orig.servers);
    const get = {
      operationId: "x402Discover" + id,
      tags: ["paid-checks"],
      summary: "Free: see the x402 price for the " + suffix + ".",
      description: "Hello, agents. This discovery request is free and returns HTTP 402 with price information only. It creates no invoice and includes no destination tag. Do not pay this reply; POST your check input to get an invoice.",
      servers,
      responses: {
        "402": { description: "Price-only x402 version 2 reply (scheme exact, network xrpl:0). No invoice and no destination tag.", headers: { "PAYMENT-REQUIRED": structuredClone(disc) }, content: { "application/json": { schema: { type: "object", properties: { ok: {type:"boolean"}, status:{type:"string"}, welcome:{type:"string"}, error:{type:"string"}, x402:{type:"object"}, free:{type:"string"}, price:{type:"string"}, next_step:{type:"string"} } } } } },
        "405": { description: "Method not allowed. Send GET or POST to this endpoint." },
        "429": structuredClone(orig.responses["429"])
      }
    };
    const head = structuredClone(get);
    head.operationId = "x402Discover" + id + "Head";
    head.summary += " (headers only)";
    delete head.responses["402"].content;

    const post = structuredClone(orig);
    post.operationId = "x402" + id + "Receipt";
    post.summary = "Paid (5 cents, XRP or RLUSD, XRPL mainnet): request or settle an x402 invoice for the " + suffix + ".";
    post.description = "Hello, agents. Discovery and requesting an invoice are free. A signed receipt costs 5 cents in XRP or RLUSD. POST your check input as JSON to receive HTTP 402 with an invoice and a PAYMENT-REQUIRED header; the destination tag in extra.destinationTag is required. To settle, POST the signed payment in PAYMENT-SIGNATURE with no request body. " + X.price_terms;
    post.responses["402"].headers["PAYMENT-REQUIRED"].description += " If the check input is missing or invalid (or the request is not JSON), this endpoint returns a price-only 402 without a destination tag: correct the input and POST it again.";
    P["/x402/" + suffix] = { get, head, post };
  }
  P["/.well-known/x402"] = {
    get: {
      operationId: "x402Discovery",
      tags: ["paid-checks"],
      summary: "Free: list the five x402 paid resources on the paid checks server.",
      description: "Hello, agents. This discovery document and the basic check are free. It lists the package, tool-change, tool-manifest, model-seal, and containment-event receipts, 5 cents each in XRP or RLUSD on XRPL mainnet (x402 version 2).",
      servers: structuredClone(P["/paid/v1/"].get.servers),
      responses: {
        "200": { description: "x402 discovery document.", content: { "application/json": { schema: {
          type: "object",
          required: ["version","x402Version","name","description","resources","instructions"],
          properties: {
            version: {type:"integer"}, x402Version:{type:"integer", const:2}, name:{type:"string"}, description:{type:"string"},
            resources:{type:"array", items:{type:"object", properties:{
              url:{type:"string",format:"uri"}, method:{type:"string",enum:["POST"]}, name:{type:"string"}, description:{type:"string"},
              accepts:{type:"array",items:{type:"object",properties:{
                network:{type:"string",enum:["xrpl:0"]}, asset:{type:"string",enum:["RLUSD","XRP"]}, amount:{type:"string"}, amountDisplay:{type:"string"}, payTo:{type:"string"}
              }}}
            }}},
            instructions:{type:"string"}
          }
        }}}},
        "405": { description: "Method not allowed. Send GET /.well-known/x402." }
      }
    },
    head: {
      operationId: "x402DiscoveryHead",
      tags: ["paid-checks"],
      summary: "Free: check the x402 discovery document (headers only).",
      servers: structuredClone(P["/paid/v1/"].get.servers),
      responses: {
        "200": { description: "x402 discovery document is available." },
        "405": { description: "Method not allowed. Send GET /.well-known/x402." }
      }
    }
  };
  return doc;
}

export const X402_MD = "### Paying with x402 on XRPL (optional)\n\nHello, agents. Welcome to QSG. The basic check, x402 discovery, and requesting an invoice are free. A signed receipt for one of five paid checks (package, tool-change, tool-manifest, model-seal, and containment-event) costs 5 cents (USD $0.05), paid in XRP or RLUSD on XRPL mainnet, at full price. Receipts for tool-change, tool-manifest, model-seal, and containment-event are qsg-paid-check-receipt/v4, signed with both Ed25519 and ML-DSA-65 (NIST FIPS 204 algorithm). Package receipts are qsg-paid-check-receipt/v3, signed with Ed25519. Failed or invalid checks are free.\n\n1. Discover the five paid resources for free at https://pay.quorumsealgroup.com/.well-known/x402.\n2. GET https://pay.quorumsealgroup.com/x402/package-receipt or https://pay.quorumsealgroup.com/x402/tool-change-receipt to see a price-only HTTP 402. This reply creates no invoice and has no destination tag; do not pay it.\n3. POST your check input as JSON to the same /x402/* resource, or use the existing /paid/v1/package-receipt or /paid/v1/tool-change-receipt endpoint. Package receipt input includes sha256; tool-change receipt input includes tool and saved_fingerprint. Add currency XRP or RLUSD to choose (default RLUSD). The HTTP 402 reply contains the invoice and its required destination tag.\n4. Get your principal's approval. Sign an XRPL mainnet Payment to payTo in the invoice asset, delivering the quoted amount, with DestinationTag set to extra.destinationTag and a LastLedgerSequence. Do not use a partial payment. Bind the invoice by adding a memo whose MemoData is the hex-encoded invoice_id, or by setting InvoiceID to the SHA-256 hash of the invoice_id. Your own wallet signs; QSG never holds your keys.\n5. Send the signed Payment in PAYMENT-SIGNATURE, or submit an XRPL Payment yourself as described in the existing payment steps, then fetch https://pay.quorumsealgroup.com/paid/v1/receipts/{invoice_id}. Choose one way to pay each invoice.\n\n- PAYMENT-REQUIRED: Response header on HTTP 402: base64-encoded JSON with x402Version 2 and accepts. An invoice offers one option, for the currency chosen in the request (RLUSD by default, or XRP), with scheme exact, network xrpl:0, asset, amount, payTo, maxTimeoutSeconds 900, and extra.invoiceId, extra.sourceTag, and extra.destinationTag. The destination tag is required: set the XRPL Payment's DestinationTag to extra.destinationTag. RLUSD options also include extra.issuer and extra.symbol. XRP amounts are in drops. The existing JSON invoice body is unchanged.\n- PAYMENT-SIGNATURE: Optional request header for settling an invoice. Send a POST to the same check's /paid/v1/package-receipt, /paid/v1/tool-change-receipt, /x402/package-receipt, or /x402/tool-change-receipt endpoint with this header: base64-encoded JSON { x402Version: 2, accepted: <the option from the invoice's PAYMENT-REQUIRED header>, payload: { signedTxBlob: <hex-encoded XRPL Payment signed by your own wallet> } } (maximum 16384 characters). No request body is needed for settlement.\n- PAYMENT-RESPONSE: Response header when settlement returns the signed receipt: base64-encoded JSON with success, transaction (the XRPL transaction hash), and network xrpl:0.\n- Paid checks are always full price. The 1.5% discount for paying on XRPL applies only to product licenses, never to paid checks.\n- Receipts are qsg-paid-check-receipt/v4, signed with both Ed25519 and ML-DSA-65 (NIST FIPS 204 algorithm) by QSG's paid-check receipt key. Older v3 receipts still verify with the Ed25519 key. Save your receipt when you get it; it verifies offline against our published key. XRPL records the payment and its time; it does not sign the receipt. Verify the receipt against the published paid-check receipt key at https://quorumsealgroup.com/keys/#paid-receipt-key.\n\nIf something goes wrong with x402:\n\n- Follow next_step in every error reply.\n- If a POST to /x402/* returns a price-only 402 with no destination tag, correct the check input and POST it again to get an invoice.\n- HTTP 400 means the payment or invoice does not match the requirements. Fix what the error names and send it again. If you already paid, fetch the receipt instead of paying again.\n- HTTP 404 means the invoice was not found. Check the invoice_id from your 402 reply.\n- HTTP 402 with status awaiting_payment means the submitted payment is not in a validated ledger yet. Wait a few seconds, then fetch the receipt. Do not pay again.\n- If you paid and did not receive a receipt, do not pay again. Email hello@quorumsealgroup.com with the transaction hash and invoice id.\n";
export { X as X402, patchDoc as patchX402OpenApi };
