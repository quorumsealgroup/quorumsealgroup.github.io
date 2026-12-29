/* Quorum Seal Group — crypto checkout client. No trackers, no third-party scripts. */
(function () {
  "use strict";
  var $ = function (id) { return document.getElementById(id); };
  var order = null, poll = null, timer = null, enabledAssets = [];
  var eligible = Object.create(null), checkoutAvailable = false, ordering = false, previewSeq = 0;
  var invalidSkuMessage = false;

  function selectedSku() {
    var sel = $("sku"), value = sel.value;
    if (!value || !Object.prototype.hasOwnProperty.call(eligible, value)) return "";
    var opt = sel.options[sel.selectedIndex];
    return opt && opt.value === value ? value : "";
  }

  function syncButtons() {
    var blocked = !checkoutAvailable || !selectedSku();
    $("quote-btn").disabled = blocked;
    $("order-btn").disabled = blocked || ordering;
  }

  function renderSkuStatus(show) {
    var region = $("sku-status");
    region.textContent = "";
    if (!show) return;
    var banner = document.createElement("p");
    banner.className = "banner";
    var link = document.createElement("a");
    link.href = "../pricing/";
    link.textContent = "card checkout";
    banner.appendChild(document.createTextNode("That product isn't available for XRP checkout. Choose a product or use "));
    banner.appendChild(link);
    banner.appendChild(document.createTextNode("."));
    region.appendChild(banner);
  }

  function requireSku() {
    var sku = selectedSku();
    if (!sku) {
      syncButtons();
      $("preview").textContent = "Choose a product to continue.";
      return "";
    }
    return sku;
  }

  // On quorumsealgroup.com the API lives on the delivery Worker; on the local kit it is same-origin.
  var host = location.hostname;
  var REMOTE = host === "quorumsealgroup.com" || host === "www.quorumsealgroup.com";
  var API_BASE = REMOTE ? "https://downloads.quorumsealgroup.com/crypto" : "/api";
  var P = REMOTE
    ? { catalog: "/catalog", quote: "/quote", order: "/order", status: function (id) { return "/order/" + encodeURIComponent(id); }, verify: function (id) { return "/order/" + encodeURIComponent(id) + "/verify"; } }
    : { catalog: "/catalog", quote: "/quote", order: "/order", status: function (id) { return "/order/" + encodeURIComponent(id); }, verify: function (id) { return "/order/" + encodeURIComponent(id) + "/verify"; } };

  function api(path, opts) {
    return fetch(API_BASE + path, opts).then(function (r) {
      return r.json().then(function (j) { j._status = r.status; return j; });
    });
  }
  function setText(id, v) { $(id).textContent = v == null ? "" : String(v); }
  function money(v) { return "$" + v; }
  function params() { return new URLSearchParams(location.search); }

  function applyAssetCopy() {
    var hasUsdc = enabledAssets.indexOf("USDC") !== -1;
    var onlyXrp = enabledAssets.length === 1 && enabledAssets[0] === "XRP";
    if (onlyXrp || enabledAssets.length === 0) {
      document.title = "Pay with XRP (Live Market Rate \u00b7 XRPL) | Quorum Seal Group";
      setText("page-title", "Pay with XRP (Live Market Rate \u00b7 XRPL)");
      setText("page-lead", "Pay straight from your own XRP wallet to Quorum Seal Group. The XRP amount is quoted at the live median XRP/USD market price from three public exchanges and locked for 15 minutes. Paying with XRP automatically saves 1.5% with the XRP Direct-Settlement Discount. No bank, card processor, or custodian sits in the middle.");
      $("asset-field").hidden = true;
      $("xrp-fixed").hidden = false;
    } else if (hasUsdc) {
      document.title = "Pay with XRP or USDC | Quorum Seal Group";
      setText("page-title", "Pay with XRP or USDC");
      setText("page-lead", "Pay straight from your own wallet to Quorum Seal Group. XRP amounts are quoted at the live median XRP/USD market price from three public exchanges and locked for 15 minutes, and paying with XRP automatically saves 1.5%. USDC is quoted 1:1 with USD. No bank, card processor, or custodian sits in the middle.");
      $("asset-field").hidden = false;
      $("xrp-fixed").hidden = true;
    }
  }

  function selectedAsset() {
    if ($("asset-field").hidden) return enabledAssets[0] || "XRP";
    return $("asset").value || "XRP";
  }

  var publicCatalog = fetch("../catalog.json").then(function (r) {
    if (!r.ok) throw new Error("Could not load catalog");
    return r.json();
  });

  Promise.all([api(P.catalog), publicCatalog]).then(function (results) {
    var c = results[0], pub = results[1];
    if (!pub || !Array.isArray(pub.skus)) throw new Error("Could not load catalog");
    var opts = c.paymentOptions || [];
    enabledAssets = c.assets || opts.map(function (o) { return String(o.value).split(":")[0]; }).filter(function (v, i, a) { return a.indexOf(v) === i; });
    if (!c.checkoutEnabled || opts.length === 0) {
      var dis = $("disabled");
      dis.textContent = "Crypto checkout is not activated on this server yet. Card checkout remains available on the product pages. Questions: ";
      var mail = document.createElement("a");
      mail.href = "mailto:hello@quorumsealgroup.com";
      mail.textContent = "hello@quorumsealgroup.com";
      dis.appendChild(mail);
      dis.appendChild(document.createTextNode("."));
      dis.hidden = false;
      $("order-btn").disabled = true;
      $("quote-btn").disabled = true;
    }
    applyAssetCopy();
    var query = params();
    var requested = query.getAll("sku");
    var want = requested.length ? requested[0].toUpperCase() : "";
    var published = Object.create(null);
    pub.skus.forEach(function (s) {
      if (s && typeof s.sku === "string" && s.sku && s.xrp_checkout_url && s.product !== "QSG ToolGuard" && s.sku.indexOf("QSG-TG-") !== 0) published[s.sku] = true;
    });
    var sel = $("sku");
    sel.textContent = "";
    var placeholder = document.createElement("option");
    placeholder.value = "";
    placeholder.textContent = "Choose a product";
    placeholder.defaultSelected = true;
    placeholder.selected = true;
    sel.appendChild(placeholder);
    (c.skus || []).forEach(function (s) {
      if (!s || typeof s.sku !== "string" || !published[s.sku] || eligible[s.sku]) return;
      var o = document.createElement("option");
      o.value = s.sku;
      o.textContent = s.name + " \u2014 $" + s.priceUsd;
      sel.appendChild(o);
      eligible[s.sku] = true;
    });
    var matched = want !== "" && Object.prototype.hasOwnProperty.call(eligible, want) &&
      requested.every(function (v) { return v.toUpperCase() === want; });
    sel.value = matched ? want : "";
    placeholder.defaultSelected = !matched;
    Array.prototype.forEach.call(sel.options, function (o) {
      if (o.value && o.value === sel.value) o.defaultSelected = true;
    });
    invalidSkuMessage = query.has("sku") && !matched;
    renderSkuStatus(invalidSkuMessage);
    opts.forEach(function (p) { var o = document.createElement("option"); o.value = p.value; o.textContent = p.label; $("asset").appendChild(o); });
    var promo = query.get("promo");
    if (promo) $("promo").value = promo.slice(0, 32);
    checkoutAvailable = !!(c.checkoutEnabled && opts.length);
    syncButtons();
    if (checkoutAvailable) {
      if (matched) preview();
      else $("preview").textContent = "";
    }
  }).catch(function () {
    checkoutAvailable = false;
    $("sku").value = "";
    syncButtons();
    $("preview").textContent = "Could not load the product list. Please refresh, or email hello@quorumsealgroup.com.";
  });

  $("sku").addEventListener("change", function () {
    previewSeq++;
    syncButtons();
    var sku = selectedSku();
    if (sku) {
      renderSkuStatus(false);
      $("preview").textContent = "";
      if (checkoutAvailable) preview();
    } else {
      $("sku").value = "";
      renderSkuStatus(invalidSkuMessage);
      $("preview").textContent = "";
    }
  });

  function preview() {
    var sku = requireSku();
    if (!sku || !checkoutAvailable) return;
    var seq = ++previewSeq;
    var choice = selectedAsset().split(":");
    var q = P.quote + "?sku=" + encodeURIComponent(sku) + "&promo=" + encodeURIComponent($("promo").value.trim()) + "&asset=" + encodeURIComponent(choice[0]);
    $("preview").textContent = "Fetching live market price\u2026";
    api(q).then(function (r) {
      if (seq !== previewSeq || selectedSku() !== sku) return;
      if (!r.ok) { $("preview").textContent = r.reason || "Could not quote right now."; return; }
      var t = r.name + ": ";
      if (r.asset === "XRP") {
        t += money(r.subtotalUsd) + (r.promoCode ? " (after " + r.promoCode + ")" : "") + " \u2212 " + money(r.xrpDiscountUsd) + " " + (r.xrpDiscountLabel || "XRP Direct-Settlement Discount (-1.5%)") + " = " + money(r.totalUsd);
        if (r.xrpUsd) t += " \u2248 " + r.estimatedXrp + " XRP at $" + r.xrpUsd + "/XRP (median of " + r.sourcesUsed + " exchanges)";
      } else {
        t += money(r.totalUsd) + (r.promoCode ? " (with " + r.promoCode + ")" : "") + " = " + r.totalUsd + " USDC (plus a tiny unique order suffix shown on the locked quote)";
      }
      $("preview").textContent = t + ". Preview only; the locked quote is created when you continue.";
    }).catch(function () { if (seq === previewSeq && selectedSku() === sku) $("preview").textContent = "Network error."; });
  }
  $("quote-btn").onclick = preview;

  function startCountdown(expiresAt) {
    if (timer) clearInterval(timer);
    function tick() {
      var left = expiresAt - Math.floor(Date.now() / 1000);
      if (left <= 0) {
        clearInterval(timer);
        setText("pay-countdown", "Expired");
        $("verify-status").textContent = "This quote expired. Create a new locked quote to get the current live market rate.";
        $("verify-status").className = "status-bad";
        if (poll) clearInterval(poll);
        return;
      }
      var m = Math.floor(left / 60), s = left % 60;
      setText("pay-countdown", m + ":" + (s < 10 ? "0" : "") + s);
    }
    tick();
    timer = setInterval(tick, 1000);
  }

  $("order-btn").onclick = function () {
    var sku = requireSku();
    if (!sku || !checkoutAvailable || ordering) return;
    var choice = selectedAsset().split(":");
    previewSeq++;
    ordering = true;
    $("sku").disabled = true;
    $("preview").textContent = "Locking your quote\u2026";
    syncButtons();
    api(P.order, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ sku: sku, promo: $("promo").value.trim(), asset: choice[0], network: choice[1] || undefined, email: $("email").value.trim() }) }).then(function (r) {
      ordering = false;
      $("sku").disabled = false;
      syncButtons();
      if (!r.ok) { $("preview").textContent = r.reason || "Could not create the order."; return; }
      if ((r.sku != null && r.sku !== sku) || selectedSku() !== sku) {
        order = null;
        if (poll) clearInterval(poll);
        if (timer) clearInterval(timer);
        $("pay-card").hidden = true;
        $("preview").textContent = "The order did not match the product you chose. Do not send payment. Please contact hello@quorumsealgroup.com.";
        return;
      }
      order = r;
      $("preview").textContent = "";
      setText("order-id", r.orderId);
      setText("pay-product", r.name);
      setText("pay-list", money(r.listUsd));
      var promoOff = r.listUsd && r.subtotalUsd ? (Number(r.listUsd) - Number(r.subtotalUsd)) : 0;
      $("promo-row-label").hidden = !(promoOff > 0.004);
      $("pay-promo").hidden = !(promoOff > 0.004);
      setText("promo-row-label", "Promo code " + (r.promoCode || ""));
      setText("pay-promo", "\u2212" + money(promoOff.toFixed(2)));
      setText("pay-subtotal", money(r.subtotalUsd || r.totalUsd));
      var isXrp = r.asset === "XRP";
      $("xrp-disc-label").hidden = !isXrp;
      $("pay-xrp-disc").hidden = !isXrp;
      setText("xrp-disc-label", r.xrpDiscountLabel || "XRP Direct-Settlement Discount (-1.5%)");
      setText("pay-xrp-disc", "\u2212" + money(r.xrpDiscountUsd || "0.00"));
      setText("pay-usd", money(r.totalUsd));
      setText("pay-address", r.payTo);
      setText("pay-expiry", new Date(r.expiresAt * 1000).toLocaleString());
      setText("pay-uri", r.paymentUri);
      if (isXrp) {
        setText("pay-title", "Send exactly this amount of XRP");
        setText("pay-amount", r.amountXrp + " XRP");
        $("tag-label").hidden = false;
        setText("pay-tag", r.destinationTag);
        $("pay-tag").hidden = false;
        $("pay-warning").textContent = "You must include destination tag " + r.destinationTag + ". Payments without the correct tag cannot be matched to your order. Send at least the amount shown, in one payment, before the quote expires. Rate locked at $" + r.xrpUsd + "/XRP.";
      } else {
        setText("pay-title", "Send exactly this amount of USDC on " + r.networkLabel);
        setText("pay-amount", r.amountUsdc + " USDC");
        $("tag-label").hidden = true; $("pay-tag").hidden = true;
        $("pay-warning").textContent = "Send the exact amount including all six decimals on " + r.networkLabel + " only. The last digits identify your order. Sending on a different network, or a different amount, cannot be matched automatically.";
      }
      $("pay-qr").innerHTML = r.qrSvg || "";
      $("pay-card").hidden = false;
      $("done-card").hidden = true;
      $("verify-status").textContent = "";
      $("verify-status").className = "";
      startCountdown(r.expiresAt);
      $("pay-card").scrollIntoView({ behavior: "smooth" });
      if (poll) clearInterval(poll);
      poll = setInterval(function () { verify(true); }, 20000);
    }).catch(function () {
      ordering = false;
      $("sku").disabled = false;
      syncButtons();
      $("preview").textContent = "Network error.";
    });
  };

  function verify(silent) {
    if (!order) return;
    if (!silent) $("verify-status").textContent = "Checking the ledger\u2026";
    api(P.verify(order.orderId)).then(function (r) {
      if (r.paid) {
        if (poll) clearInterval(poll);
        if (timer) clearInterval(timer);
        $("verify-status").textContent = "";
        setText("done-tx", "Transaction " + r.txHash + " confirmed" + (r.network ? " on " + r.network : "") + ".");
        var ul = $("done-files"); ul.innerHTML = "";
        (r.downloads || []).forEach(function (d) {
          var li = document.createElement("li");
          var a = document.createElement("a"); a.href = d.url; a.textContent = "Download " + d.file; a.rel = "noopener";
          li.appendChild(a);
          if (d.sha256 || d.sha512) {
            var meta = document.createElement("div");
            if (d.sha256) { var c1 = document.createElement("code"); c1.textContent = "SHA-256: " + d.sha256; meta.appendChild(c1); meta.appendChild(document.createElement("br")); }
            if (d.sha512) { var c2 = document.createElement("code"); c2.textContent = "SHA-512: " + d.sha512; meta.appendChild(c2); }
            li.appendChild(meta);
          }
          ul.appendChild(li);
        });
        $("done-card").hidden = false;
        $("done-card").scrollIntoView({ behavior: "smooth" });
      } else if (!silent || r.expired) {
        $("verify-status").textContent = r.expired ? "This quote expired. Please create a new quote." : ("Not confirmed yet: " + (r.reason || "waiting") + ". Confirmation can take a few minutes.");
        $("verify-status").className = r.expired ? "status-bad" : "";
        if (r.expired && poll) clearInterval(poll);
      }
    }).catch(function () { if (!silent) $("verify-status").textContent = "Network error while checking."; });
  }
  $("verify-btn").onclick = function () { verify(false); };
})();
