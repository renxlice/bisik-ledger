import {
  SECURITY_LIMITS,
  validateFileMagicBytes,
  reconstructPdfPageItems,
  parseOoxmlChartXml,
  parsePptxSlideXml,
  parseFinancialCsv,
  parsePlainDocument
} from "./src/parsers/financial-parsers.mjs";
import {
  loadCorporate10kScenario,
  loadEtfProspectusScenario,
  loadPersonalCashflowScenario
} from "./src/data/financial-scenarios.mjs";
import {
  auditFinancialDocuments,
  applyFinancialReconciliation,
  computeCompoundFeeDrag
} from "./src/auditor/financial-auditor.mjs";
import { getTrainedRiskModel, scoreConflictWithModel } from "./src/ml/financial-risk-model.mjs";
import { runReproducibleEvaluation } from "./src/ml/evaluator.mjs";
import {
  buildDiligenceChecklistMarkdown,
  buildFinancialAnkiCsv,
  buildReconciledLedgerMarkdown,
  buildLedgerJsonReport
} from "./src/export/ledger-exporter.mjs";
import { createFinancialVault3D } from "./src/ui/vault-3d.mjs";

const RING_CIRCUMFERENCE = 2 * Math.PI * 30;
const $ = (id) => document.getElementById(id);

const state = {
  scenarioKey: "corporate",
  scenarioTitle: "",
  feeDragDefaults: null,
  isCustomUpload: false,
  originalDocuments: [],
  documents: [],
  appliedPatches: [],
  appliedPatchRecords: [],
  report: null,
  evalSnapshot: null,
  queueView: "conflicts",
  selectedQueueIdx: 0,
  displayedScore: 0,
  scoreRaf: null,
  vault3D: null
};

const trainedModel = getTrainedRiskModel();

function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function safeStorageGet(k) { try { return window.localStorage.getItem(k); } catch (_) { return null; } }
function safeStorageSet(k, v) { try { window.localStorage.setItem(k, v); } catch (_) {} }

function highlightTerm(sentence, term, cls) {
  const safe = escapeHtml(sentence);
  if (!term) return safe;
  const safeTerm = escapeHtml(term).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return safe.replace(new RegExp(safeTerm, "i"), (m) => `<mark class="${cls}">${m}</mark>`);
}

let toastTimer = null;
function showToast(msg) {
  const shelf = $("toast-shelf");
  if (!shelf) return;
  if (toastTimer) clearTimeout(toastTimer);
  shelf.innerHTML = "";
  const item = document.createElement("div");
  item.className = "toast-item";
  item.textContent = msg;
  shelf.appendChild(item);
  toastTimer = setTimeout(() => {
    item.classList.add("is-out");
    setTimeout(() => item.remove(), 200);
  }, 2400);
}

function setStatus(msg, isError = false) {
  const el = $("upload-status");
  if (!el) return;
  el.textContent = msg;
  el.style.color = isError ? "#b43424" : "#157347";
}

function runWithSkeleton(fn, delayMs = 240) {
  const sk = $("studio-skeleton");
  const activePanel = document.querySelector(".panel.active");
  if (!sk || !activePanel || window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches) {
    fn();
    return;
  }
  activePanel.classList.add("hidden");
  sk.classList.remove("hidden");
  setTimeout(() => {
    fn();
    sk.classList.add("hidden");
    activePanel.classList.remove("hidden");
  }, delayMs);
}

function updateTabIndicator() {
  const tabs = $("workspace-tabs");
  const ind = $("tab-indicator");
  const active = tabs?.querySelector(".tab.active");
  if (!tabs || !ind || !active) return;
  ind.style.width = `${active.offsetWidth}px`;
  ind.style.transform = `translateX(${active.offsetLeft}px)`;
}

function switchTab(tabName) {
  document.querySelectorAll(".tab").forEach((t) => {
    const active = t.dataset.tab === tabName;
    t.classList.toggle("active", active);
    t.setAttribute("aria-selected", String(active));
  });
  document.querySelectorAll(".panel").forEach((p) => {
    p.classList.toggle("active", p.id === `panel-${tabName}`);
    p.classList.remove("hidden");
  });
  $("studio-skeleton")?.classList.add("hidden");
  requestAnimationFrame(updateTabIndicator);
}

function animateIntegrityRing(targetScore, conflictsCount) {
  const wrap = $("readiness-ring-wrap");
  const ringEl = $("ring-progress");
  const valEl = $("ring-val");
  const statusEl = $("vault-readiness-status");
  const v3Badge = $("vault3d-badge");
  if (!ringEl || !valEl) return;

  const isReady = conflictsCount === 0 && targetScore >= 85;
  wrap?.classList.toggle("is-ready", isReady);
  if (statusEl) {
    statusEl.classList.toggle("is-ready", isReady);
    statusEl.textContent =
      conflictsCount === 0
        ? "Reconciled & verified locally"
        : conflictsCount === 1
          ? "1 disclosure needs verification"
          : `${conflictsCount} disclosures need verification`;
  }
  if (v3Badge) {
    v3Badge.textContent = `Integrity ${targetScore}/100`;
    v3Badge.classList.toggle("is-ok", isReady);
    v3Badge.classList.toggle("is-warn", !isReady);
  }

  const offset = RING_CIRCUMFERENCE * (1 - Math.max(0, Math.min(100, targetScore)) / 100);
  ringEl.setAttribute("stroke-dasharray", RING_CIRCUMFERENCE.toFixed(1));
  ringEl.setAttribute("stroke-dashoffset", offset.toFixed(1));

  if (state.scoreRaf) cancelAnimationFrame(state.scoreRaf);
  const startVal = state.displayedScore;
  const delta = targetScore - startVal;
  const t0 = performance.now();
  const dur = 360;
  const step = (now) => {
    const p = Math.min(1, (now - t0) / dur);
    const cur = Math.round(startVal + delta * (1 - Math.pow(1 - p, 3)));
    valEl.textContent = String(cur);
    state.displayedScore = cur;
    if (p < 1) state.scoreRaf = requestAnimationFrame(step);
  };
  state.scoreRaf = requestAnimationFrame(step);
}

function syncPackButtons() {
  $("btn-pack-corporate")?.classList.toggle("is-active", !state.isCustomUpload && state.scenarioKey === "corporate");
  $("btn-pack-etf")?.classList.toggle("is-active", !state.isCustomUpload && state.scenarioKey === "etf");
  $("btn-pack-cashflow")?.classList.toggle("is-active", !state.isCustomUpload && state.scenarioKey === "cashflow");
  $("drop-zone")?.classList.toggle("is-active", state.isCustomUpload);
}

