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

const TOUR_STORAGE_KEY = "bisik_ledger_tour_v3_seen";

const SCENARIOS = {
  corporate: loadCorporate10kScenario,
  etf: loadEtfProspectusScenario,
  cashflow: loadPersonalCashflowScenario
};

const SCENARIO_TITLES = {
  corporate: "Company Deck vs. Audited Form 10-K",
  etf: "ETF Flyer vs. Statutory Prospectus",
  cashflow: "Monthly Budget vs. Q4 Bank CSV"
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
  selectedId: null,
  showRedFlags: false,
  activeExportTab: "checklist",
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
    "Risk & Compliance Disclosure Flip": "Risk disclosure"
  };
  return map[metric] || metric;
}

function buildHumanHeadline(item, isVerified) {
  const rawA = item.claimA?.rawValue || "";
  const rawB = item.claimB?.rawValue || "";
  if (isVerified) return `${shortMetricName(item.metric)} verified at ${rawB}.`;
  if (item.kind === "polarity") return "Marketing copy downplays a risk disclosed in the official filing.";

  const dVal = item.claimA?.value;
  const rVal = item.claimB?.value;
  if (Number.isFinite(dVal) && Number.isFinite(rVal) && dVal !== 0) {
    if (item.domainId === "expense_ratio" && rVal > dVal) {
      return `Annual fund fee is ${(rVal / Math.max(0.01, dVal)).toFixed(1)}x higher in the statutory prospectus.`;
    }
    if (item.domainId === "monthly_spending" && rVal > dVal) {
      return `Actual bank spending is $${Math.round(rVal - dVal).toLocaleString("en-US")}/mo higher than planned.`;
    }
    if (item.domainId === "interest_apr" && rVal > dVal) {
      return `Actual card APR is ${item.deltaFormatted} higher than assumed.`;
    }
    if (item.domainId === "leverage" && rVal > dVal) {
      return `True debt leverage stands at ${rawB} rather than ${rawA}.`;
    }
    if (rVal < dVal) return `${shortMetricName(item.metric)} is ${item.deltaFormatted} lower in the official filing.`;
    return `${shortMetricName(item.metric)} is ${item.deltaFormatted} higher in the official filing.`;
  }
  return `${shortMetricName(item.metric)} differs across the two documents.`;
}

function buildPlainGuidance(item, isVerified) {
  const locA = item.claimA?.location || "draft";
  const locB = item.claimB?.location || "official filing";
  const rawA = item.claimA?.rawValue || "";
  const rawB = item.claimB?.rawValue || "";
  if (isVerified) {
    return `Recorded ${rawB} from ${locB} in place of ${rawA} (${locA}). Always confirm directly with the primary filing before deciding.`;
  }
  if (item.kind === "polarity") {
    return `Inspect ${locB} carefully before relying on the reassuring wording in ${locA}.`;
  }
  return `Confirm whether ${rawB} in ${locB} is the audited number before relying on ${rawA} from ${locA}.`;
}

function underlineToken(text, token, cls) {
  const s = String(text || "");
  if (!token) return esc(s);
  const idx = s.indexOf(token);
  if (idx < 0) return esc(s);
  return `${esc(s.slice(0, idx))}<span class="${cls}">${esc(token)}</span>${esc(s.slice(idx + token.length))}`;
}

function setSkeleton(show) {
  $("#xray-skeleton")?.classList.toggle("hidden", !show);
  $("#xray-stage")?.classList.toggle("hidden", show);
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
    state.showRedFlags = false;
    state.audit = runLocalAudit(state.workingDocs);
    state.selectedId = state.audit.contradictions[0]?.id || null;
    syncFeeSimFromAudit(sc.feeDragDefaults);
    renderAll();
  };

  if (withSkeleton) {
    setSkeleton(true);
    setTimeout(() => {
      apply();
      setSkeleton(false);
    }, 210);
  } else {
    apply();
  }
}

