import {
  auditFinancialDocuments,
  applyFinancialReconciliation,
  computeCompoundFeeDrag
} from "./src/auditor/financial-auditor.mjs";
import {
  loadCorporate10kScenario,
  loadEtfProspectusScenario,
  loadPersonalCashflowScenario
} from "./src/data/financial-scenarios.mjs";
import {
  SECURITY_LIMITS,
  validateFileMagicBytes,
  reconstructPdfPageItems,
  parseOoxmlChartXml,
  parsePptxSlideXml,
  parseFinancialCsv,
  parsePlainDocument
} from "./src/parsers/financial-parsers.mjs";
import { runReproducibleEvaluation } from "./src/ml/evaluator.mjs";
import { getTrainedRiskModel, scoreConflictWithModel } from "./src/ml/financial-risk-model.mjs";
import {
  buildDiligenceChecklistMarkdown,
  buildFinancialAnkiCsv,
  buildReconciledLedgerMarkdown,
  buildLedgerJsonReport
} from "./src/export/ledger-exporter.mjs";
import { createFinancialVault3D } from "./src/ui/vault-3d.mjs";

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => Array.from(document.querySelectorAll(sel));

const SCENARIOS = {
  corporate: loadCorporate10kScenario,
  etf: loadEtfProspectusScenario,
  cashflow: loadPersonalCashflowScenario
};

const SCENARIO_TITLES = {
  corporate: "Company deck vs. audited 10-K",
  etf: "ETF flyer vs. statutory prospectus",
  cashflow: "Personal budget vs. bank CSV"
};

const DEFAULT_FEE_SIM = {
  principal: 10000,
  years: 15,
  hypotheticalGrowthPct: 7.0,
  marketingFeePct: 0.35,
  auditedFeePct: 1.18
};

const state = {
  scenarioKey: "corporate",
  isCustomUpload: false,
  title: "",
  originalDocs: [],
  workingDocs: [],
  audit: null,
  appliedPatches: [],
  activeView: "findings",
  listFilter: "mismatches",
  selectedId: null,
  feeSim: { ...DEFAULT_FEE_SIM },
  model: null,
  evaluation: null,
  vault3d: null,
  tourIndex: 0,
  tourActive: false
};