function runAuditAndRender(documents, title, isCustomUpload = false, preservePatches = false) {
  state.scenarioTitle = title;
  state.isCustomUpload = isCustomUpload;
  if (!preservePatches) {
    state.originalDocuments = documents;
    state.appliedPatches = [];
    state.appliedPatchRecords = [];
    state.queueView = "conflicts";
    state.selectedQueueIdx = 0;
  }
  state.documents = documents;
  state.report = auditFinancialDocuments(documents, (c) => scoreConflictWithModel(c, trainedModel));

  syncPackButtons();
  renderStudioHeader();
  renderEditorialWorkbench();
  renderFeeSimulator();
  renderExports();
  state.vault3D?.setAuditState(state.report.summary.integrityScore, state.report.contradictions, state.appliedPatches);
  requestAnimationFrame(updateTabIndicator);
}

function renderStudioHeader() {
  const s = state.report.summary;
  animateIntegrityRing(s.integrityScore, s.contradictionsFound);

  const resetBtn = state.isCustomUpload
    ? `<button id="btn-clear-uploads" class="v-clear-btn" type="button">Restore sample</button>`
    : "";
  $("vault-files").innerHTML =
    state.documents
      .map((d) => `<span class="st-file-chip">${escapeHtml(d.name)}<span>${d.pages.length} ${d.role === "slides" ? "slides" : "pg"}</span></span>`)
      .join("") + resetBtn;

  if (state.isCustomUpload) {
    $("btn-clear-uploads")?.addEventListener("click", () => loadScenario("corporate", true));
  }
  $("vault-metrics").textContent = `${s.documentsScanned} ${s.documentsScanned === 1 ? "file" : "files"} · ${s.elapsedMs} ms local audit`;
  $("badge-conflicts").textContent = String(s.contradictionsFound);
}

function getLedgerList() {
  const items = [];
  for (const c of state.report.contradictions || []) {
    items.push({ type: "conflict", resolved: false, conflict: c });
  }
  for (let i = state.appliedPatches.length - 1; i >= 0; i--) {
    items.push({ type: "patch", resolved: true, patch: state.appliedPatches[i], patchIndex: i });
  }
  return items;
}

function getFlagsList() {
  const items = [];
  for (const rf of state.report.redFlags || []) items.push({ kind: "redflag", data: rf });
  for (const u of state.report.uncitedSlideClaims || []) items.push({ kind: "uncited", data: u });
  return items;
}

function renderEditorialWorkbench() {
  const conflictItems = getLedgerList();
  const flagItems = getFlagsList();

  $("qf-conflicts-count").textContent = String(state.report.contradictions.length);
  $("qf-flags-count").textContent = String(flagItems.length);
  document.querySelectorAll(".lf-btn").forEach((b) => {
    b.classList.toggle("is-active", b.dataset.queueView === state.queueView);
  });

  const activeList = state.queueView === "conflicts" ? conflictItems : flagItems;
  if (state.selectedQueueIdx >= activeList.length) {
    state.selectedQueueIdx = Math.max(0, activeList.length - 1);
  }

  const listEl = $("ledger-items");
  const footEl = $("ledger-footer");
  const stageEl = $("proof-stage");

  if (state.documents.length < 2) {
    const single = escapeHtml(state.documents[0]?.name || "your document");
    listEl.innerHTML = `<div class="ledger-row is-active"><div class="lr-title">${single}</div><div class="lr-loc">Waiting for 2nd file</div></div>`;
    footEl.innerHTML = "";
    stageEl.innerHTML = `
      <div class="empty-proof">
        <h3>Add a second financial document to compare</h3>
        <p>Loaded <strong>${single}</strong> locally (0 bytes uploaded). Drop a second file (e.g. Form 10-K, ETF prospectus, or bank statement CSV) to audit discrepancies across both.</p>
        <label class="btn btn-primary" for="file-input">Upload 2nd file</label>
      </div>`;
    return;
  }

  if (state.queueView === "conflicts") {
    if (conflictItems.length === 0) {
      listEl.innerHTML = `<div class="ledger-row is-resolved is-active"><div class="lr-top"><div class="lr-title-wrap"><span class="lr-check">&#10003;</span><span class="lr-title">All disclosures aligned</span></div></div></div>`;
    } else {
      listEl.innerHTML = conflictItems
        .map((item, idx) => {
          const active = idx === state.selectedQueueIdx ? "is-active" : "";
          if (!item.resolved) {
            const c = item.conflict;
            const loc = `${c.claimA.unitLabel} ${c.claimA.page}`;
            const riskPct = c.mlRisk ? `${c.mlRisk.probabilityPct}% risk` : c.severity;
            return `
              <button class="ledger-row ${active}" data-lidx="${idx}" type="button">
                <div class="lr-top">
                  <div class="lr-title-wrap">
                    <span class="lr-dot ${c.severity === "medium" ? "is-med" : ""}"></span>
                    <span class="lr-title">${escapeHtml(c.metric)}</span>
                  </div>
                  <span class="lr-loc">${escapeHtml(loc)}</span>
                </div>
                <div class="lr-diff">
                  <span class="lr-old">${escapeHtml(c.claimA.rawValue)}</span>
                  <span>&rarr;</span>
                  <span class="lr-new">${escapeHtml(c.claimB.rawValue)}</span>
                  <span class="lr-risk-pill">${escapeHtml(riskPct)}</span>
                </div>
              </button>`;
          }
          const p = item.patch;
          return `
            <button class="ledger-row is-resolved ${active}" data-lidx="${idx}" type="button">
              <div class="lr-top">
                <div class="lr-title-wrap">
                  <span class="lr-check">&#10003;</span>
                  <span class="lr-title">${escapeHtml(p.metric)}</span>
                </div>
                <span class="lr-loc">Reconciled</span>
              </div>
              <div class="lr-diff">
                <span class="lr-old">${escapeHtml(p.beforeValue)}</span>
                <span>&rarr;</span>
                <span class="lr-new">${escapeHtml(p.afterValue)}</span>
                <span class="lr-risk-pill">Verified</span>
              </div>
            </button>`;
        })
        .join("");
    }

    const numericLeft = state.report.contradictions.filter((c) => c.kind !== "polarity").length;
    if (numericLeft > 0 || state.appliedPatches.length > 0) {
      footEl.innerHTML = `
        ${numericLeft > 0 ? `<button id="btn-sync-all" class="btn btn-primary btn-xs" type="button">Reconcile all ${numericLeft}</button>` : ""}
        ${state.appliedPatches.length > 0 ? `<button id="btn-reset-patches" class="btn btn-secondary btn-xs" type="button">Reset</button>` : ""}
      `;
      $("btn-sync-all")?.addEventListener("click", () => {
        let docs = state.documents;
        let rep = state.report;
        let n = 0;
        for (let guard = 0; guard < 60; guard++) {
          const next = rep.contradictions.find((c) => c.kind !== "polarity");
          if (!next) break;
          const res = applyFinancialReconciliation(docs, next);
          if (!res.patch) break;
          state.appliedPatches.push(res.patch);
          state.appliedPatchRecords.push({ conflict: next, patch: res.patch });
          docs = res.documents;
          rep = auditFinancialDocuments(docs, (c) => scoreConflictWithModel(c, trainedModel));
          n += 1;
        }
        if (n > 0) {
          state.selectedQueueIdx = 0;
          runAuditAndRender(docs, state.scenarioTitle, state.isCustomUpload, true);
          showToast(`Reconciled ${n} financial figures · Integrity ${state.report.summary.integrityScore}/100`);
        }
      });
      $("btn-reset-patches")?.addEventListener("click", () => {
        runAuditAndRender(state.originalDocuments, state.scenarioTitle, state.isCustomUpload, false);
        showToast("Restored original disclosures");
      });
    } else {
      footEl.innerHTML = "";
    }
  } else {
    if (flagItems.length === 0) {
      listEl.innerHTML = `<div class="ledger-row is-resolved is-active"><div class="lr-title">No regulatory or citation red flags</div></div>`;
    } else {
      listEl.innerHTML = flagItems
        .map((it, idx) => {
          const active = idx === state.selectedQueueIdx ? "is-active" : "";
          const title = it.kind === "redflag" ? it.data.type : `${it.data.domainLabel} (uncited)`;
          const sub = it.kind === "redflag" ? it.data.location : `${it.data.rawValue} · ${it.data.location}`;
          return `
            <button class="ledger-row ${active}" data-lidx="${idx}" type="button">
              <div class="lr-top">
                <div class="lr-title-wrap"><span class="lr-dot is-med"></span><span class="lr-title">${escapeHtml(title)}</span></div>
              </div>
              <div class="lr-diff"><span class="lr-loc">${escapeHtml(sub)}</span></div>
            </button>`;
        })
        .join("");
    }
    footEl.innerHTML = "";
  }

  listEl.querySelectorAll(".ledger-row[data-lidx]").forEach((row) => {
    row.addEventListener("click", () => {
      state.selectedQueueIdx = Number(row.dataset.lidx);
      renderEditorialWorkbench();
      if (window.innerWidth < 960) stageEl.scrollIntoView({ behavior: "smooth", block: "nearest" });
    });
  });

  renderProofStage(activeList, stageEl);
}

