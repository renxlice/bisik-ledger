# Bisik Ledger

**Local-First AI Financial Disclosure, Fee Drag & Cashflow Risk Auditor**

Built for **AI in Finance: Investing & Financial Decisions (2026-2027)**.

- **Live Web App (Zero Sign-Up, 0 Bytes Uploaded):** https://renxlice.github.io/bisik-ledger/
- **2-Minute Live Demo Video:** https://youtu.be/UwOqqPXCXq8
- **License:** MIT
- **Educational Disclaimer:** Bisik Ledger is an educational financial disclosure analysis tool. It does **not** connect to brokerage accounts, does **not** provide personalized investment advice, and makes **no** return guarantees. Always verify figures directly against official SEC EDGAR filings, statutory prospectuses, bank statements, or with a licensed financial professional.

## The Financial Problem

Retail investors, students learning investing, and everyday households routinely make financial decisions from summary documents (investor pitch decks, ETF marketing factsheets, or monthly budget spreadsheets) that quietly diverge from audited ground truth:

1. **Non-GAAP vs. GAAP Divergence (SEC Regulation G / Item 10(e)):** An investor presentation highlights `42.5%` adjusted revenue growth and `19.4%` operating margin while Form 10-K reports `28.1%` GAAP revenue growth, `8.6%` GAAP operating margin, `2.9x` debt-to-equity leverage, and a Note 14 covenant compliance risk.
2. **Hidden ETF Fee & Risk Drag:** A marketing factsheet advertises a `0.35%` headline management fee while the statutory prospectus fee table records a `1.18%` total annual expense ratio (plus `74.5%` turnover, `-26.8%` max historical drawdown, and a `1.50%` short-term redemption fee).
3. **Personal Cashflow Blind Spots:** A household or student budget plans `$1,150/month` spending and a `6.0-month` emergency runway, while the actual bank/card statement shows `$1,685/month` burn, `3.4 months` of true runway, and `24.9%` revolving card APR.

Cloud LLM wrappers require uploading sensitive financial documents to external servers, hallucinate numbers, and lack transparent probability calibration.

## What Bisik Ledger Does

1. **Interactive 3D Financial Integrity Vault (`src/ui/vault-3d.mjs`):** Zero-dependency Retina 3D Canvas visualization showing how Marketing Deck claims map through the L2 ML Risk Matrix to Audited Ground Truth (interactive 360-degree drag + live sync to studio reconciliation).
2. **2-Slot Guided Upload & Paste Studio + Financial Disclosure Auditor (`src/auditor/financial-auditor.mjs`, `src/parsers/financial-parsers.mjs`):** Explicitly guides users to match Document A (pitch deck, ETF factsheet, or budget) against Document B (Form 10-K, prospectus, or bank CSV), or upload a single bank CSV for automatic category spending breakdown. Supports `.pptx`, `.pdf`, `.docx`, `.csv`, `.md`, and `.txt` locally (`0 bytes uploaded`), flags numerical contradictions across 14 finance domains, separates distinct fiscal years (`FY2022` vs. `FY2025`), detects risk disclosure polarity flips and SEC Reg G / guaranteed-return red flags, supports one-click local reconciliation with deterministic Undo, and includes an interactive **Compound Fee Drag Mathematical Simulator**.
3. **Local Financial AI Analyst & Actionable Decision Brief (`src/ai/local-financial-analyst.mjs`):** Synthesizes an actionable plain-English Decision Brief (verdict, dollar impact, CSV category bars, and tickable verification questions) alongside a zero-hallucination local Q&A assistant powered by grounded extractive retrieval + L2 risk scores. Enforces a strict non-advisory refusal guardrail on buy/sell prompts and honestly abstains rather than guessing when a topic is absent from the loaded files.
4. **Interpretable L2 Logistic Risk Classifier & Reproducible AI Model Lab (`src/ml/financial-risk-model.mjs`, `src/ml/evaluator.mjs`):** Fits an 8-feature L2-regularized Logistic Regression model from scratch in pure JavaScript using TF-IDF context alignment and financial risk indicators, providing per-feature linear attributions alongside live head-to-head baseline benchmarking.
5. **4-Way Aligned Diligence Export (`src/export/ledger-exporter.mjs`):** Exports a Due Diligence Verification Checklist (`.md`), Financial Literacy Anki Deck (`.csv` with spreadsheet formula-injection neutralization), Reconciled Ledger Summary (`.md`), and Reproducible Audit + Benchmark JSON.

## Reproducible Evaluation vs. Baselines

