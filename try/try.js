/* QSG Fitting Rooms — Deterministic Match Engine (/try/)
   Reads /try/mapping.json (same-origin). Zero cookies, zero storage, zero trackers. */
(function () {
  "use strict";

  var form = document.getElementById("match-form");
  var resultsEl = document.getElementById("match-results");
  var osSelect = document.getElementById("os-filter");
  var clearBtn = document.getElementById("match-clear");
  if (!form || !resultsEl) return;

  var mappingData = null;

  function el(tag, cls, text) {
    var node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined && text !== null) node.textContent = text;
    return node;
  }

  function getSelectedIds() {
    var boxes = form.querySelectorAll('input[name="finding"]:checked');
    var ids = [];
    for (var i = 0; i < boxes.length; i++) ids.push(boxes[i].value);
    return ids;
  }

  function setFromQuery() {
    var params = new URLSearchParams(window.location.search);
    var raw = params.get("finding");
    if (!raw) return;
    var wanted = raw.split(",").map(function (s) { return s.trim().toUpperCase(); });
    var boxes = form.querySelectorAll('input[name="finding"]');
    for (var i = 0; i < boxes.length; i++) {
      boxes[i].checked = wanted.indexOf(boxes[i].value) !== -1;
    }
    var osParam = params.get("os");
    var osAllowed = ["any", "windows", "linux", "macos"];
    if (osParam && osSelect && osAllowed.indexOf(osParam.toLowerCase()) !== -1) osSelect.value = osParam.toLowerCase();
  }

  function safeHref(u) {
    if (typeof u !== "string") return null;
    if (/^https:\/\/quorumsealgroup\.com\//.test(u)) return u;
    if (/^[A-Za-z][A-Za-z0-9+.-]*:/.test(u)) return null;
    if (/^[A-Za-z0-9._~\/-]/.test(u) && !/^\/\//.test(u)) return u;
    return null;
  }

  function renderMatches() {
    while (resultsEl.firstChild) resultsEl.removeChild(resultsEl.firstChild);
    if (!mappingData) return;

    var selected = getSelectedIds();
    var osChoice = osSelect ? osSelect.value : "any";

    if (selected.length === 0) {
      resultsEl.appendChild(el("p", "try-lead", "Select one or more concerns above, or click a finding ID in the public table below to see deterministic matches."));
      return;
    }

    var meta = el("p", "try-card-meta",
      "Mapping version: " + mappingData.mapping_version +
      " · Findings source: " + mappingData.findings_source +
      " · " + mappingData.not_a_system_check
    );
    resultsEl.appendChild(meta);

    var disc = el("p", "try-notice",
      mappingData.disclosure + " " + mappingData.fips_notice + " " + mappingData.online_service_notice
    );
    resultsEl.appendChild(disc);

    // Deterministic ordering: follow mappingData.findings order, primary before secondary, max 3
    var primary = [];
    var secondary = [];
    var seen = {};
    var nothingFitsList = [];

    for (var i = 0; i < mappingData.findings.length; i++) {
      var f = mappingData.findings[i];
      if (selected.indexOf(f.id) === -1) continue;
      if (f.nothing_fits) {
        nothingFitsList.push(f);
        continue;
      }
      for (var j = 0; j < f.matches.length; j++) {
        var m = f.matches[j];
        if (seen[m.product_slug]) continue;
        seen[m.product_slug] = true;
        if (m.role === "primary") primary.push({ finding: f, match: m });
        else secondary.push({ finding: f, match: m });
      }
    }

    var ordered = primary.concat(secondary).slice(0, mappingData.max_matches || 3);

    if (ordered.length === 0) {
      var nf = nothingFitsList[0];
      var box = el("div", "try-card");
      box.appendChild(el("h3", "", "Nothing QSG sells fits this"));
      box.appendChild(el("p", "", nf ? nf.nothing_fits.message : "No QSG product is recommended for this selection."));
      var neutralRaw = nf && nf.nothing_fits ? nf.nothing_fits.neutral_resource_url : null;
      var neutralHref = safeHref(neutralRaw);
      if (!neutralHref && (neutralRaw === "https://osv.dev/" || neutralRaw === "https://qsgcyber.com/check")) {
        neutralHref = neutralRaw;
      }
      if (neutralHref) {
        var a = el("a", "try-btn", nf.nothing_fits.neutral_resource_label);
        a.href = neutralHref;
        a.rel = "noopener noreferrer";
        var row = el("div", "try-actions");
        row.appendChild(a);
        box.appendChild(row);
      }
      resultsEl.appendChild(box);
      return;
    }

    var grid = el("div", "try-grid");
    for (var k = 0; k < ordered.length; k++) {
      var item = ordered[k].match;
      var fInfo = ordered[k].finding;
      var card = el("div", item.room_status === "open" ? "try-card try-card-open" : "try-card");
      card.appendChild(el("span", item.room_status === "open" ? "try-pill try-pill-sample" : "try-pill",
        item.room_status === "open" ? "FITTING ROOM OPEN" : "PRODUCT PAGE (ROOM COMING SOON)"
      ));
      card.appendChild(el("h3", "", item.product_name));
      card.appendChild(el("p", "", item.why));
      card.appendChild(el("p", "try-card-meta", "Matched by: " + fInfo.id + " (" + fInfo.label + ")"));

      var osNote = item.platform_note;
      if (osChoice === "macos") {
        osNote = "macOS is not listed as supported for this product. Catalog platforms: " + item.platforms.join(", ") + ".";
      }
      card.appendChild(el("p", "try-card-meta", "Platforms: " + osNote));

      if (item.tiers && item.tiers.length > 0) {
        var prices = item.tiers.map(function (t) {
          return t.tier + " $" + t.price_usd.toLocaleString("en-US");
        }).join(" · ");
        card.appendChild(el("p", "try-card-meta", "Catalog pricing: " + prices + " (one-time)"));
      }

      var act = el("div", "try-actions");
      if (item.room_status === "open" && item.room_url) {
        var openLink = el("a", "try-btn try-btn-primary", "Open " + item.product_name + " room");
        openLink.href = item.product_slug + "/";
        act.appendChild(openLink);
      } else {
        var prodLink = el("a", "try-btn try-btn-primary", "View product page");
        var safeProd = safeHref(item.product_url);
        if (safeProd) prodLink.href = safeProd; else prodLink.removeAttribute("href");
        act.appendChild(prodLink);
        var packLink = el("a", "try-btn", "Sample Evidence Pack (Watchdog example)");
        packLink.href = "../assets/QSG-Watchdog-Sample-Evidence-Pack.zip";
        act.appendChild(packLink);
      }
      card.appendChild(act);
      grid.appendChild(card);
    }
    resultsEl.appendChild(grid);
  }

  fetch("mapping.json", { credentials: "omit" })
    .then(function (r) { return r.json(); })
    .then(function (data) {
      mappingData = data;
      setFromQuery();
      renderMatches();
    })
    .catch(function () {
      resultsEl.appendChild(el("p", "try-notice try-notice-danger", "Could not load mapping.json. Use the static match table below."));
    });

  form.addEventListener("change", renderMatches);
  if (osSelect) osSelect.addEventListener("change", renderMatches);
  if (clearBtn) {
    clearBtn.addEventListener("click", function () {
      var boxes = form.querySelectorAll('input[name="finding"]');
      for (var i = 0; i < boxes.length; i++) boxes[i].checked = false;
      renderMatches();
    });
  }
})();
