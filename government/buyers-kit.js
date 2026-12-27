/* Quorum Seal Group — GPC & P-Card Buyer's Kit memo copy.
   Runs locally only. No network requests, no storage, no cookies, no trackers. */
(function () {
  "use strict";
  var btn = document.getElementById("copy-memo");
  var memo = document.getElementById("memo-text");
  var status = document.getElementById("memo-copy-status");
  if (!btn || !memo) return;

  function setStatus(message, ok) {
    if (!status) return;
    status.textContent = message;
    status.setAttribute("data-kind", ok ? "ok" : "error");
  }

  function fallbackCopy(text) {
    var area = document.createElement("textarea");
    area.setAttribute("readonly", "");
    area.value = text;
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    var ok = false;
    try { ok = document.execCommand("copy"); } catch (err) { ok = false; }
    document.body.removeChild(area);
    return ok;
  }

  function done(ok) {
    if (ok) {
      setStatus("Memo copied. Paste it into your purchase file and fill in the bracketed fields.", true);
      btn.textContent = "Copied";
      window.setTimeout(function () { btn.textContent = "Copy Micro-Purchase Justification Memo"; }, 2500);
    } else {
      setStatus("Copy failed. Select the memo text and copy it manually.", false);
    }
  }

  btn.addEventListener("click", function () {
    var text = memo.textContent.replace(/\n{3,}/g, "\n\n").trim() + "\n";
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () { done(true); }).catch(function () { done(fallbackCopy(text)); });
    } else {
      done(fallbackCopy(text));
    }
  });
})();
