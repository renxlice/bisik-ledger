/**
 * Bisik Ledger: Reproducible Head-to-Head Baseline vs. Model Evaluator
 * Runs identically in the browser (Tab 2: AI Model Lab) and via Node.js CLI (`npm run evaluate`).
 *
 * Compares 3 distinct approaches on the exact 40 held-out test cases (FY2021-FY2026):
 *   1. Baseline A: Naive Keyword-Overlap Numeric Diff (flags any differing numbers across files sharing >= 1 word)
 *   2. Baseline B: Uncalibrated Unit-Regex Matcher (compares same-unit numbers without fiscal-year guard, polarity, or ML risk calibration)
 *   3. Bisik Ledger: Hybrid Financial NLU (14 domains + TF-IDF + fiscal-year separation + risk polarity) + Calibrated L2 Logistic Risk Classifier
 */

import { BENCHMARK_DATASET, BENCHMARK_METADATA } from "../data/benchmark-dataset.mjs";
import { auditFinancialDocuments, extractFinancialClaims, extractKeywords } from "../auditor/financial-auditor.mjs";
import { trainFinancialRiskModel, scoreConflictWithModel } from "./financial-risk-model.mjs";

function predictBaselineNaiveKeyword(documents) {
  const textA = (documents[0]?.pages || []).map((p) => p.text).join(" ");
  const textB = (documents[1]?.pages || []).map((p) => p.text).join(" ");
  const numsA = [...textA.matchAll(/-?\d+(?:,\d{3})*(?:\.\d+)?/g)].map((m) => m[0]);
  const numsB = [...textB.matchAll(/-?\d+(?:,\d{3})*(?:\.\d+)?/g)].map((m) => m[0]);
  if (numsA.length === 0 || numsB.length === 0) return { pred: 0, prob: 0.1 };

  const kwA = new Set(extractKeywords(textA.toLowerCase()));
  const kwB = extractKeywords(textB.toLowerCase());
  const shared = kwB.filter((w) => kwA.has(w));
  if (shared.length === 0) return { pred: 0, prob: 0.2 };

  const setB = new Set(numsB);
  const anyDiff = numsA.some((n) => !setB.has(n));
  return { pred: anyDiff ? 1 : 0, prob: anyDiff ? 0.85 : 0.15 };
}

function predictBaselineUncalibratedRegex(documents) {
  const claims = extractFinancialClaims(documents);
  const aClaims = claims.filter((c) => c.docName === documents[0].name);
  const bClaims = claims.filter((c) => c.docName === documents[1].name);
  for (const a of aClaims) {
    for (const b of bClaims) {
      if (a.unit !== b.unit) continue;
      if (Math.abs(a.value - b.value) > 0.001) {
        return { pred: 1, prob: 0.82 };
      }
    }
  }
  return { pred: 0, prob: 0.18 };
}

function predictBisikLedger(documents, model) {
  const audit = auditFinancialDocuments(documents, (c) => scoreConflictWithModel(c, model));
  if (audit.contradictions.length === 0) {
    return { pred: 0, prob: 0.08, reason: "No financial contradiction detected" };
  }
  const top = audit.contradictions.reduce((best, cur) =>
    (cur.mlRisk?.probability || 0) > (best.mlRisk?.probability || 0) ? cur : best
  );
  const prob = top.mlRisk?.probability ?? 0.5;
  return {
    pred: prob >= model.hyperparams.decisionThreshold ? 1 : 0,
    prob,
    reason: `${top.metric}: ${top.claimA.rawValue} vs ${top.claimB.rawValue} (risk ${Math.round(prob * 100)}%)`
  };
}

function computeMetrics(name, shortName, predictions) {
  let tp = 0, fp = 0, tn = 0, fn = 0;
  let brierSum = 0;
  const errors = [];

  for (const p of predictions) {
    brierSum += Math.pow(p.prob - p.y, 2);
    if (p.pred === 1 && p.y === 1) tp += 1;
    else if (p.pred === 1 && p.y === 0) {
      fp += 1;
      errors.push({ id: p.id, type: "False Positive", category: p.category, prob: p.prob, notes: p.notes || p.reason });
    } else if (p.pred === 0 && p.y === 0) tn += 1;
    else {
      fn += 1;
      errors.push({ id: p.id, type: "False Negative", category: p.category, prob: p.prob, notes: p.notes || p.reason });
    }
  }

  const precision = tp + fp > 0 ? tp / (tp + fp) : 0;
  const recall = tp + fn > 0 ? tp / (tp + fn) : 0;
  const f1 = precision + recall > 0 ? (2 * precision * recall) / (precision + recall) : 0;
  const accuracy = (tp + tn) / Math.max(1, predictions.length);
  const fpr = fp + tn > 0 ? fp / (fp + tn) : 0;
  const brier = brierSum / Math.max(1, predictions.length);

  return {
    name,
    shortName,
    tp, fp, tn, fn,
    precision: Number((precision * 100).toFixed(1)),
    recall: Number((recall * 100).toFixed(1)),
    f1: Number((f1 * 100).toFixed(1)),
    accuracy: Number((accuracy * 100).toFixed(1)),
    fpr: Number((fpr * 100).toFixed(1)),
    brier: Number(brier.toFixed(4)),
    errors
  };
}

export function runReproducibleEvaluation(dataset = BENCHMARK_DATASET) {
  const tTrain0 = typeof performance !== "undefined" ? performance.now() : Date.now();
  const model = trainFinancialRiskModel(dataset);
  const trainMs = Number((((typeof performance !== "undefined" ? performance.now() : Date.now()) - tTrain0)).toFixed(2));

  const testCases = dataset.filter((c) => c.split === "test");

  const runMethod = (fn) => {
    const t0 = typeof performance !== "undefined" ? performance.now() : Date.now();
    const preds = testCases.map((tc) => {
      const out = fn(tc.documents);
      return { id: tc.id, y: tc.label, category: tc.category, notes: tc.notes, ...out };
    });
    const totalMs = Number((((typeof performance !== "undefined" ? performance.now() : Date.now()) - t0)).toFixed(2));
    return { preds, totalMs, avgMs: Number((totalMs / Math.max(1, testCases.length)).toFixed(3)) };
  };

  const rA = runMethod((docs) => predictBaselineNaiveKeyword(docs));
  const rB = runMethod((docs) => predictBaselineUncalibratedRegex(docs));
  const rOurs = runMethod((docs) => predictBisikLedger(docs, model));

  const mA = { ...computeMetrics("Baseline A: Naive Keyword-Overlap Diff", "Baseline A (Naive Diff)", rA.preds), avgMs: rA.avgMs };
  const mB = { ...computeMetrics("Baseline B: Uncalibrated Unit-Regex Matcher", "Baseline B (Regex Only)", rB.preds), avgMs: rB.avgMs };
  const mOurs = { ...computeMetrics("Bisik Ledger: Hybrid Financial NLU + L2 Logistic Risk", "Bisik Ledger (Hybrid ML)", rOurs.preds), avgMs: rOurs.avgMs };

  return {
    metadata: BENCHMARK_METADATA,
    trainMs,
    testSize: testCases.length,
    positiveTestCount: testCases.filter((c) => c.label === 1).length,
    negativeTestCount: testCases.filter((c) => c.label === 0).length,
    model,
    results: [mA, mB, mOurs],
    f1GainOverBaselineA: Number((mOurs.f1 - mA.f1).toFixed(1)),
    f1GainOverBaselineB: Number((mOurs.f1 - mB.f1).toFixed(1)),
    fprReductionVsBaselineB: Number((mB.fpr - mOurs.fpr).toFixed(1))
  };
}