Run the exact out-of-sample benchmark yourself with Node.js 18+ (zero `npm install` needed):

```bash
git clone https://github.com/renxlice/bisik-ledger.git
cd bisik-ledger

# 1. Run all 24 automated unit, Local AI Q&A, ML, security, and 4-way export parity tests
npm test

# 2. Reproduce the exact 40-case held-out baseline vs. model evaluation
npm run evaluate

# 3. Serve the live web app locally
npx serve .
```

### Benchmark Dataset & Assumptions
- **Dataset (`src/data/benchmark-dataset.mjs`):** 80 labeled synthetic financial disclosure pairs modeled on FY2021-FY2026 Form 10-K, ETF prospectus, and household cashflow structures (zero private PII).
- **Split:** 40 training pairs (21 material misstatements, 19 benign/aligned traps) and 40 held-out test pairs (21 material, 19 benign including rounding `<0.15 pp`, distinct fiscal years, distinct same-unit metrics, and a conservative management understatement hard negative `TE40`).
- **Assumptions:** Plain or machine-readable text/tables/XML/CSV; threshold `0.55` calibrated on L2 logistic probabilities (`lr=0.35`, `lambda=0.04`, `450 epochs`, training runtime ~30 ms).

### Measured Out-of-Sample Results (Held-Out Test Set, `n = 40`)

| Method | Precision | Recall | F1-Score | False Positive Rate | Brier Score | Avg Latency |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Baseline A: Naive Keyword-Overlap Diff | 65.4% | 81.0% | 72.3% | 47.4% | 0.2558 | 0.018 ms |
| Baseline B: Uncalibrated Unit-Regex Matcher | 60.0% | 85.7% | 70.6% | 63.2% | 0.2724 | 0.041 ms |
| **Bisik Ledger: Hybrid Financial NLU + L2 Logistic** | **100.0%** | **95.2%** | **97.6%** | **0.0%** | **0.0321** | **0.074 ms** |

- **F1 Gain:** `+25.3 pp` over Baseline A and `+27.0 pp` over Baseline B.
- **False Positive Reduction:** `-63.2 pp` vs. Baseline B (`TP=20, FP=0, TN=19, FN=1`).
- **Honest Error Analysis (1 False Negative):** Test `TE21` (`"carrying charge"` vs. `"servicing assessment"`) was intentionally retained in the test set to measure lexical/TF-IDF generalization boundaries when disclosures use completely disjoint euphemisms.

## Limitations, Failure Cases & What Users Must Verify

1. **Scanned Non-OCR PDFs:** Image-only financial tables are not extracted locally without OCR; inspect printed/scanned documents manually.
2. **Non-Standard Euphemisms (`TE21`):** Completely disjoint financial terminology without shared domain cues can reduce recall; always read statutory fee tables directly.
3. **Currency & Fiscal Calendar Restatements:** Multi-currency FX shifts (USD vs. EUR/IDR) or fiscal-to-calendar restatements require manual accounting verification.
4. **Complex Footnotes & Derivatives:** Off-balance-sheet leases, convertible debt triggers, tax-lot wash sales, and option Greeks require official filings (e.g., SEC EDGAR) and qualified professional guidance.
5. **Educational Compound Simulator:** The ETF fee-drag calculator applies a user-selected constant hypothetical growth rate purely to illustrate fee compounding math; real markets are volatile and can lose principal.

## Attribution & Security

- **Datasets:** 100% synthetic educational scenarios and 80-case benchmark authored specifically for this project (modeled on public SEC Investor Alerts, Regulation G / Item 10(e) disclosure patterns, and statutory ETF fee table structures; no private financial credentials or PII).
- **Client-Side Libraries:** `JSZip 3.10.1` (MIT, loaded with verified SHA-512 Subresource Integrity) and `PDF.js 4.4.168` (Apache-2.0, loaded on demand for local PDF uploads).
- **Typography:** Self-hosted `Instrument Serif`, `Instrument Sans`, and `JetBrains Mono` (SIL Open Font License 1.1).
- **Security & Scale Hardening:** Strict Content Security Policy (`style-src 'self'`, `object-src 'none'`, `form-action 'none'`), binary magic-byte header validation, 20 MB per-file and cumulative 35 MB ZIP-bomb decompression ceilings, spreadsheet CSV formula-injection neutralization (`=`, `+`, `-`, `@`), null-prototype CSV category aggregation (immune to `__proto__` pollution), OWASP HTML output encoding, offline-first Service Worker (`sw.js`), and static edge delivery scaling effortlessly from 100 to 1,000,000+ concurrent users with zero backend PII risk.