function runAuditAndRender() {
  state.audit = runLocalAudit(state.workingDocs);
  const all = getUnifiedFindings();
  if (!all.some((x) => x.id === state.selectedId)) {
    state.selectedId = all[0]?.id || null;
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

function renderAll() {
  renderVerifyStrip();
  renderXrayStage();
  renderRedFlagsDrawer();
  renderFeeCalculator();
  renderProofBroadsheet();
  renderExportSheet();
  state.vault3d?.setAuditState(
    state.audit?.summary?.integrityScore ?? 100,
    state.audit?.contradictions || [],
    state.appliedPatches
  );
}

function renderVerifyStrip() {
  const open = state.audit?.contradictions || [];
  const flags = state.audit?.redFlags || [];
  const done = state.appliedPatches.length;
  const total = open.length + done;
  const score = state.audit?.summary?.integrityScore ?? 100;
  const elapsed = state.audit?.summary?.elapsedMs ?? 0.3;

  $$(".chooser-item[data-scenario]").forEach((b) => {
    b.classList.toggle("is-active", !state.isCustomUpload && b.dataset.scenario === state.scenarioKey);
  });

  $("#btn-clear-uploads").classList.toggle("hidden", !state.isCustomUpload);
  $("#live-audit-meta").textContent = `Local browser parse · ${elapsed} ms · 0 bytes uploaded`;

  const prismStatus = $("#prism-status");
  prismStatus.textContent = open.length === 0 ? "All figures aligned" : `${open.length} difference${open.length === 1 ? "" : "s"} flagged`;
  prismStatus.classList.toggle("is-ok", open.length === 0);

  const big = $("#vs-open-num");
  big.textContent = String(open.length);
  big.classList.toggle("is-ok", open.length === 0);

  $("#vs-title").textContent = open.length === 0
    ? "All numeric differences verified"
    : `${open.length} difference${open.length === 1 ? "" : "s"} flagged in ${state.title}`;
  $("#vs-files").textContent = state.workingDocs.map((d) => `${d.name} (${d.pages.length})`).join("  vs.  ");

  $("#vsp-label").textContent = total > 0 ? `${done} of ${total} verified` : "Clean comparison";
  $("#vsp-score").textContent = `Integrity ${score} / 100`;
  const fill = $("#vsp-fill");
  fill.style.width = `${Math.max(8, score)}%`;
  fill.classList.toggle("is-ok", open.length === 0);

  $("#rf-count").textContent = String(flags.length);
  const numericOpenCount = open.filter((c) => c.kind === "numeric").length;
  const btnAll = $("#btn-verify-all");
  btnAll.classList.toggle("hidden", numericOpenCount === 0);
  btnAll.textContent = `Accept all ${numericOpenCount} audited figure${numericOpenCount === 1 ? "" : "s"}`;
  $("#btn-reset-all").classList.toggle("hidden", done === 0);
}

function updateFilmstripIndicator() {
  const active = $("#finding-filmstrip .fs-tab.is-active");
  const ind = $("#filmstrip-indicator");
  if (!active || !ind) return;
  ind.style.width = `${active.offsetWidth}px`;
  ind.style.transform = `translateX(${active.offsetLeft}px)`;
}

function renderXrayStage() {
  const items = getUnifiedFindings();
  const strip = $("#finding-filmstrip");
  const canvas = $("#xray-canvas");

  if (!items.length) {
    strip.innerHTML = "";
    $("#filmstrip-indicator").style.width = "0px";
    canvas.innerHTML = `
      <div class="xc-kicker"><strong class="is-ok">Verified clean</strong><span>0 conflicting figures detected</span></div>
      <h3 class="xc-headline">No numerical discrepancies were found across these files.</h3>
      <p class="xc-quote">All comparable metrics aligned within rounding tolerance. Always double-check image-only scans and legal footnotes manually.</p>`;
    return;
  }

  strip.innerHTML = items.map((item, i) => {
    const active = item.id === state.selectedId;
    const num = String(i + 1).padStart(2, "0");
    const diffShort = item.isVerified
      ? "Verified"
      : item.kind === "polarity"
        ? "Risk flip"
        : `${item.claimA.rawValue} -> ${item.claimB.rawValue}`;
    return `
      <button type="button" class="fs-tab ${active ? "is-active" : ""} ${item.isVerified ? "is-verified" : ""}" data-id="${esc(item.id)}" role="tab" aria-selected="${active}">
        <span class="fs-idx">${num}</span>
        <span>${esc(shortMetricName(item.metric))}</span>
        <span class="fs-diff">${esc(diffShort)}</span>
      </button>`;
  }).join("");

  strip.querySelectorAll("[data-id]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.selectedId = btn.dataset.id;
      renderXrayStage();
    });
  });

  requestAnimationFrame(updateFilmstripIndicator);

  const selected = items.find((i) => i.id === state.selectedId) || items[0];
  const idx = items.findIndex((i) => i.id === selected.id);
  const riskPct = selected.mlRisk?.probabilityPct ?? 85;
  const isNumeric = selected.kind !== "polarity";
  const hasFeeGap = selected.domainId === "expense_ratio";

  const factorsHtml = (selected.mlRisk?.contributions || [])
    .map((c) => `<div class="ml-factor-row"><span>${esc(c.label)}</span><strong>${c.contribution >= 0 ? "+" : ""}${c.contribution.toFixed(2)}</strong></div>`)
    .join("");

  canvas.innerHTML = `
    <div class="xc-kicker">
      <strong class="${selected.isVerified ? "is-ok" : ""}">${selected.isVerified ? "Verified against official filing" : `L2 risk score ${riskPct}%`}</strong>
      <span>${esc(shortMetricName(selected.metric))} · ${esc(selected.deltaFormatted)}</span>
    </div>

    <h3 class="xc-headline">${esc(buildHumanHeadline(selected, selected.isVerified))}</h3>

    <div class="xc-split">
      <div class="xc-side is-left">
        <div>
          <div class="xc-role">What the draft or marketing sheet claims</div>
          <div class="xc-source">${esc(selected.claimA.location)}</div>
        </div>
        <div class="xc-num-row">
          ${selected.isVerified
            ? `<span class="xc-num is-struck">${esc(selected.claimA.rawValue)}</span><span class="xc-num is-ok">${esc(selected.claimB.rawValue)}</span>`
            : `<span class="xc-num">${esc(selected.claimA.rawValue)}</span>`}
        </div>
        <p class="xc-quote">${underlineToken(selected.claimA.sentence, selected.claimA.rawValue, selected.isVerified ? "ul-official" : "ul-claim")}</p>
      </div>

      <div class="xc-axis" aria-hidden="true">
        <span class="xc-arrow">&rarr;</span>
      </div>

      <div class="xc-side is-right">
        <div>
          <div class="xc-role">What the official filing records</div>
          <div class="xc-source">${esc(selected.claimB.location)}</div>
        </div>
        <div class="xc-num-row">
          <span class="xc-num is-ok">${esc(selected.claimB.rawValue)}</span>
        </div>
        <p class="xc-quote">${underlineToken(selected.claimB.sentence, selected.claimB.rawValue, "ul-official")}</p>
      </div>
    </div>

    <div class="xc-guidance">
      <strong>Next step:</strong> ${esc(buildPlainGuidance(selected, selected.isVerified))}
    </div>

    ${factorsHtml ? `
    <details class="ml-accordion">
      <summary>
        <span>Inspect how our transparent L2 model scored this ${riskPct}% risk</span>
        <span class="ml-sum-meta">Zero-LLM linear weights &#9662;</span>
      </summary>
      <div class="ml-factors">${factorsHtml}</div>
    </details>` : ""}

    <div class="xc-foot">
      <div class="xc-actions">
        ${isNumeric && !selected.isVerified
          ? `<button id="btn-accept-one" type="button" class="btn-espresso-sm">Accept official ${esc(selected.claimB.rawValue)}</button>`
          : selected.isVerified
            ? `<button id="btn-undo-one" type="button" class="btn-hairline-sm">Undo verification</button>`
            : `<a href="#act-proof" class="btn-hairline-sm">Inspect AI benchmark</a>`}
        ${hasFeeGap ? `<a href="#act-fees" class="link-action">Calculate 15-year fee drag &darr;</a>` : ""}
      </div>
      <div class="xc-pager">
        <button id="btn-prev-item" type="button" class="btn-hairline-sm" ${idx <= 0 ? "disabled" : ""}>Prev</button>
        <span>${idx + 1} / ${items.length}</span>
        <button id="btn-next-item" type="button" class="btn-hairline-sm" ${idx >= items.length - 1 ? "disabled" : ""}>Next</button>
      </div>
    </div>`;

  $("#btn-accept-one")?.addEventListener("click", () => acceptSingleFinding(selected));
  $("#btn-undo-one")?.addEventListener("click", () => undoSinglePatch(selected.id));
  $("#btn-prev-item")?.addEventListener("click", () => {
    if (idx > 0) { state.selectedId = items[idx - 1].id; renderXrayStage(); }
  });
  $("#btn-next-item")?.addEventListener("click", () => {
    if (idx < items.length - 1) { state.selectedId = items[idx + 1].id; renderXrayStage(); }
  });
}