function esc(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function showToast(msg) {
  const shelf = $("#toast-shelf");
  if (!shelf) return;
  const el = document.createElement("div");
  el.className = "toast-item";
  el.textContent = msg;
  shelf.appendChild(el);
  setTimeout(() => {
    el.classList.add("is-out");
    setTimeout(() => el.remove(), 180);
  }, 2400);
}

function shortMetricName(metric) {
  const map = {
    "Revenue Growth (YoY)": "Revenue growth",
    "Operating / Net Margin": "Operating margin",
    "Debt-to-Equity Leverage": "Debt leverage",
    "Expense Ratio / Fund Fee": "Annual fund fee",
    "Max Historical Drawdown": "Worst drawdown",
    "Portfolio Turnover": "Portfolio turnover",
    "Monthly Spending / Burn": "Monthly spending",
    "Emergency Fund Runway": "Emergency runway",
    "Credit APR / Interest Rate": "Credit card APR",
    "Risk & Compliance Disclosure Flip": "Risk wording flip"
  };
  return map[metric] || metric;
}

function buildHumanHeadline(item, isVerified) {
  const rawA = item.claimA?.rawValue || item.beforeValue || "";
  const rawB = item.claimB?.rawValue || item.afterValue || "";
  if (isVerified) {
    return `${shortMetricName(item.metric)} verified at ${rawB}`;
  }
  if (item.kind === "polarity") {
    return "Marketing claim downplays risk warned about in official filing";
  }
  const dVal = item.claimA?.value;
  const rVal = item.claimB?.value;
  if (Number.isFinite(dVal) && Number.isFinite(rVal) && dVal !== 0) {
    if (item.domainId === "expense_ratio" && rVal > dVal) {
      const mult = (rVal / Math.max(0.01, dVal)).toFixed(1);
      return `Annual fund fee is ${mult}x higher in the official prospectus`;
    }
    if (item.domainId === "monthly_spending" && rVal > dVal) {
      const extra = Math.round(rVal - dVal).toLocaleString("en-US");
      return `Actual bank spending is $${extra}/mo higher than planned`;
    }
    if (item.domainId === "interest_apr" && rVal > dVal) {
      return `Actual card APR is ${item.deltaFormatted} higher than assumed`;
    }
    if (item.domainId === "leverage" && rVal > dVal) {
      return `True debt leverage is ${rawB} instead of ${rawA}`;
    }
    if (rVal < dVal) {
      return `${shortMetricName(item.metric)} is ${item.deltaFormatted} lower in the official filing`;
    }
    return `${shortMetricName(item.metric)} is ${item.deltaFormatted} higher in the official filing`;
  }
  return `${shortMetricName(item.metric)} differs between the two documents`;
}

function buildPlainGuidance(item, isVerified) {
  const locA = item.claimA?.location || item.location || "draft";
  const locB = item.claimB?.location || item.sourceLocation || "official filing";
  const rawA = item.claimA?.rawValue || item.beforeValue || "";
  const rawB = item.claimB?.rawValue || item.afterValue || "";
  if (isVerified) {
    return `Recorded ${rawB} from ${locB} in place of ${rawA} (${locA}). Always confirm directly with the primary filing before deciding.`;
  }
  if (item.kind === "polarity") {
    return `Read ${locB} carefully before relying on the reassuring wording in ${locA}.`;
  }
  return `Check whether ${rawB} in ${locB} is the audited figure before relying on ${rawA} from ${locA}.`;
}

function highlightVerbatim(text, token, cls) {
  const s = String(text || "");
  if (!token) return esc(s);
  const idx = s.indexOf(token);
  if (idx < 0) return esc(s);
  return `${esc(s.slice(0, idx))}<span class="${cls}">${esc(token)}</span>${esc(s.slice(idx + token.length))}`;
}

function setSkeletonVisible(show) {
  $("#stage-skeleton")?.classList.toggle("hidden", !show);
  $$(".stage-view").forEach((v) => {
    if (show) v.classList.remove("is-active");
    else v.classList.toggle("is-active", v.id === `view-${state.activeView}`);
  });
}

function computeFeeSim() {
  const s = state.feeSim;
  return computeCompoundFeeDrag(s.principal, s.years, s.hypotheticalGrowthPct, s.marketingFeePct, s.auditedFeePct);
}

function syncFeeSimFromAudit(defaults) {
  const feeMatch = (state.audit?.contradictions || []).find((c) => c.domainId === "expense_ratio");
  if (defaults) {
    state.feeSim = { ...defaults };
  } else if (feeMatch && Number.isFinite(feeMatch.claimA?.value) && Number.isFinite(feeMatch.claimB?.value)) {
    state.feeSim = {
      principal: 10000,
      years: 15,
      hypotheticalGrowthPct: 7.0,
      marketingFeePct: Math.min(feeMatch.claimA.value, feeMatch.claimB.value),
      auditedFeePct: Math.max(feeMatch.claimA.value, feeMatch.claimB.value)
    };
  } else {
    state.feeSim = { ...DEFAULT_FEE_SIM };
  }
  $("#sl-principal").value = String(state.feeSim.principal);
  $("#sl-years").value = String(state.feeSim.years);
  $("#sl-growth").value = String(state.feeSim.hypotheticalGrowthPct);
}

function runLocalAudit(docs) {
  return auditFinancialDocuments(docs, (c) => scoreConflictWithModel(c, state.model));
}

function loadScenario(key, withSkeleton = true) {
  const factory = SCENARIOS[key];
  if (!factory) return;

  const apply = () => {
    const sc = factory();
    state.scenarioKey = key;
    state.isCustomUpload = false;
    state.title = SCENARIO_TITLES[key] || sc.title;
    state.originalDocs = structuredClone(sc.documents);
    state.workingDocs = structuredClone(sc.documents);
    state.appliedPatches = [];
    state.listFilter = "mismatches";
    state.audit = runLocalAudit(state.workingDocs);
    state.selectedId = state.audit.contradictions[0]?.id || null;
    syncFeeSimFromAudit(sc.feeDragDefaults);
    renderAll();
  };

  if (withSkeleton) {
    setSkeletonVisible(true);
    setTimeout(() => {
      apply();
      setSkeletonVisible(false);
    }, 200);
  } else {
    apply();
  }
}

function runAuditAndRender() {
  state.audit = runLocalAudit(state.workingDocs);
  const allItems = getUnifiedFindings();
  if (!allItems.some((x) => x.id === state.selectedId)) {
    state.selectedId = allItems[0]?.id || null;
  }
  renderAll();
}

function getUnifiedFindings() {
  const open = (state.audit?.contradictions || []).map((c) => ({ ...c, isVerified: false }));
  const done = state.appliedPatches.map((p) => ({
    id: p.conflictId,
    metric: p.metric,
    domainId: p.domainId || "",
    kind: "numeric",
    severity: "verified",
    deltaFormatted: p.deltaFormatted || "Verified",
    claimA: {
      docName: p.docName,
      unitLabel: p.unitLabelA || "Slide",
      page: p.pageA || 1,
      location: p.location,
      rawValue: p.beforeValue,
      sentence: p.beforeSnippet
    },
    claimB: {
      docName: p.sourceDocName || "",
      unitLabel: p.unitLabelB || "Page",
      page: p.pageB || 1,
      location: p.sourceLocation,
      rawValue: p.afterValue,
      sentence: p.sourceSnippet || `Audited source recorded ${p.afterValue} at ${p.sourceLocation}.`
    },
    mlRisk: p.mlRisk || { probabilityPct: 5, riskTier: "Verified", contributions: [] },
    isVerified: true
  }));
  return [...open, ...done];
}

function switchView(viewName) {
  state.activeView = viewName;
  $$(".rail-nav-item").forEach((b) => b.classList.toggle("is-active", b.dataset.view === viewName));
  $$(".mbn-item").forEach((b) => b.classList.toggle("is-active", b.dataset.view === viewName));
  $$(".stage-view").forEach((v) => v.classList.toggle("is-active", v.id === `view-${viewName}`));
  if (viewName === "fees") renderFeeCalculator();
  if (viewName === "accuracy") renderAccuracyLab();
  if (viewName === "export") renderExports();
}

function renderAll() {
  renderChrome();
  renderFindings();
  renderFeeCalculator();
  renderAccuracyLab();
  renderExports();
  state.vault3d?.setAuditState(
    state.audit?.summary?.integrityScore ?? 100,
    state.audit?.contradictions || [],
    state.appliedPatches
  );
}

function renderChrome() {
  const openCount = state.audit?.contradictions?.length || 0;
  const doneCount = state.appliedPatches.length;
  const totalCount = openCount + doneCount;
  const score = state.audit?.summary?.integrityScore ?? 100;

  $$(".rail-scenario").forEach((b) => b.classList.toggle("is-active", !state.isCustomUpload && b.dataset.scenario === state.scenarioKey));
  $$(".m-pill[data-scenario]").forEach((b) => b.classList.toggle("is-active", !state.isCustomUpload && b.dataset.scenario === state.scenarioKey));

  $("#stage-title").textContent = state.title;
  $("#btn-clear-uploads").classList.toggle("hidden", !state.isCustomUpload);

  const filesRow = $("#loaded-files-row");
  filesRow.innerHTML = state.workingDocs.map((d) => {
    const unit = d.role === "slides" ? "slides" : "pg";
    return `<span class="file-pill">${esc(d.name)}<span>${d.pages.length} ${unit}</span></span>`;
  }).join("");

  $("#sp-label").textContent = totalCount > 0 ? `${doneCount} of ${totalCount} verified` : "No mismatches detected";
  $("#sp-score").textContent = `${score}/100`;
  const fill = $("#sp-fill");
  fill.style.width = `${Math.max(8, score)}%`;
  fill.classList.toggle("is-ok", openCount === 0);

  const badge = $("#prism-badge");
  badge.textContent = openCount === 0 ? "All verified" : `${openCount} mismatch${openCount === 1 ? "" : "es"}`;
  badge.classList.toggle("is-ok", openCount === 0);
  badge.classList.toggle("is-alert", openCount > 0);

  $("#nav-count-findings").textContent = String(openCount);
  const feeRes = computeFeeSim();
  $("#nav-meta-fees").textContent = `-$${Math.round(feeRes.totalFeeDragDollar).toLocaleString("en-US")}`;
}

function renderFindings() {
  const items = getUnifiedFindings();
  const open = state.audit?.contradictions || [];
  const flags = state.audit?.redFlags || [];
  const numericOpen = open.filter((c) => c.kind === "numeric").length;
  const polarityOpen = open.filter((c) => c.kind === "polarity").length;

  const statM = $("#stat-mismatches");
  statM.textContent = String(open.length);
  statM.classList.toggle("is-ok", open.length === 0);
  $("#stat-mismatches-sub").textContent = open.length === 0
    ? `${state.appliedPatches.length} verified locally`
    : `${numericOpen} numeric · ${polarityOpen} risk flip`;

  const topGap = open.find((c) => c.kind === "numeric");
  const statL = $("#stat-largest");
  if (topGap) {
    statL.textContent = topGap.deltaFormatted.replace(" percentage points", " pp").replace(" leverage gap", "");
    statL.className = "sc-val is-alert";
    $("#stat-largest-sub").textContent = `${topGap.claimA.rawValue} vs. ${topGap.claimB.rawValue}`;
  } else {
    statL.textContent = "0";
    statL.className = "sc-val is-ok";
    $("#stat-largest-sub").textContent = "All numbers aligned";
  }
  $("#stat-speed").textContent = `${state.audit?.summary?.elapsedMs ?? 0.3} ms`;

  $("#lt-mismatch-count").textContent = String(open.length);
  $("#lt-flag-count").textContent = String(flags.length);
  $("#filter-mismatches").classList.toggle("is-active", state.listFilter === "mismatches");
  $("#filter-redflags").classList.toggle("is-active", state.listFilter === "redflags");

  const listEl = $("#findings-list");
  const footerEl = $("#findings-list-footer");

  if (state.listFilter === "redflags") {
    if (!flags.length) {
      listEl.innerHTML = `<div class="f-row"><span class="fr-title">No regulatory red flags detected</span></div>`;
      footerEl.innerHTML = "";
    } else {
      listEl.innerHTML = flags.map((f, idx) => `
        <button type="button" class="f-row ${idx === 0 ? "is-active" : ""}" data-flag-idx="${idx}">
          <div class="fr-top">
            <span class="fr-title-wrap"><span class="fr-dot"></span><span class="fr-title">${esc(f.type)}</span></span>
          </div>
          <div class="fr-diff">${esc(f.location)}</div>
        </button>`).join("");
      footerEl.innerHTML = "";
      renderRedFlagDetail(flags[0]);
      listEl.querySelectorAll("[data-flag-idx]").forEach((btn) => {
        btn.addEventListener("click", () => {
          listEl.querySelectorAll(".f-row").forEach((r) => r.classList.remove("is-active"));
          btn.classList.add("is-active");
          renderRedFlagDetail(flags[Number(btn.dataset.flagIdx)]);
        });
      });
    }
    return;
  }

  if (!items.length) {
    listEl.innerHTML = `<div class="f-row"><span class="fr-title">No contradictions found</span></div>`;
    footerEl.innerHTML = "";
    $("#finding-detail").innerHTML = `
      <div class="fd-head">
        <div class="fd-meta"><span class="fd-tag is-ok">Clean check</span></div>
        <h3 class="fd-headline">No conflicting numbers were detected</h3>
      </div>
      <p class="fds-quote">All comparable numbers across the loaded documents match within standard rounding tolerance. Always double-check scanned tables or footnotes manually.</p>`;
    return;
  }

  listEl.innerHTML = items.map((item) => {
    const active = item.id === state.selectedId;
    const icon = item.isVerified
      ? `<span class="fr-check" aria-hidden="true"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg></span>`
      : `<span class="fr-dot" aria-hidden="true"></span>`;
    const locShort = `${item.claimA?.unitLabel || "Slide"} ${item.claimA?.page ?? ""}`.trim();
    const shortOld = item.kind === "polarity" ? "Claims low risk" : item.claimA.rawValue;
    const shortNew = item.kind === "polarity" ? "Warns of risk" : item.claimB.rawValue;
    return `
      <button type="button" class="f-row ${active ? "is-active" : ""} ${item.isVerified ? "is-verified" : ""}" data-id="${esc(item.id)}" role="option" aria-selected="${active}">
        <div class="fr-top">
          <span class="fr-title-wrap">${icon}<span class="fr-title">${esc(shortMetricName(item.metric))}</span></span>
          <span class="fr-loc">${esc(locShort)}</span>
        </div>
        <div class="fr-diff">
          <span class="fr-old">${esc(shortOld)}</span>
          <span>&rarr;</span>
          <span class="fr-new">${esc(shortNew)}</span>
        </div>
      </button>`;
  }).join("");

  listEl.querySelectorAll("[data-id]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.selectedId = btn.dataset.id;
      renderFindings();
    });
  });

  const numericOpenItems = open.filter((c) => c.kind === "numeric");
  footerEl.innerHTML = `
    ${numericOpenItems.length > 0 ? `<button id="btn-verify-all" type="button" class="btn btn-primary btn-sm">Verify all ${numericOpenItems.length}</button>` : ""}
    ${state.appliedPatches.length > 0 ? `<button id="btn-reset-patches" type="button" class="text-btn">Reset all</button>` : ""}
  `;
  $("#btn-verify-all")?.addEventListener("click", verifyAllRemaining);
  $("#btn-reset-patches")?.addEventListener("click", resetAllPatches);

  const selected = items.find((i) => i.id === state.selectedId) || items[0];
  renderFindingDetail(selected, items);
}

