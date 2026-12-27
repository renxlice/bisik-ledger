/**
 * Bisik Ledger: Deterministic Financial Disclosure, Risk Polarity & Red-Flag Auditor
 * Extracts unit-aware financial claims, aligns cross-document pairs via domain + TF-IDF context,
 * prevents false positives across distinct fiscal years, flags SEC Reg G & retail risk flips,
 * and powers live local reconciliation + transparent compound fee drag math.
 */

const STOPWORDS = new Set([
  "the", "and", "for", "that", "this", "with", "from", "was", "were", "are", "is",
  "been", "have", "has", "had", "after", "before", "into", "over", "under", "across",
  "during", "while", "where", "which", "their", "our", "your", "than", "then", "also",
  "only", "more", "most", "both", "each", "some", "such", "when", "what", "total",
  "annual", "figure", "number", "using", "based", "data", "page", "slide", "table",
  "note", "item", "fund", "company", "summary", "overview", "highlights", "profile"
]);

export const FINANCE_DOMAINS = [
  { id: "revenue_growth", label: "Revenue Growth (YoY)", higherIsRosier: true, keywords: ["revenue growth", "sales growth", "top-line growth", "yoy growth", "revenue accelerated", "growth accelerated"] },
  { id: "operating_margin", label: "Operating / Net Margin", higherIsRosier: true, keywords: ["operating margin", "net margin", "ebitda margin", "profit margin", "gross margin", "margin reached", "margin was"] },
  { id: "expense_ratio", label: "Expense Ratio / Fund Fee", higherIsRosier: false, keywords: ["expense ratio", "management fee", "operating expenses", "ter", "annual fee", "ongoing charge", "advisory fee", "fee ratio"] },
  { id: "drawdown", label: "Max Historical Drawdown", higherIsRosier: true, keywords: ["drawdown", "peak-to-trough", "maximum loss", "worst decline", "max loss"] },
  { id: "turnover", label: "Portfolio Turnover", higherIsRosier: false, keywords: ["turnover", "portfolio trading", "churn rate", "rebalancing turnover"] },
  { id: "leverage", label: "Debt-to-Equity Leverage", higherIsRosier: false, keywords: ["debt-to-equity", "debt to equity", "leverage", "net debt", "debt ratio", "gearing"] },
  { id: "return_yield", label: "Return / Dividend Yield", higherIsRosier: true, keywords: ["annualized return", "ytd return", "dividend yield", "distribution yield", "total return", "cagr"] },
  { id: "interest_apr", label: "Credit APR / Interest Rate", higherIsRosier: false, keywords: ["apr", "interest rate", "borrowing rate", "card interest", "coupon rate", "financing rate"] },
  { id: "monthly_spending", label: "Monthly Spending / Burn", higherIsRosier: false, keywords: ["monthly spending", "monthly burn", "spending outflow", "monthly expenses", "cash burn", "outflow"] },
  { id: "emergency_runway", label: "Emergency Fund Runway", higherIsRosier: true, keywords: ["runway", "emergency fund", "months of expenses", "cash cushion", "months coverage"] },
  { id: "cash_liquidity", label: "Cash & Liquidity Reserve", higherIsRosier: true, keywords: ["cash reserve", "cash balance", "operating cash", "unrestricted cash", "liquidity"] },
  { id: "concentration", label: "Customer / Sector Concentration", higherIsRosier: false, keywords: ["concentration", "top customer", "single customer", "top 10 holdings", "sector weight"] },
  { id: "valuation_mult", label: "Valuation Multiple (P/E, EV)", higherIsRosier: false, keywords: ["p/e", "ev/ebitda", "price-to-earnings", "valuation multiple", "multiple"] },
  { id: "budget_amount", label: "Capital / Budget Allocation", higherIsRosier: false, keywords: ["budget", "grant", "allocation", "capital expenditure", "capex", "subscription", "cost"] }
];

// Captures signed percentages (-26.8%), USD ($1,685, $18M), IDR (Rp 2.500.000), leverage (2.9x), runway (3.4 months), bps (83 bps)
const FIN_NUM_RE = /(-?\$\s*\d{1,3}(?:,\d{3})*(?:\.\d+)?[MBKmbk]?|Rp\.?\s*\d{1,3}(?:[.,]\d{3})+|-?\b\d+(?:\.\d+)?\s*%|\b\d+(?:\.\d+)?\s*(?:x\b|months?\b|bps\b))/gi;

