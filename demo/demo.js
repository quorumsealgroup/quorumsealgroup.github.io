/* QSG Live Engineering Lab (/demo/).
   Read-only automated preview + locked manual controls that route to the Mutual NDA request.
   No network requests, no storage, no cookies, no trackers. */
(function () {
  "use strict";

  // ---- Layer 1: read-only automated stack preview ----
  var stages = [
    { title: "Continuous foundation shield", text: "QSG Watchdog runs underneath all three pillars, watching scheduled jobs, batch scripts, background services, and local AI workers, and recording a hash-chained runtime ledger.", pillars: [], nodes: ["watchdog"], foundation: true },
    { title: "Build & Supply Chain", text: "DepFreeze and BuildGate (Phase 2 Early Access) sit above the foundation shield, keeping dependencies pinned and builds gated before release.", pillars: ["build"], nodes: ["depfreeze", "buildgate", "watchdog"], foundation: true },
    { title: "Local AI & Runtime Defense", text: "ModelSeal and AgentCage (Phase 2 Early Access) sit above the foundation shield, sealing model manifests and containing local AI agents.", pillars: ["ai"], nodes: ["modelseal", "agentcage", "watchdog"], foundation: true },
    { title: "Custody & Audit Proof", text: "SealSign (Phase 1 Live) and Evidence Vault (Phase 2 Early Access) sit above the foundation shield, signing releases and holding tamper-evident evidence.", pillars: ["custody"], nodes: ["sealsign", "evidencevault", "watchdog"], foundation: true },
    { title: "Offline verification", text: "Evidence from the stack is checked offline: dual SHA-256 / SHA-512 checksums, with qsg-verify for SHA-256 checksum lists, and hybrid Ed25519 + NIST FIPS 204 ML-DSA-65 signatures, with zero outbound telemetry.", pillars: ["build", "ai", "custody"], nodes: ["depfreeze", "buildgate", "modelseal", "agentcage", "sealsign", "evidencevault", "watchdog"], foundation: true }
  ];

  var countEl = document.getElementById("demo-stage-count");
  var titleEl = document.getElementById("demo-stage-title");
  var textEl = document.getElementById("demo-stage-text");
  var track = document.getElementById("demo-stage-track");
  var current = 0;

  function render(i) {
    var s = stages[i];
    if (!s || !titleEl) return;
    current = i;
    countEl.textContent = "Stage " + (i + 1) + " of " + stages.length;
    titleEl.textContent = s.title;
    textEl.textContent = s.text;
    if (track) {
      Array.prototype.forEach.call(track.children, function (li, idx) {
        li.classList.toggle("is-current", idx === i);
      });
    }
    Array.prototype.forEach.call(document.querySelectorAll("#demo-auto .demo-pillar"), function (p) {
      p.classList.toggle("is-active", s.pillars.indexOf(p.getAttribute("data-pillar")) !== -1);
    });
    Array.prototype.forEach.call(document.querySelectorAll("#demo-auto [data-node]"), function (n) {
      n.classList.toggle("is-active", s.nodes.indexOf(n.getAttribute("data-node")) !== -1);
    });
  }

  if (titleEl) {
    render(0);
    var reduce = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)");
    if (!(reduce && reduce.matches)) {
      window.setInterval(function () {
        if (document.hidden) return;
        render((current + 1) % stages.length);
      }, 4000);
    }
  }

  // ---- Layer 2: locked manual controls route to the Mutual NDA request ----
  var target = document.getElementById("nda-access");
  var card = document.getElementById("nda-card");
  var status = document.getElementById("demo-locked-status");
  var highlightTimer = null;

  function goToGate() {
    if (!target) return;
    var reduceMotion = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    try {
      target.scrollIntoView({ behavior: reduceMotion ? "auto" : "smooth", block: "start" });
    } catch (e) {
      target.scrollIntoView();
    }
    try { target.focus({ preventScroll: true }); } catch (e2) { target.focus(); }
    if (card) {
      card.classList.add("is-highlighted");
      if (highlightTimer) window.clearTimeout(highlightTimer);
      highlightTimer = window.setTimeout(function () { card.classList.remove("is-highlighted"); }, 2600);
    }
    if (status) status.textContent = "Manual lab controls are locked. Manual lab access requires qualified sign-up and a Mutual NDA.";
  }

  Array.prototype.forEach.call(document.querySelectorAll("[data-locked]"), function (btn) {
    btn.addEventListener("click", goToGate);
  });
})();