function renderRedFlagDetail(flag) {
  $("#finding-detail").innerHTML = `
    <div class="fd-head">
      <div class="fd-meta">
        <span class="fd-tag">Disclosure red flag</span>
        <span>${esc(flag.location)}</span>
      </div>
      <h3 class="fd-headline">${esc(flag.type)}</h3>
    </div>
    <div class="fd-sheet">
      <div class="fds-label"><span class="fds-role">Flagged statement</span><span class="fds-source">${esc(flag.location)}</span></div>
      <p class="fds-quote">${esc(flag.sentence)}</p>
    </div>
    <div class="fd-guidance"><strong>Why this matters:</strong> ${esc(flag.guidance)}</div>`;
}

function renderFindingDetail(item, allItems) {
  const idx = allItems.findIndex((x) => x.id === item.id);
  const riskPct = item.mlRisk?.probabilityPct ?? 85;
  const isNumeric = item.kind !== "polarity";
  const hasFeeJump = item.domainId === "expense_ratio";

  const contribHtml = (item.mlRisk?.contributions || [])
    .map((c) => `<span class="ml-chip"><strong>${c.contribution >= 0 ? "+" : ""}${c.contribution.toFixed(2)}</strong> ${esc(c.label)}</span>`)
    .join("");

  $("#finding-detail").innerHTML = `
    <div class="fd-head">
      <div class="fd-meta">
        <span class="fd-tag ${item.isVerified ? "is-ok" : ""}">${item.isVerified ? "Verified" : `${riskPct}% material risk`}</span>
        <span>${esc(shortMetricName(item.metric))} · ${esc(item.deltaFormatted)}</span>
      </div>
      <h3 class="fd-headline">${esc(buildHumanHeadline(item, item.isVerified))}</h3>
    </div>

    <div class="fd-sheets">
      <div class="fd-sheet">
        <div class="fds-label">
          <span class="fds-role">What the draft claims</span>
          <span class="fds-source">${esc(item.claimA.location)}</span>
        </div>
        <div class="fds-val-row">
          ${item.isVerified
            ? `<span class="fd-val is-struck">${esc(item.claimA.rawValue)}</span><span class="fd-val is-ok">${esc(item.claimB.rawValue)}</span>`
            : `<span class="fd-val">${esc(item.claimA.rawValue)}</span>`}
        </div>
        <p class="fds-quote">${highlightVerbatim(item.claimA.sentence, item.claimA.rawValue, item.isVerified ? "hl-official" : "hl-claim")}</p>
      </div>

      <div class="fd-sheet is-official">
        <div class="fds-label">
          <span class="fds-role">What the official filing says</span>
          <span class="fds-source">${esc(item.claimB.location)}</span>
        </div>
        <div class="fds-val-row">
          <span class="fd-val is-ok">${esc(item.claimB.rawValue)}</span>
        </div>
        <p class="fds-quote">${highlightVerbatim(item.claimB.sentence, item.claimB.rawValue, "hl-official")}</p>
      </div>
    </div>

    <div class="fd-guidance">
      <strong>What to verify:</strong> ${esc(buildPlainGuidance(item, item.isVerified))}
    </div>

    ${contribHtml ? `
    <details class="ml-details">
      <summary>
        <span>See why our L2 model scored this ${riskPct}% risk</span>
        <span class="ml-summary-right">Zero-LLM weights &#9662;</span>
      </summary>
      <div class="ml-chips">${contribHtml}</div>
    </details>` : ""}

    <div class="fd-footer">
      <div class="fd-actions">
        ${isNumeric && !item.isVerified
          ? `<button id="btn-verify-one" type="button" class="btn btn-accent btn-sm">Record ${esc(item.claimB.rawValue)} as verified</button>`
          : item.isVerified
            ? `<button id="btn-undo-one" type="button" class="btn btn-secondary btn-sm">Undo verification</button>`
            : `<button id="btn-jump-accuracy" type="button" class="btn btn-secondary btn-sm">Inspect AI model</button>`}
        ${hasFeeJump ? `<button id="btn-open-fee-calc" type="button" class="btn btn-secondary btn-sm">See 15-year fee impact</button>` : ""}
      </div>
      <div class="fd-pager">
        <span>${idx + 1} / ${allItems.length}</span>
        <button id="btn-prev-finding" type="button" class="btn btn-secondary btn-sm" ${idx <= 0 ? "disabled" : ""}>Prev</button>
        <button id="btn-next-finding" type="button" class="btn btn-secondary btn-sm" ${idx >= allItems.length - 1 ? "disabled" : ""}>Next</button>
      </div>
    </div>`;

  $("#btn-verify-one")?.addEventListener("click", () => verifySingleFinding(item));
  $("#btn-undo-one")?.addEventListener("click", () => undoSinglePatch(item.id));
  $("#btn-jump-accuracy")?.addEventListener("click", () => switchView("accuracy"));
  $("#btn-open-fee-calc")?.addEventListener("click", () => switchView("fees"));
  $("#btn-prev-finding")?.addEventListener("click", () => {
    if (idx > 0) { state.selectedId = allItems[idx - 1].id; renderFindings(); }
  });
  $("#btn-next-finding")?.addEventListener("click", () => {
    if (idx < allItems.length - 1) { state.selectedId = allItems[idx + 1].id; renderFindings(); }
  });
}

