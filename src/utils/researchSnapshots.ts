import type { ForecastInputs, ValuationOutput } from '../types/financial';
import type { ResearchBaseline } from './researchData';
import { convertSharePrice, isHistoricalQuote, isShareBasis, ShareBasis, validDate } from './researchPrices';
import { validateForecastInputs } from './dcfSolver';
import { calculateWithBasis, PriceAnchor, ValuationBasis, ValuationContext } from './valuationContext';
import { workbenchReport } from './workbenchReport';

export interface SnapshotSummary {
  valuePerShare: number;
  weighted: number;
  p10: number;
  p90: number;
  date: string;
  shareBasis: ShareBasis;
}

export interface ResearchSnapshot {
  schema: 1;
  modelVersion: string;
  baseline: ResearchBaseline;
  price: PriceAnchor;
  basis: ValuationBasis;
  inputs: ForecastInputs;
  simulation: ValuationContext['simulation'];
  valuation: ValuationOutput;
  summary: SnapshotSummary;
  note: string;
  markdown: string;
  revisionOf?: string;
}

export function summarizeResearch(context: ValuationContext): SnapshotSummary {
  const { valuation } = context;
  return {
    valuePerShare: valuation.valuePerShare, weighted: valuation.expectedValuePerShare, p10: valuation.monteCarlo.p10Price,
    p90: valuation.monteCarlo.p90Price, date: context.valuationDate, shareBasis: context.baseline.shareBasis,
  };
}

export function freezeResearch(context: ValuationContext, note = '', revisionOf?: string): ResearchSnapshot {
  return {
    schema: 1, modelVersion: context.modelVersion, baseline: context.baseline, price: context.price,
    basis: context.basis, inputs: context.inputs, simulation: context.simulation, valuation: context.valuation,
    summary: summarizeResearch(context), note, revisionOf, markdown: workbenchReport(context, undefined, note),
  };
}

export function readSnapshotSummary(value: unknown): value is SnapshotSummary {
  if (typeof value !== 'object' || value === null) return false;
  const row = value as SnapshotSummary;
  return [row.valuePerShare, row.weighted, row.p10, row.p90].every(Number.isFinite) && row.p10 <= row.p90
    && validDate(row.date) && isShareBasis(row.shareBasis);
}

function safeSourceLink(value: unknown) {
  if (typeof value !== 'string' || value.length > 2000) return false;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password;
  } catch { return false; }
}

function validFrozenOutput(value: ValuationOutput | undefined, summary: SnapshotSummary) {
  return !!value && value.valuePerShare === summary.valuePerShare
    && value.expectedValuePerShare === summary.weighted
    && value.monteCarlo?.p10Price === summary.p10 && value.monteCarlo?.p90Price === summary.p90
    && [value.netDebt, value.equityValue, value.pvExplicitFcff, value.pvTerminalValue].every(Number.isFinite)
    && Array.isArray(value.forecastYears) && value.forecastYears.length === 10
    && value.forecastYears.every((year, index) => year && year.year === index + 1
      && Number.isInteger(year.calendarYear) && Number.isFinite(year.revenue) && year.revenue > 0
      && [year.grossProfit, year.fcff, year.pvFcff, year.discountFactor, year.remainingFraction].every(Number.isFinite)
      && year.remainingFraction >= 0 && year.remainingFraction <= 1);
}

export function readResearchSnapshot(value: unknown, companyId: string): ResearchSnapshot | undefined {
  if (!value || typeof value !== 'object') return;
  const row = value as ResearchSnapshot;
  if (row.schema !== 1 || typeof row.modelVersion !== 'string' || row.baseline?.companyId !== companyId
    || typeof row.baseline.id !== 'string' || typeof row.baseline.sourceHash !== 'string'
    || !row.baseline.fields?.totalRevenue || !(Number(row.baseline.fields.totalRevenue.value) > 0)
    || !Number.isFinite(row.baseline.fields.totalRevenue.value)
    || !safeSourceLink(row.baseline.fields.totalRevenue.url)
    || !validDate(row.baseline.periodEnd) || !validDate(row.baseline.periodStart) || !readSnapshotSummary(row.summary)
    || row.baseline.shareBasis !== row.summary.shareBasis || typeof row.note !== 'string' || row.note.length > 3000
    || typeof row.markdown !== 'string' || row.markdown.length > 180_000 || row.price?.currency !== 'USD'
    || !['live','snapshot','historical','custom','filing'].includes(row.price.source)
    || (row.price.historicalQuote !== undefined && (!isHistoricalQuote(row.price.historicalQuote)
      || row.price.historicalQuote.companyId !== companyId))
    || !row.basis || ![row.basis.deliveries, row.basis.asp, row.basis.revenue, row.basis.shares, row.basis.price]
      .every(number => Number.isFinite(number) && number > 0)
    || !Number.isFinite(row.basis.netDebt) || row.price.price !== row.basis.price
    || !validFrozenOutput(row.valuation, row.summary)
    || (row.revisionOf !== undefined && typeof row.revisionOf !== 'string')) return;
  try { validateForecastInputs(row.inputs); } catch { return; }
  return row;
}

