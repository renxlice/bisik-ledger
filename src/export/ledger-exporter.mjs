/**
 * Bisik Ledger: 4-Way Aligned Financial Diligence & Study Exporter
 * Generates Due Diligence Checklist (.md), Financial Literacy Anki CSV (.csv),
 * Reconciled Ledger Text (.md), and Reproducible Audit + ML Benchmark JSON (.json).
 * Educational analysis only (never personalized investment advice).
 */

function escapeCsvCell(val) {
  let s = String(val || "").replace(/\r?\n/g, " ");
  // Neutralize spreadsheet formula injection (=, +, -, @, tab, CR) in exported CSV cells
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  if (/[",]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

export function buildDiligenceChecklistMarkdown(report, title = "Bisik Ledger Financial Audit", appliedPatches = []) {
  const s = report.summary;
  const lines = [
    `# ${title}`,
    "",
    "> **Educational Disclaimer:** Local-first disclosure analysis only. Not personalized investment advice and makes no return guarantees. Independently verify figures with official SEC EDGAR filings, statutory prospectuses, or a licensed financial professional.",
    "",
    `- **Financial Integrity Score:** ${s.integrityScore} / 100`,
    `- **Documents Audited Locally:** ${s.documentsScanned} files (${s.totalPages} pages, ${s.claimsExtracted} numeric claims)`,
    `- **Open Discrepancies:** ${s.contradictionsFound} (${s.highSeverityCount} high severity)`,
    `- **Claims Reconciled Locally:** ${appliedPatches.length}`,
    `- **Local Audit Runtime:** ${s.elapsedMs} ms (0 bytes uploaded)`,
    "",
    "## Verification & Reconciliation Checklist",
    ""
  ];

  if (report.contradictions.length === 0 && appliedPatches.length === 0) {
    lines.push("- [x] Zero material cross-document numerical or risk-polarity contradictions flagged.");
  } else {
    for (const c of report.contradictions) {
      const riskStr = c.mlRisk ? ` | ML Material Risk: ${c.mlRisk.probabilityPct}% (${c.mlRisk.riskTier})` : "";
      lines.push(
        `- [ ] **[${c.severity.toUpperCase()}] ${c.metric}** (${c.deltaFormatted}${riskStr}): ` +
          `${c.claimA.location} states \`${c.claimA.rawValue}\` vs. ${c.claimB.location} records \`${c.claimB.rawValue}\`. Verify primary filing before relying on headline numbers.`
      );
    }
    for (const p of appliedPatches) {
      lines.push(
        `- [x] **[RECONCILED] ${p.metric}:** Aligned \`${p.beforeValue}\` -> \`${p.afterValue}\` at ${p.location} (verified against ${p.sourceLocation}).`
      );
    }
  }

  if (report.redFlags.length > 0) {
    lines.push("", "## Regulatory & Honesty Red Flags", "");
    report.redFlags.forEach((rf, i) => {
      lines.push(`${i + 1}. **${rf.type}** (${rf.location}): ${rf.guidance}`);
    });
  }

  lines.push(
    "",
    "## Limitations & What to Independently Verify",
    "",
    "1. **Scanned PDFs without OCR:** Image-only financial tables are not parsed locally; verify printed statements manually.",
    "2. **Currency & Accounting Basis Changes:** FX conversions (USD vs. EUR/IDR) or fiscal calendar changes require manual accounting review.",
    "3. **Complex Footnotes & Derivatives:** Off-balance-sheet contingencies, convertible debt triggers, and tax-lot wash sales require full filing inspection."
  );

  return lines.join("\n") + "\n";
}

export function buildFinancialAnkiCsv(report, appliedPatches = []) {
  const rows = [["Front", "Back", "Tags"]];

  for (const c of report.contradictions || []) {
    const riskNote = c.mlRisk ? ` ML Risk: ${c.mlRisk.probabilityPct}%.` : "";
    rows.push([
      `[Diligence Flag · ${c.metric}] What discrepancy exists between ${c.claimA.location} (${c.claimA.rawValue}) and ${c.claimB.location} (${c.claimB.rawValue})?`,
      `Audited source records ${c.claimB.rawValue} (${c.claimB.location}) vs. marketing claim ${c.claimA.rawValue} (${c.deltaFormatted}).${riskNote} Verify official filing footnotes before making any decision.`,
      `bisik-ledger risk-${c.severity}`
    ]);
  }

  for (const p of appliedPatches || []) {
    rows.push([
      `[Reconciled Figure · ${p.metric}] What is the verified filing figure for ${p.location}?`,
      `Audited figure: ${p.afterValue} (source: ${p.sourceLocation}), replacing marketing figure ${p.beforeValue}.`,
      "bisik-ledger reconciled-verified"
    ]);
  }

  for (const rf of report.redFlags || []) {
    rows.push([
      `[Red Flag · ${rf.type}] Why should investors check ${rf.location}?`,
      rf.guidance,
      "bisik-ledger regulatory-literacy"
    ]);
  }

  if (rows.length === 1) {
    rows.push([
      "[Financial Literacy] Why check statutory filings alongside marketing decks?",
      "Marketing summaries may emphasize Non-GAAP adjustments or omit acquired fund fees; always verify GAAP statements, fee tables, and risk footnotes.",
      "bisik-ledger literacy"
    ]);
  }

  return rows.map((r) => r.map(escapeCsvCell).join(",")).join("\n") + "\n";
}

export function buildReconciledLedgerMarkdown(documents, appliedPatches, title = "Bisik Ledger Reconciled Summary") {
  const lines = [
    `# ${title}`,
    "",
    `Reconciled Adjustments: ${appliedPatches.length}`,
    ""
  ];
  if (appliedPatches.length === 0) {
    lines.push("No claims reconciled yet. Click 'Reconcile to audited figure' in Tab 1 to generate a verified diff log and updated summary.");
    return lines.join("\n") + "\n";
  }
  lines.push("## Applied Disclosure Reconciliation Log", "");
  for (const p of appliedPatches) {
    lines.push(`- **${p.metric}** at ${p.location}: reconciled \`${p.beforeValue}\` -> \`${p.afterValue}\` (source: ${p.sourceLocation})`);
  }
  const patchedNames = new Set(appliedPatches.map((p) => p.docName));
  lines.push("", "## Reconciled Document Text (Audited Numbers Applied)", "");
  for (const doc of documents) {
    if (!patchedNames.has(doc.name)) continue;
    lines.push(`### ${doc.name}`, "");
    for (const pg of doc.pages || []) {
      lines.push(`[${pg.unitLabel || "Slide"} ${pg.page}]`);
      lines.push(pg.text, "");
    }
  }
  return lines.join("\n") + "\n";
}

export function buildLedgerJsonReport(report, appliedPatches = [], scenarioTitle = "Bisik Ledger Audit", evalSnapshot = null) {
  return JSON.stringify(
    {
      tool: "Bisik Ledger",
      disclaimer: "Educational financial disclosure analysis only. Not personalized investment advice.",
      scenario: scenarioTitle,
      privacy: "100% local in-browser (0 bytes uploaded)",
      summary: report.summary,
      appliedPatchesCount: appliedPatches.length,
      appliedPatches,
      contradictions: report.contradictions,
      redFlags: report.redFlags,
      evaluationSummary: evalSnapshot
        ? evalSnapshot.results.map((r) => ({
            method: r.shortName,
            precision: r.precision,
            recall: r.recall,
            f1: r.f1,
            fpr: r.fpr,
            brier: r.brier,
            avgMs: r.avgMs
          }))
        : null
    },
    null,
    2
  ) + "\n";
}