function renderProofStage(activeList, stageEl) {
  if (activeList.length === 0) {
    stageEl.innerHTML = `
      <div class="empty-proof">
        <h3>${state.queueView === "conflicts" ? "Zero material financial contradictions detected" : "No regulatory red flags detected"}</h3>
        <p>Your loaded documents align cleanly across extracted financial metrics. Switch to Tab 2 (AI Model Lab) to inspect baseline accuracy or Tab 3 to export your verification checklist.</p>
      </div>`;
    return;
  }

  const total = activeList.length;
  const idx = state.selectedQueueIdx;
  const item = activeList[idx];
  const pagerHtml = `
    <div class="proof-pager">
      <span>Item ${idx + 1} of ${total}</span>
      <div class="pager-btns">
        <button id="btn-proof-prev" class="btn btn-secondary btn-xs" type="button" ${idx === 0 ? "disabled" : ""}>Previous</button>
        <button id="btn-proof-next" class="btn btn-secondary btn-xs" type="button" ${idx >= total - 1 ? "disabled" : ""}>Next</button>
      </div>
    </div>`;

  if (state.queueView === "conflicts") {
    if (!item.resolved) {
      const c = item.conflict;
      const qA = c.kind === "polarity" ? escapeHtml(c.claimA.sentence) : highlightTerm(c.claimA.sentence, c.claimA.rawValue, "hl-draft");
      const qB = c.kind === "polarity" ? escapeHtml(c.claimB.sentence) : highlightTerm(c.claimB.sentence, c.claimB.rawValue, "hl-verified");
      const risk = c.mlRisk || scoreConflictWithModel(c, trainedModel);
      const chipsHtml = risk.contributions
        .map((ct) => `<span class="mlx-chip"><strong>${ct.contribution >= 0 ? "+" : ""}${ct.contribution.toFixed(2)}</strong> ${escapeHtml(ct.label)}</span>`)
        .join("");

      stageEl.innerHTML = `
        <div class="proof-stage-body">
          <div class="proof-head">
            <div>
              <div class="proof-kicker">Discrepancy · ${escapeHtml(c.deltaFormatted)}</div>
              <h3 class="proof-title">${escapeHtml(c.metric)}</h3>
            </div>
            <div class="proof-head-actions">
              ${c.kind !== "polarity" ? `<button id="btn-proof-sync" class="btn btn-primary" type="button">Reconcile to ${escapeHtml(c.claimB.rawValue)}</button>` : ""}
              <button id="btn-jump-ml" class="btn btn-secondary" type="button">Inspect ML Lab</button>
            </div>
          </div>

          <div class="proof-sheets">
            <div class="proof-sheet">
              <div class="ps-meta">
                <span class="ps-role">Marketing / Draft Claim</span>
                <span>${escapeHtml(c.claimA.location)}</span>
              </div>
              <div class="ps-val-row"><span class="ps-val">${escapeHtml(c.claimA.rawValue)}</span></div>
              <p class="ps-quote">${qA}</p>
            </div>

            <div class="proof-sheet is-verified">
              <div class="ps-meta">
                <span class="ps-role">Audited Filing / Ground Truth</span>
                <span>${escapeHtml(c.claimB.location)}</span>
              </div>
              <div class="ps-val-row"><span class="ps-val">${escapeHtml(c.claimB.rawValue)}</span></div>
              <p class="ps-quote">${qB}</p>
            </div>
          </div>

          <div class="ml-explain-box">
            <div class="mlx-head">
              <span class="mlx-title">L2 Logistic Risk Explanation (Zero-LLM Feature Attribution)</span>
              <span class="mlx-prob">${risk.probabilityPct}% · ${escapeHtml(risk.riskTier)}</span>
            </div>
            <div class="mlx-chips">${chipsHtml}</div>
          </div>
        </div>
        ${pagerHtml}`;

      $("btn-proof-sync")?.addEventListener("click", () => {
        const res = applyFinancialReconciliation(state.documents, c);
        if (!res.patch) return;
        state.appliedPatches.push(res.patch);
        state.appliedPatchRecords.push({ conflict: c, patch: res.patch });
        state.selectedQueueIdx = 0;
        runAuditAndRender(res.documents, state.scenarioTitle, state.isCustomUpload, true);
        showToast(`Reconciled ${res.patch.beforeValue} -> ${res.patch.afterValue}`);
      });
      $("btn-jump-ml")?.addEventListener("click", () => switchTab("eval"));
    } else {
      const p = item.patch;
      stageEl.innerHTML = `
        <div class="proof-stage-body">
          <div class="proof-head">
            <div>
              <div class="proof-kicker is-resolved">Reconciled locally · Matches audited filing</div>
              <h3 class="proof-title">${escapeHtml(p.metric)}</h3>
            </div>
            <div class="proof-head-actions">
              <button id="btn-proof-undo" class="btn btn-secondary" type="button">Undo this fix</button>
              <button id="btn-proof-export" class="btn btn-primary" type="button">Export reconciled ledger</button>
            </div>
          </div>
          <div class="proof-sheets">
            <div class="proof-sheet is-verified">
              <div class="ps-meta"><span class="ps-role">Updated summary</span><span>${escapeHtml(p.location)}</span></div>
              <div class="ps-val-row">
                <span class="ps-val is-struck">${escapeHtml(p.beforeValue)}</span>
                <span class="ps-val is-ok">${escapeHtml(p.afterValue)}</span>
              </div>
              <p class="ps-quote">${highlightTerm(p.afterSnippet, p.afterValue, "hl-verified")}</p>
            </div>
            <div class="proof-sheet is-verified">
              <div class="ps-meta"><span class="ps-role">Audited source</span><span>${escapeHtml(p.sourceLocation)}</span></div>
              <div class="ps-val-row"><span class="ps-val">${escapeHtml(p.afterValue)}</span></div>
              <p class="ps-quote">Both documents now report <strong>${escapeHtml(p.afterValue)}</strong> cleanly. Verify primary filing footnotes before making decisions.</p>
            </div>
          </div>
        </div>
        ${pagerHtml}`;

      $("btn-proof-undo")?.addEventListener("click", () => {
        const targetIdx = item.patchIndex;
        const remaining = state.appliedPatchRecords.filter((_, i) => i !== targetIdx);
        let rebuilt = state.originalDocuments;
        const nextP = [], nextR = [];
        for (const rec of remaining) {
          const r = applyFinancialReconciliation(rebuilt, rec.conflict);
          if (r.patch) { nextP.push(r.patch); nextR.push({ conflict: rec.conflict, patch: r.patch }); rebuilt = r.documents; }
        }
        state.appliedPatches = nextP;
        state.appliedPatchRecords = nextR;
        state.selectedQueueIdx = 0;
        runAuditAndRender(rebuilt, state.scenarioTitle, state.isCustomUpload, true);
        showToast(`Undid ${p.metric} reconciliation`);
      });
      $("btn-proof-export")?.addEventListener("click", () => switchTab("export"));
    }
  } else {
    const isRf = item.kind === "redflag";
    const d = item.data;
    stageEl.innerHTML = `
      <div class="proof-stage-body">
        <div class="proof-head">
          <div>
            <div class="proof-kicker">${isRf ? "Regulatory / Honesty Red Flag" : "Uncited Headline Metric"} · ${escapeHtml(d.location)}</div>
            <h3 class="proof-title">${escapeHtml(isRf ? d.type : d.domainLabel)}</h3>
          </div>
        </div>
        <div class="proof-sheet">
          <div class="ps-meta"><span class="ps-role">Source sentence</span><span>${escapeHtml(d.location)}</span></div>
          ${!isRf ? `<div class="ps-val-row"><span class="ps-val">${escapeHtml(d.rawValue)}</span></div>` : ""}
          <p class="ps-quote">${isRf ? escapeHtml(d.sentence) : highlightTerm(d.sentence, d.rawValue, "hl-draft")}</p>
        </div>
        <div class="ml-explain-box">
          <span class="mlx-title">What investors should independently verify</span>
          <p style="font-size:13.5px;color:var(--ink-2);">${escapeHtml(isRf ? d.guidance : `Check the primary audited filing or statutory prospectus table backing ${d.rawValue} before relying on a summary slide.`)}</p>
        </div>
      </div>
      ${pagerHtml}`;
  }

  $("btn-proof-prev")?.addEventListener("click", () => { if (state.selectedQueueIdx > 0) { state.selectedQueueIdx -= 1; renderEditorialWorkbench(); } });
  $("btn-proof-next")?.addEventListener("click", () => { if (state.selectedQueueIdx < total - 1) { state.selectedQueueIdx += 1; renderEditorialWorkbench(); } });
}

