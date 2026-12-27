/**
 * Bisik Ledger: 3 Realistic Synthetic Financial Disclosure Scenarios
 * 100% synthetic educational datasets (zero real private accounts or PII).
 * Modeled after real SEC Regulation G / Item 10(e) non-GAAP enforcement patterns,
 * retail ETF prospectus fee disclosures, and personal/student cashflow audits.
 */

export function loadCorporate10kScenario() {
  return {
    key: "corporate",
    title: "Corporate Investor Deck vs. Audited 10-K (Synthetic FY2025)",
    shortLabel: "Corporate 10-K",
    audience: "Retail investors & student equity analysts",
    feeDragDefaults: null,
    documents: [
      {
        name: "NovaGrid-Investor-Deck-FY2025.pptx",
        role: "slides",
        pages: [
          {
            page: 4,
            unitLabel: "Slide",
            text: "FY2025 Growth Highlights: Non-GAAP adjusted revenue growth accelerated to 42.5% year-over-year across grid storage contracts."
          },
          {
            page: 9,
            unitLabel: "Slide",
            text: "Profitability Momentum: Adjusted operating margin reached 19.4% after excluding recurring stock-based compensation and facility lease costs."
          },
          {
            page: 11,
            unitLabel: "Slide",
            text: "Fortress Balance Sheet: Net debt-to-equity leverage remains conservative at 1.2x with ample liquidity and no material covenant risk."
          }
        ]
      },
      {
        name: "NovaGrid-Form-10K-FY2025.pdf",
        role: "reference",
        pages: [
          {
            page: 47,
            unitLabel: "Page",
            text: "Item 7 Consolidated Results (Note 3, Form 10-K): Audited GAAP revenue growth was 28.1% year-over-year after deferring multi-year installation billings."
          },
          {
            page: 52,
            unitLabel: "Page",
            text: "Consolidated Statements of Operations (Table 4.1, Audited): GAAP operating margin was 8.6% including $14.2M in recurring employee equity and lease expenses."
          },
          {
            page: 84,
            unitLabel: "Page",
            text: "Note 11 Debt Facilities & Covenants (Audited): Total debt-to-equity leverage stands at 2.9x across senior credit facilities."
          },
          {
            page: 96,
            unitLabel: "Page",
            text: "Note 14 Liquidity & Going Concern Disclosure (Form 10-K): Management identifies substantial doubt regarding debt covenant compliance if operating cash falls below $18M in Q3."
          }
        ]
      }
    ]
  };
}

export function loadEtfProspectusScenario() {
  return {
    key: "etf",
    title: "ETF Marketing Factsheet vs. Statutory Prospectus (Synthetic)",
    shortLabel: "ETF Prospectus",
    audience: "First-time retail ETF & index fund investors",
    feeDragDefaults: {
      principal: 10000,
      years: 15,
      hypotheticalGrowthPct: 7.0,
      marketingFeePct: 0.35,
      auditedFeePct: 1.18
    },
    documents: [
      {
        name: "Meridian-ETF-Factsheet.pdf",
        role: "slides",
        pages: [
          {
            page: 1,
            unitLabel: "Slide",
            text: "Meridian Global AI & Dividend ETF Overview: Low-cost headline management fee expense ratio of 0.35% with zero redemption fee and low volatility."
          },
          {
            page: 2,
            unitLabel: "Slide",
            text: "Historical Risk Profile: Maximum historical drawdown remained contained at -11.4% with disciplined portfolio turnover of 18.0% annually."
          }
        ]
      },
      {
        name: "Meridian-Statutory-Prospectus.pdf",
        role: "reference",
        pages: [
          {
            page: 14,
            unitLabel: "Page",
            text: "Annual Fund Operating Expenses (Fee Table, Audited Prospectus): Total annual expense ratio reaches 1.18% after 0.54% acquired fund fees and 0.29% index licensing costs."
          },
          {
            page: 18,
            unitLabel: "Page",
            text: "Principal Risks & Shareholder Fees (Prospectus Section 4): Fund carries high sector concentration risk and up to 1.50% short-term redemption fee on shares held under 30 days."
          },
          {
            page: 22,
            unitLabel: "Page",
            text: "Audited Risk Table 2.4 (Prospectus): Peak-to-trough maximum historical drawdown measured -26.8% during rate tightening cycles."
          },
          {
            page: 29,
            unitLabel: "Page",
            text: "Portfolio Trading Activity (Audited Financial Highlights): Annual portfolio turnover rate was 74.5% of average portfolio value, increasing indirect brokerage drag."
          }
        ]
      }
    ]
  };
}

export function loadPersonalCashflowScenario() {
  return {
    key: "cashflow",
    title: "Personal Budget Plan vs. Q4 Bank Statement (Synthetic)",
    shortLabel: "Personal Cashflow",
    audience: "Students & households managing monthly cashflow",
    feeDragDefaults: null,
    documents: [
      {
        name: "Student-Monthly-Budget-Plan.md",
        role: "slides",
        pages: [
          {
            page: 1,
            unitLabel: "Slide",
            text: "Q4 Monthly Cashflow Target: Planned monthly spending outflow is $1,150 across rent, groceries, transit, and study tools."
          },
          {
            page: 2,
            unitLabel: "Slide",
            text: "Safety Buffer & Credit Summary: Emergency fund runway covers 6.0 months of expenses, with assumed card interest APR of 14.5% and no revolving debt risk."
          }
        ]
      },
      {
        name: "Q4-Bank-Card-Statement.csv",
        role: "reference",
        pages: [
          {
            page: 1,
            unitLabel: "Statement",
            text: "Audited Statement Summary (Oct-Dec Bank Ledger): Actual verified monthly spending outflow averaged $1,685 including $184 in recurring app subscriptions and dining delivery."
          },
          {
            page: 2,
            unitLabel: "Statement",
            text: "Emergency Cushion & Credit Statement (Table 1.2, Audited): At verified burn, emergency fund runway stands at 3.4 months. Revolving card statement carries 24.9% APR with material revolving debt interest drag."
          }
        ]
      }
    ]
  };
}