type Contribution = { label: string; amount: number };

export function compareResearch(before: ResearchSnapshot, after: ResearchSnapshot) {
  if (before.baseline.companyId !== after.baseline.companyId) throw new Error('场景须属于同一公司。');
  const normalize = (amount: number) => convertSharePrice(amount, before.summary.shareBasis, after.summary.shareBasis);
  const original = normalize(before.summary.valuePerShare);
  const current = after.summary.valuePerShare;
  const starting = normalize(calculateWithBasis(before.basis, before.inputs).valuePerShare);
  const effects: Contribution[] = [];
  const timed = (inputs: ForecastInputs, reference: ForecastInputs) =>
    ({ ...inputs, baseYear: reference.baseYear, elapsedYears: reference.elapsedYears });
  const modelChange = starting - original;
  if (modelChange !== 0) effects.push({ label: '原版结果与当前引擎', amount: modelChange });
  const basisAfter = { ...after.basis, netDebt: before.basis.netDebt, shares: after.basis.shares };
  const equityAdjustedShares = before.basis.shares / convertSharePrice(1, before.summary.shareBasis, after.summary.shareBasis);
  const financial = { ...basisAfter, shares: equityAdjustedShares };
  const asBefore = { ...before.basis, shares: equityAdjustedShares };
  const previousInputs = before.inputs;
  const nextInputs = timed(after.inputs, previousInputs);
  const priceWith = (basis: ValuationBasis, inputs: ForecastInputs) => calculateWithBasis(basis, inputs).valuePerShare;
  // Standalone effects use the old inputs. Mixed changes are reconciled below.
  const operatingRebase = priceWith(financial, timed(previousInputs, after.inputs)) - starting;
  effects.push({ label: '财报收入基准与折现日期', amount: operatingRebase });
  const groups: { label: string; patch: Partial<ForecastInputs> }[] = [
    { label: '收入增长与分部结构', patch: { volumeGrowthYears1to5: nextInputs.volumeGrowthYears1to5,
      volumeGrowthYears6to10: nextInputs.volumeGrowthYears6to10, aspGrowthYearly: nextInputs.aspGrowthYearly,
      revenueModel: nextInputs.revenueModel, segmentAnchors: nextInputs.segmentAnchors,
      segments: nextInputs.segments?.map(segment => ({ ...segment,
        margin: previousInputs.segments?.find(old => old.id === segment.id)?.margin ?? segment.margin })) } },
    { label: '毛利率', patch: { targetGrossMargin: nextInputs.targetGrossMargin,
      segments: previousInputs.segments?.map(segment => ({ ...segment,
        margin: nextInputs.segments?.find(next => next.id === segment.id)?.margin ?? segment.margin })) } },
    { label: '经营费用与税率', patch: { rdRatioOfRevenue: nextInputs.rdRatioOfRevenue, sgaRatioOfRevenue: nextInputs.sgaRatioOfRevenue, taxRate: nextInputs.taxRate } },
    { label: '资本开支、折旧与营运资本', patch: { capexRatioOfRevenue: nextInputs.capexRatioOfRevenue,
      depreciationRatioOfRevenue: nextInputs.depreciationRatioOfRevenue, deltaNwcRatioOfRevenue: nextInputs.deltaNwcRatioOfRevenue } },
    { label: '资本成本与终值', patch: { wacc: nextInputs.wacc, terminalGrowthRate: nextInputs.terminalGrowthRate, terminalRoic: nextInputs.terminalRoic } },
  ];
  for (const group of groups) effects.push({ label: group.label, amount: priceWith(asBefore, { ...previousInputs, ...group.patch }) - starting });
  effects.push({ label: '净债务', amount: (before.basis.netDebt - after.basis.netDebt) / equityAdjustedShares });
  effects.push({ label: '股数', amount: current - priceWith({ ...after.basis, shares: equityAdjustedShares }, after.inputs) });
  const total = current - original;
  effects.push({ label: '共同作用及其余模型变动', amount: total - effects.reduce((sum, row) => sum + row.amount, 0) });
  return { original, current, total, effects, unit: after.summary.shareBasis };
}