function renderRedFlagsDrawer() {
  const drawer = $("#redflags-drawer");
  const flags = state.audit?.redFlags || [];
  drawer.classList.toggle("hidden", !state.showRedFlags);
  if (!state.showRedFlags) return;
  if (!flags.length) {
    drawer.innerHTML = `<p class="mono-meta">No regulatory wording red flags detected in these files.</p>`;
    return;
  }
  drawer.innerHTML = flags.map((f) => `
    <div class="rf-item">
      <div><strong>${esc(f.type)}</strong><small>${esc(f.location)}</small></div>
      <div><p>${esc(f.sentence)}</p><p class="mono-meta">${esc(f.guidance)}</p></div>
    </div>`).join("");
}

function acceptSingleFinding(item) {
  const res = applyFinancialReconciliation(state.workingDocs, item);
  if (!res.patch) { showToast("Could not locate exact token to reconcile."); return; }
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
  showToast(`Verified ${shortMetricName(item.metric)} at ${item.claimB.rawValue}`);
  runAuditAndRender();
}

function undoSinglePatch(conflictId) {
  const keep = state.appliedPatches.filter((p) => p.conflictId !== conflictId);
  state.workingDocs = structuredClone(state.originalDocs);
  state.appliedPatches = [];
  for (const p of keep) {
    const r = applyFinancialReconciliation(state.workingDocs, {
      id: p.conflictId,
      kind: "numeric",
      metric: p.metric,
      claimA: { docName: p.docName, page: p.pageA, location: p.location, rawValue: p.beforeValue },
      claimB: { docName: p.sourceDocName, page: p.pageB, location: p.sourceLocation, rawValue: p.afterValue }
    });
    if (r.patch) { state.workingDocs = r.documents; state.appliedPatches.push(p); }
  }
  showToast("Verification undone");
  runAuditAndRender();
}

