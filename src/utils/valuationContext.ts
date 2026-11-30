import baselines from '../data/pilotBaselines.json';
import { Company, ForecastInputs, QuarterData } from '../types/financial';
import { calculateBaseDCF, calculateForwardDCF, SIMULATION_CONFIG, solveBracketed } from './dcfSolver';
import { borrowingBridge, type ResearchBaseline } from './researchData';
import { dateInNewYork, HistoricalQuote, ResearchTime } from './researchPrices';

export const MODEL_VERSION = 'research-context-4';
export function getBaseline(companyId: string, fiscalYear: number) {
  const baseline = baselines.find(b => b.companyId === companyId && b.fiscalYear === fiscalYear);
  if (!baseline) throw new Error('Unsupported baseline');
  return baseline;
}
export function applyAnnualBaseline(companyId: string, rows: QuarterData[]): QuarterData[] {
  return rows.map(row => {
    if (!row.isAnnual || !['2024-FY', '2025-FY'].includes(row.period)) return row;
    const baseline = getBaseline(companyId, Number(row.period.slice(0, 4)));
    const result = { ...row, periodLabel: `FY${baseline.fiscalYear} · 截至${baseline.periodEnd}` };
    for (const [key, field] of Object.entries(baseline.fields)) {
      if (!(key in row) || field.value === null || !('tag' in field)) continue;
      (result as any)[key] = { value: field.value, disclosure: {
        filingType: '10-K', filingDate: field.filed, accessionNumber: field.accession,
        secOrCninfoUrl: field.url, section: `${field.tag}; ${field.start || 'instant'} → ${field.end}`,
        lineItem: field.tag, reportedCurrency: 'USD', quote: `SEC Company Facts: ${field.value} ${field.unit}.`,
        verified: true, evidenceKind: 'reported', verifiedAt: '2026-11-30'
      }};
    }
    const derived = (key: keyof QuarterData, value: number, formula: string) => {
      (result as any)[key] = { value, disclosure: { ...result.totalRevenue.disclosure,
        evidenceKind: 'derived', quote: formula } };
    };
    derived('totalGrossProfit', result.totalRevenue.value - result.costOfGoodsSold.value, 'Revenue - cost of revenue');
    derived('totalGrossMargin', 100 * result.totalGrossProfit.value / result.totalRevenue.value, 'Gross profit / revenue × 100');
    derived('operatingMargin', 100 * result.operatingProfit.value / result.totalRevenue.value, 'Operating income / revenue × 100');
    derived('operatingExpenses', result.totalGrossProfit.value - result.operatingProfit.value, 'Gross profit - operating income');
    derived('freeCashFlow', result.operatingCashFlow.value - result.capex.value, 'Operating cash flow - capital expenditure; not FCFF');
    const debt = baseline.fields.debtCurrent.value! + baseline.fields.debtNoncurrent.value!
      + (baseline.fields.financeLeaseLiabilities.value ?? 0);
    const debtFormula = companyId === 'tsla'
      ? '流动借款 + 非流动借款 + 融资租赁负债，经营租赁留在经营口径。'
      : '流动借款 + 非流动借款，融资租赁负债未独立确认，经营租赁留在经营口径。';
    derived('totalDebt', debt, debtFormula);
    return result;
  });
}

export interface PriceAnchor {
  price: number;
  observedAt: string | null;
  rawObservedAt?: string;
  fetchedAt: string;
  source: 'live' | 'snapshot' | 'custom' | 'filing' | 'historical';
  currency: 'USD';
  historicalQuote?: HistoricalQuote;
}

export type HistoricalAvailability = 'unverified' | 'unavailable' | 'same-day-unverified' | 'available-after-filing';
export interface ImpliedSettings { laterGrowth: number; fixedGrowth: number }
export interface ValuationBasis {
  revenue: number;
  deliveries: number;
  asp: number;
  netDebt: number;
  shares: number;
  price: number;
}

export function calculateWithBasis(basis: ValuationBasis, inputs: ForecastInputs) {
  return calculateBaseDCF(basis.deliveries, basis.asp, basis.revenue, inputs, basis.netDebt, basis.shares, basis.price);
}

export function estimateWithBasis(basis: ValuationBasis, inputs: ForecastInputs) {
  return calculateForwardDCF(basis.deliveries, basis.asp, basis.revenue, inputs, basis.netDebt, basis.shares, basis.price);
}

export function yearsFromPeriodEnd(periodEnd: string, valuationDate: string) {
  const base = new Date(periodEnd);
  const target = Date.parse(valuationDate);
  if (!Number.isFinite(target) || target < base.getTime()) throw new Error('研究日应晚于财报期末。');
  const anniversary = (year: number) => {
    const boundary = new Date(base);
    boundary.setUTCFullYear(base.getUTCFullYear() + year);
    if (boundary.getUTCMonth() !== base.getUTCMonth()) boundary.setUTCDate(0);
    return boundary.getTime();
  };
  for (let year = 1; year <= 10; year++) {
    const end = anniversary(year);
    if (target < end) {
      const start = anniversary(year - 1);
      return year - 1 + (target - start) / (end - start);
    }
  }
  throw new Error('研究日超出这份财报的十年预测期。');
}