function verifySingleFinding(item) {
  const res = applyFinancialReconciliation(state.workingDocs, item);
  if (!res.patch) {
    showToast("Could not locate exact token to patch.");
    return;
  }
  state.workingDocs = res.documents;
  state.appliedPatches.push({
    ...res.patch,
    domainId: item.domainId,
    deltaFormatted: item.deltaFormatted,
    unitLabelA: item.claimA.unitLabel,
    pageA: item.claimA.page,
    sourceDocName: item.claimB.docName,
    unitLabelB: item.claimB.unitLabel,
    pageB: item.claimB.page,
    sourceSnippet: item.claimB.sentence,
    mlRisk: item.mlRisk
  });
  showToast(`Recorded ${item.claimB.rawValue} for ${shortMetricName(item.metric)}`);
  runAuditAndRender();
}

function undoSinglePatch(conflictId) {
  const remaining = state.appliedPatches.filter((p) => p.conflictId !== conflictId);
  state.workingDocs = structuredClone(state.originalDocs);
  state.appliedPatches = [];
  for (const p of remaining) {
    const r = applyFinancialReconciliation(state.workingDocs, {
      id: p.conflictId,
      kind: "numeric",
      metric: p.metric,
      claimA: { docName: p.docName, page: p.pageA, location: p.location, rawValue: p.beforeValue },
      claimB: { docName: p.sourceDocName, page: p.pageB, location: p.sourceLocation, rawValue: p.afterValue }
    });
    if (r.patch) {
      state.workingDocs = r.documents;
      state.appliedPatches.push(p);
    }
  }
  showToast("Verification undone");
  runAuditAndRender();
}