function renderFeeSimulator() {
  const card = $("fee-sim-wrap");
  if (!card) return;
  const feeConflict = state.report.contradictions.find((c) => c.domainId === "expense_ratio");
  if (!feeConflict && !state.feeDragDefaults) {
    card.classList.add("hidden");
    return;
  }
  card.classList.remove("hidden");

  const lowFee = feeConflict ? Math.min(feeConflict.claimA.value, feeConflict.claimB.value) : state.feeDragDefaults.marketingFeePct;
  const highFee = feeConflict ? Math.max(feeConflict.claimA.value, feeConflict.claimB.value) : state.feeDragDefaults.auditedFeePct;
  const P = Number($("fs-input-principal").value);
  const Y = Number($("fs-input-years").value);
  const R = Number($("fs-input-rate").value);

  $("fs-val-principal").textContent = `$${P.toLocaleString("en-US")}`;
  $("fs-val-years").textContent = `${Y} years`;
  $("fs-val-rate").textContent = `${R.toFixed(1)}% / yr`;

  const sim = computeCompoundFeeDrag(P, Y, R, lowFee, highFee);
  $("fs-drag-callout").textContent = `-$${sim.totalFeeDragDollar.toLocaleString("en-US")} hidden fee drag (${sim.feeSpreadBps} bps gap)`;
  $("fs-explain-note").textContent =
    `Compares headline ${lowFee.toFixed(2)}% fee ($${sim.finalMarketingValue.toLocaleString("en-US")}) vs. audited ${highFee.toFixed(2)}% total expense ratio ($${sim.finalAuditedValue.toLocaleString("en-US")}) over ${Y} years at a constant ${R.toFixed(1)}% hypothetical gross rate. Educational compounding math only; not a forecast or advice.`;

  const svg = $("fee-drag-svg");
  const W = 540, H = 220, padL = 56, padR = 20, padT = 22, padB = 34;
  const maxVal = Math.max(sim.finalMarketingValue, P * 1.1);
  const xOf = (yr) => padL + (yr / sim.years) * (W - padL - padR);
  const yOf = (val) => H - padB - ((val - P * 0.85) / Math.max(1, maxVal - P * 0.85)) * (H - padT - padB);

  const ptsLow = sim.series.map((s) => `${xOf(s.year).toFixed(1)},${yOf(s.marketingValue).toFixed(1)}`).join(" ");
  const ptsHigh = sim.series.map((s) => `${xOf(s.year).toFixed(1)},${yOf(s.auditedValue).toFixed(1)}`).join(" ");
  const areaPoly = `${ptsLow} ${[...sim.series].reverse().map((s) => `${xOf(s.year).toFixed(1)},${yOf(s.auditedValue).toFixed(1)}`).join(" ")}`;

  svg.innerHTML = `
    <line x1="${padL}" y1="${H - padB}" x2="${W - padR}" y2="${H - padB}" stroke="rgba(246,243,236,0.22)" />
    <line x1="${padL}" y1="${padT}" x2="${padL}" y2="${H - padB}" stroke="rgba(246,243,236,0.22)" />
    <polygon points="${areaPoly}" fill="rgba(232, 93, 74, 0.24)" />
    <polyline points="${ptsLow}" fill="none" stroke="#d6a84f" stroke-width="2.4" stroke-dasharray="5 4" />
    <polyline points="${ptsHigh}" fill="none" stroke="#34d399" stroke-width="2.6" />
    <text x="${padL + 6}" y="${padT + 10}" fill="#d6a84f" font-family="JetBrains Mono" font-size="11">Headline ${lowFee.toFixed(2)}% fee: $${sim.finalMarketingValue.toLocaleString("en-US")}</text>
    <text x="${padL + 6}" y="${padT + 26}" fill="#34d399" font-family="JetBrains Mono" font-size="11">Audited ${highFee.toFixed(2)}% fee: $${sim.finalAuditedValue.toLocaleString("en-US")}</text>
    <text x="${padL}" y="${H - 10}" fill="#a6b4ad" font-family="JetBrains Mono" font-size="11">Yr 0</text>
    <text x="${W - padR - 36}" y="${H - 10}" fill="#a6b4ad" font-family="JetBrains Mono" font-size="11">Yr ${sim.years}</text>
  `;
}