function acceptAllRemaining() {
  const openNumeric = (state.audit?.contradictions || []).filter((c) => c.kind === "numeric");
  let n = 0;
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
      n++;
    }
  }
  if (n > 0) showToast(`Verified ${n} official figures`);
  runAuditAndRender();
}

function renderFeeCalculator() {
  const sim = computeFeeSim();
  $("#lbl-principal").textContent = `$${state.feeSim.principal.toLocaleString("en-US")}`;
  $("#lbl-years").textContent = `${state.feeSim.years} years`;
  $("#lbl-growth").textContent = `${state.feeSim.hypotheticalGrowthPct.toFixed(1)}% / yr`;
  $("#fee-drag-big").textContent = `-$${Math.round(sim.totalFeeDragDollar).toLocaleString("en-US")}`;
  $("#fee-drag-sub").textContent = `silent drag over ${state.feeSim.years} years on $${state.feeSim.principal.toLocaleString("en-US")} (${sim.feeSpreadBps} bps gap)`;
  $("#fc-leg-a").textContent = `Headline ${state.feeSim.marketingFeePct.toFixed(2)}% fee`;
  $("#fc-leg-b").textContent = `Official ${state.feeSim.auditedFeePct.toFixed(2)}% fee`;
  $("#fee-end-headline").textContent = `$${Math.round(sim.finalMarketingValue).toLocaleString("en-US")}`;
  $("#fee-end-audited").textContent = `$${Math.round(sim.finalAuditedValue).toLocaleString("en-US")}`;
  $("#fee-end-diff").textContent = `-$${Math.round(sim.totalFeeDragDollar).toLocaleString("en-US")}`;
  $("#fee-math-note").textContent = `Illustrates pure compounding math between a ${state.feeSim.marketingFeePct.toFixed(2)}% headline fee and ${state.feeSim.auditedFeePct.toFixed(2)}% total annual expense ratio at a constant ${state.feeSim.hypotheticalGrowthPct.toFixed(1)}% gross rate. Not a return forecast or investment advice.`;

  const svg = $("#fee-drag-svg");
  const W = 640, H = 300, padL = 56, padR = 20, padT = 22, padB = 34;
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
      <line x1="${padL}" y1="${y.toFixed(1)}" x2="${W - padR}" y2="${y.toFixed(1)}" stroke="rgba(246,243,236,0.10)" stroke-width="1"/>
      <text x="${padL - 10}" y="${(y + 4).toFixed(1)}" text-anchor="end" fill="#9A8F87" font-family="JetBrains Mono, monospace" font-size="11">$${Math.round(val / 1000)}k</text>`;
  }).join("");

  const xLabels = [0, Math.round(state.feeSim.years / 2), state.feeSim.years].map((yr) => `
    <text x="${xOf(yr).toFixed(1)}" y="${H - 10}" text-anchor="middle" fill="#9A8F87" font-family="JetBrains Mono, monospace" font-size="11">Yr ${yr}</text>`
  ).join("");

  const last = sim.series[sim.series.length - 1];
  svg.innerHTML = `
    ${yTicks}
    ${xLabels}
    <path d="${area}" fill="rgba(224, 90, 43, 0.22)"/>
    <polyline points="${ptsM.join(" ")}" fill="none" stroke="#B8F5D4" stroke-width="2" stroke-dasharray="5 4"/>
    <polyline points="${ptsA.join(" ")}" fill="none" stroke="#E05A2B" stroke-width="2.6"/>
    <circle cx="${xOf(last.year).toFixed(1)}" cy="${yOf(last.marketingValue).toFixed(1)}" r="4" fill="#B8F5D4"/>
    <circle cx="${xOf(last.year).toFixed(1)}" cy="${yOf(last.auditedValue).toFixed(1)}" r="4.5" fill="#E05A2B" stroke="#1A1411" stroke-width="1.5"/>
  `;
}

function renderProofBroadsheet() {
  if (!state.evaluation) state.evaluation = runReproducibleEvaluation();
  const ev = state.evaluation;
  const ours = ev.results[2];

  $("#eval-kpis").innerHTML = `
    <div class="kb-cell"><div class="kb-num is-accent">${ours.f1}%</div><div class="kb-lbl">Held-out F1 (+${ev.f1GainOverBaselineA} pp vs. naive)</div></div>
    <div class="kb-cell"><div class="kb-num is-ok">${ours.fpr}%</div><div class="kb-lbl">False positive rate (-${ev.fprReductionVsBaselineB} pp vs. regex)</div></div>
    <div class="kb-cell"><div class="kb-num">${ours.brier}</div><div class="kb-lbl">Brier calibration (lower is better)</div></div>
    <div class="kb-cell"><div class="kb-num">${ours.avgMs} ms</div><div class="kb-lbl">Avg latency/pair (train ${ev.trainMs} ms)</div></div>
  `;

  $("#eval-bars").innerHTML = ev.results.map((r, i) => `
    <div class="eb-row">
      <div class="eb-top"><span>${esc(r.shortName)}</span><strong>F1 ${r.f1}% · FPR ${r.fpr}%</strong></div>
      <div class="eb-track"><div class="eb-fill ${i === 2 ? "is-ours" : ""}" data-pct="${r.f1}"></div></div>
    </div>`).join("");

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
    <div class="cm-item"><span class="cm-val">${ours.tp}</span><span class="cm-lbl">True Pos</span></div>
    <div class="cm-item"><span class="cm-val">${ours.fp}</span><span class="cm-lbl">False Pos</span></div>
    <div class="cm-item"><span class="cm-val">${ours.tn}</span><span class="cm-lbl">True Neg</span></div>
    <div class="cm-item"><span class="cm-val">${ours.fn}</span><span class="cm-lbl">False Neg</span></div>
  `;

  const wItems = ev.model.featureNames.map((fn, idx) => ({ label: fn.label, weight: ev.model.weights[idx] }));
  const maxW = Math.max(...wItems.map((w) => Math.abs(w.weight)), 1);
  $("#eval-weights").innerHTML = wItems.map((w) => {
    const pct = Math.max(8, Math.round((Math.abs(w.weight) / maxW) * 100));
    return `
      <div class="ew-row">
        <span>${esc(w.label)}</span>
        <div class="ew-track"><div class="ew-fill" data-pct="${pct}"></div></div>
        <span class="ew-val">${w.weight >= 0 ? "+" : ""}${w.weight.toFixed(2)}</span>
      </div>`;
  }).join("");

  // Trigger bar widths cleanly via JS DOM properties (100% CSP style-src 'self' compliant!)
  requestAnimationFrame(() => {
    $$("#act-proof [data-pct]").forEach((el) => { el.style.width = `${el.dataset.pct}%`; });
  });

  const errEl = $("#eval-error-line");
  if (ours.errors.length) {
    const e = ours.errors[0];
    errEl.innerHTML = `<strong>Observed error [${esc(e.id)}]</strong><span>${esc(e.type)} (${esc(e.category)}, predicted prob=${e.prob}): ${esc(e.notes)}</span>`;
  } else {
    errEl.innerHTML = `<strong>Error analysis</strong><span>Zero errors recorded on held-out split.</span>`;
  }
}

