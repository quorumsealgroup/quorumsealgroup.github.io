/* QSG SealSign - "Inspect & Verify Sample Sealed Manifest" demo.
   100% browser-local vanilla JS. No network requests, no storage, no cookies.
   Computes real SHA-256 and SHA-512 digests of the sample artifacts with the
   Web Crypto API and compares them with the sample manifest. The hybrid
   Ed25519 + ML-DSA-65 signatures are NOT checked in the browser; full hybrid
   signature verification runs locally with the QSG SealSign CLI. */
(function () {
  "use strict";

  var root = document.getElementById("live-demo");
  if (!root || !root.hasAttribute("data-manifest-demo")) return;

  /* Sample artifact bytes, exactly as sealed (UTF-8). */
  var ARTIFACTS = [
    {
      path: "model-weights-0001.meta.json",
      label: "Model weights metadata shard",
      text: '{"model":"sample-model","shard":"0001-of-0004","format":"safetensors"}\n',
      sha256: "ededcfab6fd4b5c1ea2a76232721401bd6839ffd04c90e58d489f2fced6e1fb5",
      sha512: "acc50bcbb55183b7c7a12cdb5f9295ea25ab44a4f17cfdf1065574e2341d15e6e9b994621f475ab0c60767f4db4dcd0d3270ad2b8300b01378b803908a1fde17"
    },
    {
      path: "policy.json",
      label: "Release policy config",
      text: '{\n  "profile": "sample-release-policy",\n  "require_hybrid_signatures": true\n}\n',
      sha256: "4265de9f0b19f167b204e58b7b9f8996b3ab102cfba6dbcd0845f55e2368c0d2",
      sha512: "f07c7f3ebc4dbc43eab2138905a83eab8f927f48575c9a3a3241c73fc54576a0550e4b9436f478454fe73fd0c590281fafcde2c8cef4991c10359a4990a014db"
    },
    {
      path: "sample-release.bin",
      label: "Release binary stub",
      text: "QSG sample release binary stub\nbuild: sample-2026.12\n",
      sha256: "73bde798ed037590579c3ba099520aac44f882e69983767dd1bbbb68dbb95e52",
      sha512: "ddeff82f0ed0f765e84777d20e3cf44e203a2ef718bf6b8c4548e7fdc4f67f53eea1bbc3f6bf7b0897a48cfe0f5a49323b7df4c531502bda1e3f86903b074238"
    }
  ];

  var TAMPER = { path: "sample-release.bin", offset: 4 };

  var SIGNER = {
    ed25519PublicKeySha256: "d6a8fd5eda4547417fe1b7e9e473d512caf7914bacf421280de088900cf48445",
    mlDsa65PublicKeySha256: "6360c55957edf1fb937008c80545f9b3ece9293af8ee7b7ba8e60a924081fb4f"
  };

  var encoder = new TextEncoder();
  var state = {};
  var tampered = false;
  var busy = false;
  var runId = 0;

  var els = {
    badge: document.getElementById("md-state"),
    verify: document.getElementById("md-verify"),
    tamper: document.getElementById("md-tamper"),
    reset: document.getElementById("md-reset"),
    receipt: document.getElementById("md-receipt"),
    receiptBadge: document.getElementById("md-receipt-badge"),
    receiptTitle: document.getElementById("md-receipt-title"),
    receiptBody: document.getElementById("md-receipt-body"),
    receiptDetail: document.getElementById("md-receipt-detail"),
    json: document.getElementById("md-json"),
    live: document.getElementById("md-live"),
    alert: document.getElementById("md-crypto-alert")
  };

  function hex(buffer) {
    var bytes = new Uint8Array(buffer);
    var out = "";
    for (var i = 0; i < bytes.length; i++) out += (bytes[i] < 16 ? "0" : "") + bytes[i].toString(16);
    return out;
  }

  function hexByte(b) {
    return "0x" + (b < 16 ? "0" : "") + b.toString(16);
  }

  function printable(b) {
    return b >= 32 && b < 127 ? "'" + String.fromCharCode(b) + "'" : "non-printable";
  }

  function digest(alg, bytes) {
    return window.crypto.subtle.digest(alg, bytes).then(hex);
  }

  function rowFor(path) {
    return root.querySelector('[data-md-file="' + path + '"]');
  }

  function setText(el, text) {
    if (el) el.textContent = text;
  }

  function cryptoReady() {
    return !!(window.crypto && window.crypto.subtle && typeof window.crypto.subtle.digest === "function");
  }

  function renderPayload() {
    var bytes = state[TAMPER.path];
    var clean = encoder.encode(findArtifact(TAMPER.path).text);
    var pre = document.getElementById("md-payload");
    if (!pre) return;
    while (pre.firstChild) pre.removeChild(pre.firstChild);
    var text = "";
    for (var i = 0; i < bytes.length; i++) text += String.fromCharCode(bytes[i]);
    if (tampered) {
      pre.appendChild(document.createTextNode(text.slice(0, TAMPER.offset)));
      var mark = document.createElement("mark");
      mark.className = "md-byte-flip";
      mark.textContent = text.charAt(TAMPER.offset);
      pre.appendChild(mark);
      pre.appendChild(document.createTextNode(text.slice(TAMPER.offset + 1)));
    } else {
      pre.appendChild(document.createTextNode(text));
    }
    var note = document.getElementById("md-payload-note");
    if (tampered) {
      setText(note, "Tampered copy: byte offset " + TAMPER.offset + " changed from " + hexByte(clean[TAMPER.offset]) +
        " (" + printable(clean[TAMPER.offset]) + ") to " + hexByte(bytes[TAMPER.offset]) + " (" + printable(bytes[TAMPER.offset]) + ").");
    } else {
      setText(note, "Clean sample bytes (" + bytes.length + " bytes), exactly as sealed.");
    }
  }

  function findArtifact(path) {
    for (var i = 0; i < ARTIFACTS.length; i++) if (ARTIFACTS[i].path === path) return ARTIFACTS[i];
    return null;
  }

  function resetRows() {
    ARTIFACTS.forEach(function (a) {
      var row = rowFor(a.path);
      if (!row) return;
      row.removeAttribute("data-result");
      setText(row.querySelector("[data-md-size]"), String(encoder.encode(a.text).length));
      setText(row.querySelector("[data-md-c256]"), "Not computed yet");
      setText(row.querySelector("[data-md-c512]"), "Not computed yet");
      var st = row.querySelector("[data-md-status]");
      st.className = "status status-neutral";
      st.textContent = "PENDING";
    });
  }

  function setBadge(kind, text) {
    els.badge.className = "status " + kind;
    els.badge.textContent = text;
  }

  function applyReady() {
    runId++;
    tampered = false;
    ARTIFACTS.forEach(function (a) {
      state[a.path] = encoder.encode(a.text);
    });
    resetRows();
    renderPayload();
    setBadge("status-neutral", "READY");
    els.receipt.setAttribute("data-state", "ready");
    els.receiptBadge.className = "status status-neutral";
    els.receiptBadge.textContent = "READY";
    setText(els.receiptTitle, "Sample loaded. No verification run yet.");
    setText(els.receiptBody, "Choose Verify Sample Release to compute SHA-256 and SHA-512 for all 3 artifacts on your device, or Simulate 1-Byte Tamper to see a changed file fail closed.");
    els.receiptDetail.hidden = true;
    while (els.receiptDetail.firstChild) els.receiptDetail.removeChild(els.receiptDetail.firstChild);
    setText(els.json, JSON.stringify({
      demo: "QSG SealSign sample sealed manifest",
      state: "READY",
      filesListed: ARTIFACTS.length,
      note: "Press Verify Sample Release or Simulate 1-Byte Tamper to produce a sample verification output."
    }, null, 2));
  }

  function addDetail(label, value, highlight) {
    var wrap = document.createElement("div");
    var dt = document.createElement("dt");
    var dd = document.createElement("dd");
    dt.textContent = label;
    dd.textContent = value;
    if (highlight) dd.className = "md-mismatch";
    wrap.appendChild(dt);
    wrap.appendChild(dd);
    els.receiptDetail.appendChild(wrap);
  }

  function verifyAll(mode) {
    if (busy || !cryptoReady()) return;
    busy = true;
    var myRun = ++runId;
    var jobs = ARTIFACTS.map(function (a) {
      var bytes = state[a.path];
      return Promise.all([digest("SHA-256", bytes), digest("SHA-512", bytes)]).then(function (d) {
        return {
          path: a.path,
          size: bytes.length,
          expectedSize: encoder.encode(a.text).length,
          sha256: d[0],
          sha512: d[1],
          expected256: a.sha256,
          expected512: a.sha512,
          ok256: d[0] === a.sha256,
          ok512: d[1] === a.sha512
        };
      });
    });

    Promise.all(jobs).then(function (results) {
      if (myRun !== runId) return;
      busy = false;
      var failed = results.filter(function (r) { return !(r.ok256 && r.ok512 && r.size === r.expectedSize); });
      results.forEach(function (r) {
        var row = rowFor(r.path);
        if (!row) return;
        var ok = r.ok256 && r.ok512 && r.size === r.expectedSize;
        row.setAttribute("data-result", ok ? "match" : "mismatch");
        setText(row.querySelector("[data-md-size]"), String(r.size));
        var c256 = row.querySelector("[data-md-c256]");
        var c512 = row.querySelector("[data-md-c512]");
        setText(c256, r.sha256);
        setText(c512, r.sha512);
        c256.className = "md-hash " + (r.ok256 ? "md-match" : "md-mismatch");
        c512.className = "md-hash " + (r.ok512 ? "md-match" : "md-mismatch");
        var st = row.querySelector("[data-md-status]");
        st.className = "status " + (ok ? "status-ok" : "status-bad");
        st.textContent = ok ? "MATCH" : "MISMATCH";
      });

      while (els.receiptDetail.firstChild) els.receiptDetail.removeChild(els.receiptDetail.firstChild);

      var files = results.map(function (r) {
        return {
          path: r.path,
          size: r.size,
          sha256: r.ok256 ? "MATCH" : "MISMATCH",
          sha512: r.ok512 ? "MATCH" : "MISMATCH"
        };
      });

      if (failed.length === 0) {
        setBadge("status-ok", "PASS");
        els.receipt.setAttribute("data-state", "pass");
        els.receiptBadge.className = "status status-ok";
        els.receiptBadge.textContent = "PASS";
        setText(els.receiptTitle, "PASS \u2014 Fail-Closed Verified (Exit Code 0)");
        setText(els.receiptBody, "All 3 sample artifacts match both their SHA-256 and SHA-512 digests in the manifest. Digests were computed live in this browser with the Web Crypto API.");
        els.receiptDetail.hidden = true;
        setText(els.json, JSON.stringify({
          verdict: "VERIFIED",
          exitCode: 0,
          scope: "browser-digest-chain",
          checks: {
            sha256: "PASSED",
            sha512: "PASSED",
            inventory: "PASSED",
            ed25519: "NOT_CHECKED_IN_BROWSER",
            mlDsa65: "NOT_CHECKED_IN_BROWSER"
          },
          findings: [],
          targetKind: "directory",
          filesChecked: results.length,
          files: files,
          signer: SIGNER,
          note: "Hybrid Ed25519 + ML-DSA-65 signature verification runs locally with the QSG SealSign CLI."
        }, null, 2));
        setText(els.live, "PASS. All 3 sample artifacts match their SHA-256 and SHA-512 digests. Exit code 0.");
      } else {
        var clean = encoder.encode(findArtifact(TAMPER.path).text);
        var now = state[TAMPER.path];
        var f = failed[0];
        setBadge("status-bad", "FAIL-CLOSED");
        els.receipt.setAttribute("data-state", "fail");
        els.receiptBadge.className = "status status-bad";
        els.receiptBadge.textContent = "FAIL-CLOSED";
        setText(els.receiptTitle, "FAIL-CLOSED \u2014 Hash Mismatch Detected (Exit Code 2)");
        setText(els.receiptBody, "One byte changed in " + f.path + ". Its recomputed digests no longer match the manifest, so verification fails closed and the release is rejected as TAMPER.");
        addDetail("Tampered file", f.path, true);
        if (tampered && f.path === TAMPER.path) {
          addDetail("Byte offset", String(TAMPER.offset) + " (0-based)");
          addDetail("Byte flip", hexByte(clean[TAMPER.offset]) + " (" + printable(clean[TAMPER.offset]) + ") \u2192 " +
            hexByte(now[TAMPER.offset]) + " (" + printable(now[TAMPER.offset]) + ")", true);
        }
        addDetail("Expected SHA-256", f.expected256);
        addDetail("Computed SHA-256", f.sha256, !f.ok256);
        addDetail("Expected SHA-512", f.expected512);
        addDetail("Computed SHA-512", f.sha512, !f.ok512);
        els.receiptDetail.hidden = false;

        var findings = [];
        failed.forEach(function (r) {
          if (!r.ok256) findings.push("SHA-256 mismatch: " + r.path);
          if (!r.ok512) findings.push("SHA-512 mismatch: " + r.path);
        });
        setText(els.json, JSON.stringify({
          verdict: "TAMPER",
          exitCode: 2,
          scope: "browser-digest-chain",
          checks: {
            sha256: failed.some(function (r) { return !r.ok256; }) ? "FAILED" : "PASSED",
            sha512: failed.some(function (r) { return !r.ok512; }) ? "FAILED" : "PASSED",
            inventory: "PASSED",
            ed25519: "NOT_CHECKED_IN_BROWSER",
            mlDsa65: "NOT_CHECKED_IN_BROWSER"
          },
          findings: findings,
          tamper: tampered ? {
            path: TAMPER.path,
            byteOffset: TAMPER.offset,
            originalByte: hexByte(clean[TAMPER.offset]),
            tamperedByte: hexByte(now[TAMPER.offset])
          } : undefined,
          digests: {
            path: f.path,
            expectedSha256: f.expected256,
            computedSha256: f.sha256,
            expectedSha512: f.expected512,
            computedSha512: f.sha512
          },
          targetKind: "directory",
          filesChecked: results.length,
          files: files,
          signer: SIGNER,
          note: "Hybrid Ed25519 + ML-DSA-65 signature verification runs locally with the QSG SealSign CLI."
        }, null, 2));
        setText(els.live, "Fail-closed. Hash mismatch detected in " + f.path + ". Exit code 2.");
      }
    }, function () {
      busy = false;
      setBadge("status-warn", "UNAVAILABLE");
      setText(els.receiptBody, "This browser could not compute digests with the Web Crypto API. You can still verify releases offline with the QSG SealSign CLI.");
    });
  }

  function applyTamper() {
    if (!cryptoReady()) return;
    runId++;
    busy = false;
    ARTIFACTS.forEach(function (a) {
      state[a.path] = encoder.encode(a.text);
    });
    var copy = new Uint8Array(state[TAMPER.path]);
    copy[TAMPER.offset] = copy[TAMPER.offset] ^ 0x01;
    state[TAMPER.path] = copy;
    tampered = true;
    renderPayload();
    verifyAll("tamper");
  }

  if (!cryptoReady()) {
    if (els.alert) els.alert.hidden = false;
    [els.verify, els.tamper].forEach(function (b) { if (b) b.disabled = true; });
  }

  els.verify.addEventListener("click", function () {
    verifyAll("verify");
  });
  els.tamper.addEventListener("click", applyTamper);
  els.reset.addEventListener("click", function () {
    applyReady();
    setText(els.live, "Sample reset to the clean state.");
    els.verify.focus();
  });

  applyReady();
})();