function renderEvaluationLab() {
  const ev = runReproducibleEvaluation();
  state.evalSnapshot = ev;
  const ours = ev.results[2];
  $("badge-f1").textContent = `${ours.f1}%`;
  const heroF1 = $("hero-f1-stat");
  if (heroF1) heroF1.textContent = `${ours.f1}%`;

  $("eval-kpis").innerHTML = `
    <div class="ek-card"><div class="ek-val is-em">${ours.f1}%</div><div class="ek-lbl">Held-out F1 (+${ev.f1GainOverBaselineA} pp vs. Naive)</div></div>
    <div class="ek-card"><div class="ek-val is-em">${ours.fpr}%</div><div class="ek-lbl">False Positive Rate (-${ev.fprReductionVsBaselineB} pp vs. Regex)</div></div>
    <div class="ek-card"><div class="ek-val">${ours.brier}</div><div class="ek-lbl">Brier Calibration (lower is better)</div></div>
    <div class="ek-card"><div class="ek-val">${ours.avgMs} ms</div><div class="ek-lbl">Avg latency/pair (train: ${ev.trainMs} ms)</div></div>
  `;

  $("eval-bars").innerHTML = ev.results
    .map((r, i) => `
      <div class="eb-row">
        <div class="eb-top"><span>${escapeHtml(r.shortName)}</span><strong>F1 ${r.f1}% · FPR ${r.fpr}%</strong></div>
        <div class="eb-track"><div class="eb-fill ${i === 2 ? "is-ours" : ""}" style="width:${r.f1}%"></div></div>
      </div>`)
    .join("");

  $("eval-table-wrap").innerHTML = `
    <table class="eval-table">
      <thead><tr><th>Method</th><th>Prec.</th><th>Recall</th><th>F1</th><th>FPR</th><th>Brier</th></tr></thead>
      <tbody>
        ${ev.results.map((r, i) => `
          <tr class="${i === 2 ? "is-ours" : ""}">
            <td>${escapeHtml(r.shortName)}</td>
            <td>${r.precision}%</td><td>${r.recall}%</td><td>${r.f1}%</td><td>${r.fpr}%</td><td>${r.brier}</td>
          </tr>`).join("")}
      </tbody>
    </table>`;

  $("eval-cm").innerHTML = `
    <div class="cm-cell"><strong>${ours.tp}</strong><span>True Pos</span></div>
    <div class="cm-cell"><strong>${ours.fp}</strong><span>False Pos</span></div>
    <div class="cm-cell"><strong>${ours.tn}</strong><span>True Neg</span></div>
    <div class="cm-cell"><strong>${ours.fn}</strong><span>False Neg</span></div>
  `;

  const maxW = Math.max(...ev.model.weights.map((x) => Math.abs(x)), 0.1);
  $("eval-weights").innerHTML = ev.model.featureNames
    .map((f, i) => {
      const w = ev.model.weights[i];
      const pct = Math.round((Math.abs(w) / maxW) * 100);
      return `
        <div class="ew-row">
          <span>${escapeHtml(f.label)}</span>
          <div class="ew-bar-track"><div class="ew-bar-fill" style="width:${pct}%"></div></div>
          <span class="ew-num">${w >= 0 ? "+" : ""}${w.toFixed(2)}</span>
        </div>`;
    })
    .join("");

  const errList = ours.errors.length === 0
    ? "Zero errors on held-out test set."
    : ours.errors.map((e) => `[${e.id}] ${e.type} (${e.category}, prob=${e.prob}): ${e.notes}`).join(" | ");
  $("eval-error-box").innerHTML = `
    <strong>Honest Error Analysis on 40 Held-Out Cases (${ours.errors.length} failure boundary)</strong>
    <div>${escapeHtml(errList)}</div>
  `;
}

