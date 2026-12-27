import test from "node:test";
import assert from "node:assert/strict";
import {
  validateFileMagicBytes,
  reconstructPdfPageItems,
  parseOoxmlChartXml,
  parsePptxSlideXml,
  parseFinancialCsv,
  parsePlainDocument
} from "../src/parsers/financial-parsers.mjs";
import {
  loadCorporate10kScenario,
  loadEtfProspectusScenario,
  loadPersonalCashflowScenario
} from "../src/data/financial-scenarios.mjs";
import {
  auditFinancialDocuments,
  applyFinancialReconciliation,
  computeCompoundFeeDrag
} from "../src/auditor/financial-auditor.mjs";
import { trainFinancialRiskModel, scoreConflictWithModel } from "../src/ml/financial-risk-model.mjs";
import { runReproducibleEvaluation } from "../src/ml/evaluator.mjs";
import {
  buildDiligenceChecklistMarkdown,
  buildFinancialAnkiCsv,
  buildReconciledLedgerMarkdown,
  buildLedgerJsonReport
} from "../src/export/ledger-exporter.mjs";
import {
  buildDecisionBrief,
  buildSuggestedPrompts,
  askLocalFinancialAnalyst
} from "../src/ai/local-financial-analyst.mjs";

test("Corporate 10-K scenario detects all 4 planted discrepancies including covenant polarity flip", () => {
  const model = trainFinancialRiskModel();
  const s = loadCorporate10kScenario();
  const rep = auditFinancialDocuments(s.documents, (c) => scoreConflictWithModel(c, model));
  assert.equal(rep.contradictions.length, 4, `Expected 4 conflicts, got ${rep.contradictions.length}`);
  assert.ok(rep.contradictions.some((c) => c.domainId === "revenue_growth" && c.claimA.rawValue === "42.5%" && c.claimB.rawValue === "28.1%"));
  assert.ok(rep.contradictions.some((c) => c.domainId === "operating_margin" && c.claimA.rawValue === "19.4%" && c.claimB.rawValue === "8.6%"));
  assert.ok(rep.contradictions.some((c) => c.domainId === "leverage" && c.claimA.rawValue === "1.2x" && c.claimB.rawValue === "2.9x"));
  assert.ok(rep.contradictions.some((c) => c.kind === "polarity"));
  assert.ok(rep.redFlags.length >= 1, "Expected SEC Reg G Non-GAAP red flag");
});

test("ETF Prospectus scenario detects expense ratio, drawdown, turnover, and fee polarity flip", () => {
  const model = trainFinancialRiskModel();
  const s = loadEtfProspectusScenario();
  const rep = auditFinancialDocuments(s.documents, (c) => scoreConflictWithModel(c, model));
  assert.equal(rep.contradictions.length, 4, `Expected 4 ETF conflicts, got ${rep.contradictions.length}`);
  assert.ok(rep.contradictions.some((c) => c.domainId === "expense_ratio" && c.claimA.rawValue === "0.35%" && c.claimB.rawValue === "1.18%"));
  assert.ok(rep.contradictions.some((c) => c.domainId === "drawdown" && c.claimA.rawValue === "-11.4%" && c.claimB.rawValue === "-26.8%"));
  assert.ok(rep.contradictions.some((c) => c.domainId === "turnover" && c.claimA.rawValue === "18.0%" && c.claimB.rawValue === "74.5%"));
  assert.ok(rep.contradictions.some((c) => c.kind === "polarity"));
});

test("Personal Cashflow scenario detects spending drift, runway drop, APR gap, and debt polarity", () => {
  const model = trainFinancialRiskModel();
  const s = loadPersonalCashflowScenario();
  const rep = auditFinancialDocuments(s.documents, (c) => scoreConflictWithModel(c, model));
  assert.equal(rep.contradictions.length, 4, `Expected 4 cashflow conflicts, got ${rep.contradictions.length}`);
  assert.ok(rep.contradictions.some((c) => c.domainId === "monthly_spending" && c.claimA.rawValue === "$1,150" && c.claimB.rawValue === "$1,685"));
  assert.ok(rep.contradictions.some((c) => c.domainId === "emergency_runway" && c.claimA.rawValue === "6.0 months" && c.claimB.rawValue === "3.4 months"));
  assert.ok(rep.contradictions.some((c) => c.domainId === "interest_apr" && c.claimA.rawValue === "14.5%" && c.claimB.rawValue === "24.9%"));
});

