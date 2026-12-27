/**
 * Bisik Ledger: Interpretable L2-Regularized Logistic Risk Classifier
 * Trained deterministically from scratch in pure JavaScript on the 40-case training split
 * of the Synthetic Financial Disclosure Benchmark (zero black-box API calls, 100% reproducible).
 *
 * Outputs calibrated Material Misstatement Risk Probability [0.00 - 1.00]
 * plus exact per-feature linear attributions (SHAP-style explainability).
 */

import { BENCHMARK_DATASET } from "../data/benchmark-dataset.mjs";
import { auditFinancialDocuments } from "../auditor/financial-auditor.mjs";

export const FEATURE_NAMES = [
  { key: "relativeDeltaLog", label: "Relative numeric gap (log-scaled)" },
  { key: "isFeeOrExpenseDomain", label: "Compounding fee / APR / drawdown domain" },
  { key: "isNonGaapDivergence", label: "Non-GAAP vs. Audited GAAP divergence" },
  { key: "isRiskPolarityFlip", label: "Opposite risk / covenant polarity flip" },
  { key: "missingCitationAnchor", label: "Unanchored marketing claim (no Note/Table)" },
  { key: "optimisticDirectionBias", label: "Optimistic bias (rosier than audited filing)" },
  { key: "semanticDomainAlignment", label: "TF-IDF context alignment score" },
  { key: "regulatoryRedFlagCue", label: "Aggressive exclusion / zero-risk phrasing" }
];

function sigmoid(z) {
  if (z >= 30) return 1;
  if (z <= -30) return 0;
  return 1 / (1 + Math.exp(-z));
}

export function extractConflictFeatures(conflict) {
  if (!conflict) {
    return {
      relativeDeltaLog: 0,
      isFeeOrExpenseDomain: 0,
      isNonGaapDivergence: 0,
      isRiskPolarityFlip: 0,
      missingCitationAnchor: 0,
      optimisticDirectionBias: 0,
      semanticDomainAlignment: 0,
      regulatoryRedFlagCue: 0
    };
  }
  const relLog = Math.min(1, Math.log1p(Math.max(0, conflict.deltaPct || 0)) / Math.log1p(100));
  const isFeeDomain = ["expense_ratio", "interest_apr", "drawdown", "turnover", "leverage"].includes(conflict.domainId) ? 1 : 0;
  const isNonGaap = conflict.isNonGaapDivergence ? 1 : 0;
  const isPolarity = conflict.kind === "polarity" ? 1 : 0;
  const missingCite = conflict.claimA && !conflict.claimA.hasCitationAnchor ? 1 : 0;
  const optimistic = conflict.isOptimisticBias ? 1 : 0;
  const cosine = Math.max(0, Math.min(1, Number(conflict.semanticCosine) || 0));
  const lowA = String(conflict.claimA?.sentence || "").toLowerCase();
  const redCue = /\b(excluding recurring|pro forma|no material|zero redemption|guaranteed|fortress|conservative|no revolving)\b/i.test(lowA) ? 1 : 0;

  return {
    relativeDeltaLog: Number(relLog.toFixed(4)),
    isFeeOrExpenseDomain: isFeeDomain,
    isNonGaapDivergence: isNonGaap,
    isRiskPolarityFlip: isPolarity,
    missingCitationAnchor: missingCite,
    optimisticDirectionBias: optimistic,
    semanticDomainAlignment: Number(cosine.toFixed(4)),
    regulatoryRedFlagCue: redCue
  };
}

function featureVector(featObj) {
  return FEATURE_NAMES.map((f) => featObj[f.key] || 0);
}

/**
 * Fits L2-regularized Logistic Regression deterministically on the 40-case training split.
 */
export function trainFinancialRiskModel(dataset = BENCHMARK_DATASET, opts = {}) {
  const lr = opts.learningRate ?? 0.35;
  const l2 = opts.l2Lambda ?? 0.04;
  const epochs = opts.epochs ?? 450;

  const trainCases = dataset.filter((c) => c.split === "train");
  const samples = [];
  for (const tc of trainCases) {
    const audit = auditFinancialDocuments(tc.documents);
    const primary = audit.contradictions[0] || null;
    const x = featureVector(extractConflictFeatures(primary));
    samples.push({ x, y: tc.label });
  }

  const d = FEATURE_NAMES.length;
  const w = new Array(d).fill(0);
  let bias = -0.5;
  const n = Math.max(1, samples.length);

  for (let ep = 0; ep < epochs; ep++) {
    const gradW = new Array(d).fill(0);
    let gradB = 0;
    for (const s of samples) {
      let z = bias;
      for (let k = 0; k < d; k++) z += w[k] * s.x[k];
      const err = sigmoid(z) - s.y;
      gradB += err;
      for (let k = 0; k < d; k++) gradW[k] += err * s.x[k];
    }
    bias -= lr * (gradB / n);
    for (let k = 0; k < d; k++) {
      w[k] -= lr * (gradW[k] / n + l2 * w[k]);
    }
  }

  return {
    bias: Number(bias.toFixed(4)),
    weights: w.map((v) => Number(v.toFixed(4))),
    featureNames: FEATURE_NAMES,
    trainSize: samples.length,
    hyperparams: { learningRate: lr, l2Lambda: l2, epochs, decisionThreshold: 0.55 }
  };
}

let cachedModel = null;

export function getTrainedRiskModel() {
  if (!cachedModel) cachedModel = trainFinancialRiskModel();
  return cachedModel;
}

export function scoreConflictWithModel(conflict, model = getTrainedRiskModel()) {
  const feats = extractConflictFeatures(conflict);
  const x = featureVector(feats);
  let z = model.bias;
  const contributions = [];
  for (let k = 0; k < x.length; k++) {
    const contrib = model.weights[k] * x[k];
    z += contrib;
    if (Math.abs(contrib) > 0.01) {
      contributions.push({
        key: FEATURE_NAMES[k].key,
        label: FEATURE_NAMES[k].label,
        value: x[k],
        weight: model.weights[k],
        contribution: Number(contrib.toFixed(3))
      });
    }
  }
  contributions.sort((a, b) => Math.abs(b.contribution) - Math.abs(a.contribution));
  const probability = Number(sigmoid(z).toFixed(4));
  const riskTier = probability >= 0.78 ? "High Material Risk" : probability >= model.hyperparams.decisionThreshold ? "Moderate Risk" : "Low / Benign";
  return {
    probability,
    probabilityPct: Math.round(probability * 100),
    riskTier,
    isMaterial: probability >= model.hyperparams.decisionThreshold,
    logit: Number(z.toFixed(3)),
    contributions: contributions.slice(0, 5)
  };
}
