/* QSG Live Engineering Lab (/demo/).
   Layer 1: read-only verified Run 1 telemetry replay on a local canvas, with the stack strip in sync.
   Layer 2: locked manual lab bench controls that route to the Mutual NDA request.
   No network requests, no storage, no cookies, no trackers. */
(function () {
  "use strict";

  var reduceMQ = window.matchMedia ? window.matchMedia("(prefers-reduced-motion: reduce)") : null;
  function reduced() { return !!(reduceMQ && reduceMQ.matches); }

  // ---- Layer 1: telemetry replay ----
  var canvas = document.getElementById("demo-telemetry");
  var RUN_MIN = 12 * 60 + 23;          // 12h 23m
  var LEDGER_TOTAL = 22176;
  var RAM_PEAK = 68.6;
  var DISK = 11.6;
  var FAULTS = 145;
  var CATS = ["tamper", "replay", "corruption", "crash", "flood"];
  var SWEEP_MS = 36000;                // one calm pass across Run 1
  var HOLD_MS = 3000;

  // Illustrative, evenly spaced pulse positions (not a per-event timing record).
  var pulses = [];
  for (var i = 0; i < FAULTS; i++) {
    pulses.push({ t: (i + 0.5) / FAULTS, cat: CATS[i % CATS.length] });
  }

  // Deterministic bounded memory trace: flat, always at or below the verified peak.
  function ramAt(t) {
    var v = 67.9 + 0.22 * Math.sin(t * 41.0) + 0.14 * Math.sin(t * 97.0 + 1.3) + 0.08 * Math.sin(t * 173.0 + 0.4);
    return Math.min(RAM_PEAK, v);
  }
  function diskAt(t) {
    return DISK + 0.04 * Math.sin(t * 23.0);
  }
  function ledgerAt(t) { return Math.round(LEDGER_TOTAL * t); }

  function fmtTime(t) {
    var m = Math.round(RUN_MIN * t);
    var h = Math.floor(m / 60), mm = m % 60;
    return h + "h " + (mm < 10 ? "0" : "") + mm + "m";
  }
  function fmtInt(n) { return n.toLocaleString("en-US"); }

  var ro = {
    time: document.getElementById("ro-time"),
    fault: document.getElementById("ro-fault"),
    ram: document.getElementById("ro-ram"),
    disk: document.getElementById("ro-disk"),
    ledger: document.getElementById("ro-ledger")
  };

  var COL = {
    grid: "rgba(168,184,204,0.10)",
    gridStrong: "rgba(168,184,204,0.20)",
    axis: "#8d99a8",
    text: "#c5d0dc",
    brass: "#c8a24a",
    sage: "#5f9e7a",
    steel: "#6e8fa8",
    amber: "#c68b4b",
    sweep: "rgba(220,192,138,0.75)",
    future: 0.28
  };

  var W = 0, H = 0, dpr = 1, ctx = null, narrow = false;

  function sizeCanvas() {
    if (!canvas) return;
    var rect = canvas.getBoundingClientRect();
    W = Math.max(280, Math.round(rect.width));
    narrow = W < 620;
    H = narrow ? Math.round(W * 1.02) : Math.round(W * 0.50);
    dpr = Math.min(window.devicePixelRatio || 1, 3);
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    ctx = canvas.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function hair(v) { return Math.round(v) + 0.5; }

  function label(text, x, y, align, color, size) {
    ctx.fillStyle = color || COL.axis;
    ctx.font = (size || (narrow ? 10 : 11)) + "px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";
    ctx.textAlign = align || "left";
    ctx.textBaseline = "middle";
    ctx.fillText(text, x, y);
  }

  function drawChannelFrame(x0, x1, y0, y1, title, right) {
    ctx.strokeStyle = COL.gridStrong;
    ctx.lineWidth = 1;
    ctx.strokeRect(hair(x0), hair(y0), Math.round(x1 - x0), Math.round(y1 - y0));
    for (var g = 1; g < 4; g++) {
      var gy = hair(y0 + (y1 - y0) * g / 4);
      ctx.strokeStyle = COL.grid;
      ctx.beginPath(); ctx.moveTo(x0, gy); ctx.lineTo(x1, gy); ctx.stroke();
    }
    for (var k = 1; k < 6; k++) {
      var gx = hair(x0 + (x1 - x0) * k / 6);
      ctx.strokeStyle = COL.grid;
      ctx.beginPath(); ctx.moveTo(gx, y0); ctx.lineTo(gx, y1); ctx.stroke();
    }
    label(title, x0, y0 - (narrow ? 9 : 11), "left", COL.text, narrow ? 10 : 11.5);
    if (right && !narrow) label(right, x1, y0 - 11, "right", COL.axis, 11);
  }

  function draw(progress, isStatic) {
    if (!ctx) return;
    ctx.clearRect(0, 0, W, H);
    var padL = narrow ? 40 : 62;
    var padR = narrow ? 12 : 22;
    var x0 = padL, x1 = W - padR;
    var top = narrow ? 22 : 26;
    var bottom = narrow ? 26 : 30;
    var gap = narrow ? 26 : 32;
    var chH = (H - top - bottom - gap * 2) / 3;
    var bands = [];
    for (var b = 0; b < 3; b++) {
      var y0 = top + b * (chH + gap);
      bands.push([y0, y0 + chH]);
    }
    var px = function (t) { return x0 + (x1 - x0) * t; };
    var sweepT = isStatic ? 1 : progress;

    // Channel A: fault pulses
    var a = bands[0];
    drawChannelFrame(x0, x1, a[0], a[1], "CH A \u00b7 FAULT-INJECTION WAVE", "145 / 145 caught \u00b7 0 unmitigated");
    var baseY = a[1] - (a[1] - a[0]) * 0.22;
    ctx.strokeStyle = "rgba(168,184,204,0.28)";
    ctx.beginPath(); ctx.moveTo(x0, hair(baseY)); ctx.lineTo(x1, hair(baseY)); ctx.stroke();
    var active = null;
    var pulseH = (a[1] - a[0]) * 0.56;
    for (var i = 0; i < pulses.length; i++) {
      var p = pulses[i];
      var x = hair(px(p.t));
      var passed = p.t <= sweepT;
      ctx.globalAlpha = passed ? 1 : COL.future;
      ctx.strokeStyle = COL.amber;
      ctx.lineWidth = narrow ? 1 / dpr : 1.25;
      ctx.beginPath(); ctx.moveTo(x, baseY); ctx.lineTo(x, baseY - pulseH); ctx.stroke();
      ctx.fillStyle = COL.amber;
      ctx.fillRect(x - 1.5, baseY - pulseH - 1.5, 3, 3);
      if (passed) active = p;
    }
    ctx.globalAlpha = 1;
    ctx.lineWidth = 1;
    // category ticks under baseline, subtle
    label("caught", x0 - 6, baseY - pulseH / 2, "right", COL.axis);

    // Channel B: memory & disk
    var c = bands[1];
    drawChannelFrame(x0, x1, c[0], c[1], "CH B \u00b7 MEMORY & DISK CEILING", "peak RAM 68.6 MiB \u00b7 disk 11.6 MiB");
    var bh = c[1] - c[0];
    // RAM band (upper) with dashed verified peak ceiling
    var rTop = c[0] + bh * 0.10, rBot = c[0] + bh * 0.60;
    var my = function (v) { return rBot - (rBot - rTop) * ((v - 60) / 12); }; // 60..72 MiB
    var ceilY = hair(my(RAM_PEAK));
    ctx.save();
    ctx.setLineDash([4, 4]);
    ctx.strokeStyle = "rgba(200,162,74,0.55)";
    ctx.beginPath(); ctx.moveTo(x0, ceilY); ctx.lineTo(x1, ceilY); ctx.stroke();
    ctx.restore();
    label("68.6", x0 - 6, ceilY, "right", COL.brass);
    label("60", x0 - 6, rBot, "right", COL.axis);
    label("RAM MiB", x0 + 8, rTop + 2, "left", "rgba(200,162,74,0.75)", narrow ? 9 : 10);
    // Disk band (lower), own scale 0..16 MiB, with dashed 11.6 MiB reference
    var dTop2 = c[0] + bh * 0.70, dBot2 = c[1] - bh * 0.06;
    var dy = function (v) { return dBot2 - (dBot2 - dTop2) * (v / 16); };
    ctx.save();
    ctx.setLineDash([4, 4]);
    ctx.strokeStyle = "rgba(95,158,122,0.5)";
    ctx.beginPath(); ctx.moveTo(x0, hair(dy(DISK))); ctx.lineTo(x1, hair(dy(DISK))); ctx.stroke();
    ctx.restore();
    ctx.strokeStyle = COL.grid;
    ctx.beginPath(); ctx.moveTo(x0, hair(dBot2)); ctx.lineTo(x1, hair(dBot2)); ctx.stroke();
    label("11.6", x0 - 6, dy(DISK), "right", COL.sage);
    if (!narrow) label("0", x0 - 6, dBot2, "right", COL.axis);
    label("DISK MiB", x0 + 8, dTop2 + 1, "left", "rgba(95,158,122,0.8)", narrow ? 9 : 10);
    var steps = narrow ? 160 : 360;
    function trace(fn, color, upTo, map) {
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      for (var s2 = 0; s2 <= steps; s2++) {
        var t = (s2 / steps) * upTo;
        var y = map(fn(t));
        if (s2 === 0) ctx.moveTo(px(t), y); else ctx.lineTo(px(t), y);
      }
      ctx.stroke();
      ctx.lineWidth = 1;
    }
    if (!isStatic && sweepT < 1) {
      ctx.globalAlpha = COL.future;
      trace(ramAt, COL.brass, 1, my);
      trace(diskAt, COL.sage, 1, dy);
      ctx.globalAlpha = 1;
    }
    trace(ramAt, COL.brass, sweepT, my);
    trace(diskAt, COL.sage, sweepT, dy);

    // Channel C: ledger continuity
    var d = bands[2];
    drawChannelFrame(x0, x1, d[0], d[1], "CH C \u00b7 HASH-CHAINED LEDGER CONTINUITY", "0 \u2192 22,176 entries \u00b7 0 chain breaks");
    var dTop = d[0] + (d[1] - d[0]) * 0.12;
    var dBot = d[1] - (d[1] - d[0]) * 0.10;
    var ly = function (n) { return dBot - (dBot - dTop) * (n / LEDGER_TOTAL); };
    label("22,176", x0 - 6, dTop, "right", COL.steel);
    label("0", x0 - 6, dBot, "right", COL.axis);
    function ledgerTrace(upTo, alpha) {
      ctx.globalAlpha = alpha;
      ctx.strokeStyle = COL.steel;
      ctx.lineWidth = 1.75;
      ctx.beginPath();
      ctx.moveTo(px(0), ly(0));
      ctx.lineTo(px(upTo), ly(LEDGER_TOTAL * upTo));
      ctx.stroke();
      ctx.lineWidth = 1;
      ctx.globalAlpha = 1;
    }
    if (!isStatic && sweepT < 1) ledgerTrace(1, COL.future);
    ledgerTrace(sweepT, 1);
    ctx.fillStyle = COL.steel;
    ctx.beginPath(); ctx.arc(px(sweepT), ly(LEDGER_TOTAL * sweepT), 2.5, 0, Math.PI * 2); ctx.fill();

    // time axis
    var axisY = H - bottom / 2 + 2;
    var tickMin = narrow ? [0, 360, RUN_MIN] : [0, 180, 360, 540, RUN_MIN];
    for (var q = 0; q < tickMin.length; q++) {
      var tt = tickMin[q] / RUN_MIN;
      label(fmtTime(tt), px(tt), axisY, q === 0 ? "left" : (q === tickMin.length - 1 ? "right" : "center"), COL.axis);
    }

    // sweep line + active fault indicator
    if (!isStatic) {
      var sx = hair(px(sweepT));
      ctx.strokeStyle = COL.sweep;
      ctx.beginPath(); ctx.moveTo(sx, bands[0][0] - 4); ctx.lineTo(sx, bands[2][1] + 4); ctx.stroke();
    }
    if (active && !isStatic) {
      var ax = px(active.t);
      var txt = active.cat.toUpperCase() + " \u00b7 CAUGHT";
      ctx.font = (narrow ? 10 : 11) + "px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";
      var tw = ctx.measureText(txt).width + 12;
      var bx = Math.min(Math.max(ax - tw / 2, x0), x1 - tw);
      var by = a[0] + 5;
      bx = x0 + 6; by = a[0] + 5;
      ctx.fillStyle = "#12151a";
      ctx.fillRect(bx, by, tw, 16);
      ctx.strokeStyle = "rgba(198,139,75,0.6)";
      ctx.strokeRect(hair(bx), hair(by), Math.round(tw), 16);
      label(txt, bx + 6, by + 8, "left", "#d9b48a", narrow ? 10 : 11);
    }

    // readouts
    if (ro.time) {
      if (isStatic) {
        ro.time.textContent = "12h 23m";
        ro.fault.textContent = "145 / 145 caught";
        ro.ram.textContent = "68.6 MiB peak";
        ro.disk.textContent = "11.6 MiB";
        ro.ledger.textContent = "22,176 entries";
      } else {
        ro.time.textContent = fmtTime(sweepT);
        ro.fault.textContent = active ? active.cat + " \u00b7 caught" : "armed";
        ro.ram.textContent = ramAt(sweepT).toFixed(1) + " MiB";
        ro.disk.textContent = diskAt(sweepT).toFixed(1) + " MiB";
        ro.ledger.textContent = fmtInt(ledgerAt(sweepT)) + " entries";
      }
    }
    syncStack(sweepT, isStatic);
  }

  // Stack strip sync: five windows across the sweep.
  var syncWindows = [
    { until: 0.12, label: "continuous foundation shield", pillars: [], nodes: ["watchdog"] },
    { until: 0.34, label: "Build & Supply Chain", pillars: ["build"], nodes: ["depfreeze", "buildgate", "watchdog"] },
    { until: 0.56, label: "Local AI & Runtime Defense", pillars: ["ai"], nodes: ["modelseal", "agentcage", "watchdog"] },
    { until: 0.78, label: "Custody & Audit Proof", pillars: ["custody"], nodes: ["sealsign", "evidencevault", "watchdog"] },
    { until: 1.01, label: "offline verification across the stack", pillars: ["build", "ai", "custody"], nodes: ["depfreeze", "buildgate", "modelseal", "agentcage", "sealsign", "evidencevault", "watchdog"] }
  ];
  var lastWindow = -1;
  var syncEl = document.getElementById("demo-stack-sync");
  function syncStack(t, isStatic) {
    var idx = isStatic ? syncWindows.length - 1 : 0;
    if (!isStatic) {
      for (var i = 0; i < syncWindows.length; i++) { if (t < syncWindows[i].until) { idx = i; break; } }
    }
    if (idx === lastWindow) return;
    lastWindow = idx;
    var s = syncWindows[idx];
    if (syncEl) syncEl.textContent = "Sweep window: " + s.label;
    Array.prototype.forEach.call(document.querySelectorAll("#demo-auto .demo-pillar"), function (p) {
      p.classList.toggle("is-active", s.pillars.indexOf(p.getAttribute("data-pillar")) !== -1);
    });
    Array.prototype.forEach.call(document.querySelectorAll("#demo-auto [data-node]"), function (n) {
      n.classList.toggle("is-active", s.nodes.indexOf(n.getAttribute("data-node")) !== -1);
    });
  }

  var raf = null, startTs = null, visible = true;
  function frame(ts) {
    raf = null;
    if (reduced()) { draw(1, true); return; }
    if (startTs === null) startTs = ts;
    var elapsed = ts - startTs;
    var cycle = SWEEP_MS + HOLD_MS;
    var pos = elapsed % cycle;
    var progress = pos >= SWEEP_MS ? 1 : pos / SWEEP_MS;
    draw(progress, false);
    if (visible && !document.hidden) raf = window.requestAnimationFrame(frame);
  }
  function start() {
    if (!canvas) return;
    if (raf) { window.cancelAnimationFrame(raf); raf = null; }
    if (reduced()) { draw(1, true); return; }
    if (visible && !document.hidden) raf = window.requestAnimationFrame(frame);
  }

  if (canvas && canvas.getContext) {
    sizeCanvas();
    draw(1, true);
    if ("IntersectionObserver" in window) {
      new IntersectionObserver(function (entries) {
        visible = entries[0].isIntersecting;
        if (visible) start();
      }, { threshold: 0.05 }).observe(canvas);
    }
    start();
    var resizeTimer = null;
    window.addEventListener("resize", function () {
      if (resizeTimer) window.clearTimeout(resizeTimer);
      resizeTimer = window.setTimeout(function () { sizeCanvas(); start(); if (reduced()) draw(1, true); }, 120);
    });
    document.addEventListener("visibilitychange", function () { if (!document.hidden) start(); });
    if (reduceMQ && reduceMQ.addEventListener) {
      reduceMQ.addEventListener("change", function () { startTs = null; start(); });
    }
  }

  // ---- Layer 2: locked manual controls route to the Mutual NDA request ----
  var target = document.getElementById("nda-access");
  var card = document.getElementById("nda-card");
  var status = document.getElementById("demo-locked-status");
  var highlightTimer = null;

  function goToGate() {
    if (!target) return;
    try {
      target.scrollIntoView({ behavior: reduced() ? "auto" : "smooth", block: "start" });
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