function parseFinancialToken(raw) {
  const s = raw.trim();
  const low = s.toLowerCase();
  let unit = "count";
  let multiplier = 1;

  if (s.startsWith("$") || s.startsWith("-$")) {
    unit = "usd";
    if (low.endsWith("m")) multiplier = 1e6;
    else if (low.endsWith("b")) multiplier = 1e9;
    else if (low.endsWith("k")) multiplier = 1e3;
  } else if (/^rp\.?\s*/i.test(s)) {
    unit = "idr";
  } else if (low.endsWith("%")) {
    unit = "percent";
  } else if (/x$/.test(low)) {
    unit = "multiple";
  } else if (/months?$/.test(low)) {
    unit = "months";
  } else if (/bps$/.test(low)) {
    unit = "percent";
    multiplier = 0.01;
  }

  let numStr;
  if (unit === "idr") {
    numStr = s.replace(/^rp\.?\s*/i, "").replace(/[.,\s]/g, "");
  } else {
    numStr = s.replace(/[$,\s%a-zA-Z]+/g, "");
  }
  const value = Number(numStr) * multiplier;
  if (!Number.isFinite(value)) return null;
  return { raw: s, value, unit };
}

const MAX_SENTENCE_CHARS = 650;
const MAX_CLAIMS_TOTAL = 1200;

export function splitSentences(text) {
  return String(text || "")
    .slice(0, 60000)
    .replace(/\n+/g, ". ")
    .split(/(?<=[.!?])\s+|\s*\|\s*(?=[A-Z])/)
    .map((s) => s.trim().slice(0, MAX_SENTENCE_CHARS))
    .filter((s) => s.length >= 12);
}

export function extractKeywords(textLower) {
  const tokens = String(textLower || "")
    .replace(/[^a-z0-9\s-]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !STOPWORDS.has(w) && !/^\d+$/.test(w));
  return [...new Set(tokens)];
}

export function extractFiscalYears(sentence) {
  const hits = [...String(sentence || "").matchAll(/\b(?:FY\s*)?(20(?:1\d|2\d|30))\b/gi)].map((m) => m[1]);
  return [...new Set(hits)];
}

function detectFinanceDomain(sentenceLower, tokenStart, tokenEnd, unit) {
  const wStart = Math.max(0, tokenStart - 56);
  const wEnd = Math.min(sentenceLower.length, tokenEnd + 44);
  const win = sentenceLower.slice(wStart, wEnd);
  const relStart = tokenStart - wStart;
  const relEnd = tokenEnd - wStart;

  let best = null;
  let bestScore = Infinity;

  for (const dom of FINANCE_DOMAINS) {
    let unitAdj = 0;
    if (unit === "multiple") {
      unitAdj = dom.id === "leverage" || dom.id === "valuation_mult" ? -16 : 40;
    } else if (unit === "months") {
      unitAdj = dom.id === "emergency_runway" ? -20 : 40;
    } else if (unit === "usd" || unit === "idr") {
      unitAdj = dom.id === "monthly_spending" || dom.id === "cash_liquidity" || dom.id === "budget_amount" ? -12 : 35;
    } else if (unit === "percent") {
      if (dom.id === "monthly_spending" || dom.id === "emergency_runway" || dom.id === "leverage" || dom.id === "cash_liquidity") unitAdj = 35;
      else unitAdj = -6;
    }

    for (const kw of dom.keywords) {
      let pos = 0;
      while ((pos = win.indexOf(kw, pos)) !== -1) {
        const kwEnd = pos + kw.length;
        const charBefore = pos > 0 ? win[pos - 1] : " ";
        const charAfter = kwEnd < win.length ? win[kwEnd] : " ";
        if (/[a-z0-9]/.test(charBefore) || /[a-z0-9]/.test(charAfter)) {
          pos += 1;
          continue;
        }
        const dist = kwEnd <= relStart ? relStart - kwEnd : pos >= relEnd ? pos - relEnd + 4 : 0;
        const score = dist + unitAdj;
        if (score < bestScore) {
          bestScore = score;
          best = dom;
        }
        pos += kw.length;
      }
    }
  }
  return best;
}