function getExportText(tabKey) {
  if (!state.audit) return "";
  if (tabKey === "anki") return buildFinancialAnkiCsv(state.audit, state.appliedPatches);
  if (tabKey === "reconciled") return buildReconciledLedgerMarkdown(state.workingDocs, state.appliedPatches, state.title);
  return buildDiligenceChecklistMarkdown(state.audit, state.title, state.appliedPatches);
}

function renderExportSheet() {
  $$(".es-tab").forEach((t) => t.classList.toggle("is-active", t.dataset.exportTab === state.activeExportTab));
  $("#export-preview").textContent = getExportText(state.activeExportTab);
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

  if (ext === ".csv") return parseFinancialCsv(file.name, new TextDecoder("utf-8").decode(bytes), role);
  if (ext === ".txt" || ext === ".md") return parsePlainDocument(file.name, new TextDecoder("utf-8").decode(bytes), role);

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
        const txt = parsePptxSlideXml(await zip.files[slidePaths[i]].async("string"));
        if (txt) pages.push({ page: i + 1, unitLabel: "Slide", text: txt });
      }
    } else if (zip.files["word/document.xml"]) {
      const xml = await zip.files["word/document.xml"].async("string");
      const stripped = xml.replace(/<\/w:p>/g, "\n").replace(/<[^>]+>/g, " ").replace(/[ \t]+/g, " ").trim();
      pages.push(...parsePlainDocument(file.name, stripped, role).pages);
    }
    const chartPaths = Object.keys(zip.files).filter((k) => /charts\/chart\d+\.xml$/i.test(k)).slice(0, SECURITY_LIMITS.MAX_CHART_FILES);
    for (let i = 0; i < chartPaths.length; i++) {
      const ch = parseOoxmlChartXml(await zip.files[chartPaths[i]].async("string"), `Chart ${i + 1}`);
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
    showToast("Select 2 to 5 files so Bisik Ledger can compare them.");
    return;
  }
  setSkeleton(true);
  try {
    const parsed = [];
    for (const f of files) parsed.push(await parseLocalBrowserFile(f));
    if (!parsed.some((d) => d.role === "reference")) parsed[parsed.length - 1].role = "reference";
    if (!parsed.some((d) => d.role === "slides")) parsed[0].role = "slides";

    state.isCustomUpload = true;
    state.title = `Your ${parsed.length} Local Files`;
    state.originalDocs = structuredClone(parsed);
    state.workingDocs = structuredClone(parsed);
    state.appliedPatches = [];
    state.showRedFlags = false;
    state.audit = runLocalAudit(state.workingDocs);
    state.selectedId = state.audit.contradictions[0]?.id || null;
    syncFeeSimFromAudit(null);
    renderAll();
    $("#act-check")?.scrollIntoView({ behavior: "smooth" });
    showToast(`Audited ${parsed.length} local files (0 bytes uploaded)`);
  } catch (err) {
    showToast(err?.message || "Could not parse selected files.");
  } finally {
    setSkeleton(false);
  }
}

