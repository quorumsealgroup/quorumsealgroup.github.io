/* QSG Fitting Rooms — Signed SAMPLE Replay & Browser Tamper Verifier
   100% browser-local Web Crypto (Ed25519 + SHA-256 + SHA-512).
   Zero cookies, zero localStorage, zero IndexedDB, zero third-party requests. */
(function () {
  "use strict";

  var root = document.getElementById("room-app");
  if (!root) return;

  var productSlug = root.getAttribute("data-product");
  var replayFiles = (root.getAttribute("data-replays") || "").split(",").filter(Boolean);
  var expectedArchive = root.getAttribute("data-release-archive");

  var scenarioBar = document.getElementById("scenario-tabs");
  var staleNotice = document.getElementById("stale-notice");
  var stageEl = document.getElementById("replay-stage");
  var verifyStatusEl = document.getElementById("replay-verify-status");
  var verifyDetailEl = document.getElementById("replay-verify-detail");
  var tamperBtn = document.getElementById("replay-tamper-btn");
  var resetBtn = document.getElementById("replay-reset-btn");
  var downloadBtn = document.getElementById("replay-download-btn");

  var sampleKeyDoc = null;
  var sampleCryptoKey = null;
  var releaseManifest = null;
  var replays = {};
  var activeScenario = replayFiles[0] || "";
  var tamperedMode = false;

  function canonicalJson(val) {
    if (val === null || typeof val !== "object") return JSON.stringify(val);
    if (Array.isArray(val)) return "[" + val.map(canonicalJson).join(",") + "]";
    var keys = Object.keys(val).sort();
    return "{" + keys.map(function (k) { return JSON.stringify(k) + ":" + canonicalJson(val[k]); }).join(",") + "}";
  }

  function b64ToBytes(b64) {
    var bin = window.atob(b64);
    var out = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  function el(tag, cls, text) {
    var node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined && text !== null) node.textContent = text;
    return node;
  }

  function verifyReplaySignature(doc, tamperByte) {
    var payloadStr = "QSG-FITTING-ROOM-SAMPLE-V1|" + canonicalJson(doc.replay);
    var bytes = new TextEncoder().encode(payloadStr);
    if (tamperByte && bytes.length > 40) {
      bytes = new Uint8Array(bytes);
      bytes[40] = bytes[40] ^ 0x01;
    }
    var sigBytes = b64ToBytes(doc.signature);
    return window.crypto.subtle.verify({ name: "Ed25519" }, sampleCryptoKey, sigBytes, bytes);
  }

  function checkReleaseBinding(doc) {
    if (!releaseManifest || !Array.isArray(releaseManifest.files)) return true;
    var entry = null;
    for (var i = 0; i < releaseManifest.files.length; i++) {
      if (releaseManifest.files[i].file === expectedArchive) {
        entry = releaseManifest.files[i];
        break;
      }
    }
    if (!entry) return false;
    return entry.sha256 === doc.replay.release_sha256;
  }

  function renderActiveReplay() {
    var doc = replays[activeScenario];
    if (!doc || !stageEl) return;

    var boundOk = checkReleaseBinding(doc);
    if (staleNotice) staleNotice.hidden = boundOk;

    // Update active tab button styling
    if (scenarioBar) {
      var btns = scenarioBar.querySelectorAll("button[data-scenario]");
      for (var b = 0; b < btns.length; b++) {
        var isAct = btns[b].getAttribute("data-scenario") === activeScenario;
        btns[b].className = isAct ? "try-btn try-btn-active" : "try-btn";
        btns[b].setAttribute("aria-pressed", isAct ? "true" : "false");
      }
    }

    while (stageEl.firstChild) stageEl.removeChild(stageEl.firstChild);

    stageEl.appendChild(el("div", "replay-watermark", "SAMPLE · NOT A RECEIPT · SAMPLE · NOT A RECEIPT"));

    var head = el("div", "replay-step-head");
    head.appendChild(el("h3", "", doc.replay.scenario_title || doc.replay.scenario_id));
    head.appendChild(el("span", "try-pill try-pill-sample", "VERDICT: " + doc.replay.verdict));
    stageEl.appendChild(head);

    stageEl.appendChild(el("p", "try-card-meta",
      "Release: " + doc.replay.product + " " + doc.replay.product_version +
      " (" + doc.replay.release_archive + ") · SHA-256: " + doc.replay.release_sha256
    ));
    stageEl.appendChild(el("p", "try-card-meta",
      "Sample key: " + doc.replay.sample_kid +
      " · Fixture bundle SHA-256: " + doc.replay.fixture_bundle_sha256 +
      " · Captured: " + doc.replay.generated_utc + " (" + doc.replay.captured_on_platform + ")"
    ));

    for (var i = 0; i < doc.replay.steps.length; i++) {
      var st = doc.replay.steps[i];
      var box = el("div", "replay-step");
      var sh = el("div", "replay-step-head");
      sh.appendChild(el("strong", "", "Step " + st.n + ": " + st.label));
      sh.appendChild(el("span", st.exit_code === 0 ? "try-pill try-pill-ok" : "try-pill try-pill-danger", "exit code " + st.exit_code));
      box.appendChild(sh);

      // Plain text only via textContent (RT-09)
      var pre = el("pre", "replay-pre", st.output);
      box.appendChild(pre);

      // Stamp repeated under every step (RT-02)
      box.appendChild(el("div", "replay-step-stamp", doc.replay.stamp));
      stageEl.appendChild(box);
    }

    stageEl.appendChild(el("div", "replay-watermark", "SAMPLE · NOT A VERIFICATION OF ANY CUSTOMER FILE"));

    // Run browser-local Web Crypto Ed25519 signature check (no network request)
    if (sampleCryptoKey && window.crypto && window.crypto.subtle) {
      verifyReplaySignature(doc, tamperedMode).then(function (valid) {
        if (verifyStatusEl) {
          verifyStatusEl.className = valid ? "verify-status verify-status-ok" : "verify-status verify-status-tamper";
          verifyStatusEl.textContent = valid
            ? "BROWSER SIGNATURE CHECK: VERIFIED (SAMPLE Ed25519 signature matches qsg-fr-sample-ed25519-2026-01)"
            : "BROWSER SIGNATURE CHECK: TAMPER DETECTED (1 byte flipped in memory; Ed25519 signature rejected)";
        }
        if (verifyDetailEl) {
          verifyDetailEl.textContent = valid
            ? "Checked locally in your browser with Web Crypto over 'QSG-FITTING-ROOM-SAMPLE-V1|' + canonical JSON. No network request was made. Hybrid ML-DSA-65 product signatures are recorded in the replay and checked by the installed CLI."
            : "Your browser flipped one byte in the in-memory copy of the signed SAMPLE replay and re-verified it locally. The Ed25519 signature failed closed with zero network requests.";
        }
      }).catch(function () {
        if (verifyStatusEl) {
          verifyStatusEl.className = "verify-status";
          verifyStatusEl.textContent = "Browser Web Crypto Ed25519 unavailable in this browser; download the signed SAMPLE JSON to verify offline.";
        }
      });
    }
  }

  function downloadActiveReplay() {
    var doc = replays[activeScenario];
    if (!doc) return;
    var fname = "QSG-SAMPLE-" + productSlug + "-" + activeScenario + ".json";
    var blob = new Blob([JSON.stringify(doc, null, 2) + "\n"], { type: "application/json" });
    var url = URL.createObjectURL(blob);
    var a = document.createElement("a");
    a.href = url;
    a.download = fname;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  }

  if (tamperBtn) {
    tamperBtn.addEventListener("click", function () {
      tamperedMode = true;
      renderActiveReplay();
    });
  }
  if (resetBtn) {
    resetBtn.addEventListener("click", function () {
      tamperedMode = false;
      renderActiveReplay();
    });
  }
  if (downloadBtn) {
    downloadBtn.addEventListener("click", downloadActiveReplay);
  }

  if (scenarioBar) {
    scenarioBar.addEventListener("click", function (ev) {
      var btn = ev.target && ev.target.closest ? ev.target.closest("button[data-scenario]") : null;
      if (!btn) return;
      activeScenario = btn.getAttribute("data-scenario");
      tamperedMode = false;
      renderActiveReplay();
    });
  }

  // Load static same-origin files once
  var fetches = [
    fetch("../sample-keys.json", { credentials: "omit" }).then(function (r) { return r.json(); }),
    fetch("../../keys/QSG-Release-Manifest-2026-12-28.json", { credentials: "omit" }).then(function (r) { return r.json(); }),
  ];
  for (var f = 0; f < replayFiles.length; f++) {
    (function (sc) {
      fetches.push(
        fetch("replay/" + sc + ".json", { credentials: "omit" })
          .then(function (r) { return r.json(); })
          .then(function (j) { replays[sc] = j; })
      );
    })(replayFiles[f]);
  }

  Promise.all(fetches).then(function (res) {
    sampleKeyDoc = res[0];
    releaseManifest = res[1];
    var spki = b64ToBytes(sampleKeyDoc.keys[0].public_key_spki_base64);
    if (window.crypto && window.crypto.subtle) {
      return window.crypto.subtle.importKey("spki", spki, { name: "Ed25519" }, false, ["verify"])
        .then(function (k) { sampleCryptoKey = k; })
        .catch(function () { sampleCryptoKey = null; });
    }
  }).then(function () {
    renderActiveReplay();
  });

  // === Merged SealSign 3-File Sample Byte-Flip Verifier (RT-12) ===
  var ssDemo = document.getElementById("sealsign-byteflip-demo");
  if (ssDemo) {
    var ARTIFACTS = [
      {
        path: "model-weights-0001.meta.json",
        text: '{"model":"sample-model","shard":"0001-of-0004","format":"safetensors"}\n',
        sha256: "ededcfab6fd4b5c1ea2a76232721401bd6839ffd04c90e58d489f2fced6e1fb5",
        sha512: "acc50bcbb55183b7c7a12cdb5f9295ea25ab44a4f17cfdf1065574e2341d15e6e9b994621f475ab0c60767f4db4dcd0d3270ad2b8300b01378b803908a1fde17"
      },
      {
        path: "policy.json",
        text: '{\n  "profile": "sample-release-policy",\n  "require_hybrid_signatures": true\n}\n',
        sha256: "4265de9f0b19f167b204e58b7b9f8996b3ab102cfba6dbcd0845f55e2368c0d2",
        sha512: "f07c7f3ebc4dbc43eab2138905a83eab8f927f48575c9a3a3241c73fc54576a0550e4b9436f478454fe73fd0c590281fafcde2c8cef4991c10359a4990a014db"
      },
      {
        path: "sample-release.bin",
        text: "QSG sample release binary stub\nbuild: sample-2026.12\n",
        sha256: "73bde798ed037590579c3ba099520aac44f882e69983767dd1bbbb68dbb95e52",
        sha512: "ddeff82f0ed0f765e84777d20e3cf44e203a2ef718bf6b8c4548e7fdc4f67f53eea1bbc3f6bf7b0897a48cfe0f5a49323b7df4c531502bda1e3f86903b074238"
      }
    ];
    var ssTampered = false;
    var enc = new TextEncoder();
    var bfStatus = document.getElementById("bf-status");
    var bfPayload = document.getElementById("bf-payload");
    var bfFlipBtn = document.getElementById("bf-flip-btn");
    var bfResetBtn = document.getElementById("bf-reset-btn");

    function toHex(buf) {
      var u = new Uint8Array(buf);
      var s = "";
      for (var i = 0; i < u.length; i++) s += (u[i] < 16 ? "0" : "") + u[i].toString(16);
      return s;
    }

    function runByteFlipCheck() {
      var polText = ARTIFACTS[1].text;
      var bytes = enc.encode(polText);
      if (ssTampered) {
        bytes = new Uint8Array(bytes);
        bytes[20] = bytes[20] ^ 0x01;
      }
      if (bfPayload) {
        var display = "";
        for (var i = 0; i < bytes.length; i++) display += String.fromCharCode(bytes[i]);
        bfPayload.textContent = display;
      }
      Promise.all([
        window.crypto.subtle.digest("SHA-256", bytes).then(toHex),
        window.crypto.subtle.digest("SHA-512", bytes).then(toHex),
      ]).then(function (hashes) {
        var ok = hashes[0] === ARTIFACTS[1].sha256 && hashes[1] === ARTIFACTS[1].sha512;
        if (bfStatus) {
          bfStatus.className = ok ? "verify-status verify-status-ok" : "verify-status verify-status-tamper";
          bfStatus.textContent = ok
            ? "Your browser check of a QSG sample: VERIFIED — policy.json SHA-256 and SHA-512 match the sample manifest (0 network requests)."
            : "Your browser check of a QSG sample: TAMPER — 1 byte flipped in policy.json; SHA-256 (" + hashes[0].slice(0, 16) + "…) no longer matches (" + ARTIFACTS[1].sha256.slice(0, 16) + "…).";
        }
      });
    }

    if (bfFlipBtn) bfFlipBtn.addEventListener("click", function () { ssTampered = true; runByteFlipCheck(); });
    if (bfResetBtn) bfResetBtn.addEventListener("click", function () { ssTampered = false; runByteFlipCheck(); });
    runByteFlipCheck();
  }
})();