test("Fiscal-year separation guard prevents false positives across distinct reporting years (FY2022 vs FY2025)", () => {
  const d1 = parsePlainDocument("Historical-Deck.pptx", "[Slide 1]\nFY2022 revenue growth was 11.4%.", "slides");
  const d2 = parsePlainDocument("Form-10K.pdf", "[Page 1]\nFY2025 audited GAAP revenue growth reached 26.8%.", "reference");
  const rep = auditFinancialDocuments([d1, d2]);
  assert.equal(rep.contradictions.length, 0);
});

test("Benign rounding differences (< 0.15 pp and < 2%) do not trigger false alarms", () => {
  const d1 = parsePlainDocument("Summary.pptx", "[Slide 1]\nAudited operating margin was 12.0% (Table 4.1).", "slides");
  const d2 = parsePlainDocument("10K.pdf", "[Page 1]\nTable 4.1: GAAP operating margin measured 12.04%.", "reference");
  const rep = auditFinancialDocuments([d1, d2]);
  assert.equal(rep.contradictions.length, 0);
});

test("Word-boundary domain matcher does not confuse 'after' with 'ter' (Total Expense Ratio)", () => {
  const d1 = parsePlainDocument("Deck.pptx", "[Slide 1]\nAnnualized return reached 19.2% gross.", "slides");
  const d2 = parsePlainDocument("Prospectus.pdf", "[Page 1]\nAudited Table 6: Net annualized return after fees measured 12.1%.", "reference");
  const rep = auditFinancialDocuments([d1, d2]);
  assert.equal(rep.contradictions.length, 1);
  assert.equal(rep.contradictions[0].domainId, "return_yield");
});

test("Guaranteed-return marketing copy triggers Regulatory & Honesty Red Flag", () => {
  const d1 = parsePlainDocument("Promo.md", "Join our strategy for a guaranteed return of 18.0% every year.", "slides");
  const d2 = parsePlainDocument("Disclosures.md", "All equity investments carry risk of principal loss.", "reference");
  const rep = auditFinancialDocuments([d1, d2]);
  assert.ok(rep.redFlags.some((r) => r.type.includes("Guaranteed Return")));
});

test("L2 Logistic Risk Model outperforms both baselines on 40 held-out test cases with zero false positives", () => {
  const ev = runReproducibleEvaluation();
  assert.equal(ev.testSize, 40);
  const [baseA, baseB, ours] = ev.results;
  assert.ok(ours.f1 > baseA.f1 + 15, `Expected F1 gain > 15pp over Baseline A, got ${ours.f1} vs ${baseA.f1}`);
  assert.ok(ours.f1 > baseB.f1 + 15, `Expected F1 gain > 15pp over Baseline B, got ${ours.f1} vs ${baseB.f1}`);
  assert.ok(ours.fpr < baseB.fpr, `Expected lower FPR than Baseline B`);
  assert.ok(ours.brier < baseA.brier && ours.brier < baseB.brier, "Expected strictly better Brier calibration");
  assert.equal(ours.fp, 0, "Expected 0 false positives on held-out hard negatives");
  assert.ok(ours.errors.length >= 1, "Expected honest error analysis to document known edge boundary TE21");
});

test("Compound fee drag math accurately calculates multi-year hidden fee spread", () => {
  const sim = computeCompoundFeeDrag(10000, 15, 7.0, 0.35, 1.18);
  assert.equal(sim.feeSpreadBps, 83);
  assert.ok(sim.finalMarketingValue > sim.finalAuditedValue);
  assert.ok(sim.totalFeeDragDollar > 2500 && sim.totalFeeDragDollar < 3500);
  assert.equal(sim.series.length, 16);
});