/* AUTO-START 4-STEP INTERACTIVE WALKTHROUGH */
const TOUR_STEPS = [
  {
    target: "#chooser-strip",
    title: "Choose a pair or drop your files",
    desc: "Start with one of three realistic samples (Company 10-K, ETF Prospectus, or Personal Bank CSV) or drop 2 to 5 local files. Nothing ever leaves your browser."
  },
  {
    target: "#xray-stage",
    title: "Compare both numbers side by side",
    desc: "Switch through each numbered difference along the top bar. The marketing claim sits on the left and the official filing quote sits directly across on the right."
  },
  {
    target: "#act-fees",
    title: "See how hidden fees compound",
    desc: "Drag the amount, years, and rate sliders to see the exact multi-year cost of an expense ratio difference in plain math."
  },
  {
    target: "#act-proof",
    title: "Check 97.6% AI accuracy & export",
    desc: "Re-run our zero-LLM L2 model benchmark against two baselines anytime, inspect failure boundaries, and export your verified report."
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
  try { localStorage.setItem(TOUR_STORAGE_KEY, "1"); } catch {}
}

function renderTourStep() {
  const step = TOUR_STEPS[state.tourIndex];
  const el = $(step.target) || $("#act-check");
  el.scrollIntoView({ behavior: "smooth", block: "center" });

  setTimeout(() => {
    if (!state.tourActive) return;
    const r = el.getBoundingClientRect();
    const spot = $("#tour-spotlight");
    spot.style.left = `${Math.max(8, r.left - 6)}px`;
    spot.style.top = `${Math.max(64, r.top - 6)}px`;
    spot.style.width = `${Math.min(window.innerWidth - 16, r.width + 12)}px`;
    spot.style.height = `${Math.min(window.innerHeight - 96, Math.min(r.height + 12, 340))}px`;

    if (window.innerWidth > 880) {
      const card = $("#tour-card");
      const spotBottom = Math.max(64, r.top - 6) + Math.min(window.innerHeight - 96, Math.min(r.height + 12, 340));
      const top = spotBottom + 230 < window.innerHeight ? spotBottom + 14 : Math.max(72, window.innerHeight - 255);
      const left = Math.min(window.innerWidth - 400, Math.max(24, r.left));
      card.style.top = `${top}px`;
      card.style.left = `${left}px`;
    }
  }, 220);

  $("#tour-step-pill").textContent = `Step ${state.tourIndex + 1} of ${TOUR_STEPS.length}`;
  $("#tour-title").textContent = step.title;
  $("#tour-desc").textContent = step.desc;
  $("#tour-fill").style.width = `${((state.tourIndex + 1) / TOUR_STEPS.length) * 100}%`;
  $("#tour-prev").disabled = state.tourIndex === 0;
  $("#tour-next").textContent = state.tourIndex === TOUR_STEPS.length - 1 ? "Start checking" : "Next";
}

function setupScrollChoreography() {
  const progressEl = $("#scroll-progress");
  const dockItems = $$(".md-item");
  const sections = ["act-check", "act-fees", "act-proof", "act-export"].map((id) => document.getElementById(id)).filter(Boolean);

  const onScroll = () => {
    const max = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
    if (progressEl) progressEl.style.width = `${Math.min(100, (window.scrollY / max) * 100)}%`;

    let activeId = "act-check";
    for (const s of sections) {
      if (s.getBoundingClientRect().top <= window.innerHeight * 0.42) activeId = s.id;
    }
    dockItems.forEach((a) => a.classList.toggle("is-active", a.dataset.dock === activeId));
  };
  window.addEventListener("scroll", onScroll, { passive: true });
  onScroll();

  if ("IntersectionObserver" in window) {
    const io = new IntersectionObserver((entries) => {
      for (const e of entries) {
        if (e.isIntersecting) {
          e.target.classList.add("is-in");
          io.unobserve(e.target);
        }
      }
    }, { threshold: 0.08 });
    $$("[data-reveal]").forEach((el) => io.observe(el));
  } else {
    $$("[data-reveal]").forEach((el) => el.classList.add("is-in"));
  }
}

function wireEvents() {
  $$(".chooser-item[data-scenario]").forEach((btn) => {
    btn.addEventListener("click", () => loadScenario(btn.dataset.scenario, true));
  });

  const openFiles = () => $("#file-input").click();
  $("#btn-top-upload")?.addEventListener("click", openFiles);
  $("#btn-hero-upload")?.addEventListener("click", openFiles);
  $("#btn-chooser-upload")?.addEventListener("click", openFiles);
  $("#file-input")?.addEventListener("change", (e) => {
    if (e.target.files?.length) handleLocalFiles(e.target.files);
    e.target.value = "";
  });

  const dropEl = $("#btn-chooser-upload");
  dropEl?.addEventListener("dragover", (e) => { e.preventDefault(); dropEl.classList.add("is-dragover"); });
  dropEl?.addEventListener("dragleave", () => dropEl.classList.remove("is-dragover"));
  dropEl?.addEventListener("drop", (e) => {
    e.preventDefault();
    dropEl.classList.remove("is-dragover");
    if (e.dataTransfer?.files?.length) handleLocalFiles(e.dataTransfer.files);
  });

  $("#btn-clear-uploads")?.addEventListener("click", () => loadScenario("corporate", true));
  $("#btn-verify-all")?.addEventListener("click", acceptAllRemaining);
  $("#btn-reset-all")?.addEventListener("click", () => {
    state.workingDocs = structuredClone(state.originalDocs);
    state.appliedPatches = [];
    showToast("Reset to original figures");
    runAuditAndRender();
  });
  $("#btn-toggle-flags")?.addEventListener("click", () => {
    state.showRedFlags = !state.showRedFlags;
    renderRedFlagsDrawer();
  });

  $("#sl-principal")?.addEventListener("input", (e) => { state.feeSim.principal = Number(e.target.value); renderFeeCalculator(); });
  $("#sl-years")?.addEventListener("input", (e) => { state.feeSim.years = Number(e.target.value); renderFeeCalculator(); });
  $("#sl-growth")?.addEventListener("input", (e) => { state.feeSim.hypotheticalGrowthPct = Number(e.target.value); renderFeeCalculator(); });

  $("#btn-rerun-eval")?.addEventListener("click", () => {
    state.evaluation = runReproducibleEvaluation();
    renderProofBroadsheet();
    showToast(`Re-trained L2 model in ${state.evaluation.trainMs} ms (${state.evaluation.results[2].f1}% F1)`);
  });

  $$(".es-tab").forEach((t) => {
    t.addEventListener("click", () => {
      state.activeExportTab = t.dataset.exportTab;
      renderExportSheet();
    });
  });

  $("#btn-copy-active")?.addEventListener("click", async () => {
    await navigator.clipboard.writeText($("#export-preview").textContent);
    showToast("Copied to clipboard");
  });
  $("#btn-dl-checklist")?.addEventListener("click", () => {
    downloadText("bisik-ledger-diligence-checklist.md", getExportText("checklist"), "text/markdown");
    showToast("Downloaded diligence checklist (.md)");
  });
  $("#btn-dl-anki")?.addEventListener("click", () => {
    downloadText("bisik-ledger-flashcards.csv", getExportText("anki"), "text/csv;charset=utf-8");
    showToast("Downloaded Anki flashcards (.csv)");
  });
  $("#btn-dl-reconciled")?.addEventListener("click", () => {
    downloadText("bisik-ledger-verified-summary.md", getExportText("reconciled"), "text/markdown");
    showToast("Downloaded verified summary (.md)");
  });
  $("#btn-dl-json")?.addEventListener("click", () => {
    downloadText("bisik-ledger-audit-ml-report.json", buildLedgerJsonReport(state.audit, state.appliedPatches, state.title, state.evaluation || runReproducibleEvaluation()), "application/json");
    showToast("Downloaded full Audit + ML JSON");
  });

  // Auto-start tour controls + header Guide replay button
  $("#btn-nav-guide")?.addEventListener("click", startTour);
  $("#tour-close")?.addEventListener("click", closeTour);
  $("#tour-skip")?.addEventListener("click", closeTour);
  $("#tour-backdrop")?.addEventListener("click", closeTour);
  $("#tour-prev")?.addEventListener("click", () => { if (state.tourIndex > 0) { state.tourIndex--; renderTourStep(); } });
  $("#tour-next")?.addEventListener("click", () => {
    if (state.tourIndex < TOUR_STEPS.length - 1) { state.tourIndex++; renderTourStep(); }
    else closeTour();
  });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && state.tourActive) closeTour(); });
  window.addEventListener("resize", () => requestAnimationFrame(updateFilmstripIndicator), { passive: true });
}

function init() {
  state.model = getTrainedRiskModel();
  state.evaluation = runReproducibleEvaluation();
  state.vault3d = createFinancialVault3D($("#vault-3d-canvas"));
  wireEvents();
  loadScenario("corporate", false);
  setupScrollChoreography();

  // Auto-launch interactive tutorial on first visit (skip only when ?notour=1 or already seen)
  const skipParam = new URLSearchParams(location.search).get("notour") === "1";
  let seen = false;
  try { seen = localStorage.getItem(TOUR_STORAGE_KEY) === "1"; } catch {}
  if (!skipParam && !seen) {
    setTimeout(startTour, 650);
  }

  if ("serviceWorker" in navigator && location.protocol === "https:") {
    navigator.serviceWorker.register("./sw.js").catch(() => {});
  }
}

init();