function renderExports() {
  $("preview-md").textContent = buildDiligenceChecklistMarkdown(state.report, `${state.scenarioTitle} · Bisik Ledger Audit`, state.appliedPatches);
  $("preview-csv").textContent = buildFinancialAnkiCsv(state.report, state.appliedPatches);
  const pBtn = $("btn-dl-patch");
  if (pBtn) {
    pBtn.textContent = state.appliedPatches.length > 0 ? `Reconciled ledger (.md) · ${state.appliedPatches.length}` : "Reconciled ledger (.md)";
  }
}

function triggerDownload(filename, content, mime) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  showToast(`Downloaded ${filename}`);
}

let pdfjsPromise = null;
const PDFJS_SOURCES = [
  { lib: "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/4.8.69/pdf.min.mjs", worker: "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/4.8.69/pdf.worker.min.mjs" },
  { lib: "https://cdn.jsdelivr.net/npm/pdfjs-dist@4.8.69/build/pdf.min.mjs", worker: "https://cdn.jsdelivr.net/npm/pdfjs-dist@4.8.69/build/pdf.worker.min.mjs" }
];
async function ensurePdfJs() {
  if (!pdfjsPromise) {
    pdfjsPromise = (async () => {
      let err = null;
      for (const s of PDFJS_SOURCES) {
        try { const lib = await import(s.lib); lib.GlobalWorkerOptions.workerSrc = s.worker; return lib; } catch (e) { err = e; }
      }
      pdfjsPromise = null;
      throw err || new Error("PDF parser unavailable offline. Try .pptx, .docx, .csv, .md, or .txt.");
    })();
  }
  return pdfjsPromise;
}

async function readZipBounded(zipEntry, acc) {
  const est = zipEntry?._data?.uncompressedSize;
  if (Number.isFinite(est) && acc.total + est > SECURITY_LIMITS.MAX_DECOMPRESSED_BYTES) {
    throw new Error("Archive exceeds safe 35 MB uncompressed size limit.");
  }
  const text = await zipEntry.async("string");
  acc.total += text.length;
  if (acc.total > SECURITY_LIMITS.MAX_DECOMPRESSED_BYTES) throw new Error("Archive exceeds safe 35 MB uncompressed size limit.");
  return text;
}

async function parseUploadedFile(file) {
  const name = String(file?.name || "untitled").replace(/[\r\n\t\0]/g, "").slice(0, 140);
  const extMatch = name.toLowerCase().match(/\.(pptx|pdf|docx|csv|txt|md)$/);
  if (!extMatch) throw new Error(`Unsupported format: ${name}. Supported: .pptx, .pdf, .docx, .csv, .md, .txt.`);
  const ext = `.${extMatch[1]}`;
  if (file.size > SECURITY_LIMITS.MAX_FILE_BYTES) throw new Error(`${name} exceeds the safe 20 MB local processing limit.`);

  const buf = await file.arrayBuffer();
  const magic = validateFileMagicBytes(ext, new Uint8Array(buf));
  if (!magic.ok) throw new Error(`${name}: ${magic.reason}`);

  const role = ext === ".pptx" || /deck|slide|factsheet|marketing|pitch|budget|plan/i.test(name) ? "slides" : "reference";
  if (ext === ".csv") return parseFinancialCsv(name, new TextDecoder("utf-8").decode(buf), role);
  if (ext === ".txt" || ext === ".md") return parsePlainDocument(name, new TextDecoder("utf-8").decode(buf), role);

  if (ext === ".pdf") {
    const pdfjs = await ensurePdfJs();
    const pdf = await pdfjs.getDocument({ data: buf, isEvalSupported: false }).promise;
    const total = Math.min(pdf.numPages, SECURITY_LIMITS.MAX_PDF_PAGES);
    const pages = [];
    for (let p = 1; p <= total; p++) {
      const page = await pdf.getPage(p);
      const tc = await page.getTextContent();
      const text = reconstructPdfPageItems(tc.items).slice(0, SECURITY_LIMITS.MAX_PAGE_CHARS);
      if (text) pages.push({ page: p, unitLabel: role === "slides" ? "Slide" : "Page", text });
    }
    return { name, role, pages };
  }

  if (ext === ".pptx") {
    if (!window.JSZip) throw new Error("Local archive parser still loading; retry shortly.");
    const zip = await window.JSZip.loadAsync(buf);
    const acc = { total: 0 };
    const slides = Object.keys(zip.files)
      .filter((k) => /^ppt\/slides\/slide\d+\.xml$/i.test(k))
      .sort((a, b) => Number(a.match(/slide(\d+)/i)[1]) - Number(b.match(/slide(\d+)/i)[1]))
      .slice(0, SECURITY_LIMITS.MAX_PPTX_SLIDES);
    if (slides.length === 0) throw new Error(`${name} is not a valid .pptx deck.`);
    const pages = [];
    for (const sp of slides) {
      const num = Number(sp.match(/slide(\d+)/i)[1]);
      const text = parsePptxSlideXml(await readZipBounded(zip.file(sp), acc)).slice(0, SECURITY_LIMITS.MAX_PAGE_CHARS);
      if (text) pages.push({ page: num, unitLabel: "Slide", text });
    }
    return { name, role: "slides", pages };
  }

  if (ext === ".docx") {
    if (!window.JSZip) throw new Error("Local archive parser still loading; retry shortly.");
    const zip = await window.JSZip.loadAsync(buf);
    const acc = { total: 0 };
    const docXml = zip.file("word/document.xml");
    if (!docXml) throw new Error(`${name} is not a valid .docx archive.`);
    const xmlDoc = new DOMParser().parseFromString(await readZipBounded(docXml, acc), "application/xml");
    if (xmlDoc.getElementsByTagName("parsererror").length > 0) throw new Error(`${name} contains malformed XML.`);
    const body = Array.from(xmlDoc.getElementsByTagName("w:p"))
      .map((p) => Array.from(p.getElementsByTagName("w:t")).map((t) => t.textContent || "").join(""))
      .filter((s) => s.trim()).join("\n");
    const pages = parsePlainDocument(name, body, role).pages;
    const charts = Object.keys(zip.files).filter((k) => /^word\/charts\/chart\d+\.xml$/i.test(k)).slice(0, SECURITY_LIMITS.MAX_CHART_FILES);
    for (let i = 0; i < charts.length; i++) {
      const parsed = parseOoxmlChartXml(await readZipBounded(zip.file(charts[i]), acc), `Chart ${i + 1}`);
      if (parsed) pages.push({ page: pages.length + 1, unitLabel: "Chart XML", text: parsed.text.slice(0, SECURITY_LIMITS.MAX_PAGE_CHARS) });
    }
    return { name, role, pages };
  }
  throw new Error(`Unsupported file type: ${name}`);
}