function verifyAllRemaining() {
  const openNumeric = (state.audit?.contradictions || []).filter((c) => c.kind === "numeric");
  let count = 0;
  for (const c of openNumeric) {
    const r = applyFinancialReconciliation(state.workingDocs, c);
    if (r.patch) {
      state.workingDocs = r.documents;
      state.appliedPatches.push({
        ...r.patch,
        domainId: c.domainId,
        deltaFormatted: c.deltaFormatted,
        unitLabelA: c.claimA.unitLabel,
        pageA: c.claimA.page,
        sourceDocName: c.claimB.docName,
        unitLabelB: c.claimB.unitLabel,
        pageB: c.claimB.page,
        sourceSnippet: c.claimB.sentence,
        mlRisk: c.mlRisk
      });
      count++;
    }
  }
  if (count > 0) showToast(`Verified ${count} audited figures`);
  runAuditAndRender();
}

function resetAllPatches() {
  state.workingDocs = structuredClone(state.originalDocs);
  state.appliedPatches = [];
  showToast("Reset to original loaded documents");
  runAuditAndRender();
}

function renderFeeCalculator() {
  const sim = computeFeeSim();
  $("#lbl-principal").textContent = `$${state.feeSim.principal.toLocaleString("en-US")}`;
  $("#lbl-years").textContent = `${state.feeSim.years} years`;
  $("#lbl-growth").textContent = `${state.feeSim.hypotheticalGrowthPct.toFixed(1)}% / yr`;
  $("#fee-drag-callout").textContent = `-$${Math.round(sim.totalFeeDragDollar).toLocaleString("en-US")} lost to hidden fees`;
  $("#fc-leg-a").textContent = `Headline ${state.feeSim.marketingFeePct.toFixed(2)}% fee`;
  $("#fc-leg-b").textContent = `Official ${state.feeSim.auditedFeePct.toFixed(2)}% fee`;
  $("#fee-end-headline").textContent = `$${Math.round(sim.finalMarketingValue).toLocaleString("en-US")}`;
  $("#fee-end-audited").textContent = `$${Math.round(sim.finalAuditedValue).toLocaleString("en-US")}`;
  $("#fee-end-diff").textContent = `-$${Math.round(sim.totalFeeDragDollar).toLocaleString("en-US")}`;
  $("#fee-math-note").textContent = `Compares a ${state.feeSim.marketingFeePct.toFixed(2)}% headline fee vs. ${state.feeSim.auditedFeePct.toFixed(2)}% total expense ratio (${sim.feeSpreadBps} bps gap) at a constant ${state.feeSim.hypotheticalGrowthPct.toFixed(1)}% gross rate. Educational math only; markets do not compound at fixed rates.`;

  const svg = $("#fee-drag-svg");
  const W = 600, H = 280, padL = 56, padR = 20, padT = 20, padB = 34;
  const maxVal = Math.max(sim.finalMarketingValue * 1.08, state.feeSim.principal * 1.2);
  const xOf = (yr) => padL + (yr / state.feeSim.years) * (W - padL - padR);
  const yOf = (v) => padT + (1 - v / maxVal) * (H - padT - padB);

  const ptsM = sim.series.map((p) => `${xOf(p.year).toFixed(1)},${yOf(p.marketingValue).toFixed(1)}`);
  const ptsA = sim.series.map((p) => `${xOf(p.year).toFixed(1)},${yOf(p.auditedValue).toFixed(1)}`);
  const area = `M ${ptsM.join(" L ")} L ${[...ptsA].reverse().join(" L ")} Z`;

  const yTicks = [0, 0.25, 0.5, 0.75, 1].map((t) => {
    const val = maxVal * t;
    const y = yOf(val);
    return `
      <line x1="${padL}" y1="${y.toFixed(1)}" x2="${W - padR}" y2="${y.toFixed(1)}" stroke="rgba(17,24,39,0.07)" stroke-width="1"/>
      <text x="${padL - 8}" y="${(y + 4).toFixed(1)}" text-anchor="end" fill="#71717A" font-family="JetBrains Mono, monospace" font-size="11">$${Math.round(val / 1000)}k</text>`;
  }).join("");

  const xLabels = [0, Math.round(state.feeSim.years / 2), state.feeSim.years].map((yr) => `
    <text x="${xOf(yr).toFixed(1)}" y="${H - 10}" text-anchor="middle" fill="#71717A" font-family="JetBrains Mono, monospace" font-size="11">Yr ${yr}</text>`
  ).join("");

  const last = sim.series[sim.series.length - 1];
  svg.innerHTML = `
    ${yTicks}
    ${xLabels}
    <path d="${area}" fill="rgba(220, 38, 38, 0.12)"/>
    <polyline points="${ptsM.join(" ")}" fill="none" stroke="#71717A" stroke-width="2" stroke-dasharray="5 4"/>
    <polyline points="${ptsA.join(" ")}" fill="none" stroke="#1D4ED8" stroke-width="2.6"/>
    <circle cx="${xOf(last.year).toFixed(1)}" cy="${yOf(last.marketingValue).toFixed(1)}" r="4" fill="#71717A"/>
    <circle cx="${xOf(last.year).toFixed(1)}" cy="${yOf(last.auditedValue).toFixed(1)}" r="4.5" fill="#1D4ED8" stroke="#FFFFFF" stroke-width="1.5"/>
  `;
}