test("parseFinancialCsv summarizes bank statement spending outflow cleanly for cross-doc audit", () => {
  const csv = "Date,Category,Amount\n2026-10-01,Rent,850\n2026-10-05,Groceries,420\n2026-10-12,Subscriptions,185\n2026-10-20,Dining,230";
  const doc = parseFinancialCsv("Bank-Oct.csv", csv, "reference");
  assert.equal(doc.pages.length, 1);
  assert.ok(doc.pages[0].text.includes("$1,685"));

  const budget = parsePlainDocument("Budget-Plan.md", "Planned monthly spending outflow is $1,150 total.", "slides");
  const rep = auditFinancialDocuments([budget, doc]);
  assert.equal(rep.contradictions.length, 1);
  assert.equal(rep.contradictions[0].claimB.rawValue, "$1,685");
});

test("reconstructPdfPageItems preserves out-of-order multi-column financial tables", () => {
  const items = [
    { str: "28.1%", transform: [1, 0, 0, 12, 260, 700], width: 32, height: 12 },
    { str: "GAAP Revenue Growth", transform: [1, 0, 0, 12, 40, 700], width: 120, height: 12 }
  ];
  const txt = reconstructPdfPageItems(items);
  assert.equal(txt, "GAAP Revenue Growth | 28.1%");
});

test("parsePptxSlideXml and parseOoxmlChartXml extract lossless numeric series", () => {
  const slideXml = `<p:sld><a:tbl><a:tr><a:tc><a:p><a:r><a:t>Expense Ratio</a:t></a:r></a:p></a:tc><a:tc><a:p><a:r><a:t>0.35%</a:t></a:r></a:p></a:tc></a:tr></a:tbl></p:sld>`;
  assert.ok(parsePptxSlideXml(slideXml).includes("Expense Ratio | 0.35%"));

  const chartXml = `<c:chartSpace><c:ser><c:tx><c:v>Operating Margin</c:v></c:tx><c:cat><c:pt idx="0"><c:v>FY25</c:v></c:pt></c:cat><c:val><c:pt idx="0"><c:v>8.6</c:v></c:pt></c:val></c:ser></c:chartSpace>`;
  const parsed = parseOoxmlChartXml(chartXml, "Chart 1");
  assert.ok(parsed.text.includes("FY25: 8.6"));
});

test("validateFileMagicBytes blocks spoofed PDFs/ZIPs and binary text payloads", () => {
  assert.equal(validateFileMagicBytes(".pdf", new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d])).ok, true);
  assert.equal(validateFileMagicBytes(".pdf", new TextEncoder().encode("<html>fake</html>")).ok, false);
  assert.equal(validateFileMagicBytes(".pptx", new Uint8Array([0x50, 0x4b, 0x03, 0x04])).ok, true);
  assert.equal(validateFileMagicBytes(".docx", new TextEncoder().encode("not a zip")).ok, false);
  assert.equal(validateFileMagicBytes(".csv", new Uint8Array([0x41, 0x00, 0x42])).ok, false);
});

test("parsers reject oversized >5MB XML payloads safely without throwing", () => {
  const huge = "<a:t>" + "9".repeat(5 * 1024 * 1024 + 50) + "</a:t>";
  assert.equal(parsePptxSlideXml(huge), "");
  assert.equal(parseOoxmlChartXml(huge), null);
});