async function handleFileList(files) {
  const arr = Array.from(files || []);
  if (arr.length === 0) return;
  const base = state.isCustomUpload ? [...state.documents] : [];
  const slots = Math.max(0, SECURITY_LIMITS.MAX_FILES - base.length);
  const toParse = state.isCustomUpload && arr.length <= slots ? arr : arr.slice(0, SECURITY_LIMITS.MAX_FILES);
  const append = state.isCustomUpload && arr.length <= slots && base.length > 0;

  setStatus(`Parsing ${toParse.length} file(s) locally in browser...`);
  try {
    const parsed = [];
    for (const f of toParse) parsed.push(await parseUploadedFile(f));
    let finalDocs = parsed;
    if (append) {
      const map = new Map(base.map((d) => [d.name, d]));
      for (const d of parsed) map.set(d.name, d);
      finalDocs = [...map.values()].slice(0, SECURITY_LIMITS.MAX_FILES);
    }
    state.feeDragDefaults = null;
    runAuditAndRender(finalDocs, `Local Financial Upload (${finalDocs.length} ${finalDocs.length === 1 ? "file" : "files"})`, true, false);
    setStatus(finalDocs.length === 1 ? `Parsed ${finalDocs[0].name} locally (0 bytes uploaded). Drop a 2nd file to compare.` : `Parsed ${finalDocs.length} local files with 0 bytes uploaded.`);
    showToast(`Audited ${finalDocs.length} local file(s)`);
  } catch (err) {
    setStatus(err.message || "Could not parse uploaded file.", true);
  }
}

function loadScenario(key, useSkeleton = true) {
  state.scenarioKey = key;
  const pack = key === "etf" ? loadEtfProspectusScenario() : key === "cashflow" ? loadPersonalCashflowScenario() : loadCorporate10kScenario();
  state.feeDragDefaults = pack.feeDragDefaults;
  const exec = () => {
    runAuditAndRender(pack.documents, pack.title, false, false);
    setStatus("");
    if (useSkeleton) showToast(`Loaded ${pack.shortLabel} pack`);
  };
  if (useSkeleton) runWithSkeleton(exec, 220);
  else exec();
}

function initScrollChoreography() {
  const topbar = $("topbar");
  let tick = false;
  const onScroll = () => {
    if (tick) return;
    tick = true;
    requestAnimationFrame(() => {
      const max = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
      topbar?.style.setProperty("--scroll-p", Math.max(0, Math.min(1, window.scrollY / max)).toFixed(4));
      tick = false;
    });
  };
  window.addEventListener("scroll", onScroll, { passive: true });
  onScroll();

  const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
  const els = Array.from(document.querySelectorAll("[data-reveal]"));
  if (!reduced && "IntersectionObserver" in window) {
    document.documentElement.classList.add("js-motion");
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (e.isIntersecting) { e.target.classList.add("is-in"); io.unobserve(e.target); }
        }
      },
      { threshold: 0.08, rootMargin: "0px 0px -20px 0px" }
    );
    els.forEach((el) => io.observe(el));
  } else {
    els.forEach((el) => el.classList.add("is-in"));
  }
}

function initGuidedTour() {
  const backdrop = $("tour-backdrop"), spotlight = $("tour-spotlight"), card = $("tour-card");
  if (!card || !spotlight) return;
  const steps = [
    { target: "#vault-3d-canvas", tab: "audit", title: "Rotate the live 3D Disclosure Vault", body: "Drag the 3D vault to inspect how marketing slides connect through the L2 ML Risk Matrix to audited ground truth. Beams turn emerald as you reconcile claims." },
    { target: "#studio-intake", tab: "audit", title: "Switch real financial cases or drop files", body: "Explore Corporate 10-K vs. Investor Deck, ETF Prospectus fees, or Personal Cashflow CSV, or drop 2 to 5 of your own local files (0 bytes uploaded)." },
    { target: "#proof-stage", tab: "audit", title: "Inspect side-by-side proof & ML weights", body: "Every flagged discrepancy shows highlighted source quotes plus exact L2 logistic feature attributions explaining why it was scored high risk." },
    { target: "#panel-eval", tab: "eval", title: "Verify baselines in the AI Model Lab", body: "Re-run the 40-case held-out benchmark live in your browser (or via npm run evaluate) to inspect Precision, Recall, F1, Confusion Matrix, and our honest error analysis." },
    { target: "#export-panel-head", tab: "export", title: "Review limits & export diligence pack", body: "Check explicit model failure boundaries and export your due diligence checklist (.md), Anki literacy deck (.csv), reconciled summary, or audit JSON." }
  ];

  let active = false, idx = 0;
  const pos = () => {
    if (!active) return;
    const t = document.querySelector(steps[idx].target);
    if (!t) return;
    const r = t.getBoundingClientRect();
    const pad = 8;
    const top = Math.max(8, r.top - pad), left = Math.max(6, r.left - pad);
    const width = Math.min(window.innerWidth - left - 6, r.width + pad * 2);
    const height = Math.min(window.innerHeight - top - 8, Math.max(64, r.height + pad * 2));
    spotlight.style.cssText = `top:${top}px;left:${left}px;width:${width}px;height:${height}px;`;
    if (window.innerWidth > 640) {
      const ch = card.offsetHeight || 220, cw = card.offsetWidth || 380;
      const below = window.innerHeight - (top + height);
      card.style.top = `${below >= ch + 20 ? top + height + 14 : Math.max(16, top - ch - 14)}px`;
      card.style.left = `${Math.max(16, Math.min(window.innerWidth - cw - 16, left))}px`;
      card.style.bottom = "auto";
    }
  };
  const renderStep = () => {
    const s = steps[idx];
    if (s.tab) switchTab(s.tab);
    $("tour-step-pill").textContent = `Step ${idx + 1} of ${steps.length}`;
    $("tour-title").textContent = s.title;
    $("tour-body").textContent = s.body;
    $("tour-progress-fill").style.width = `${Math.round(((idx + 1) / steps.length) * 100)}%`;
    $("tour-prev").disabled = idx === 0;
    $("tour-next").textContent = idx === steps.length - 1 ? "Done" : "Next step";
    const t = document.querySelector(s.target);
    if (t) { t.scrollIntoView({ behavior: "smooth", block: "center" }); setTimeout(pos, 320); setTimeout(pos, 560); }
    pos();
  };
  const openTour = () => { active = true; idx = 0; backdrop.classList.remove("hidden"); spotlight.classList.remove("hidden"); card.classList.remove("hidden"); renderStep(); };
  const closeTour = () => { active = false; safeStorageSet("bisik_ledger_tour_v1", "1"); backdrop.classList.add("hidden"); spotlight.classList.add("hidden"); card.classList.add("hidden"); };

  $("btn-nav-tour")?.addEventListener("click", openTour);
  $("tour-prev")?.addEventListener("click", () => { if (idx > 0) { idx -= 1; renderStep(); } });
  $("tour-next")?.addEventListener("click", () => { if (idx < steps.length - 1) { idx += 1; renderStep(); } else { closeTour(); showToast("Guide complete · Explore Corporate 10-K, ETF, or Cashflow"); } });
  $("tour-skip")?.addEventListener("click", closeTour);
  $("tour-close")?.addEventListener("click", closeTour);
  backdrop?.addEventListener("click", closeTour);
  document.addEventListener("keydown", (e) => { if (!active) return; if (e.key === "Escape") closeTour(); else if (e.key === "ArrowRight") $("tour-next")?.click(); else if (e.key === "ArrowLeft" && idx > 0) $("tour-prev")?.click(); });
  window.addEventListener("resize", () => { if (active) pos(); }, { passive: true });
  window.addEventListener("scroll", () => { if (active) pos(); }, { passive: true });

  const noTour = new URLSearchParams(window.location.search).get("notour") === "1";
  if (!noTour && safeStorageGet("bisik_ledger_tour_v1") !== "1") {
    setTimeout(() => { if (!active && safeStorageGet("bisik_ledger_tour_v1") !== "1") openTour(); }, 720);
  }
}

