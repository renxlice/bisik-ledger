import { runReproducibleEvaluation } from "../src/ml/evaluator.mjs";

const ev = runReproducibleEvaluation();

console.log("=================================================================");
console.log(`Bisik Ledger · Reproducible Financial Disclosure Evaluation`);
console.log(`Dataset: ${ev.metadata.name}`);
console.log(`Split: ${ev.model.trainSize} train / ${ev.testSize} held-out test (${ev.positiveTestCount} material, ${ev.negativeTestCount} benign)`);
console.log(`Training time (L2 Logistic, ${ev.model.hyperparams.epochs} epochs): ${ev.trainMs} ms`);
console.log("=================================================================\n");

for (const r of ev.results) {
  console.log(`${r.name}`);
  console.log(`  Precision: ${r.precision}% | Recall: ${r.recall}% | F1-Score: ${r.f1}% | Accuracy: ${r.accuracy}%`);
  console.log(`  False Positive Rate: ${r.fpr}% | Brier Calibration: ${r.brier} | Avg Latency: ${r.avgMs} ms/pair`);
  console.log(`  Confusion Matrix: TP=${r.tp}  FP=${r.fp}  TN=${r.tn}  FN=${r.fn}\n`);
}

console.log(`F1 Improvement vs Baseline A (Naive Diff): +${ev.f1GainOverBaselineA} pp`);
console.log(`F1 Improvement vs Baseline B (Regex Only): +${ev.f1GainOverBaselineB} pp`);
console.log(`False Positive Rate Reduction vs Baseline B: -${ev.fprReductionVsBaselineB} pp\n`);

const ours = ev.results[2];
console.log("Trained L2 Logistic Feature Weights:");
ev.model.featureNames.forEach((f, idx) => {
  const sign = ev.model.weights[idx] >= 0 ? "+" : "";
  console.log(`  ${sign}${ev.model.weights[idx].toFixed(4)}  ${f.label}`);
});
console.log(`  Bias: ${ev.model.bias.toFixed(4)}\n`);

console.log(`Honest Error Analysis on Held-Out Test Set (${ours.errors.length} error(s)):`);
for (const e of ours.errors) {
  console.log(`  - [${e.id}] ${e.type} (${e.category}, prob=${e.prob}): ${e.notes}`);
}