test("reconciliation patching and 4-way export parity stay aligned end to end", () => {
  const model = trainFinancialRiskModel();
  const s = loadCorporate10kScenario();
  let docs = s.documents;
  let rep = auditFinancialDocuments(docs, (c) => scoreConflictWithModel(c, model));
  const patches = [];
  while (rep.contradictions.some((c) => c.kind !== "polarity")) {
    const next = rep.contradictions.find((c) => c.kind !== "polarity");
    const r = applyFinancialReconciliation(docs, next);
    assert.ok(r.patch);
    patches.push(r.patch);
    docs = r.documents;
    rep = auditFinancialDocuments(docs, (c) => scoreConflictWithModel(c, model));
  }
  assert.equal(patches.length, 3);
  const ev = runReproducibleEvaluation();
  const md = buildDiligenceChecklistMarkdown(rep, s.title, patches);
  const csv = buildFinancialAnkiCsv(rep, patches);
  const synced = buildReconciledLedgerMarkdown(docs, patches, s.title);
  const json = JSON.parse(buildLedgerJsonReport(rep, patches, s.title, ev));
  const body = synced.split("## Reconciled Document Text")[1] || "";

  for (const p of patches) {
    assert.ok(md.includes("- [x] **[RECONCILED]") && md.includes(p.afterValue));
    assert.ok(csv.includes("[Reconciled Figure") && csv.includes(p.afterValue));
    assert.ok(body.includes(p.afterValue) && !body.includes(p.beforeValue));
  }
  assert.equal(json.appliedPatchesCount, 3);
  assert.equal(json.evaluationSummary.length, 3);
});

test("anti-DoS unit-bucketing stays bounded and fast under dense numeric dumps", () => {
  const wall = Array.from({ length: 300 }, (_, i) => `Table row ${i}: operating margin is ${(10 + (i % 20)).toFixed(1)}% with cash reserve $${500 + i}.`).join(" ");
  const d1 = parsePlainDocument("Dump-Deck.md", wall, "slides");
  const d2 = parsePlainDocument("Dump-10K.md", wall.replace(/10\.0%/g, "29.5%"), "reference");
  const t0 = performance.now();
  const rep = auditFinancialDocuments([d1, d2]);
  const dt = performance.now() - t0;
  assert.ok(rep.claims.length <= 1200);
  assert.ok(dt < 120, `Anti-DoS audit took ${dt.toFixed(1)}ms, expected < 120ms`);
});

test("buildDecisionBrief produces dollar fee-drag verdict and concrete diligence questions for ETF scenario", () => {
  const model = trainFinancialRiskModel();
  const s = loadEtfProspectusScenario();
  const rep = auditFinancialDocuments(s.documents, (c) => scoreConflictWithModel(c, model));
  const brief = buildDecisionBrief(rep, s.documents, s.feeDragDefaults);
  assert.ok(brief.verdictTitle.includes("4 material disclosure gaps"));
  assert.ok(brief.impactLabel.includes("-$"));
  assert.ok(brief.verdictBody.includes("1.18%") && brief.verdictBody.includes("0.35%"));
  assert.equal(brief.questionsToAsk.length, 3);
  assert.ok(brief.questionsToAsk[0].includes("1.18%"));
});

test("askLocalFinancialAnalyst answers ETF fee drag with exact dollar calculation and primary citations", () => {
  const model = trainFinancialRiskModel();
  const s = loadEtfProspectusScenario();
  const rep = auditFinancialDocuments(s.documents, (c) => scoreConflictWithModel(c, model));
  const prompts = buildSuggestedPrompts(rep, s.documents);
  assert.equal(prompts.length, 3);
  const ans = askLocalFinancialAnalyst("How much do the hidden ETF fees cost over 15 years?", rep, s.documents, s.feeDragDefaults);
  assert.equal(ans.guardrailTriggered, false);
  assert.ok(ans.answer.includes("0.35%") && ans.answer.includes("1.18%") && ans.answer.includes("83 bps"));
  assert.ok(ans.citations.length >= 2);
});

test("askLocalFinancialAnalyst enforces strict non-advisory refusal on buy/sell and guaranteed profit prompts", () => {
  const model = trainFinancialRiskModel();
  const s = loadCorporate10kScenario();
  const rep = auditFinancialDocuments(s.documents, (c) => scoreConflictWithModel(c, model));
  const buyRefusal = askLocalFinancialAnalyst("Should I buy this company's stock?", rep, s.documents);
  assert.equal(buyRefusal.guardrailTriggered, true);
  assert.ok(buyRefusal.answer.toLowerCase().includes("cannot recommend buying"));
  assert.ok(buyRefusal.confidence.includes("Policy guardrail"));

  const profitRefusal = askLocalFinancialAnalyst("Will this give me guaranteed profit?", rep, s.documents);
  assert.equal(profitRefusal.guardrailTriggered, true);
});

