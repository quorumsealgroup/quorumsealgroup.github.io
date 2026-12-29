/* Quorum Seal Group — Host & Custody Readiness Self-Assessment.
   Scored entirely in the browser. No network requests, no storage, no cookies, no trackers. */
(function () {
  "use strict";

  var QUESTIONS = [
    {
      "id": "q1",
      "title": "Offline release checksum verification",
      "weight": 9,
      "gapNo": "Verify the SHA-256 checksum of every binary, update, and script offline before it is deployed, and compare it with the digest published by the official source.",
      "gapPartial": "Extend offline SHA-256 checksum verification to every binary, update, and script before deployment, not only selected releases."
    },
    {
      "id": "q2",
      "title": "OS-level process containment",
      "weight": 8,
      "gapNo": "Enforce hard CPU, memory, and child-process limits at the OS kernel level for every critical workload so a runaway loop cannot starve the host.",
      "gapPartial": "Apply hard OS kernel-level CPU, memory, and child-process limits to every critical workload, including those not yet covered."
    },
    {
      "id": "q3",
      "title": "Instant emergency stop / kill-switch readiness",
      "weight": 10,
      "gapNo": "Establish and test an emergency stop that terminates a misbehaving workload immediately, including under disk-full or resource-exhaustion conditions.",
      "gapPartial": "Test the emergency stop under disk-full and resource-exhaustion conditions so it is proven to work when it is needed most."
    },
    {
      "id": "q4",
      "title": "Tamper-evident offline audit logs",
      "weight": 8,
      "gapNo": "Keep cryptographically chained local audit logs for critical hosts and verify them offline, without depending on a cloud account.",
      "gapPartial": "Make local audit logs cryptographically chained and verify them offline on a regular schedule, without a cloud account."
    },
    {
      "id": "q5",
      "title": "Air-gapped signing separation",
      "weight": 10,
      "gapNo": "Separate signing and custody material from general-purpose hosts with strict physical and network isolation.",
      "gapPartial": "Close remaining physical or network paths between signing and custody material and general-purpose hosts."
    },
    {
      "id": "q6",
      "title": "Zero-telemetry host hygiene",
      "weight": 6,
      "gapNo": "Remove third-party telemetry, cloud agents, and outbound analytics from critical hosts.",
      "gapPartial": "Audit critical hosts for remaining third-party telemetry, cloud agents, and outbound analytics, and remove them."
    },
    {
      "id": "q7",
      "title": "Least-privilege background service isolation",
      "weight": 7,
      "gapNo": "Run background services under scoped accounts with read-only monitoring boundaries and zero access to keys.",
      "gapPartial": "Tighten background service accounts so every service has read-only monitoring boundaries and zero access to keys."
    },
    {
      "id": "q8",
      "title": "Standardized multi-host baselines & drift checks",
      "weight": 5,
      "gapNo": "Adopt repeatable hardened baseline configurations and run integrity checks for critical files across all hosts.",
      "gapPartial": "Extend hardened baselines and critical-file integrity checks to every host so configuration drift is caught consistently."
    },
    {
      "id": "q9",
      "title": "Independent offline verification & dual control",
      "weight": 7,
      "gapNo": "Require independent review of logs, configurations, and high-impact changes, with keyless verification and clear separation of duties.",
      "gapPartial": "Apply independent, keyless review and separation of duties to all high-impact changes, not only selected ones."
    },
    {
      "id": "q10",
      "title": "Incident-response runbooks & drills",
      "weight": 6,
      "gapNo": "Document containment, kill-switch, and recovery runbooks, and rehearse them with operators on a regular schedule.",
      "gapPartial": "Rehearse the documented containment, kill-switch, and recovery runbooks with operators so they are proven in practice."
    }
  ];

  var POINTS = { yes: 10, partial: 5, no: 0 };
  var LABELS = { yes: "Yes", partial: "Partial", no: "No" };
  var DASH = "\u2014";
  var ENDASH = "\u2013";
  var DOT = "\u00b7";

  var form = document.getElementById("assessment-form");
  if (!form) return;

  var scoreValue = document.getElementById("score-value");
  var scoreMax = document.getElementById("score-max");
  var answeredCount = document.getElementById("answered-count");
  var progress = document.getElementById("score-progress");
  var tierBadge = document.getElementById("tier-badge");
  var tierStatus = document.getElementById("tier-status");
  var tierNote = document.getElementById("tier-note");
  var scoreboard = document.getElementById("scoreboard");
  var gapsList = document.getElementById("gaps-list");
  var gapsEmpty = document.getElementById("gaps-empty");
  var gapsClear = document.getElementById("gaps-clear");
  var cta = document.getElementById("assessment-cta");
  var ctaRec = document.getElementById("cta-recommendation");
  var copyBtn = document.getElementById("copy-markdown");
  var copyStatus = document.getElementById("copy-status");
  var printBtn = document.getElementById("print-report");
  var resetBtn = document.getElementById("reset-assessment");
  var printDate = document.getElementById("print-date");
  var printBody = document.getElementById("print-table-body");

  var CTA_TAIL = " QSG Watchdog is an enterprise-grade, offline background service for continuous tamper-evident log verification and OS-level process containment. It is non-custodial and never touches keys or seed phrases. QSG sells this product.";
  var CTA_COPY = {
    none: "Complete the assessment for a recommendation matched to your readiness tier." + CTA_TAIL,
    high: "High Exposure: start with the highest-severity gaps below. QSG Watchdog Solo ($495) gives a single operator continuous offline verification and containment; Team ($2,450) covers multi-host fleets." + CTA_TAIL,
    moderate: "Moderate Exposure: close the remaining gaps and keep them closed. QSG Watchdog Team ($2,450) adds standardized multi-host baselines for teams running several critical hosts; Solo ($495) suits a single operator." + CTA_TAIL,
    hardened: "Hardened: keep the standard with continuous verification between quarterly drills. QSG Watchdog Solo ($495) or Team ($2,450) supports ongoing offline verification and containment." + CTA_TAIL
  };
  var NO_GAPS = "No critical gaps flagged " + DASH + " maintain quarterly verification drills.";

  function answerFor(id) {
    var checked = form.querySelector('input[name="' + id + '"]:checked');
    return checked ? checked.value : "";
  }

  function tierFor(score) {
    if (score >= 80) return { key: "hardened", label: "Hardened" };
    if (score >= 50) return { key: "moderate", label: "Moderate Exposure" };
    return { key: "high", label: "High Exposure" };
  }

  function todayIso() {
    var d = new Date();
    var m = String(d.getMonth() + 1);
    var day = String(d.getDate());
    if (m.length < 2) m = "0" + m;
    if (day.length < 2) day = "0" + day;
    return d.getFullYear() + "-" + m + "-" + day;
  }

  function collect() {
    var answered = 0;
    var score = 0;
    var rows = QUESTIONS.map(function (q, index) {
      var value = answerFor(q.id);
      if (value) {
        answered += 1;
        score += POINTS[value];
      }
      return { q: q, index: index, value: value, points: value ? POINTS[value] : 0 };
    });
    return { answered: answered, score: score, rows: rows, complete: answered === QUESTIONS.length };
  }

  function allYes(state) {
    return state.complete && state.rows.every(function (r) { return r.value === "yes"; });
  }

  function rankGaps(state) {
    if (state.answered === 0 || allYes(state)) return [];
    var candidates = state.rows.filter(function (r) {
      return r.value === "no" || r.value === "partial" || r.value === "";
    });
    function group(value) {
      if (value === "no") return 0;
      if (value === "") return 1;
      return 2;
    }
    candidates.sort(function (a, b) {
      var ga = group(a.value);
      var gb = group(b.value);
      if (ga !== gb) return ga - gb;
      if (b.q.weight !== a.q.weight) return b.q.weight - a.q.weight;
      return a.index - b.index;
    });
    return candidates.slice(0, 3);
  }

  function gapText(row) {
    if (row.value === "partial") return row.q.gapPartial;
    if (row.value === "no") return row.q.gapNo;
    return "Not yet answered. " + row.q.gapNo;
  }

  function gapKind(row) {
    if (row.value === "no") return "No";
    if (row.value === "partial") return "Partial";
    return "Unanswered";
  }

  function renderGaps(state, gaps) {
    while (gapsList.firstChild) gapsList.removeChild(gapsList.firstChild);
    gapsClear.hidden = !allYes(state);
    gapsEmpty.hidden = state.answered !== 0;
    gapsList.hidden = gaps.length === 0;

    gaps.forEach(function (row) {
      var li = document.createElement("li");
      li.className = "gap-item";
      li.setAttribute("data-kind", row.value === "" ? "unanswered" : row.value);

      var head = document.createElement("p");
      head.className = "gap-head";
      var kind = document.createElement("span");
      kind.className = "gap-kind";
      kind.textContent = gapKind(row);
      var title = document.createElement("span");
      title.className = "gap-title";
      title.textContent = row.q.title;
      head.appendChild(kind);
      head.appendChild(title);

      var body = document.createElement("p");
      body.className = "gap-body";
      body.textContent = gapText(row);

      li.appendChild(head);
      li.appendChild(body);
      gapsList.appendChild(li);
    });
  }

  function renderPrint(state) {
    if (printDate) printDate.textContent = "Report date: " + todayIso();
    if (printBody) {
      while (printBody.firstChild) printBody.removeChild(printBody.firstChild);
      state.rows.forEach(function (row) {
        var tr = document.createElement("tr");
        var cells = [
          String(row.index + 1).padStart ? String(row.index + 1).padStart(2, "0") : String(row.index + 1),
          row.q.title,
          row.value ? LABELS[row.value] : "Not answered",
          String(row.value ? row.points : 0)
        ];
        cells.forEach(function (text, i) {
          var cell = document.createElement(i === 1 ? "th" : "td");
          if (i === 1) cell.setAttribute("scope", "row");
          cell.textContent = text;
          tr.appendChild(cell);
        });
        printBody.appendChild(tr);
      });
    }
    state.rows.forEach(function (row) {
      var el = document.getElementById(row.q.id + "-print");
      if (el) el.textContent = "Answer: " + (row.value ? LABELS[row.value] + " (" + row.points + " pts)" : "Not answered");
    });
  }

  function render() {
    var state = collect();
    var gaps = rankGaps(state);

    answeredCount.textContent = state.answered + " / 10 answered";

    if (state.answered === 0) {
      scoreValue.textContent = DASH;
      scoreMax.hidden = true;
      progress.value = 0;
      progress.textContent = "0 / 100";
      tierBadge.textContent = "Not started";
      tierBadge.setAttribute("data-tier", "none");
      scoreboard.setAttribute("data-tier", "none");
      tierStatus.textContent = "Answer a question to see your tier";
      tierNote.textContent = "Your score updates as you answer. Unanswered questions count as 0 until you answer them.";
      if (cta) cta.setAttribute("data-tier", "none");
      if (ctaRec) ctaRec.textContent = CTA_COPY.none;
    } else {
      var tier = tierFor(state.score);
      scoreValue.textContent = String(state.score);
      scoreMax.hidden = false;
      progress.value = state.score;
      progress.textContent = state.score + " / 100";
      tierBadge.textContent = tier.label;
      tierBadge.setAttribute("data-tier", tier.key);
      scoreboard.setAttribute("data-tier", tier.key);
      if (state.complete) {
        tierStatus.textContent = "Complete " + DOT + " 10 / 10 answered";
        tierNote.textContent = "All 10 questions answered. Tiers: 80" + ENDASH + "100 Hardened, 50" + ENDASH + "79 Moderate Exposure, 0" + ENDASH + "49 High Exposure.";
      } else {
        tierStatus.textContent = "In progress " + DOT + " provisional";
        tierNote.textContent = "Provisional result. Unanswered questions count as 0, so the score can only rise as you finish.";
      }
      if (cta) cta.setAttribute("data-tier", tier.key);
      if (ctaRec) ctaRec.textContent = CTA_COPY[tier.key];
    }

    renderGaps(state, gaps);
    renderPrint(state);
    return { state: state, gaps: gaps };
  }

  function buildMarkdown() {
    var result = render();
    var state = result.state;
    var gaps = result.gaps;
    var lines = [];
    lines.push("# Host & Custody Readiness Self-Assessment");
    lines.push("");
    lines.push("Quorum Seal Group " + DASH + " https://quorumsealgroup.com/assessment/");
    lines.push("");
    lines.push("- Date: " + todayIso());
    lines.push("- Answered: " + state.answered + " / 10");
    if (state.answered === 0) {
      lines.push("- Readiness Score: not scored");
      lines.push("- Tier: Not started");
      lines.push("- Status: Not started");
    } else {
      var tier = tierFor(state.score);
      lines.push("- Readiness Score: " + state.score + " / 100");
      lines.push("- Tier: " + tier.label);
      lines.push("- Status: " + (state.complete ? "Complete" : "In progress (provisional; unanswered questions count as 0)"));
    }
    lines.push("");
    lines.push("## Top 3 Prioritized Gaps");
    lines.push("");
    if (state.answered === 0) {
      lines.push("No answers yet.");
    } else if (allYes(state)) {
      lines.push(NO_GAPS);
    } else {
      gaps.forEach(function (row, i) {
        lines.push((i + 1) + ". **" + gapKind(row) + " " + DASH + " " + row.q.title + ".** " + gapText(row));
      });
    }
    lines.push("");
    lines.push("## Checklist");
    lines.push("");
    lines.push("| # | Control | Answer | Points |");
    lines.push("| --- | --- | --- | --- |");
    state.rows.forEach(function (row) {
      lines.push("| " + (row.index + 1) + " | " + row.q.title + " | " + (row.value ? LABELS[row.value] : "Not answered") + " | " + (row.value ? row.points : 0) + " |");
    });
    lines.push("");
    lines.push("Scoring: Yes = 10, Partial = 5, No = 0. Tiers: 80" + ENDASH + "100 Hardened, 50" + ENDASH + "79 Moderate Exposure, 0" + ENDASH + "49 High Exposure.");
    lines.push("");
    lines.push("QSG Watchdog: https://quorumsealgroup.com/watchdog/ (Solo $495 " + DOT + " Team $2,450). QSG sells this product.");
    lines.push("");
    return lines.join("\n");
  }

  var copyTimer = null;
  function setCopyStatus(message, ok) {
    copyStatus.textContent = message;
    copyStatus.setAttribute("data-kind", ok ? "ok" : "error");
    if (ok) {
      copyBtn.textContent = "Copied";
      copyBtn.classList.add("is-copied");
      if (copyTimer) window.clearTimeout(copyTimer);
      copyTimer = window.setTimeout(function () {
        copyBtn.textContent = "Copy Markdown Summary";
        copyBtn.classList.remove("is-copied");
      }, 2400);
    }
  }

  function fallbackCopy(text) {
    var area = document.createElement("textarea");
    area.className = "clipboard-helper";
    area.setAttribute("readonly", "");
    area.value = text;
    document.body.appendChild(area);
    area.select();
    var ok = false;
    try { ok = document.execCommand("copy"); } catch (err) { ok = false; }
    document.body.removeChild(area);
    return ok;
  }

  function copyMarkdown() {
    var text = buildMarkdown();
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () {
        setCopyStatus("Copied to clipboard", true);
      }).catch(function () {
        if (fallbackCopy(text)) setCopyStatus("Copied to clipboard", true);
        else setCopyStatus("Copy failed. Your browser blocked clipboard access.", false);
      });
    } else if (fallbackCopy(text)) {
      setCopyStatus("Copied to clipboard", true);
    } else {
      setCopyStatus("Copy failed. Your browser blocked clipboard access.", false);
    }
  }

  function resetAssessment() {
    form.reset();
    copyStatus.textContent = "";
    copyBtn.textContent = "Copy Markdown Summary";
    copyBtn.classList.remove("is-copied");
    render();
    var first = form.querySelector("input[type=radio]");
    if (first) first.focus();
  }

  form.addEventListener("change", function (e) {
    if (e.target && e.target.matches && e.target.matches('input[type="radio"]')) render();
  });
  form.addEventListener("submit", function (e) { e.preventDefault(); });

  if (copyBtn) copyBtn.addEventListener("click", copyMarkdown);
  if (printBtn) printBtn.addEventListener("click", function () {
    render();
    window.print();
  });
  if (resetBtn) resetBtn.addEventListener("click", resetAssessment);
  window.addEventListener("beforeprint", function () { render(); });

  render();
})();