function initResilience() {
  let lastRecover = 0;
  const recover = () => {
    if (Date.now() - lastRecover < 1500) return;
    lastRecover = Date.now();
    loadScenario("corporate", false);
    showToast("Workspace recovered cleanly");
  };
  window.addEventListener("error", (ev) => { if (ev?.message && /ResizeObserver/i.test(ev.message)) return; recover(); });
  window.addEventListener("unhandledrejection", (ev) => { ev.preventDefault?.(); recover(); });
  if ("serviceWorker" in navigator && (location.protocol === "https:" || location.hostname === "localhost" || location.hostname === "127.0.0.1")) {
    window.addEventListener("load", () => navigator.serviceWorker.register("./sw.js").catch(() => {}));
  }
}

// Wire Events
document.querySelectorAll(".tab").forEach((t) => t.addEventListener("click", () => switchTab(t.dataset.tab)));
window.addEventListener("resize", () => requestAnimationFrame(updateTabIndicator), { passive: true });

document.querySelectorAll(".lf-btn").forEach((b) => {
  b.addEventListener("click", () => {
    state.queueView = b.dataset.queueView;
    state.selectedQueueIdx = 0;
    renderEditorialWorkbench();
  });
});

$("btn-pack-corporate")?.addEventListener("click", () => loadScenario("corporate", true));
$("btn-pack-etf")?.addEventListener("click", () => loadScenario("etf", true));
$("btn-pack-cashflow")?.addEventListener("click", () => loadScenario("cashflow", true));

$("btn-hero-upload")?.addEventListener("click", () => {
  $("file-input")?.click();
  $("workspace")?.scrollIntoView({ behavior: "smooth", block: "start" });
});

const frame = $("studio-frame");
let dragDepth = 0;
frame?.addEventListener("dragenter", (e) => { e.preventDefault(); dragDepth += 1; frame.classList.add("is-dragging"); });
frame?.addEventListener("dragover", (e) => e.preventDefault());
frame?.addEventListener("dragleave", () => { dragDepth = Math.max(0, dragDepth - 1); if (dragDepth === 0) frame.classList.remove("is-dragging"); });
frame?.addEventListener("drop", (e) => { e.preventDefault(); dragDepth = 0; frame.classList.remove("is-dragging"); handleFileList(e.dataTransfer?.files); });
$("file-input")?.addEventListener("change", (e) => { handleFileList(e.target.files); e.target.value = ""; });

["fs-input-principal", "fs-input-years", "fs-input-rate"].forEach((id) => {
  $(id)?.addEventListener("input", renderFeeSimulator);
});

$("btn-rerun-eval")?.addEventListener("click", () => {
  runWithSkeleton(() => {
    renderEvaluationLab();
    renderExports();
    showToast(`Live evaluation complete · F1 ${state.evalSnapshot.results[2].f1}%`);
  }, 260);
});

$("btn-dl-md")?.addEventListener("click", () => triggerDownload("bisik-ledger-diligence-checklist.md", buildDiligenceChecklistMarkdown(state.report, `${state.scenarioTitle} · Bisik Ledger Audit`, state.appliedPatches), "text/markdown;charset=utf-8"));
$("btn-dl-anki")?.addEventListener("click", () => triggerDownload("bisik-ledger-literacy-anki.csv", buildFinancialAnkiCsv(state.report, state.appliedPatches), "text/csv;charset=utf-8"));
$("btn-dl-patch")?.addEventListener("click", () => triggerDownload("bisik-ledger-reconciled.md", buildReconciledLedgerMarkdown(state.documents, state.appliedPatches, `${state.scenarioTitle} · Reconciled Summary`), "text/markdown;charset=utf-8"));
$("btn-dl-json")?.addEventListener("click", () => triggerDownload("bisik-ledger-audit-benchmark.json", buildLedgerJsonReport(state.report, state.appliedPatches, state.scenarioTitle, state.evalSnapshot), "application/json;charset=utf-8"));

document.querySelectorAll(".btn-copy").forEach((btn) => {
  btn.addEventListener("click", async () => {
    const el = $(btn.dataset.copyTarget);
    if (!el) return;
    try {
      await navigator.clipboard.writeText(el.textContent || "");
      const old = btn.textContent; btn.textContent = "Copied"; showToast("Copied to clipboard");
      setTimeout(() => { btn.textContent = old; }, 1300);
    } catch (_) { showToast("Select and copy manually"); }
  });
});

// Boot Studio
initResilience();
initScrollChoreography();
state.vault3D = createFinancialVault3D($("vault-3d-canvas"));
renderEvaluationLab();
loadScenario("corporate", false);
initGuidedTour();