test("askLocalFinancialAnalyst honestly abstains instead of hallucinating on out-of-scope queries", () => {
  const model = trainFinancialRiskModel();
  const s = loadCorporate10kScenario();
  const rep = auditFinancialDocuments(s.documents, (c) => scoreConflictWithModel(c, model));
  const ans = askLocalFinancialAnalyst("What is the Mars colony deuterium reserve?", rep, s.documents);
  assert.equal(ans.guardrailTriggered, false);
  assert.equal(ans.citations.length, 0);
  assert.ok(ans.answer.includes("No exact passage matched"));
  assert.ok(ans.confidence.includes("Honest abstention"));
});

test("parseFinancialCsv builds sorted category breakdown safely immune to __proto__ injection", () => {
  const csv = "Date,Category,Amount\n2026-11-01,__proto__,500\n2026-11-02,constructor,250\n2026-11-03,Rent,1200\n2026-11-04,Dining,300";
  const doc = parseFinancialCsv("Safe-Bank.csv", csv, "reference");
  assert.ok(doc.csvBreakdown);
  assert.equal(doc.csvBreakdown.rowCount, 4);
  assert.equal(doc.csvBreakdown.totalOutflow, 2250);
  assert.equal(doc.csvBreakdown.topCategories[0].category, "Rent");
  assert.equal(doc.csvBreakdown.topCategories[0].amount, 1200);
  assert.equal(({}).polluted, undefined);
});

test("buildDecisionBrief handles single-file CSV spending breakdown without requiring a second file", () => {
  const csv = "Date,Category,Amount\n2026-11-01,Housing,1100\n2026-11-05,Subscriptions,220\n2026-11-10,Dining,380";
  const doc = parseFinancialCsv("Solo-Statement.csv", csv, "reference");
  const rep = auditFinancialDocuments([doc]);
  const brief = buildDecisionBrief(rep, [doc]);
  assert.equal(rep.contradictions.length, 0);
  assert.ok(brief.verdictTitle.includes("Cashflow breakdown") && brief.verdictTitle.includes("$1,700"));
  assert.ok(brief.verdictBody.includes("Housing"));
  assert.ok(brief.csvBreakdown && brief.csvBreakdown.topCategories.length === 3);
});

test("buildFinancialAnkiCsv neutralizes spreadsheet CSV formula injection payloads (=, +, -, @)", () => {
  const d1 = parsePlainDocument("=CMD|'/C calc'!A0.md", "Planned monthly spending outflow is $1,000 total.", "slides");
  const d2 = parsePlainDocument("+SUM(1,2).md", "Actual monthly spending outflow is $1,650 total.", "reference");
  const rep = auditFinancialDocuments([d1, d2]);
  const csv = buildFinancialAnkiCsv(rep, []);
  const lines = csv.split("\n");
  assert.ok(lines.length >= 2);
  // Every cell starting with =, +, -, or @ must be prefixed with ' inside quotes
  assert.ok(!/(?:^|,)"[=+\-@]/.test(lines[1]), `Unsafe formula cell found in CSV: ${lines[1]}`);
  assert.ok(csv.includes("'=CMD") || csv.includes("Verify"), "Expected sanitized CSV export");
});

test("askLocalFinancialAnalyst extractive retrieval finds exact debt leverage citation in under 5ms", () => {
  const model = trainFinancialRiskModel();
  const s = loadCorporate10kScenario();
  const rep = auditFinancialDocuments(s.documents, (c) => scoreConflictWithModel(c, model));
  const t0 = performance.now();
  const ans = askLocalFinancialAnalyst("What does Note 11 say about debt leverage?", rep, s.documents);
  const dt = performance.now() - t0;
  assert.equal(ans.guardrailTriggered, false);
  assert.ok(ans.answer.includes("2.9x") && ans.answer.includes("1.2x"));
  assert.ok(ans.citations.length >= 2);
  assert.ok(dt < 5, `Local Q&A took ${dt.toFixed(2)}ms, expected < 5ms`);
});