function renderAccuracyLab() {
  if (!state.evaluation) state.evaluation = runReproducibleEvaluation();
  const ev = state.evaluation;
  const ours = ev.results[2];
  $("#nav-meta-f1").textContent = `${ours.f1}%`;

  $("#eval-kpis").innerHTML = `
    <div class="ek-card"><div class="ek-val is-accent">${ours.f1}%</div><div class="ek-lbl">Held-out F1 (+${ev.f1GainOverBaselineA} pp vs. naive)</div></div>
    <div class="ek-card"><div class="ek-val is-ok">${ours.fpr}%</div><div class="ek-lbl">False positive rate (-${ev.fprReductionVsBaselineB} pp vs. regex)</div></div>
    <div class="ek-card"><div class="ek-val">${ours.brier}</div><div class="ek-lbl">Brier calibration (lower is better)</div></div>
    <div class="ek-card"><div class="ek-val">${ours.avgMs} ms</div><div class="ek-lbl">Avg latency/pair (train ${ev.trainMs} ms)</div></div>
  `;

  $("#eval-bars").innerHTML = ev.results.map((r, i) => `
    <div class="eb-row">
      <div class="eb-top"><span>${esc(r.shortName)}</span><strong>F1 ${r.f1}% · FPR ${r.fpr}%</strong></div>
      <div class="eb-track"><div class="eb-fill ${i === 2 ? "is-ours" : ""}" data-pct="${r.f1}"></div></div>
    </div>`).join("");
  $("#eval-bars").querySelectorAll("[data-pct]").forEach((el) => { el.style.width = `${el.dataset.pct}%`; });

  $("#eval-table-body").innerHTML = ev.results.map((r, i) => `
    <tr class="${i === 2 ? "is-ours" : ""}">
      <td>${esc(r.shortName)}</td>
      <td>${r.precision}%</td>
      <td>${r.recall}%</td>
      <td>${r.f1}%</td>
      <td>${r.fpr}%</td>
      <td>${r.brier}</td>
    </tr>`).join("");

  $("#eval-cm").innerHTML = `
    <div class="cm-cell"><span class="cm-num">${ours.tp}</span><span class="cm-lbl">True Pos</span></div>
    <div class="cm-cell"><span class="cm-num">${ours.fp}</span><span class="cm-lbl">False Pos</span></div>
    <div class="cm-cell"><span class="cm-num">${ours.tn}</span><span class="cm-lbl">True Neg</span></div>
    <div class="cm-cell"><span class="cm-num">${ours.fn}</span><span class="cm-lbl">False Neg</span></div>
  `;

  const wItems = ev.model.featureNames.map((fn, idx) => ({
    label: fn.label,
    weight: ev.model.weights[idx]
  }));
  const maxW = Math.max(...wItems.map((w) => Math.abs(w.weight)), 1);
  $("#eval-weights").innerHTML = wItems.map((w) => {
    const pct = Math.max(8, Math.round((Math.abs(w.weight) / maxW) * 100));
    return `
      <div class="ew-row">
        <span>${esc(w.label)}</span>
        <div class="ew-track"><div class="ew-fill" data-pct="${pct}"></div></div>
        <span class="ew-num">${w.weight >= 0 ? "+" : ""}${w.weight.toFixed(2)}</span>
      </div>`;
  }).join("");
  $("#eval-weights").querySelectorAll("[data-pct]").forEach((el) => { el.style.width = `${el.dataset.pct}%`; });

  const errBox = $("#eval-error-box");
  if (ours.errors.length) {
    errBox.innerHTML = `<strong>Honest failure boundary on held-out test set (${ours.errors.length} error):</strong>` +
      ours.errors.map((e) => `<div>[${esc(e.id)}] ${esc(e.type)} (${esc(e.category)}, predicted prob=${e.prob}): ${esc(e.notes)}</div>`).join("");
  } else {
    errBox.innerHTML = `<strong>Zero errors on held-out test set.</strong>`;
  }
}

function renderExports() {
  if (!state.audit) return;
  $("#preview-checklist").textContent = buildDiligenceChecklistMarkdown(state.audit, state.title, state.appliedPatches);
  $("#preview-anki").textContent = buildFinancialAnkiCsv(state.audit, state.appliedPatches);
}

function downloadText(filename, content, mime) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

let pdfjsReady = null;
async function ensurePdfJs() {
  if (pdfjsReady) return pdfjsReady;
  pdfjsReady = (async () => {
    const mod = await import("https://cdnjs.cloudflare.com/ajax/libs/pdf.js/4.4.168/pdf.min.mjs");
    mod.GlobalWorkerOptions.workerSrc = "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/4.4.168/pdf.worker.min.mjs";
    return mod;
  })();
  return pdfjsReady;
}

