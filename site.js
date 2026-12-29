/* Quorum Seal Group — local progressive enhancement only.
   No network requests, no storage, no cookies, no trackers. */
(function () {
  "use strict";

  // Copy-to-verify buttons: copy the referenced command text. Local only, no network.
  var copyButtons = document.querySelectorAll("[data-copy-target]");
  function selectNode(node) {
    try {
      var range = document.createRange();
      range.selectNodeContents(node);
      var sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
      return true;
    } catch (err) { return false; }
  }
  function legacyCopy(text) {
    var area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.className = "sr-only";
    document.body.appendChild(area);
    area.select();
    var ok = false;
    try { ok = document.execCommand("copy"); } catch (err) { ok = false; }
    document.body.removeChild(area);
    return ok;
  }
  Array.prototype.forEach.call(copyButtons, function (btn) {
    var original = btn.textContent;
    var timer = null;
    btn.addEventListener("click", function () {
      var target = document.getElementById(btn.getAttribute("data-copy-target"));
      if (!target) return;
      var text = (btn.getAttribute("data-copy-text") || target.textContent || "").trim();
      var row = btn.parentNode;
      var status = row ? row.querySelector(".xrpl-copy-status") : null;
      function done(ok) {
        if (timer) clearTimeout(timer);
        if (ok) {
          btn.textContent = "Copied";
          btn.setAttribute("data-copied", "true");
          if (status) status.textContent = "";
          timer = setTimeout(function () {
            btn.textContent = original;
            btn.removeAttribute("data-copied");
          }, 2400);
        } else {
          selectNode(target);
          btn.textContent = original;
          if (status) status.textContent = "Clipboard unavailable. The command is selected; copy it manually.";
        }
      }
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(function () { done(true); }, function () { done(legacyCopy(text)); });
      } else {
        done(legacyCopy(text));
      }
    });
  });

  // Mobile menu: close on link click, Escape, or outside click.
  var menu = document.querySelector(".mobile-menu");
  if (menu) {
    menu.addEventListener("click", function (e) {
      if (e.target.closest("a")) menu.removeAttribute("open");
    });
    document.addEventListener("keydown", function (e) {
      if (e.key === "Escape" && menu.hasAttribute("open")) {
        menu.removeAttribute("open");
        var s = menu.querySelector("summary");
        if (s) s.focus();
      }
    });
    document.addEventListener("click", function (e) {
      if (menu.hasAttribute("open") && !menu.contains(e.target)) menu.removeAttribute("open");
    });
  }

  // Resources disclosure: click or keyboard only; no hover required.
  var resources = document.querySelector(".nav-resources");
  if (resources) {
    var resourcesToggle = resources.querySelector(".nav-resources-toggle");
    var resourcesList = document.getElementById(resourcesToggle.getAttribute("aria-controls"));
    var resourcesLinks = resourcesList.querySelectorAll("a");
    var setResources = function (open) {
      resourcesToggle.setAttribute("aria-expanded", open ? "true" : "false");
      resourcesList.hidden = !open;
    };
    resourcesToggle.addEventListener("click", function () {
      setResources(resourcesToggle.getAttribute("aria-expanded") !== "true");
    });
    resources.addEventListener("keydown", function (e) {
      if (e.key === "Escape" && !resourcesList.hidden) {
        e.preventDefault();
        setResources(false);
        resourcesToggle.focus();
      } else if (e.key === "ArrowDown" && e.target === resourcesToggle) {
        e.preventDefault();
        setResources(true);
        if (resourcesLinks.length) resourcesLinks[0].focus();
      } else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
        var index = Array.prototype.indexOf.call(resourcesLinks, e.target);
        if (index !== -1) {
          e.preventDefault();
          var next = index + (e.key === "ArrowDown" ? 1 : -1);
          if (next < 0) resourcesToggle.focus();
          else if (next < resourcesLinks.length) resourcesLinks[next].focus();
          else resourcesLinks[0].focus();
        }
      }
    });
    resourcesList.addEventListener("click", function (e) {
      if (e.target.closest("a")) setResources(false);
    });
    document.addEventListener("click", function (e) {
      if (!resources.contains(e.target)) setResources(false);
    });
    resources.addEventListener("focusout", function (e) {
      if (e.relatedTarget && !resources.contains(e.relatedTarget)) setResources(false);
    });
    var desktopQuery = window.matchMedia("(min-width: 1100px)");
    var resetResources = function () { setResources(false); };
    if (desktopQuery.addEventListener) desktopQuery.addEventListener("change", resetResources);
    else if (desktopQuery.addListener) desktopQuery.addListener(resetResources);
  }

  // Briefing form: validate locally and show a local confirmation. Nothing is transmitted.
  var form = document.getElementById("briefing-form");
  if (!form) return;
  var confirmation = document.getElementById("briefing-confirmation");
  var list = document.getElementById("confirmation-list");
  var alertBox = document.getElementById("form-alert");

  // Preselect an interest when arriving from a product link, e.g. index.html?interest=watchdog#briefing
  try {
    var params = new URLSearchParams(window.location.search);
    if ((params.get("interest") || "").toLowerCase() === "watchdog") {
      var wd = form.querySelector('input[name="interest"][value="QSG Watchdog"]');
      if (wd) wd.checked = true;
    }
  } catch (err) { /* ignore */ }

  var SECRET_PATTERNS = [
    { re: /\b(xprv|tprv|zprv)[1-9A-HJ-NP-Za-km-z]{20,}/, label: "what looks like an extended private key" },
    { re: /\b[5KL][1-9A-HJ-NP-Za-km-z]{50,51}\b/, label: "what looks like a private key" },
    { re: /\b(bc1[02-9ac-hj-np-z]{11,}|[13][1-9A-HJ-NP-Za-km-z]{25,34})\b/, label: "what looks like a wallet address" },
    { re: /\br[1-9A-HJ-NP-Za-km-z]{24,34}\b/, label: "what looks like a wallet address" },
    { re: /\b0x[a-fA-F0-9]{40}\b/, label: "what looks like a wallet address" },
    { re: /\b(?:\d[ -]?){13,19}\b/, label: "what looks like a payment card number" }
  ];

  function setError(input, id, message) {
    var box = document.getElementById(id);
    if (message) {
      input.setAttribute("aria-invalid", "true");
      if (box) { box.textContent = message; box.hidden = false; }
    } else {
      input.setAttribute("aria-invalid", "false");
      if (box) { box.textContent = ""; box.hidden = true; }
    }
  }

  function findSecret(text) {
    for (var i = 0; i < SECRET_PATTERNS.length; i++) {
      if (SECRET_PATTERNS[i].re.test(text)) return SECRET_PATTERNS[i].label;
    }
    return null;
  }

  function addRow(label, value) {
    var wrap = document.createElement("div");
    var dt = document.createElement("dt");
    var dd = document.createElement("dd");
    dt.textContent = label;
    dd.textContent = value;
    wrap.appendChild(dt);
    wrap.appendChild(dd);
    list.appendChild(wrap);
  }

  form.addEventListener("submit", function (e) {
    e.preventDefault();
    var name = form.elements.name;
    var email = form.elements.email;
    var org = form.elements.organizationType;
    var notes = form.elements.notes;
    var firstBad = null;
    var problems = 0;

    if (!name.value.trim()) { setError(name, "name-error", "Enter your name."); firstBad = firstBad || name; problems++; }
    else setError(name, "name-error", "");

    var emailValue = email.value.trim();
    if (!emailValue) { setError(email, "email-error", "Enter your work email."); firstBad = firstBad || email; problems++; }
    else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailValue)) { setError(email, "email-error", "Enter a valid work email."); firstBad = firstBad || email; problems++; }
    else setError(email, "email-error", "");

    if (!org.value) { setError(org, "org-error", "Select an organization type."); firstBad = firstBad || org; problems++; }
    else setError(org, "org-error", "");

    var secret = findSecret(notes.value) || findSecret(name.value);
    if (secret) {
      setError(notes, "notes-error", "Please remove " + secret + ". This form never collects keys, seed phrases, wallet addresses, or payment details.");
      firstBad = firstBad || notes;
      problems++;
    } else setError(notes, "notes-error", "");

    if (problems) {
      alertBox.textContent = problems === 1 ? "Please fix the highlighted field." : "Please fix the " + problems + " highlighted fields.";
      alertBox.hidden = false;
      if (firstBad) firstBad.focus();
      return;
    }
    alertBox.hidden = true;

    var interests = Array.prototype.slice.call(form.querySelectorAll('input[name="interest"]:checked')).map(function (c) { return c.value; });
    list.textContent = "";
    addRow("Name", name.value.trim());
    addRow("Work email", emailValue);
    addRow("Organization type", org.value);
    addRow("Products of interest", interests.length ? interests.join(", ") : "Not specified");
    if (notes.value.trim()) addRow("Notes", notes.value.trim());

    var mailto = document.getElementById("briefing-mailto");
    if (mailto) {
      var bodyLines = [
        "Name: " + name.value.trim(),
        "Work email: " + emailValue,
        "Organization type: " + org.value,
        "Products of interest: " + (interests.length ? interests.join(", ") : "Not specified")
      ];
      if (notes.value.trim()) bodyLines.push("Notes: " + notes.value.trim());
      mailto.href = "mailto:hello@quorumsealgroup.com?subject=" + encodeURIComponent("QSG private briefing request") + "&body=" + encodeURIComponent(bodyLines.join("\n"));
    }

    form.hidden = true;
    confirmation.hidden = false;
    confirmation.focus();
  });

  var edit = document.getElementById("briefing-edit");
  if (edit) {
    edit.addEventListener("click", function () {
      confirmation.hidden = true;
      form.hidden = false;
      form.elements.name.focus();
    });
  }
})();
