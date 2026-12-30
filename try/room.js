/* QSG Fitting Rooms: signed SAMPLE replay and browser tamper check.
   100% browser-local Web Crypto (Ed25519 + SHA-256 + SHA-512).
   Zero cookies, zero localStorage, zero IndexedDB, zero third-party requests.
   Fails closed: any load, parse, key, shape, signature, or room/scenario mismatch
   shows UNVERIFIED and never draws content that looks verified. */
(function () {
  "use strict";

  var root = document.getElementById("room-app");
  if (!root) return;

  var productSlug = root.getAttribute("data-product") || "";
  var replayFiles = (root.getAttribute("data-replays") || "").split(",").filter(Boolean);
  var expectedArchive = root.getAttribute("data-release-archive");
  var expectedProduct = root.getAttribute("data-product-name") || "";
  var expectedUrl = "https://quorumsealgroup.com/try/" + productSlug + "/";
  var EXPECTED_KID = "qsg-fr-sample-ed25519-2026-01";
  var SAMPLE_STAMP = "SAMPLE: not a verification of any customer file";

  var scenarioBar = document.getElementById("scenario-tabs");
  var staleNotice = document.getElementById("stale-notice");
  var stageEl = document.getElementById("replay-stage");
  var verifyStatusEl = document.getElementById("replay-verify-status");
  var verifyDetailEl = document.getElementById("replay-verify-detail");
  var tamperBtn = document.getElementById("replay-tamper-btn");
  var resetBtn = document.getElementById("replay-reset-btn");
  var downloadBtn = document.getElementById("replay-download-btn");
  var manifestHashEl = document.getElementById("fr-manifest-sha256");

  var sampleKid = null;
  var sampleCryptoKey = null;
  var keyError = null;
  var releaseManifest = null;
  var replays = {};      // slot -> { doc: object } or { error: string }
  var activeScenario = replayFiles[0] || "";
  var tamperedMode = false;
  var renderSeq = 0;
  var downloadName = null;

  function canonicalJson(val) {
    if (val === null || typeof val !== "object") return JSON.stringify(val);
    if (Array.isArray(val)) return "[" + val.map(canonicalJson).join(",") + "]";
    var keys = Object.keys(val).sort();
    return "{" + keys.map(function (k) { return JSON.stringify(k) + ":" + canonicalJson(val[k]); }).join(",") + "}";
  }

  function b64ToBytes(b64) {
    if (typeof b64 !== "string" || !/^[A-Za-z0-9+/]+={0,2}$/.test(b64)) throw new Error("bad base64");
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

  function clearNode(node) {
    while (node && node.firstChild) node.removeChild(node.firstChild);
  }

  function loadJson(url) {
    return fetch(url, { credentials: "omit" }).then(function (r) {
      if (!r.ok) throw new Error("HTTP " + r.status);
      return r.text();
    }).then(function (t) {
      return JSON.parse(t);
    });
  }

  function setStatus(kind, text, detail) {
    if (verifyStatusEl) {
      verifyStatusEl.className = "verify-status " + (kind === "ok" ? "verify-status-ok" : "verify-status-tamper");
      verifyStatusEl.textContent = text;
    }
    if (verifyDetailEl && detail !== undefined) verifyDetailEl.textContent = detail;
  }

  function setStageUnverified(on) {
    if (!stageEl) return;
    stageEl.className = on ? "replay-stage replay-stage-unverified" : "replay-stage";
  }

  function showFailure(text, detail) {
    setStageUnverified(true);
    setStatus("fail", text, detail);
    downloadName = null;
    if (downloadBtn) downloadBtn.disabled = true;
  }

  function showCouldNotVerify(reason) {
    clearNode(stageEl);
    if (stageEl) {
      stageEl.appendChild(el("div", "replay-unverified-banner", "UNVERIFIED SAMPLE"));
      stageEl.appendChild(el("p", "try-lead", "This sample could not be loaded or checked, so nothing is shown as verified."));
    }
    showFailure("BROWSER SIGNATURE CHECK: UNVERIFIED. COULD NOT VERIFY THIS SAMPLE (" + reason + ")",
      "The room fails closed: a sample that cannot be loaded, read, or checked is never shown as verified. Download the signed SAMPLE JSON files linked below and check them yourself against the sample key on the Keys page.");
  }

  function shapeOk(doc) {
    if (!doc || typeof doc !== "object" || Array.isArray(doc)) return false;
    var r = doc.replay;
    if (!r || typeof r !== "object" || Array.isArray(r)) return false;
    if (typeof doc.signature !== "string") return false;
    if (!Array.isArray(r.steps)) return false;
    for (var i = 0; i < r.steps.length; i++) {
      var s = r.steps[i];
      if (!s || typeof s !== "object") return false;
    }
    return true;
  }

  function verifyReplaySignature(doc, tamperByte) {
    var payloadStr = "QSG-FITTING-ROOM-SAMPLE-V1|" + canonicalJson(doc.replay);
    var bytes = new TextEncoder().encode(payloadStr);
    if (tamperByte && bytes.length > 40) {
      bytes = new Uint8Array(bytes);
      bytes[40] = bytes[40] ^ 0x01;
    }
    var sigBytes = b64ToBytes(doc.signature);
    if (sigBytes.length !== 64) return Promise.resolve(false);
    return window.crypto.subtle.verify({ name: "Ed25519" }, sampleCryptoKey, sigBytes, bytes);
  }

  // Binding: a valid signature alone is not enough; the replay must belong to this room and slot.
  function bindingProblems(doc, slot) {
    var r = doc.replay;
    var p = [];
    if (r.canonical_url !== expectedUrl) p.push("room address");
    if (r.product !== expectedProduct) p.push("product");
    if (r.scenario_id !== slot) p.push("scenario");
    if (r.result_type !== "fitting-room-sample") p.push("result type");
    if (r.not_a_receipt !== true || r.stamp !== SAMPLE_STAMP) p.push("SAMPLE marking");
    if (r.sample_kid !== sampleKid || r.sample_kid !== EXPECTED_KID) p.push("sample key id");
    return p;
  }

  function safeToken(s) {
    return String(s).toLowerCase().replace(/[^a-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "unknown";
  }

  function nameFromSignedFields(doc) {
    var prod = String(doc.replay.product || "").replace(/^QSG\s+/i, "");
    return "QSG-SAMPLE-" + safeToken(prod) + "-" + safeToken(doc.replay.scenario_id) + ".json";
  }

  // Release binding fails closed: a missing or malformed release manifest shows the stale notice.
  function checkReleaseBinding(doc) {
    if (!releaseManifest || !Array.isArray(releaseManifest.files)) return false;
    var entry = null;
    for (var i = 0; i < releaseManifest.files.length; i++) {
      var f = releaseManifest.files[i];
      if (f && f.file === expectedArchive) { entry = f; break; }
    }
    if (!entry || typeof entry.sha256 !== "string") return false;
    return entry.sha256 === doc.replay.release_sha256;
  }

  function drawReplay(doc, verified) {
    clearNode(stageEl);
    if (!verified) {
      stageEl.appendChild(el("div", "replay-unverified-banner", "UNVERIFIED SAMPLE: do not rely on the content below"));
    }
    stageEl.appendChild(el("div", "replay-watermark", "SAMPLE · NOT A RECEIPT · SAMPLE · NOT A RECEIPT"));

    var head = el("div", "replay-step-head");
    head.appendChild(el("h3", "", doc.replay.scenario_title || doc.replay.scenario_id || "Sample"));
    if (verified) {
      head.appendChild(el("span", "try-pill try-pill-sample", "VERDICT: " + doc.replay.verdict));
    } else {
      head.appendChild(el("span", "try-pill try-pill-danger", "VERDICT: UNVERIFIED"));
    }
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
      sh.appendChild(el("span", verified && st.exit_code === 0 ? "try-pill try-pill-ok" : "try-pill try-pill-danger", "exit code " + st.exit_code));
      box.appendChild(sh);

      // Plain text only via textContent
      box.appendChild(el("pre", "replay-pre", st.output));

      // SAMPLE stamp repeated under every step
      box.appendChild(el("div", "replay-step-stamp", verified ? SAMPLE_STAMP : "UNVERIFIED SAMPLE"));
      stageEl.appendChild(box);
    }

    stageEl.appendChild(el("div", "replay-watermark", "SAMPLE · NOT A VERIFICATION OF ANY CUSTOMER FILE"));
  }

  function updateTabs() {
    if (!scenarioBar) return;
    var btns = scenarioBar.querySelectorAll("button[data-scenario]");
    for (var b = 0; b < btns.length; b++) {
      var isAct = btns[b].getAttribute("data-scenario") === activeScenario;
      btns[b].className = isAct ? "try-btn try-btn-active" : "try-btn";
      btns[b].setAttribute("aria-pressed", isAct ? "true" : "false");
    }
  }

  function renderActiveReplay() {
    var seq = ++renderSeq;
    updateTabs();
    if (downloadBtn) downloadBtn.disabled = true;
    downloadName = null;

    if (keyError) { showCouldNotVerify(keyError); if (staleNotice) staleNotice.hidden = true; return; }

    var slot = replays[activeScenario];
    if (!slot) { showCouldNotVerify("sample not loaded"); return; }
    if (slot.error) { showCouldNotVerify(slot.error); return; }
    var doc = slot.doc;
    if (!shapeOk(doc)) { showCouldNotVerify("sample file is not a valid signed SAMPLE replay"); return; }

    if (staleNotice) {
      staleNotice.hidden = checkReleaseBinding(doc);
      if (!staleNotice.hidden) {
        var releaseEntry = null;
        if (releaseManifest && Array.isArray(releaseManifest.files)) {
          for (var ri = 0; ri < releaseManifest.files.length; ri++) {
            var rf = releaseManifest.files[ri];
            if (rf && rf.file === expectedArchive) { releaseEntry = rf; break; }
          }
        }
        var hasHash = !!releaseEntry && typeof releaseEntry.sha256 === "string";
        var staleTitle = document.getElementById("stale-notice-title");
        var staleText = document.getElementById("stale-notice-text");
        if (staleTitle) staleTitle.textContent = hasHash ? "This room is being updated for the new release." : "Could not confirm the release list.";
        if (staleText) staleText.textContent = hasHash
          ? "The recorded replay hash no longer matches the signed release manifest."
          : "This room couldn't confirm the release list, so it can't confirm that this replay matches the current release. Reload the page to try again.";
      }
    }

    if (!sampleCryptoKey || !window.crypto || !window.crypto.subtle) {
      drawReplay(doc, false);
      showFailure("BROWSER SIGNATURE CHECK: UNVERIFIED. COULD NOT VERIFY THIS SAMPLE (browser signature check unavailable)",
        "This browser could not run the Ed25519 check. Download the signed SAMPLE JSON and verify it against the sample key on the Keys page.");
      return;
    }

    // Draw as unverified first; only a fully passed check upgrades the stage.
    drawReplay(doc, false);
    setStageUnverified(true);
    setStatus("fail", "BROWSER SIGNATURE CHECK: checking...", "");

    var sigOk;
    try {
      sigOk = verifyReplaySignature(doc, false);
    } catch (e) {
      sigOk = Promise.reject(e);
    }

    sigOk.then(function (valid) {
      if (seq !== renderSeq) return null;
      if (!valid) {
        showFailure("BROWSER SIGNATURE CHECK: UNVERIFIED. The signature does not match this sample and the sample key.",
          "The Ed25519 signature on this file does not match its content and the published sample key. The file may have been changed or signed with a different key. Do not rely on it.");
        return null;
      }
      var problems = bindingProblems(doc, activeScenario);
      if (problems.length) {
        showFailure("BROWSER SIGNATURE CHECK: UNVERIFIED. SIGNATURE VALID, BUT THIS REPLAY DOES NOT BELONG TO THIS ROOM/SCENARIO (" + problems.join(", ") + " mismatch).",
          "The signature is genuine, but the signed room address, product, scenario, SAMPLE marking, or key id does not match this room and scenario. Do not rely on it here.");
        // The signature is genuine, so the download may be offered, named from the signed fields.
        downloadName = nameFromSignedFields(doc);
        if (downloadBtn) downloadBtn.disabled = false;
        return null;
      }
      if (!tamperedMode) {
        drawReplay(doc, true);
        setStageUnverified(false);
        setStatus("ok", "BROWSER SIGNATURE CHECK: VERIFIED (SAMPLE Ed25519 signature matches " + EXPECTED_KID + ", and the replay belongs to this room and scenario)",
          "Checked locally in your browser with Web Crypto over 'QSG-FITTING-ROOM-SAMPLE-V1|' + canonical JSON. No network request was made. Hybrid ML-DSA-65 product signatures are recorded in the replay and checked by the installed CLI.");
        downloadName = nameFromSignedFields(doc);
        if (downloadBtn) downloadBtn.disabled = false;
        return null;
      }
      return verifyReplaySignature(doc, true).then(function (stillValid) {
        if (seq !== renderSeq) return;
        drawReplay(doc, false);
        if (stillValid) {
          showFailure("BROWSER SIGNATURE CHECK: UNVERIFIED. The tamper demo did not change the result as expected.",
            "Reload the page and try again.");
          return;
        }
        showFailure("BROWSER SIGNATURE CHECK: UNVERIFIED. TAMPER DETECTED (demo only: 1 byte flipped in memory; Ed25519 signature rejected).",
          "Your browser flipped one byte in the in-memory copy of the signed SAMPLE replay and re-verified it locally. The Ed25519 signature failed closed with zero network requests. Click \"Restore clean replay\" to check the original again.");
        downloadName = nameFromSignedFields(doc);
        if (downloadBtn) downloadBtn.disabled = false;
      });
    }).catch(function () {
      if (seq !== renderSeq) return;
      drawReplay(doc, false);
      showFailure("BROWSER SIGNATURE CHECK: UNVERIFIED. COULD NOT VERIFY THIS SAMPLE (signature could not be read)",
        "The signature on this file is missing or malformed. Do not rely on it.");
    });
  }

  function downloadActiveReplay() {
    var slot = replays[activeScenario];
    if (!slot || !slot.doc || !downloadName) return;
    var blob = new Blob([JSON.stringify(slot.doc, null, 2) + "\n"], { type: "application/json" });
    var url = URL.createObjectURL(blob);
    var a = document.createElement("a");
    a.href = url;
    a.download = downloadName;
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
    downloadBtn.disabled = true;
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

  // Show the fitting-rooms manifest SHA-256 (read from its published .sha256 file).
  if (manifestHashEl) {
    fetch("../../keys/fitting-rooms-v1.json.sha256", { credentials: "omit" })
      .then(function (r) { if (!r.ok) throw new Error("HTTP " + r.status); return r.text(); })
      .then(function (t) {
        var m = /^\s*([0-9a-f]{64})\s/.exec(t);
        manifestHashEl.textContent = m ? m[1] : "unavailable; open /keys/fitting-rooms-v1.json.sha256";
      })
      .catch(function () { manifestHashEl.textContent = "unavailable; open /keys/fitting-rooms-v1.json.sha256"; });
  }

  // Load static same-origin files; each failure is recorded and shown, never left as "Waiting".
  var jobs = [];
  jobs.push(loadJson("../sample-keys.json").then(function (doc) {
    var k = doc && Array.isArray(doc.keys) ? doc.keys[0] : null;
    if (!k || typeof k.kid !== "string" || typeof k.public_key_spki_base64 !== "string") throw new Error("bad key file");
    sampleKid = k.kid;
    if (sampleKid !== EXPECTED_KID) { keyError = "unexpected sample key id"; return; }
    if (!window.crypto || !window.crypto.subtle) { keyError = "browser signature check unavailable"; return; }
    var spki;
    try { spki = b64ToBytes(k.public_key_spki_base64); } catch (e) { keyError = "sample key could not be read"; return; }
    return window.crypto.subtle.importKey("spki", spki, { name: "Ed25519" }, false, ["verify"])
      .then(function (ck) { sampleCryptoKey = ck; })
      .catch(function () { keyError = "sample key could not be read"; });
  }).catch(function () { keyError = "sample key could not be loaded"; }));

  jobs.push(loadJson("../../keys/QSG-Release-Manifest-2026-12-28.json").then(function (doc) {
    releaseManifest = doc;
  }).catch(function () { releaseManifest = null; }));

  replayFiles.forEach(function (sc) {
    jobs.push(loadJson("replay/" + encodeURIComponent(sc) + ".json").then(function (doc) {
      replays[sc] = { doc: doc };
    }).catch(function (e) {
      replays[sc] = { error: (e instanceof SyntaxError) ? "sample file is not valid JSON" : "sample file could not be loaded" };
    }));
  });

  Promise.all(jobs).then(function () {
    renderActiveReplay();
  }).catch(function () {
    showCouldNotVerify("unexpected loading error");
  });

  // === SealSign 3-file sample byte-flip check ===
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
      }).catch(function () {
        if (bfStatus) {
          bfStatus.className = "verify-status verify-status-tamper";
          bfStatus.textContent = "Your browser check of a QSG sample: COULD NOT CHECK (browser hashing unavailable).";
        }
      });
    }

    if (bfFlipBtn) bfFlipBtn.addEventListener("click", function () { ssTampered = true; runByteFlipCheck(); });
    if (bfResetBtn) bfResetBtn.addEventListener("click", function () { ssTampered = false; runByteFlipCheck(); });
    runByteFlipCheck();
  }
})();