async function parseLocalBrowserFile(file) {
  if (file.size > SECURITY_LIMITS.MAX_FILE_BYTES) {
    throw new Error(`${file.name} exceeds 20 MB local safety limit.`);
  }
  const extMatch = file.name.toLowerCase().match(/(\.[a-z0-9]+)$/);
  const ext = extMatch ? extMatch[1] : "";
  const buf = await file.arrayBuffer();
  const bytes = new Uint8Array(buf);
  const sig = validateFileMagicBytes(ext, bytes);
  if (!sig.ok) throw new Error(`${file.name}: ${sig.reason}`);

  const looksLikeDeck = /deck|slide|factsheet|marketing|pitch|budget|plan/i.test(file.name) || ext === ".pptx";
  const role = looksLikeDeck ? "slides" : "reference";

  if (ext === ".csv") {
    return parseFinancialCsv(file.name, new TextDecoder("utf-8").decode(bytes), role);
  }
  if (ext === ".txt" || ext === ".md") {
    return parsePlainDocument(file.name, new TextDecoder("utf-8").decode(bytes), role);
  }
  if (ext === ".pptx" || ext === ".docx") {
    if (typeof window.JSZip !== "function") throw new Error("Local ZIP parser unavailable.");
    const zip = await window.JSZip.loadAsync(buf);
    const pages = [];
    if (ext === ".pptx") {
      const slidePaths = Object.keys(zip.files)
        .filter((k) => /^ppt\/slides\/slide\d+\.xml$/i.test(k))
        .sort((a, b) => Number(a.match(/(\d+)\.xml$/)[1]) - Number(b.match(/(\d+)\.xml$/)[1]))
        .slice(0, SECURITY_LIMITS.MAX_PPTX_SLIDES);
      for (let i = 0; i < slidePaths.length; i++) {
        const xml = await zip.files[slidePaths[i]].async("string");
        const txt = parsePptxSlideXml(xml);
        if (txt) pages.push({ page: i + 1, unitLabel: "Slide", text: txt });
      }
    } else {
      const docFile = zip.files["word/document.xml"];
      if (docFile) {
        const xml = await docFile.async("string");
        const stripped = xml.replace(/<\/w:p>/g, "\n").replace(/<[^>]+>/g, " ").replace(/[ \t]+/g, " ").trim();
        const docParsed = parsePlainDocument(file.name, stripped, role);
        pages.push(...docParsed.pages);
      }
    }
    const chartPaths = Object.keys(zip.files)
      .filter((k) => /charts\/chart\d+\.xml$/i.test(k))
      .slice(0, SECURITY_LIMITS.MAX_CHART_FILES);
    for (let i = 0; i < chartPaths.length; i++) {
      const xml = await zip.files[chartPaths[i]].async("string");
      const ch = parseOoxmlChartXml(xml, `Chart ${i + 1}`);
      if (ch) pages.push({ page: pages.length + 1, unitLabel: "Chart", text: ch.text });
    }
    return { name: file.name, role, pages };
  }
  if (ext === ".pdf") {
    const pdfjs = await ensurePdfJs();
    const pdf = await pdfjs.getDocument({ data: bytes }).promise;
    const total = Math.min(pdf.numPages, SECURITY_LIMITS.MAX_PDF_PAGES);
    const pages = [];
    for (let p = 1; p <= total; p++) {
      const page = await pdf.getPage(p);
      const tc = await page.getTextContent();
      const txt = reconstructPdfPageItems(tc.items || []);
      if (txt) pages.push({ page: p, unitLabel: role === "slides" ? "Slide" : "Page", text: txt.slice(0, SECURITY_LIMITS.MAX_PAGE_CHARS) });
    }
    return { name: file.name, role, pages };
  }
  throw new Error(`Unsupported format: ${ext}`);
}

async function handleLocalFiles(fileList) {
  const files = Array.from(fileList || []).slice(0, SECURITY_LIMITS.MAX_FILES);
  if (files.length < 2) {
    showToast("Please select 2 to 5 files so Bisik Ledger can cross-check them.");
    return;
  }
  setSkeletonVisible(true);
  try {
    const parsed = [];
    for (const f of files) parsed.push(await parseLocalBrowserFile(f));
    const hasRef = parsed.some((d) => d.role === "reference");
    if (!hasRef && parsed.length >= 2) parsed[parsed.length - 1].role = "reference";
    const hasSlides = parsed.some((d) => d.role === "slides");
    if (!hasSlides && parsed.length >= 2) parsed[0].role = "slides";

    state.isCustomUpload = true;
    state.title = `Local audit (${parsed.length} files)`;
    state.originalDocs = structuredClone(parsed);
    state.workingDocs = structuredClone(parsed);
    state.appliedPatches = [];
    state.listFilter = "mismatches";
    state.audit = runLocalAudit(state.workingDocs);
    state.selectedId = state.audit.contradictions[0]?.id || null;
    syncFeeSimFromAudit(null);
    switchView("findings");
    renderAll();
    showToast(`Audited ${parsed.length} local files (0 bytes uploaded)`);
  } catch (err) {
    showToast(err?.message || "Could not parse selected files.");
  } finally {
    setSkeletonVisible(false);
  }
}

/* Optional 4-Step Spotlight Tour (Explicitly user-triggered via Quick tour) */
const TOUR_STEPS = [
  {
    target: "#rail-scenarios",
    mobileTarget: ".mobile-sample-bar",
    title: "1. Pick a sample or upload files",
    desc: "Switch between Company 10-K, ETF Fees, or Personal Bank CSV, or upload 2 to 5 of your own local files."
  },
  {
    target: "#finding-detail",
    mobileTarget: "#finding-detail",
    title: "2. Compare both documents side by side",
    desc: "See the promotional claim next to the audited filing quote. Expand the L2 risk row anytime to inspect feature weights."
  },
  {
    target: '.rail-nav-item[data-view="fees"]',
    mobileTarget: '.mbn-item[data-view="fees"]',
    title: "3. Check long-term fee drag",
    desc: "Open the Fee calculator to test how hidden expense ratios compound over 3 to 30 years."
  },
  {
    target: '.rail-nav-item[data-view="accuracy"]',
    mobileTarget: '.mbn-item[data-view="accuracy"]',
    title: "4. Reproduce AI accuracy & export",
    desc: "Inspect our 97.6% F1 / 0% FPR benchmark against two baselines, then download your verified checklist or Anki deck."
  }
];

function startTour() {
  state.tourActive = true;
  state.tourIndex = 0;
  $("#tour-backdrop").classList.remove("hidden");
  $("#tour-spotlight").classList.remove("hidden");
  $("#tour-card").classList.remove("hidden");
  renderTourStep();
}

function closeTour() {
  state.tourActive = false;
  $("#tour-backdrop").classList.add("hidden");
  $("#tour-spotlight").classList.add("hidden");
  $("#tour-card").classList.add("hidden");
}

function renderTourStep() {
  const step = TOUR_STEPS[state.tourIndex];
  const isMobile = window.innerWidth <= 960;
  const el = $(isMobile ? step.mobileTarget : step.target) || $("#app-window");
  el.scrollIntoView({ behavior: "smooth", block: "center" });

  setTimeout(() => {
    if (!state.tourActive) return;
    const r = el.getBoundingClientRect();
    const spot = $("#tour-spotlight");
    spot.style.left = `${Math.max(6, r.left - 4)}px`;
    spot.style.top = `${Math.max(6, r.top - 4)}px`;
    spot.style.width = `${Math.min(window.innerWidth - 12, r.width + 8)}px`;
    spot.style.height = `${Math.min(window.innerHeight - 12, r.height + 8)}px`;

    const card = $("#tour-card");
    if (!isMobile) {
      const top = r.bottom + 14 + 210 < window.innerHeight ? r.bottom + 14 : Math.max(72, r.top - 220);
      const left = Math.min(window.innerWidth - 380, Math.max(16, r.left));
      card.style.top = `${top}px`;
      card.style.left = `${left}px`;
    }
  }, 180);

  $("#tour-step-pill").textContent = `Step ${state.tourIndex + 1} of ${TOUR_STEPS.length}`;
  $("#tour-title").textContent = step.title;
  $("#tour-desc").textContent = step.desc;
  $("#tour-progress-fill").style.width = `${((state.tourIndex + 1) / TOUR_STEPS.length) * 100}%`;
  $("#tour-prev").disabled = state.tourIndex === 0;
  $("#tour-next").textContent = state.tourIndex === TOUR_STEPS.length - 1 ? "Done" : "Next";
}

