/* QSG Watchdog — "Watchdog in Action" offline containment demo.
   100% browser-local vanilla JS. No network requests, no storage, no cookies.
   Illustrative client-side simulation only. It shows operator-visible outcomes
   and does not contain or reveal product enforcement code. */
(function () {
  "use strict";

  var root = document.getElementById("live-demo");
  if (!root) return;

  var PREV_HASH = "6f1c0a9e4b7d2c8351e0a6f4d9b8c7a2e5d4c3b2a1908f7e6d5c4b3a291807f6";
  var CHAIN_SEQUENCE = "#00418";

  var PRESETS = {
    "runaway-ai": {
      id: "runaway-ai",
      label: "Runaway AI/Automation Script",
      action: "instant_containment_runaway_automation_job",
      base: { cpu: 14, ram: 31, proc: 4 },
      spike: { cpu: 82, ram: 58, proc: 22 },
      ceiling: { cpu: 85, ram: 61, proc: 28 },
      end: { cpu: 16, ram: 32, proc: 4 },
      logs: [
        { at: 400, t: "00:00.4", text: "Anomaly detected: automation worker spawning uncontrolled threads; host CPU rising." },
        { at: 3200, t: "00:03.2", text: "Hard OS-level ceiling holds. Host CPU is capped at 85%. Critical host services remain nominal." },
        { at: 4600, t: "00:04.6", text: "Loop circuit breaker tripped on the runaway automation job." },
        { at: 5800, t: "00:05.8", text: "Instant containment halted the runaway job. Signing Proxy, Node RPC, and Audit Log Writer stayed green." },
        { at: 8600, t: "00:08.6", text: "Offline audit chain entry #00418 sealed. Status CONTAINED." }
      ]
    },
    "crash-restart": {
      id: "crash-restart",
      label: "Crash-Restart Loop",
      action: "instant_containment_restart_loop",
      base: { cpu: 18, ram: 36, proc: 6 },
      spike: { cpu: 74, ram: 52, proc: 24 },
      ceiling: { cpu: 85, ram: 55, proc: 31 },
      end: { cpu: 19, ram: 37, proc: 6 },
      logs: [
        { at: 400, t: "00:00.4", text: "Anomaly detected: failing background service respawning every second and thrashing host I/O." },
        { at: 3200, t: "00:03.2", text: "Hard OS-level ceiling holds. Process growth is capped before the host can freeze." },
        { at: 4600, t: "00:04.6", text: "Loop circuit breaker tripped on the crash-restart loop." },
        { at: 5800, t: "00:05.8", text: "Instant containment halted the respawning background service. Critical host services stayed green." },
        { at: 8600, t: "00:08.6", text: "Offline audit chain entry #00418 sealed. Status CONTAINED." }
      ]
    },
    "memory-spike": {
      id: "memory-spike",
      label: "Memory Spike",
      action: "instant_containment_memory_spike",
      base: { cpu: 12, ram: 28, proc: 5 },
      spike: { cpu: 41, ram: 79, proc: 9 },
      ceiling: { cpu: 46, ram: 85, proc: 11 },
      end: { cpu: 13, ram: 29, proc: 5 },
      logs: [
        { at: 400, t: "00:00.4", text: "Anomaly detected: leaky batch process climbing rapidly toward host memory exhaustion." },
        { at: 3200, t: "00:03.2", text: "Hard OS-level ceiling holds. Host RAM is capped at 85%, short of exhaustion." },
        { at: 4600, t: "00:04.6", text: "Loop circuit breaker tripped as the batch process kept pressing the memory ceiling." },
        { at: 5800, t: "00:05.8", text: "Instant containment halted the leaky batch process. Critical host services stayed green." },
        { at: 8600, t: "00:08.6", text: "Offline audit chain entry #00418 sealed. Status CONTAINED." }
      ]
    }
  };

  var presetButtons = Array.prototype.slice.call(root.querySelectorAll("[data-preset]"));
  var runBtn = document.getElementById("demo-run");
  var resetBtn = document.getElementById("demo-reset");
  var stateBadge = document.getElementById("demo-state");
  var scenarioLabel = document.getElementById("demo-scenario");
  var steps = Array.prototype.slice.call(root.querySelectorAll("[data-step]"));
  var feed = document.getElementById("demo-feed");
  var feedEmpty = document.getElementById("demo-feed-empty");
  var live = document.getElementById("demo-live");
  var sealCard = document.getElementById("demo-seal");
  var sealBadge = document.getElementById("demo-seal-badge");
  var digestEl = document.getElementById("demo-digest");
  var jsonEl = document.getElementById("demo-event-json");
  var copyDigestBtn = document.getElementById("demo-copy-digest");
  var copyJsonBtn = document.getElementById("demo-copy-json");

  var meters = {
    cpu: { bar: document.getElementById("meter-cpu"), out: document.getElementById("readout-cpu"), row: document.getElementById("row-cpu") },
    ram: { bar: document.getElementById("meter-ram"), out: document.getElementById("readout-ram"), row: document.getElementById("row-ram") },
    proc: { bar: document.getElementById("meter-proc"), out: document.getElementById("readout-proc"), row: document.getElementById("row-proc") }
  };

  var currentPreset = "runaway-ai";
  var phase = "idle"; // idle | running | done
  var timers = [];
  var raf = 0;
  var hashJob = 0;
  var sealedJson = "";
  var sealedDigest = "";

  function prefersReducedMotion() {
    return window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  }

  function clearTimers() {
    for (var i = 0; i < timers.length; i++) window.clearTimeout(timers[i]);
    timers = [];
    if (raf) {
      window.cancelAnimationFrame(raf);
      raf = 0;
    }
  }

  function later(fn, ms) {
    timers.push(window.setTimeout(fn, ms));
  }

  function lerp(a, b, t) {
    return a + (b - a) * t;
  }

  function clamp01(t) {
    if (t < 0) return 0;
    if (t > 1) return 1;
    return t;
  }

  function metricsAt(preset, elapsed) {
    var p = PRESETS[preset];
    var cpu, ram, proc;
    if (elapsed < 400) {
      cpu = p.base.cpu; ram = p.base.ram; proc = p.base.proc;
    } else if (elapsed < 3200) {
      var t1 = clamp01((elapsed - 400) / 2800);
      cpu = lerp(p.base.cpu, p.spike.cpu, t1);
      ram = lerp(p.base.ram, p.spike.ram, t1);
      proc = lerp(p.base.proc, p.spike.proc, t1);
    } else if (elapsed < 5800) {
      var t2 = clamp01((elapsed - 3200) / 2600);
      cpu = lerp(p.spike.cpu, p.ceiling.cpu, t2);
      ram = lerp(p.spike.ram, p.ceiling.ram, t2);
      proc = lerp(p.spike.proc, p.ceiling.proc, t2);
    } else if (elapsed < 7600) {
      var t3 = clamp01((elapsed - 5800) / 1800);
      cpu = lerp(p.ceiling.cpu, p.end.cpu, t3);
      ram = lerp(p.ceiling.ram, p.end.ram, t3);
      proc = lerp(p.ceiling.proc, p.end.proc, t3);
    } else {
      cpu = p.end.cpu; ram = p.end.ram; proc = p.end.proc;
    }
    return {
      cpu: Math.round(cpu),
      ram: Math.round(ram),
      proc: Math.round(proc)
    };
  }

  function setMeterState(state) {
    meters.cpu.row.setAttribute("data-state", state);
    meters.ram.row.setAttribute("data-state", state);
    meters.proc.row.setAttribute("data-state", state);
  }

  function renderMetrics(m) {
    meters.cpu.bar.value = m.cpu;
    meters.cpu.out.textContent = m.cpu + "%";
    meters.ram.bar.value = m.ram;
    meters.ram.out.textContent = m.ram + "%";
    meters.proc.bar.value = m.proc;
    meters.proc.out.textContent = m.proc + " / 32";
  }

  function setConsoleState(state, label) {
    root.setAttribute("data-state", state);
    stateBadge.textContent = label;
    stateBadge.className = "status " + (
      state === "contained" ? "status-ok" :
      state === "nominal" ? "status-ok" :
      state === "ceiling" ? "status-warn" :
      "status-warn"
    );
    setMeterState(state);
  }

  function setSteps(activeCount, doneAll) {
    for (var i = 0; i < steps.length; i++) {
      var n = i + 1;
      steps[i].removeAttribute("data-active");
      steps[i].removeAttribute("data-done");
      if (doneAll || n < activeCount) steps[i].setAttribute("data-done", "true");
      else if (n === activeCount) steps[i].setAttribute("data-active", "true");
    }
  }

  function clearFeed() {
    while (feed.firstChild) feed.removeChild(feed.firstChild);
    if (feedEmpty) feedEmpty.hidden = false;
  }

  function addLog(entry) {
    if (feedEmpty) feedEmpty.hidden = true;
    var li = document.createElement("li");
    var time = document.createElement("time");
    time.textContent = entry.t;
    var msg = document.createElement("span");
    msg.textContent = entry.text;
    li.appendChild(time);
    li.appendChild(msg);
    feed.appendChild(li);
  }

  function announce(text) {
    if (live) live.textContent = text;
  }

  function setSealPending() {
    sealedJson = "";
    sealedDigest = "";
    sealCard.setAttribute("data-sealed", "false");
    sealBadge.textContent = "CHAIN PENDING";
    sealBadge.className = "status status-neutral";
    digestEl.textContent = "\u2014";
    jsonEl.textContent = "The canonical audit event appears here when the chain is sealed.";
    copyDigestBtn.disabled = true;
    copyJsonBtn.disabled = true;
  }

  function canonicalEvent(preset, timestampUtc) {
    var p = PRESETS[preset];
    return JSON.stringify({
      chain_sequence: CHAIN_SEQUENCE,
      prev_hash: PREV_HASH,
      preset: p.id,
      containment_action: p.action,
      timestamp_utc: timestampUtc,
      status: "CONTAINED"
    });
  }

  function toHex(buffer) {
    var bytes = new Uint8Array(buffer);
    var hex = "";
    for (var i = 0; i < bytes.length; i++) {
      hex += (bytes[i] < 16 ? "0" : "") + bytes[i].toString(16);
    }
    return hex;
  }

  /* Deterministic SHA-256 fallback, used only if WebCrypto is unavailable. */
  function sha256Fallback(message) {
    function rotr(n, x) { return (x >>> n) | (x << (32 - n)); }
    var K = [
      0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
      0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
      0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
      0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
      0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
      0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
      0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
      0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
    ];
    var bytes = new TextEncoder().encode(message);
    var bitLen = bytes.length * 8;
    var withOne = bytes.length + 1;
    var pad = (withOne % 64 <= 56) ? (56 - (withOne % 64)) : (120 - (withOne % 64));
    var total = withOne + pad + 8;
    var buf = new Uint8Array(total);
    buf.set(bytes);
    buf[bytes.length] = 0x80;
    var view = new DataView(buf.buffer);
    view.setUint32(total - 4, bitLen >>> 0, false);
    view.setUint32(total - 8, Math.floor(bitLen / 0x100000000), false);

    var h0 = 0x6a09e667, h1 = 0xbb67ae85, h2 = 0x3c6ef372, h3 = 0xa54ff53a;
    var h4 = 0x510e527f, h5 = 0x9b05688c, h6 = 0x1f83d9ab, h7 = 0x5be0cd19;
    var w = new Uint32Array(64);
    for (var off = 0; off < total; off += 64) {
      for (var i = 0; i < 16; i++) w[i] = view.getUint32(off + i * 4, false);
      for (var j = 16; j < 64; j++) {
        var s0 = rotr(7, w[j - 15]) ^ rotr(18, w[j - 15]) ^ (w[j - 15] >>> 3);
        var s1 = rotr(17, w[j - 2]) ^ rotr(19, w[j - 2]) ^ (w[j - 2] >>> 10);
        w[j] = (w[j - 16] + s0 + w[j - 7] + s1) >>> 0;
      }
      var a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
      for (var k = 0; k < 64; k++) {
        var S1 = rotr(6, e) ^ rotr(11, e) ^ rotr(25, e);
        var ch = (e & f) ^ (~e & g);
        var t1 = (h + S1 + ch + K[k] + w[k]) >>> 0;
        var S0 = rotr(2, a) ^ rotr(13, a) ^ rotr(22, a);
        var maj = (a & b) ^ (a & c) ^ (b & c);
        var t2 = (S0 + maj) >>> 0;
        h = g; g = f; f = e; e = (d + t1) >>> 0;
        d = c; c = b; b = a; a = (t1 + t2) >>> 0;
      }
      h0 = (h0 + a) >>> 0; h1 = (h1 + b) >>> 0; h2 = (h2 + c) >>> 0; h3 = (h3 + d) >>> 0;
      h4 = (h4 + e) >>> 0; h5 = (h5 + f) >>> 0; h6 = (h6 + g) >>> 0; h7 = (h7 + h) >>> 0;
    }
    function hex32(n) {
      var s = (n >>> 0).toString(16);
      while (s.length < 8) s = "0" + s;
      return s;
    }
    return hex32(h0) + hex32(h1) + hex32(h2) + hex32(h3) + hex32(h4) + hex32(h5) + hex32(h6) + hex32(h7);
  }

  function sha256Hex(message) {
    var subtle = window.crypto && window.crypto.subtle;
    if (subtle && typeof subtle.digest === "function" && window.TextEncoder) {
      var bytes = new TextEncoder().encode(message);
      return subtle.digest("SHA-256", bytes).then(toHex);
    }
    return Promise.resolve(sha256Fallback(message));
  }

  function showSeal(json, digest) {
    sealedJson = json;
    sealedDigest = digest;
    sealCard.setAttribute("data-sealed", "true");
    sealBadge.textContent = "CHAIN SEALED \u00b7 OFFLINE";
    sealBadge.className = "status status-ok";
    digestEl.textContent = digest;
    jsonEl.textContent = json;
    copyDigestBtn.disabled = false;
    copyJsonBtn.disabled = false;
  }

  function utcNow() {
    return new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
  }

  function finishSeal(preset) {
    var json = canonicalEvent(preset, utcNow());
    var job = ++hashJob;
    jsonEl.textContent = json;
    sha256Hex(json).then(function (digest) {
      if (job !== hashJob) return;
      showSeal(json, digest);
      phase = "done";
      runBtn.disabled = false;
      runBtn.textContent = "Replay Simulation";
      setConsoleState("contained", "CONTAINED");
      setSteps(4, true);
      announce("Simulation complete. Containment held and the offline audit chain is sealed.");
    }).catch(function () {
      if (job !== hashJob) return;
      showSeal(json, sha256Fallback(json));
      phase = "done";
      runBtn.disabled = false;
      runBtn.textContent = "Replay Simulation";
      setConsoleState("contained", "CONTAINED");
      setSteps(4, true);
    });
  }

  function applyIdle() {
    clearTimers();
    hashJob++;
    phase = "idle";
    var p = PRESETS[currentPreset];
    scenarioLabel.textContent = p.label;
    setConsoleState("nominal", "NOMINAL");
    renderMetrics(p.base);
    setSteps(0, false);
    clearFeed();
    setSealPending();
    runBtn.disabled = false;
    runBtn.textContent = "Simulate Runaway Loop";
    announce("Console nominal. Ready to simulate " + p.label + ".");
  }

  function selectPreset(id) {
    if (!PRESETS[id]) return;
    currentPreset = id;
    for (var i = 0; i < presetButtons.length; i++) {
      var on = presetButtons[i].getAttribute("data-preset") === id;
      presetButtons[i].setAttribute("aria-pressed", on ? "true" : "false");
    }
    applyIdle();
  }

  function completeReduced(preset) {
    var p = PRESETS[preset];
    clearFeed();
    for (var i = 0; i < p.logs.length; i++) addLog(p.logs[i]);
    renderMetrics(p.end);
    setConsoleState("contained", "CONTAINED");
    setSteps(4, true);
    finishSeal(preset);
  }

  function startSimulation() {
    if (phase === "running") return;
    clearTimers();
    hashJob++;
    phase = "running";
    var preset = currentPreset;
    var p = PRESETS[preset];
    runBtn.disabled = true;
    runBtn.textContent = "Running simulation\u2026";
    setSealPending();
    clearFeed();
    setSteps(0, false);
    renderMetrics(p.base);
    setConsoleState("nominal", "NOMINAL");

    if (prefersReducedMotion()) {
      later(function () { completeReduced(preset); }, 200);
      return;
    }

    var started = performance.now();
    function tick(now) {
      if (phase !== "running") return;
      var elapsed = now - started;
      renderMetrics(metricsAt(preset, elapsed));
      if (elapsed < 9000) raf = window.requestAnimationFrame(tick);
      else raf = 0;
    }
    raf = window.requestAnimationFrame(tick);

    later(function () {
      setConsoleState("elevated", "ELEVATED");
      setSteps(1, false);
      addLog(p.logs[0]);
      announce("Spike detected.");
    }, 400);

    later(function () {
      setConsoleState("ceiling", "CEILING HELD");
      setSteps(2, false);
      addLog(p.logs[1]);
      announce("Hard OS-level ceiling holds.");
    }, 3200);

    later(function () {
      addLog(p.logs[2]);
    }, 4600);

    later(function () {
      setConsoleState("contained", "CONTAINED");
      setSteps(3, false);
      addLog(p.logs[3]);
      announce("Instant containment halted the runaway job.");
    }, 5800);

    later(function () {
      setSteps(4, false);
      addLog(p.logs[4]);
      finishSeal(preset);
    }, 8600);
  }

  function copyText(text, button) {
    var original = button.getAttribute("data-label") || button.textContent;
    button.setAttribute("data-label", original);
    function feedback(ok) {
      button.textContent = ok ? "Copied" : "Copy failed";
      window.clearTimeout(button._t);
      button._t = window.setTimeout(function () {
        button.textContent = original;
      }, 1800);
    }
    function fallback() {
      var ta = document.createElement("textarea");
      ta.value = text;
      ta.setAttribute("readonly", "");
      ta.className = "clipboard-helper";
      document.body.appendChild(ta);
      ta.select();
      var ok = false;
      try { ok = document.execCommand("copy"); } catch (e) { ok = false; }
      document.body.removeChild(ta);
      button.focus();
      feedback(ok);
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () { feedback(true); }, fallback);
    } else fallback();
  }

  presetButtons.forEach(function (btn) {
    btn.addEventListener("click", function () {
      selectPreset(btn.getAttribute("data-preset"));
    });
  });
  runBtn.addEventListener("click", startSimulation);
  resetBtn.addEventListener("click", applyIdle);
  copyDigestBtn.addEventListener("click", function () {
    if (sealedDigest) copyText(sealedDigest, copyDigestBtn);
  });
  copyJsonBtn.addEventListener("click", function () {
    if (sealedJson) copyText(sealedJson, copyJsonBtn);
  });

  applyIdle();
})();
