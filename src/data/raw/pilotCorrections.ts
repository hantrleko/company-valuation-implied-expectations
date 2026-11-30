import { QuarterData } from '../../types/financial';

// Field-level corrections only. Unreviewed neighboring values remain unverified.
export function applyPilotCorrections(companyId: string, rows: QuarterData[]): QuarterData[] {
  return rows.map(row => {
    if (row.period !== '2025-Q1') return row;
    if (companyId === 'tsla') return { ...row, deliveries: {
      value: 336681,
      disclosure: { ...row.deliveries.disclosure, filingType: '8-K', filingDate: '2025-04-02',
        accessionNumber: '0001628280-25-016070',
        secOrCninfoUrl: 'https://www.sec.gov/Archives/edgar/data/1318605/000162828025016070/exhibit9911.htm',
        section: 'Q1 2025 production and deliveries table', lineItem: 'Total deliveries',
        quote: 'Total deliveries: 336,681 (table transcription).',
        verified: true, evidenceKind: 'reported', verifiedAt: '2026-11-30' }
    }};
    if (companyId === 'nvda') return { ...row, periodLabel: 'FY2026 Q1 · 截至2025-04-27（其他字段待核验）', totalGrossMargin: {
      value: 60.5,
      disclosure: { ...row.totalGrossMargin.disclosure, filingType: '公司业绩公告', filingDate: '2025-05-28',
        accessionNumber: '不适用：公司业绩公告',
        secOrCninfoUrl: 'https://investor.nvidia.com/news/press-release-details/2025/NVIDIA-Announces-Financial-Results-for-First-Quarter-Fiscal-2026/',
        section: 'Q1 Fiscal 2026 Summary / GAAP', lineItem: 'Gross margin',
        quote: 'GAAP gross margin: 60.5% (table transcription).',
        verified: true, evidenceKind: 'reported', verifiedAt: '2026-11-30' }
    }};
    return row;
  });
}