/**
 * Computes TF-IDF-weighted cosine similarity between two claim context keyword sets.
 */
export function computeTfIdfCosine(kwA, kwB, idfMap) {
  if (!kwA.length || !kwB.length) return 0;
  const setB = new Set(kwB);
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (const w of kwA) {
    const idf = idfMap.get(w) || 1;
    normA += idf * idf;
    if (setB.has(w)) dot += idf * idf;
  }
  for (const w of kwB) {
    const idf = idfMap.get(w) || 1;
    normB += idf * idf;
  }
  if (normA === 0 || normB === 0) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

export function extractFinancialClaims(documents) {
  const claims = [];
  for (const doc of documents || []) {
    for (const pg of doc.pages || []) {
      const sentences = splitSentences(pg.text);
      for (const sentence of sentences) {
        if (claims.length >= MAX_CLAIMS_TOTAL) return claims;
        const low = sentence.toLowerCase();
        const years = extractFiscalYears(sentence);
        const isNonGaapSentence = /\b(non-gaap|adjusted|pro forma|excluding recurring|core operating)\b/i.test(low);
        const isGaapSentence = /\b(gaap|audited|form 10-k|statutory|prospectus|statement)\b/i.test(low) && !isNonGaapSentence;
        const hasCitationAnchor =
          /(?:note\s+\d|table\s+\d|item\s+\d|form\s+10-k|section\s+\d|fee\s+table|audited|prospectus|statement|appendix|schedule)/i.test(
            sentence
          );

        let m;
        FIN_NUM_RE.lastIndex = 0;
        while ((m = FIN_NUM_RE.exec(sentence)) !== null) {
          if (claims.length >= MAX_CLAIMS_TOTAL) return claims;
          const raw = m[1];
          const parsed = parseFinancialToken(raw);
          if (!parsed) continue;
          // Ignore itemized sub-component breakdowns introduced by "including ..." or "after ... acquired fund fees" inside a parent summary sentence
          const beforeSpan = low.slice(Math.max(0, m.index - 18), m.index);
          if (/(?:including|comprising|of which)\s+$/.test(beforeSpan)) {
            continue;
          }
          if (/(?:after|plus|and)\s+$/.test(beforeSpan) && /total annual expense ratio/.test(low)) {
            continue;
          }

          const dom = detectFinanceDomain(low, m.index, m.index + raw.length, parsed.unit);
          const winStart = Math.max(0, m.index - 46);
          const winEnd = Math.min(sentence.length, m.index + raw.length + 42);
          const keywords = extractKeywords(sentence.slice(winStart, winEnd).toLowerCase());

          claims.push({
            id: `fc_${claims.length + 1}`,
            docName: doc.name,
            docRole: doc.role || "reference",
            page: pg.page,
            unitLabel: pg.unitLabel || "Page",
            location: `${doc.name} (${pg.unitLabel || "Page"} ${pg.page})`,
            rawValue: parsed.raw,
            value: parsed.value,
            unit: parsed.unit,
            domainId: dom?.id || null,
            domainLabel: dom?.label || "Financial Metric",
            higherIsRosier: dom ? dom.higherIsRosier : true,
            keywords,
            fiscalYears: years,
            isNonGaap: isNonGaapSentence,
            isGaap: isGaapSentence,
            hasCitationAnchor,
            sentence
          });
        }
      }
    }
  }
  return claims;
}

function isSlideLike(claim) {
  return claim.docRole === "slides" || /deck|slide|factsheet|marketing|pitch|budget|plan/i.test(claim.docName);
}

/**
 * Pure transparent educational compound fee-drag calculation.
 * Never predicts or promises returns; illustrates mathematical compounding at a fixed hypothetical rate.
 */
export function computeCompoundFeeDrag(principal, years, hypotheticalGrowthPct, marketingFeePct, auditedFeePct) {
  const P = Math.max(100, Number(principal) || 10000);
  const Y = Math.max(1, Math.min(40, Math.round(Number(years) || 15)));
  const r = (Number(hypotheticalGrowthPct) || 7.0) / 100;
  const fLow = Math.max(0, Number(marketingFeePct) || 0) / 100;
  const fHigh = Math.max(0, Number(auditedFeePct) || 0) / 100;

  const series = [];
  for (let yr = 0; yr <= Y; yr++) {
    const lowVal = P * Math.pow(1 + r - fLow, yr);
    const highVal = P * Math.pow(1 + r - fHigh, yr);
    series.push({
      year: yr,
      marketingValue: Math.round(lowVal),
      auditedValue: Math.round(highVal),
      feeDragDollar: Math.round(lowVal - highVal)
    });
  }
  const final = series[series.length - 1];
  return {
    principal: P,
    years: Y,
    hypotheticalGrowthPct,
    marketingFeePct,
    auditedFeePct,
    feeSpreadBps: Math.round((fHigh - fLow) * 10000),
    finalMarketingValue: final.marketingValue,
    finalAuditedValue: final.auditedValue,
    totalFeeDragDollar: final.feeDragDollar,
    series
  };
}

/**
 * Runs full local financial disclosure, risk polarity, and regulatory red-flag audit.
 * Optionally attaches ML risk probabilities from `scoreDiscrepancyRisk` if provided.
 */
export function auditFinancialDocuments(documents, riskScorer = null) {
  const t0 = typeof performance !== "undefined" ? performance.now() : Date.now();
  const claims = extractFinancialClaims(documents);

  // Build corpus IDF map for TF-IDF semantic claim alignment
  const df = new Map();
  for (const c of claims) {
    for (const w of c.keywords) df.set(w, (df.get(w) || 0) + 1);
  }
  const idfMap = new Map();
  const N = Math.max(1, claims.length);
  for (const [w, count] of df.entries()) {
    idfMap.set(w, Math.log((N + 1) / (count + 1)) + 1);
  }

  const contradictions = [];
  const seenPairs = new Set();
  const seenSlideFixes = new Map();
  const MAX_CONTRADICTIONS = 60;

  // Group claims by unit for bounded O(N) performance
  const byUnit = new Map();
  for (const c of claims) {
    let b = byUnit.get(c.unit);
    if (!b) { b = []; byUnit.set(c.unit, b); }
    b.push(c);
  }

  for (const bucket of byUnit.values()) {
    if (contradictions.length >= MAX_CONTRADICTIONS) break;
    for (let i = 0; i < bucket.length && contradictions.length < MAX_CONTRADICTIONS; i++) {
      const a = bucket[i];
      for (let j = i + 1; j < bucket.length && contradictions.length < MAX_CONTRADICTIONS; j++) {
        const b = bucket[j];
        if (a.docName === b.docName) continue;

        // Fiscal-year separation guard: never flag FY2023 vs FY2025 as a contradiction!
        if (a.fiscalYears.length === 1 && b.fiscalYears.length === 1 && a.fiscalYears[0] !== b.fiscalYears[0]) {
          continue;
        }

        // Domain alignment check
        const sameDomain = Boolean(a.domainId && b.domainId && a.domainId === b.domainId);
        if (a.domainId && b.domainId && a.domainId !== b.domainId) continue;

        const cosine = computeTfIdfCosine(a.keywords, b.keywords, idfMap);
        if (!sameDomain && cosine < 0.28) continue;

        const deltaAbs = Math.abs(a.value - b.value);
        const denom = Math.max(Math.abs(a.value), Math.abs(b.value), 1e-6);
        const deltaPct = (deltaAbs / denom) * 100;

        // Filter out trivial rounding (e.g. 12.01% vs 12.0%, < 1.5% relative and < 0.15 pp absolute)
        if (deltaAbs === 0) continue;
        if (a.unit === "percent" && deltaAbs < 0.15 && deltaPct < 2.0) continue;
        if (a.unit !== "percent" && deltaPct < 1.5) continue;

        const pairKey = [a.location, a.rawValue, b.location, b.rawValue].sort().join("::");
        if (seenPairs.has(pairKey)) continue;
        seenPairs.add(pairKey);

        const aSlide = isSlideLike(a);
        const bSlide = isSlideLike(b);
        const draftClaim = aSlide && !bSlide ? a : bSlide && !aSlide ? b : a;
        const auditedClaim = draftClaim === a ? b : a;

        const slideFixKey = `${draftClaim.docName}|${draftClaim.page}|${draftClaim.rawValue}|${auditedClaim.rawValue}`;
        if (seenSlideFixes.has(slideFixKey)) continue;
        seenSlideFixes.set(slideFixKey, contradictions.length);

        // Determine if slide/marketing figure is rosier than audited ground truth
        const isOptimisticBias = draftClaim.higherIsRosier
          ? draftClaim.value > auditedClaim.value
          : draftClaim.value < auditedClaim.value;

        const isNonGaapDivergence = Boolean(draftClaim.isNonGaap && auditedClaim.isGaap);
        const metricTitle = draftClaim.domainId ? draftClaim.domainLabel : auditedClaim.domainId ? auditedClaim.domainLabel : "Financial Metric";

        const deltaFormatted =
          a.unit === "percent"
            ? `${deltaAbs.toFixed(2).replace(/\.00$/, "")} percentage points`
            : a.unit === "usd"
              ? `$${Math.round(deltaAbs).toLocaleString("en-US")}`
              : a.unit === "multiple"
                ? `${deltaAbs.toFixed(1)}x leverage gap`
                : a.unit === "months"
                  ? `${deltaAbs.toFixed(1)} months gap`
                  : `${deltaPct.toFixed(1)}% apart`;

        const item = {
          id: `fin_conflict_${contradictions.length + 1}`,
          kind: "numeric",
          domainId: draftClaim.domainId || auditedClaim.domainId || "general",
          metric: metricTitle,
          unit: a.unit,
          deltaAbs,
          deltaPct,
          deltaFormatted,
          isOptimisticBias,
          isNonGaapDivergence,
          semanticCosine: Number(cosine.toFixed(3)),
          claimA: draftClaim,
          claimB: auditedClaim,
          severity: deltaPct >= 10 || isNonGaapDivergence || draftClaim.domainId === "expense_ratio" ? "high" : "medium"
        };

        if (typeof riskScorer === "function") {
          item.mlRisk = riskScorer(item);
        }
        contradictions.push(item);
      }
    }
  }

  // Pass 2: Risk Disclosure Polarity Flips (Safe/No-Risk marketing claims vs. Going-Concern / Covenant / Hidden Fee risks)
  const riskClaims = [];
  for (const doc of documents || []) {
    for (const pg of doc.pages || []) {
      for (const sentence of splitSentences(pg.text)) {
        const low = sentence.toLowerCase();
        const isSafeClaim = /\b(no material\s+(?:covenant|liquidity|debt|credit)\s+risk|no near-term\s+covenant|zero\s+(?:entry|redemption)\s+fee|low volatility|no revolving debt risk|guaranteed return|risk-free)\b/i.test(low);
        const isHighRiskNote = /\b(substantial doubt|going concern|covenant compliance|covenant breach|high sector concentration|short-term redemption fee|material revolving debt|liquidity shortfall|default risk)\b/i.test(low);
        if (isSafeClaim || isHighRiskNote) {
          riskClaims.push({
            docName: doc.name,
            docRole: doc.role || "reference",
            page: pg.page,
            unitLabel: pg.unitLabel || "Page",
            location: `${doc.name} (${pg.unitLabel || "Page"} ${pg.page})`,
            polarity: isHighRiskNote ? "risk_present" : "safe_claim",
            rawValue: isHighRiskNote ? "Material risk disclosed" : "Claims low / zero risk",
            hasCitationAnchor: /(?:note\s+\d|section\s+\d|form\s+10-k|prospectus|statement)/i.test(low),
            sentence
          });
        }
      }
    }
  }

  const seenPolarity = new Set();
  for (let i = 0; i < riskClaims.length; i++) {
    for (let j = i + 1; j < riskClaims.length; j++) {
      const a = riskClaims[i];
      const b = riskClaims[j];
      if (a.docName === b.docName || a.polarity === b.polarity) continue;
      const pk = [a.docName, b.docName].sort().join("::riskpol");
      if (seenPolarity.has(pk)) continue;
      seenPolarity.add(pk);

      const draftClaim = a.polarity === "safe_claim" ? a : b;
      const auditedClaim = draftClaim === a ? b : a;
      const item = {
        id: `fin_conflict_${contradictions.length + 1}`,
        kind: "polarity",
        domainId: "risk_disclosure",
        metric: "Risk & Compliance Disclosure Flip",
        unit: "polarity",
        deltaAbs: 100,
        deltaPct: 100,
        deltaFormatted: "Opposite risk conclusion",
        isOptimisticBias: true,
        isNonGaapDivergence: false,
        semanticCosine: 0.78,
        claimA: draftClaim,
        claimB: auditedClaim,
        severity: "high"
      };
      if (typeof riskScorer === "function") {
        item.mlRisk = riskScorer(item);
      }
      contradictions.push(item);
    }
  }

  // Pass 3: Regulatory / Financial Honesty Red Flags & Uncited Slide Claims
  const redFlags = [];
  for (const doc of documents || []) {
    for (const pg of doc.pages || []) {
      for (const sentence of splitSentences(pg.text)) {
        const low = sentence.toLowerCase();
        if (/\b(guaranteed\s+return|risk-free\s+profit|cannot\s+lose|100%\s+safe\s+yield)\b/i.test(low)) {
          redFlags.push({
            type: "Promised / Guaranteed Return Red Flag",
            location: `${doc.name} (${pg.unitLabel || "Page"} ${pg.page})`,
            sentence,
            guidance: "Legitimate regulated financial disclosures cannot promise guaranteed investment returns. Verify regulatory status immediately."
          });
        } else if (/\b(non-gaap|adjusted\s+(?:operating|revenue|ebitda))\b/i.test(low) && !/\bgaap\b/i.test(low.replace(/non-gaap/gi, ""))) {
          redFlags.push({
            type: "SEC Reg G: Non-GAAP Metric Without Equal GAAP Anchor",
            location: `${doc.name} (${pg.unitLabel || "Page"} ${pg.page})`,
            sentence,
            guidance: "SEC Regulation G / Item 10(e) expects prominent GAAP reconciliation alongside adjusted figures. Cross-check Form 10-K GAAP statements."
          });
        }
      }
    }
  }

  const uncitedSlideClaims = claims.filter((c) => isSlideLike(c) && !c.hasCitationAnchor);
  const highSeverityCount = contradictions.filter((c) => c.severity === "high").length;
  const penalty = highSeverityCount * 18 + (contradictions.length - highSeverityCount) * 10 + Math.min(12, uncitedSlideClaims.length * 3);
  const integrityScore = Math.max(12, Math.min(100, 100 - penalty));
  const elapsedMs = Number(((typeof performance !== "undefined" ? performance.now() : Date.now()) - t0).toFixed(2));

  return {
    summary: {
      integrityScore,
      documentsScanned: (documents || []).length,
      totalPages: (documents || []).reduce((acc, d) => acc + (d.pages?.length || 0), 0),
      claimsExtracted: claims.length,
      contradictionsFound: contradictions.length,
      highSeverityCount,
      redFlagsCount: redFlags.length,
      uncitedCount: uncitedSlideClaims.length,
      elapsedMs
    },
    claims,
    contradictions,
    redFlags,
    uncitedSlideClaims
  };
}

/**
 * Reconciles a slide/marketing claim locally against the audited filing figure (immutable copy).
 */
export function applyFinancialReconciliation(documents, conflict) {
  if (!conflict || conflict.kind === "polarity") {
    return { documents, patch: null };
  }
  const targetDocName = conflict.claimA.docName;
  const targetPage = conflict.claimA.page;
  const oldVal = conflict.claimA.rawValue;
  const newVal = conflict.claimB.rawValue;
  let patched = false;
  let beforeSnippet = "";
  let afterSnippet = "";

  const nextDocs = documents.map((doc) => {
    if (doc.name !== targetDocName) return doc;
    return {
      ...doc,
      pages: doc.pages.map((pg) => {
        if (pg.page !== targetPage || patched) return pg;
        const idx = pg.text.indexOf(oldVal);
        if (idx === -1) return pg;
        patched = true;
        beforeSnippet = pg.text;
        const nextText = pg.text.slice(0, idx) + newVal + pg.text.slice(idx + oldVal.length);
        afterSnippet = nextText;
        return { ...pg, text: nextText };
      })
    };
  });

  if (!patched) return { documents, patch: null };
  return {
    documents: nextDocs,
    patch: {
      conflictId: conflict.id,
      metric: conflict.metric,
      docName: targetDocName,
      location: conflict.claimA.location,
      sourceLocation: conflict.claimB.location,
      beforeValue: oldVal,
      afterValue: newVal,
      beforeSnippet,
      afterSnippet
    }
  };
}
