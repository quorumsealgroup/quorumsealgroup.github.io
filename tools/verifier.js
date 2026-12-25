/* Quorum Seal Group — Offline SHA-256 File & Release Verifier.
   100% browser-local: WebCrypto crypto.subtle.digest('SHA-256', ...).
   No network requests, no uploads, no storage, no cookies, no trackers. */
(function () {
  "use strict";

  var RELEASE_HASH = "763e7ceb8b167af0b733132867a86fa98f959e770d14220912cef76930484a6a";

  var $ = function (id) { return document.getElementById(id); };
  var tabFile = $("tab-file"), tabText = $("tab-text");
  var panelFile = $("panel-file"), panelText = $("panel-text");
  var dropzone = $("dropzone"), fileInput = $("file-input");
  var fileMeta = $("file-meta"), fileName = $("file-name"), fileSize = $("file-size");
  var textInput = $("text-input");
  var digestOutput = $("digest-output"), digestState = $("digest-state");
  var copyBtn = $("copy-digest"), clearBtn = $("clear-all");
  var expectedInput = $("expected-input");
  var verifyResult = $("verify-result"), verifyBadge = $("verify-badge"), verifyMessage = $("verify-message");
  var cryptoAlert = $("crypto-alert");
  var loadRelease = $("load-release-hash"), copyRelease = $("copy-release-hash");

  if (!tabFile || !digestOutput) return;

  var mode = "file";
  var digest = { file: null, text: null };
  var jobId = 0;
  var textTimer = null;

  var subtle = (window.crypto && window.crypto.subtle && typeof window.crypto.subtle.digest === "function") ? window.crypto.subtle : null;

  function toHex(buffer) {
    var bytes = new Uint8Array(buffer), out = "";
    for (var i = 0; i < bytes.length; i++) out += (bytes[i] < 16 ? "0" : "") + bytes[i].toString(16);
    return out;
  }

  function sha256(buffer) {
    return subtle.digest("SHA-256", buffer).then(toHex);
  }

  function formatBytes(n) {
    var exact = n.toLocaleString("en-US") + (n === 1 ? " byte" : " bytes");
    if (n < 1024) return exact;
    var units = ["KB", "MB", "GB", "TB"], v = n / 1024, u = 0;
    while (v >= 1024 && u < units.length - 1) { v /= 1024; u++; }
    return v.toFixed(v >= 100 ? 0 : v >= 10 ? 1 : 2) + " " + units[u] + " (" + exact + ")";
  }

  function setState(text, kind) {
    digestState.textContent = text;
    digestState.setAttribute("data-kind", kind || "");
  }

  function renderDigest() {
    var d = digest[mode];
    if (d) {
      digestOutput.textContent = d;
      digestOutput.removeAttribute("data-empty");
      copyBtn.disabled = false;
    } else {
      digestOutput.textContent = "\u2014";
      digestOutput.setAttribute("data-empty", "true");
      copyBtn.disabled = true;
    }
    renderComparison();
  }

  /* Normalize an expected digest: trim, lowercase, and take the leading
     64-hex token (e.g. "<hash>  filename.zip" or "<hash> *filename.zip"). */
  function parseExpected(raw) {
    var s = String(raw || "").trim().toLowerCase();
    if (!s) return { kind: "empty" };
    s = s.replace(/^sha-?256\s*[:=]\s*/, "").replace(/^\\+/, "");
    var m = s.match(/^([0-9a-f]{64})(?![0-9a-f])/);
    if (m) return { kind: "valid", value: m[1] };
    return { kind: "invalid" };
  }

  function setVerify(state, badge, message) {
    verifyResult.setAttribute("data-state", state);
    if (badge) { verifyBadge.textContent = badge; verifyBadge.hidden = false; }
    else { verifyBadge.textContent = ""; verifyBadge.hidden = true; }
    verifyMessage.textContent = message;
  }

  function renderComparison() {
    var exp = parseExpected(expectedInput.value);
    var d = digest[mode];
    if (exp.kind === "empty") {
      setVerify("idle", null, "Paste an expected SHA-256 to compare it with the computed digest.");
    } else if (exp.kind === "invalid") {
      setVerify("invalid", null, "That does not look like a SHA-256 digest. A SHA-256 digest is exactly 64 hexadecimal characters (0\u20139, a\u2013f).");
    } else if (!d) {
      setVerify("pending", null, "Expected digest recognized. " + (mode === "file" ? "Select a local file" : "Enter text") + " to compute its SHA-256 and compare.");
    } else if (d === exp.value) {
      setVerify("verified", "VERIFIED", "Computed SHA-256 matches the expected digest.");
    } else {
      setVerify("mismatch", "MISMATCH", "Computed SHA-256 does not match the expected digest. Do not run or trust the file.");
    }
  }

  function unavailable() {
    cryptoAlert.hidden = false;
    setState("WebCrypto unavailable", "error");
  }

  function computeError(err) {
    digest[mode] = null;
    setState("Could not read or hash this input", "error");
    renderDigest();
  }

  function hashFile(file) {
    if (!file) return;
    var id = ++jobId;
    fileName.textContent = file.name || "(unnamed file)";
    fileSize.textContent = formatBytes(file.size);
    fileMeta.hidden = false;
    digest.file = null;
    renderDigest();
    if (!subtle) { unavailable(); return; }
    setState(file.size === 0 ? "Computing SHA-256 of empty file\u2026" : "Computing SHA-256\u2026", "busy");
    dropzone.setAttribute("aria-busy", "true");
    // Yield a frame so the computing state paints before large reads begin.
    window.setTimeout(function () {
      var read;
      try {
        read = typeof file.arrayBuffer === "function"
          ? file.arrayBuffer()
          : new Promise(function (resolve, reject) {
              var fr = new FileReader();
              fr.onload = function () { resolve(fr.result); };
              fr.onerror = function () { reject(fr.error); };
              fr.readAsArrayBuffer(file);
            });
      } catch (e) { read = Promise.reject(e); }
      read.then(sha256).then(function (hex) {
        if (id !== jobId) return;
        dropzone.removeAttribute("aria-busy");
        digest.file = hex;
        if (mode === "file") {
          setState(file.size === 0 ? "Computed (empty file, 0 bytes)" : "Computed locally", "done");
          renderDigest();
        }
      }).catch(function (err) {
        if (id !== jobId) return;
        dropzone.removeAttribute("aria-busy");
        if (mode === "file") computeError(err);
      });
    }, 20);
  }

  function hashText() {
    var id = ++jobId;
    if (!subtle) { unavailable(); return; }
    var bytes = new TextEncoder().encode(textInput.value);
    setState("Computing SHA-256\u2026", "busy");
    sha256(bytes.buffer).then(function (hex) {
      if (id !== jobId || mode !== "text") return;
      digest.text = hex;
      setState("Computed locally (" + formatBytes(bytes.length) + " of UTF-8)", "done");
      renderDigest();
    }).catch(function (err) { if (id === jobId) computeError(err); });
  }

  function setMode(next, focus) {
    mode = next;
    var isFile = next === "file";
    tabFile.setAttribute("aria-selected", isFile ? "true" : "false");
    tabText.setAttribute("aria-selected", isFile ? "false" : "true");
    tabFile.tabIndex = isFile ? 0 : -1;
    tabText.tabIndex = isFile ? -1 : 0;
    panelFile.hidden = !isFile;
    panelText.hidden = isFile;
    if (focus) (isFile ? tabFile : tabText).focus();
    if (!subtle) { renderDigest(); unavailable(); return; }
    if (!isFile && digest.text === null) { hashText(); return; }
    setState(digest[mode] ? "Computed locally" : "Waiting for input", digest[mode] ? "done" : "");
    renderDigest();
  }

  tabFile.addEventListener("click", function () { setMode("file"); });
  tabText.addEventListener("click", function () { setMode("text"); });
  [tabFile, tabText].forEach(function (tab) {
    tab.addEventListener("keydown", function (e) {
      if (e.key === "ArrowRight" || e.key === "ArrowLeft" || e.key === "Home" || e.key === "End") {
        e.preventDefault();
        setMode(mode === "file" ? "text" : "file", true);
      }
    });
  });

  fileInput.addEventListener("change", function () {
    if (fileInput.files && fileInput.files.length) hashFile(fileInput.files[0]);
  });

  ["dragenter", "dragover"].forEach(function (type) {
    dropzone.addEventListener(type, function (e) {
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
      dropzone.classList.add("is-dragover");
    });
  });
  ["dragleave", "dragend"].forEach(function (type) {
    dropzone.addEventListener(type, function (e) {
      if (type === "dragleave" && dropzone.contains(e.relatedTarget)) return;
      dropzone.classList.remove("is-dragover");
    });
  });
  dropzone.addEventListener("drop", function (e) {
    e.preventDefault();
    dropzone.classList.remove("is-dragover");
    var files = e.dataTransfer && e.dataTransfer.files;
    if (files && files.length) {
      try { fileInput.files = files; } catch (err) { /* not assignable in every browser */ }
      hashFile(files[0]);
    }
  });
  // Never let a stray drop elsewhere navigate the tab away from the verifier.
  ["dragover", "drop"].forEach(function (type) {
    window.addEventListener(type, function (e) { if (!dropzone.contains(e.target)) e.preventDefault(); });
  });

  textInput.addEventListener("input", function () {
    window.clearTimeout(textTimer);
    textTimer = window.setTimeout(hashText, 120);
  });

  expectedInput.addEventListener("input", renderComparison);
  expectedInput.addEventListener("change", function () {
    var exp = parseExpected(expectedInput.value);
    if (exp.kind === "valid" && expectedInput.value !== exp.value) expectedInput.value = exp.value;
    renderComparison();
  });

  function copyText(text, button, doneLabel) {
    var original = button.getAttribute("data-label") || button.textContent;
    button.setAttribute("data-label", original);
    function feedback(ok) {
      button.textContent = ok ? doneLabel : "Copy failed";
      button.classList.toggle("is-copied", ok);
      window.clearTimeout(button._t);
      button._t = window.setTimeout(function () {
        button.textContent = original;
        button.classList.remove("is-copied");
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

  copyBtn.addEventListener("click", function () {
    var d = digest[mode];
    if (d) copyText(d, copyBtn, "Copied");
  });
  if (copyRelease) copyRelease.addEventListener("click", function () { copyText(RELEASE_HASH, copyRelease, "Copied"); });

  clearBtn.addEventListener("click", function () {
    jobId++;
    window.clearTimeout(textTimer);
    digest.file = null;
    digest.text = null;
    fileInput.value = "";
    fileMeta.hidden = true;
    fileName.textContent = "";
    fileSize.textContent = "";
    textInput.value = "";
    expectedInput.value = "";
    dropzone.removeAttribute("aria-busy");
    setState("Waiting for input", "");
    renderDigest();
    if (mode === "file") fileInput.focus(); else textInput.focus();
  });

  if (loadRelease) loadRelease.addEventListener("click", function () {
    expectedInput.value = RELEASE_HASH;
    renderComparison();
    expectedInput.focus({ preventScroll: true });
    try { expectedInput.setSelectionRange(0, 0); } catch (e) { /* ignore */ }
    expectedInput.scrollLeft = 0;
  });

  if (!subtle) unavailable();
  renderComparison();
})();