function solveForPrice(basis: ValuationBasis, inputs: ForecastInputs, kind: 'growth' | 'margin', bounds: [number, number]) {
  const [low, high] = bounds;
  const withInput = (value: number) => kind === 'growth' ? { ...inputs, volumeGrowthYears1to5: value }
    : { ...inputs, targetGrossMargin: value };
  const priceFor = (value: number) => calculateWithBasis(basis, withInput(value)).valuePerShare;
  const value = solveBracketed(basis.price, low, high, priceFor, Math.max(.01, basis.price * .0001) / 2);
  if (!Number.isFinite(value)) {
    return { status: 'no-supported-solution' as const, value: null, residual: null, priceResidual: null, bounds };
  }
  const priceResidual = priceFor(value) - basis.price;
  return { status: 'solved' as const, value, residual: priceResidual * basis.shares, priceResidual, bounds };
}

export function createValuationContext(company: Company, quarter: QuarterData, inputs: ForecastInputs,
  fiscalYear: number, price: PriceAnchor, requestedValuationDate?: string,
  options?: { baseline?: ResearchBaseline; researchTime?: ResearchTime; implied?: ImpliedSettings }) {
  const baseline: ResearchBaseline = options?.baseline ?? getBaseline(company.id, fiscalYear) as ResearchBaseline;
  const fields = baseline.fields;
  const shares = fields.sharesOutstanding?.value;
  const borrowing = borrowingBridge(baseline);
  if (!shares || !borrowing) {
    throw new Error('估值所需期末股数、现金或借款尚待核验。');
  }
  const { totalDebt, netDebt, liquidAssets: cashAndEquivalents } = borrowing;
  const effectiveCompany = { ...company, sharesOutstanding: shares, netDebt, totalDebt, cashAndEquivalents,
    currentStockPrice: price.price, marketCap: price.price * shares, enterpriseValue: price.price * shares + netDebt };
  const elapsedYears = options?.researchTime ? yearsFromPeriodEnd(baseline.periodEnd, options.researchTime.date) : 0;
  const normalizedInputs = { ...inputs, baseYear: fiscalYear, elapsedYears };
  const warnings = [...baseline.limitations];
  const unresolved = Object.entries(fields).filter(([, field]) => field.value === null).map(([name]) => name);
  if (unresolved.length) warnings.push(`待核验基准字段 ${unresolved.join(', ')}`);
  const observedDate = price.observedAt && Number.isFinite(Date.parse(price.observedAt)) ? dateInNewYork(price.observedAt) : null;
  const comparisonDate = options?.researchTime?.date ?? requestedValuationDate ?? observedDate;
  const valuationDate = options?.researchTime?.date ?? baseline.periodEnd;
  const validatedResearch = Boolean(options?.baseline && options?.researchTime);
  const historicalAvailability: HistoricalAvailability = validatedResearch ? 'available-after-filing'
    : !comparisonDate ? 'unverified' : comparisonDate < baseline.availableFrom
      ? 'unavailable' : comparisonDate === baseline.availableFrom ? 'same-day-unverified' : 'available-after-filing';
  if (historicalAvailability === 'unavailable') warnings.push('LOOKAHEAD · 该报告在估值日期尚不可用。');
  if (historicalAvailability === 'same-day-unverified') warnings.push('报价和披露同日，先后顺序仍待核验。');
  if (!price.observedAt) warnings.push('价格交易时点待核验，计算使用情景价。');
  if (!quarter.totalRevenue.disclosure.verified) warnings.push('当前收入基准来自用户输入。');
  if (elapsedYears > 0) warnings.push('研究日折现线性折算剩余首期预测现金流。净债务和股数沿用所选基准期末。');
  const basis: ValuationBasis = { deliveries: quarter.deliveries.value, asp: quarter.asp.value,
    revenue: quarter.totalRevenue.value, netDebt, shares, price: price.price };
  const valuation = estimateWithBasis(basis, normalizedInputs);
  const implied = options?.implied ?? { laterGrowth: inputs.volumeGrowthYears6to10, fixedGrowth: .15 };
  const fixed = { ...normalizedInputs, volumeGrowthYears6to10: implied.laterGrowth };
  const growth = solveForPrice(basis, fixed, 'growth', [-.3, 1]);
  const margin = solveForPrice(basis, { ...fixed, volumeGrowthYears1to5: implied.fixedGrowth }, 'margin', [0, 1]);
  return { modelVersion: MODEL_VERSION, baselineId: baseline.id, baseline, valuationDate, historicalAvailability, price,
    inputs: normalizedInputs, company: effectiveCompany, valuation, growth, margin, implied, basis,
    researchTime: options?.researchTime, simulation: SIMULATION_CONFIG, warnings, investmentRatingEnabled: false };
}
export type ValuationContext = ReturnType<typeof createValuationContext>;

export function explainPrice(context: ValuationContext, growthRates?: number[]) {
  const { basis, inputs, implied } = context;
  const candidates = growthRates ?? [...new Set([-0.2, 0, .1, .2, .35, .5, .75, 1, implied.fixedGrowth])].sort((a, b) => a - b);
  return candidates.map(growth => {
    const fixed = { ...inputs, volumeGrowthYears1to5: growth, volumeGrowthYears6to10: implied.laterGrowth };
    const solved = solveForPrice(basis, fixed, 'margin', [0, 1]);
    return { growth, margin: solved.value, residual: solved.priceResidual };
  });
}