function wireEvents() {
  $$("[data-scenario]").forEach((btn) => {
    btn.addEventListener("click", () => {
      switchView("findings");
      loadScenario(btn.dataset.scenario, true);
    });
  });

  $$("[data-view]").forEach((btn) => {
    btn.addEventListener("click", () => switchView(btn.dataset.view));
  });

  const triggerUpload = () => $("#file-input").click();
  $("#btn-top-upload")?.addEventListener("click", triggerUpload);
  $("#btn-hero-upload")?.addEventListener("click", triggerUpload);
  $("#btn-rail-upload")?.addEventListener("click", triggerUpload);
  $("#btn-mobile-upload")?.addEventListener("click", triggerUpload);
  $("#file-input")?.addEventListener("change", (e) => {
    if (e.target.files?.length) handleLocalFiles(e.target.files);
    e.target.value = "";
  });

  const dz = $("#dropzone");
  dz?.addEventListener("dragover", (e) => { e.preventDefault(); dz.classList.add("is-dragover"); });
  dz?.addEventListener("dragleave", () => dz.classList.remove("is-dragover"));
  dz?.addEventListener("drop", (e) => {
    e.preventDefault();
    dz.classList.remove("is-dragover");
    if (e.dataTransfer?.files?.length) handleLocalFiles(e.dataTransfer.files);
  });

  $("#btn-clear-uploads")?.addEventListener("click", () => loadScenario("corporate", true));
  $("#btn-dismiss-helper")?.addEventListener("click", () => $("#helper-strip")?.classList.add("hidden"));

  $("#filter-mismatches")?.addEventListener("click", () => { state.listFilter = "mismatches"; renderFindings(); });
  $("#filter-redflags")?.addEventListener("click", () => { state.listFilter = "redflags"; renderFindings(); });

  $("#sl-principal")?.addEventListener("input", (e) => { state.feeSim.principal = Number(e.target.value); renderFeeCalculator(); renderChrome(); });
  $("#sl-years")?.addEventListener("input", (e) => { state.feeSim.years = Number(e.target.value); renderFeeCalculator(); renderChrome(); });
  $("#sl-growth")?.addEventListener("input", (e) => { state.feeSim.hypotheticalGrowthPct = Number(e.target.value); renderFeeCalculator(); renderChrome(); });

  $("#btn-rerun-eval")?.addEventListener("click", () => {
    setSkeletonVisible(true);
    setTimeout(() => {
      state.evaluation = runReproducibleEvaluation();
      renderAccuracyLab();
      setSkeletonVisible(false);
      showToast(`Re-trained L2 model in ${state.evaluation.trainMs} ms (${state.evaluation.results[2].f1}% F1)`);
    }, 200);
  });

  $("#btn-dl-checklist")?.addEventListener("click", () => {
    downloadText("bisik-ledger-diligence-checklist.md", buildDiligenceChecklistMarkdown(state.audit, state.title, state.appliedPatches), "text/markdown");
    showToast("Downloaded due diligence checklist (.md)");
  });
  $("#btn-dl-anki")?.addEventListener("click", () => {
    downloadText("bisik-ledger-financial-flashcards.csv", buildFinancialAnkiCsv(state.audit, state.appliedPatches), "text/csv;charset=utf-8");
    showToast("Downloaded Anki flashcards (.csv)");
  });
  $("#btn-dl-reconciled")?.addEventListener("click", () => {
    downloadText("bisik-ledger-verified-summary.md", buildReconciledLedgerMarkdown(state.workingDocs, state.appliedPatches, state.title), "text/markdown");
    showToast("Downloaded verified ledger (.md)");
  });
  $("#btn-dl-json")?.addEventListener("click", () => {
    downloadText("bisik-ledger-audit-ml-report.json", buildLedgerJsonReport(state.audit, state.appliedPatches, state.title, state.evaluation || runReproducibleEvaluation()), "application/json");
    showToast("Downloaded full Audit + ML report (.json)");
  });

  $("#btn-copy-checklist")?.addEventListener("click", async () => {
    await navigator.clipboard.writeText($("#preview-checklist").textContent);
    showToast("Copied Markdown checklist");
  });
  $("#btn-copy-anki")?.addEventListener("click", async () => {
    await navigator.clipboard.writeText($("#preview-anki").textContent);
    showToast("Copied Anki CSV");
  });

  $("#btn-rail-guide")?.addEventListener("click", startTour);
  $("#tour-close")?.addEventListener("click", closeTour);
  $("#tour-skip")?.addEventListener("click", closeTour);
  $("#tour-backdrop")?.addEventListener("click", closeTour);
  $("#tour-prev")?.addEventListener("click", () => { if (state.tourIndex > 0) { state.tourIndex--; renderTourStep(); } });
  $("#tour-next")?.addEventListener("click", () => {
    if (state.tourIndex < TOUR_STEPS.length - 1) { state.tourIndex++; renderTourStep(); }
    else closeTour();
  });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && state.tourActive) closeTour(); });
}

function init() {
  state.model = getTrainedRiskModel();
  state.evaluation = runReproducibleEvaluation();
  state.vault3d = createFinancialVault3D($("#vault-3d-canvas"));
  wireEvents();
  loadScenario("corporate", false);

  if (new URLSearchParams(location.search).get("tour") === "1") {
    setTimeout(startTour, 400);
  }
  if ("serviceWorker" in navigator && location.protocol === "https:") {
    navigator.serviceWorker.register("./sw.js").catch(() => {});
  }
}

init();
