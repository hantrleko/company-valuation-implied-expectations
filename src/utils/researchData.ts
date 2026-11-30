import generated from '../data/researchFacts.json';
import pilot from '../data/pilotBaselines.json';
import issuers from '../../data/sources/research-issuers.json';
import { AuditedMetric, BasePeriodMode, ForecastInputs, QuarterData } from '../types/financial';
import { dateInNewYork, HistoricalQuote, marketInstant, ResearchTime, ShareBasis, validDate } from './researchPrices';

export interface ReportSource {
  url: string;
  form: string;
  filed: string;
  acceptedAt: string | null;
  start: string;
  end: string;
  companyId: string;
}

export interface ResearchField {
  value: number | null;
  unit?: string;
  tag?: string;
  start?: string | null;
  end?: string;
  filed?: string;
  accession?: string;
  url?: string;
  status: string;
  sourceIds?: string[];
}

export interface ResearchBaseline {
  id: string;
  companyId: string;
  fiscalYear: number;
  periodStart: string;
  periodEnd: string;
  periodKind?: 'annual' | 'ttm';
  availableFrom: string;
  acceptedAt?: string | null;
  currency: string;
  securityUnit: string;
  shareBasis: ShareBasis;
  debtIncludesFinanceLeases?: boolean;
  fields: Record<string, ResearchField>;
  sourceHash: string;
  limitations: string[];
}

interface QuarterField {
  value: number;
  tag: string;
  start: string | null;
  sourceIds: string[];
  evidenceKind?: 'derived' | 'assumption';
  inlineFactIds?: string[];
  sourceHash?: string;
}

interface ReportPeriod {
  companyId: string;
  fiscalYear: number;
  quarter: number;
  start: string;
  end: string;
  form: string;
  filed: string;
  accession: string;
  acceptedAt: string | null;
  shareBasis: ShareBasis;
  url: string;
  fields: Record<string, QuarterField | null>;
  sourceHash?: string;
  reconciliation?: { start: string; reported: Record<string, number> };
}

export interface ReportedSegment {
  id: string;
  name: string;
  revenue: number;
  historicalGrossMargin?: number;
  driver: 'volume-price' | 'revenue';
}

type DisclosureEvent = { companyId: string; title: string; form: string; date: string; acceptedAt: string; sourceUrl: string; note: string };
const data = generated as unknown as {
  retrievedOn: string;
  retrievedByCompany: Record<string, string>;
  sourceHashes: Record<string, string>;
  sources: Record<string, ReportSource>;
  companies: Record<string, { annual: ReportPeriod[]; quarters: ReportPeriod[] }>;
  acceptedAt: Record<string, string>;
  segments: Record<string, { section: string; items: ReportedSegment[] }>;
  historyQuotes: HistoricalQuote[];
  disclosureEvents: DisclosureEvent[];
};

export const reportSources = data.sources;
export const sourceRetrievedOn = data.retrievedOn;
export const sourceRetrievedByCompany = data.retrievedByCompany;
export const filedHistoryQuotes = data.historyQuotes;
export const disclosureEvents = data.disclosureEvents;
export const nvdaSplit = issuers.nvda.shareSplit;

export const trailingFlowMetrics = ['totalRevenue', 'costOfGoodsSold', 'operatingProfit', 'operatingCashFlow', 'capex'];
const requiredValuationFields = ['totalRevenue', 'costOfGoodsSold', 'operatingProfit', 'operatingCashFlow', 'capex',
  'cashAndEquivalents', 'shortTermInvestments', 'debtCurrent', 'debtNoncurrent', 'sharesOutstanding'];
const unresolved: ResearchField = { value: null, status: 'unresolved' };

function toField(key: string, fact: QuarterField | null, end: string): ResearchField {
  if (!fact) return unresolved;
  const source = reportSources[fact.sourceIds[0]];
  return {
    ...fact, unit: key === 'sharesOutstanding' ? 'million shares' : 'USD million',
    end, filed: source.filed, accession: fact.sourceIds[0].split(':')[0],
    url: fact.inlineFactIds?.[0] ? `${source.url}#${encodeURIComponent(fact.inlineFactIds[0])}` : source.url,
    status: fact.evidenceKind ?? (fact.sourceIds.length > 1 ? 'derived' : 'source-matched'),
  };
}

function toBaseline(row: ReportPeriod): ResearchBaseline {
  const issuer = (issuers as Record<string, { limitations?: string[]; debtIncludesFinanceLeases?: boolean }>)[row.companyId];
  return {
    id: `${row.companyId}-FY${row.fiscalYear}-${row.accession}`, companyId: row.companyId, fiscalYear: row.fiscalYear,
    periodStart: row.start, periodEnd: row.end, periodKind: 'annual', availableFrom: row.filed, acceptedAt: row.acceptedAt,
    currency: 'USD', securityUnit: 'ordinary share', shareBasis: row.shareBasis, sourceHash: row.sourceHash ?? data.sourceHashes[row.companyId],
    debtIncludesFinanceLeases: issuer?.debtIncludesFinanceLeases,
    limitations: ['股数采用报告期末普通股。经营租赁留在经营口径。',
      ...(issuer?.limitations ?? [])],
    fields: Object.fromEntries(Object.entries(row.fields).map(([key, fact]) => [key, toField(key, fact, row.end)])),
  };
}

export function borrowingBridge(baseline: ResearchBaseline) {
  const amount = (key: string) => baseline.fields[key]?.value;
  const current = amount('debtCurrent'), longTerm = amount('debtNoncurrent');
  const cash = amount('cashAndEquivalents'), investments = amount('shortTermInvestments');
  if (current == null || longTerm == null || cash == null || investments == null) return;
  const totalDebt = current + longTerm + (baseline.debtIncludesFinanceLeases ? 0 : amount('financeLeaseLiabilities') ?? 0);
  const liquidAssets = cash + investments;
  return { totalDebt, liquidAssets, netDebt: totalDebt - liquidAssets };
}

const annual = Object.values(data.companies).flatMap(company => company.annual.map(toBaseline));
for (const row of pilot) {
  const baseline = { ...row, fields: row.fields as Record<string, ResearchField>, shareBasis: row.shareBasis as ShareBasis, periodKind: 'annual' as const,
    acceptedAt: data.acceptedAt[row.fields.totalRevenue.accession] ?? null };
  const index = annual.findIndex(item => item.id === row.id);
  if (index < 0) annual.push(baseline);
  else annual[index] = baseline;
}

export function listAnnualVersions(companyId: string, fiscalYear: number) {
  return annual.filter(item => item.companyId === companyId && item.fiscalYear === fiscalYear)
    .sort((a, b) => a.availableFrom.localeCompare(b.availableFrom));
}

export function fiscalYears(companyId: string) {
  return [...new Set(annual.filter(row => row.companyId === companyId && row.fiscalYear >= 2024)
    .map(row => row.fiscalYear))].sort((a, b) => b - a);
}

function publicDate(filed: string, acceptedAt?: string | null) {
  const accepted = acceptedAt && dateInNewYork(acceptedAt);
  return accepted && accepted > filed ? accepted : filed;
}

function availability(filed: string, acceptedAt: string | null | undefined, asOf?: ResearchTime) {
  if (!asOf) return 'available' as const;
  const availableDate = publicDate(filed, acceptedAt);
  if (availableDate < asOf.date) return 'available' as const;
  if (availableDate > asOf.date) return 'unavailable' as const;
  const cutoff = marketInstant(asOf);
  if (!cutoff || !acceptedAt || dateInNewYork(acceptedAt) !== filed) return 'same-day-unverified' as const;
  return Date.parse(acceptedAt) <= Date.parse(cutoff) ? 'available' as const : 'unavailable' as const;
}

export function isBaselinePublic(baseline: ResearchBaseline, asOf?: ResearchTime) {
  return availability(baseline.availableFrom, baseline.acceptedAt, asOf) === 'available';
}

export function disclosuresAvailable(companyId: string, asOf?: ResearchTime) {
  return disclosureEvents.filter(item => item.companyId === companyId
    && availability(item.date, item.acceptedAt, asOf) === 'available');
}

type Availability = ReturnType<typeof availability> | 'incomplete';
export type BaselineSelection = {
  baseline: ResearchBaseline | null;
  status: Availability;
  gaps: string[];
  disclosed?: ResearchBaseline;
};

export function selectReportedAnnual(companyId: string, fiscalYear: number, asOf?: ResearchTime, pinnedId?: string): BaselineSelection {
  const candidates = listAnnualVersions(companyId, fiscalYear).filter(item => !pinnedId || item.id === pinnedId);
  const available = candidates.filter(row => availability(row.availableFrom, row.acceptedAt, asOf) === 'available');
  const baseline = available[available.length - 1];
  if (!baseline) {
    const sameDay = candidates.some(row => availability(row.availableFrom, row.acceptedAt, asOf) === 'same-day-unverified');
    return { baseline: null, status: sameDay ? 'same-day-unverified' : 'unavailable', gaps: [] };
  }
  const gaps = requiredValuationFields.filter(key => baseline.fields[key]?.value == null);
  return { baseline, status: gaps.length ? 'incomplete' : 'available', gaps };
}

function comparePublications(a: Pick<ReportPeriod, 'filed' | 'acceptedAt'>, b: Pick<ReportPeriod, 'filed' | 'acceptedAt'>) {
  return publicDate(a.filed, a.acceptedAt).localeCompare(publicDate(b.filed, b.acceptedAt))
    || (a.acceptedAt ? Date.parse(a.acceptedAt) : 0) - (b.acceptedAt ? Date.parse(b.acceptedAt) : 0);
}

function published(row: ReportPeriod, asOf?: ResearchTime) {
  if (!asOf) return true;
  if (availability(row.filed, row.acceptedAt, asOf) !== 'available') return false;
  const sources = new Set(Object.values(row.fields).flatMap(field => field?.sourceIds ?? []));
  for (const id of sources) {
    const source = reportSources[id];
    if (!source || availability(source.filed, source.acceptedAt, asOf) !== 'available') return false;
  }
  return true;
}

export function quarterVersions(companyId: string, periodEnd: string, asOf?: ResearchTime) {
  return (data.companies[companyId]?.quarters ?? []).filter(row => row.end === periodEnd && published(row, asOf))
    .sort(comparePublications);
}

export function quartersAvailable(companyId: string, asOf?: ResearchTime) {
  const byEnd = new Map<string, ReportPeriod>();
  for (const row of data.companies[companyId]?.quarters ?? []) {
    const prior = byEnd.get(row.end);
    if (published(row, asOf) && (!prior || comparePublications(prior, row) <= 0)) byEnd.set(row.end, row);
  }
  return [...byEnd.values()].sort((a, b) => a.end.localeCompare(b.end));
}

export function latestQuarterWindow(companyId: string, asOf?: ResearchTime) {
  return quartersAvailable(companyId, asOf).slice(-8);
}

function continuousQuarter(before: ReportPeriod, after: ReportPeriod) {
  return Date.parse(after.start) - Date.parse(before.end) === 86_400_000;
}

export function selectTrailingBaseline(companyId: string, periodEnd: string, asOf?: ResearchTime, pinnedId?: string): BaselineSelection {
  const candidates = data.companies[companyId]?.quarters ?? [];
  const versions = candidates.filter(row => row.end === periodEnd);
  if (!versions.length) return { baseline: null, status: 'incomplete', gaps: [periodEnd] };
  if (!versions.some(row => published(row, asOf))) {
    const sameDay = versions.some(row => availability(row.filed, row.acceptedAt, asOf) === 'same-day-unverified');
    return { baseline: null, status: sameDay ? 'same-day-unverified' : 'unavailable', gaps: [] };
  }
  const prefix = `${companyId}-TTM-${periodEnd}-`;
  if (pinnedId && !pinnedId.startsWith(prefix)) return { baseline: null, status: 'incomplete', gaps: ['未找到所固定的财报版本'] };
  const rows = pinnedId?.startsWith(prefix)
    ? pinnedId.slice(prefix.length).split('.').map(id => candidates.find(row => row.accession === id && published(row, asOf)))
    : quartersAvailable(companyId, asOf).filter(row => row.end <= periodEnd).slice(-4);
  if (rows.length !== 4 || !rows.every((row): row is ReportPeriod => !!row) || rows[3].end !== periodEnd
    || rows.some((row, index) => index > 0 && !continuousQuarter(rows[index - 1], row))) {
    return { baseline: null, status: 'incomplete', gaps: ['需要四个连续、已公开的单季'] };
  }
  const last = rows[3];
  const fields = Object.fromEntries(Object.entries(last.fields).map(([key, fact]) => [key, toField(key, fact, last.end)]));
  for (const key of [...trailingFlowMetrics, 'netIncome', 'rdExpense', 'sgaExpense', 'depreciationAmortization']) {
    const facts = rows.map(row => row.fields[key]);
    fields[key] = facts.some(fact => !fact) ? unresolved : {
      ...toField(key, facts[3], last.end),
      value: facts.reduce((sum, fact) => sum + (fact?.value ?? 0), 0),
      tag: '四个可比单季加总', status: 'derived', start: rows[0].start,
      sourceIds: [...new Set(facts.flatMap(fact => fact?.sourceIds ?? []))],
    };
  }
  const gaps = requiredValuationFields.filter(key => fields[key]?.value == null);
  const publications = [...rows, ...rows.flatMap(row => Object.values(row.fields)
    .flatMap(field => field?.sourceIds.map(id => reportSources[id]) ?? []))].sort(comparePublications);
  const publication = publications[publications.length - 1];
  const disclosed: ResearchBaseline = {
    ...toBaseline(last), id: prefix + rows.map(row => row.accession).join('.'),
    availableFrom: publication.filed, acceptedAt: publication.acceptedAt,
    periodStart: rows[0].start, periodKind: 'ttm', fields,
    limitations: [...toBaseline(last).limitations, '滚动十二个月流量为四个单季加总，现金、债务和股数取最近季末。'],
  };
  return { baseline: gaps.length ? null : disclosed, disclosed, status: gaps.length ? 'incomplete' : 'available', gaps };
}

export function trailingDataStatus(companyId: string, asOf?: ResearchTime) {
  const rows = quartersAvailable(companyId, asOf).reverse();
  const latest = rows[0];
  if (!latest) return;
  const selection = selectTrailingBaseline(companyId, latest.end, asOf);
  let complete = selection.baseline;
  for (const row of rows.slice(1)) {
    if (complete) break;
    complete = selectTrailingBaseline(companyId, row.end, asOf).baseline;
  }
  const reported = latest.reconciliation;
  const reconciliation = reported ? Object.entries(reported.reported).flatMap(([key, value]) => {
    const inputs = rows.filter(row => row.start >= reported.start && row.end <= latest.end).map(row => row.fields[key]);
    if (inputs.length !== latest.quarter || inputs.some(item => !item)) return [];
    const summed = inputs.reduce((total, item) => total + item!.value, 0);
    return [{ key, summed, reported: value, delta: summed - value }];
  }) : [];
  return { latest, selection, complete, reconciliation };
}

export function defaultResearchPeriod(companyId: string): BasePeriodMode {
  const issuer = (issuers as Record<string, { defaultToTrailing?: boolean }>)[companyId];
  const latest = issuer?.defaultToTrailing ? trailingDataStatus(companyId)?.complete : undefined;
  return latest ? `TTM:${latest.periodEnd}` : '2025-FY';
}

export function validBasePeriod(value: unknown): value is BasePeriodMode {
  return typeof value === 'string' && (/^20\d{2}-FY$/.test(value)
    || (value.startsWith('TTM:') && validDate(value.slice(4))));
}

export function isSupportedBasePeriod(companyId: string, value: BasePeriodMode) {
  return value.startsWith('TTM:') ? Boolean(data.companies[companyId]?.quarters.find(row => row.end === value.slice(4)))
    : listAnnualVersions(companyId, Number(value.slice(0, 4))).length > 0;
}

export function chooseBaseline(companyId: string, period: BasePeriodMode, asOf?: ResearchTime, pinnedId?: string): BaselineSelection {
  return period.startsWith('TTM:') ? selectTrailingBaseline(companyId, period.slice(4), asOf, pinnedId)
    : selectReportedAnnual(companyId, Number(period.slice(0, 4)), asOf, pinnedId);
}

export function reportedSegments(baseline: ResearchBaseline) {
  if (baseline.periodKind === 'ttm') return undefined;
  const { accession, url } = baseline.fields.totalRevenue;
  const segments = data.segments[`${accession}:${baseline.fiscalYear}`];
  if (!segments || !url || segments.items.reduce((sum, item) => sum + item.revenue, 0) !== baseline.fields.totalRevenue.value) return undefined;
  return { ...segments, url };
}

export function alignReportedDrivers(inputs: ForecastInputs, baseline: ResearchBaseline, manualOverride = false): ForecastInputs {
  if (!inputs.segmentAnchors || !inputs.segments) return inputs;
  const segments = !manualOverride && reportedSegments(baseline);
  if (!segments || inputs.segments.length !== segments.items.length
    || !inputs.segments.every(item => segments.items.some(source => source.id === item.id))) {
    const { segments: _segments, segmentAnchors: _anchors, ...remaining } = inputs;
    return { ...remaining, revenueModel: 'consolidated' };
  }
  const revenue = baseline.fields.totalRevenue.value!;
  return { ...inputs, segments: inputs.segments.map(item => ({
    ...item, share: segments.items.find(source => source.id === item.id)!.revenue / revenue,
  })) };
}

export function applyResearchBaseline(row: QuarterData, baseline: ResearchBaseline): QuarterData {
  const revenue = baseline.fields.totalRevenue.value!;
  const cogs = baseline.fields.costOfGoodsSold.value!;
  const result = { ...row, periodLabel: baselineLabel(baseline), isAnnual: true };
  const setField = (key: keyof QuarterData, field: ResearchField) => {
    if (field.value == null || typeof result[key] !== 'object') return;
    const disclosure = {
      ...(result[key] as AuditedMetric<number>).disclosure,
      filingType: reportSources[field.sourceIds?.[0] ?? '']?.form.startsWith('8-K') ? '8-K' as const
        : reportSources[field.sourceIds?.[0] ?? '']?.form.startsWith('10-Q') ? '10-Q' as const : '10-K' as const,
      verified: field.status !== 'assumption', evidenceKind: field.status === 'derived' || field.status === 'assumption' ? field.status : 'reported' as const,
      filingDate: field.filed ?? baseline.availableFrom, accessionNumber: field.accession ?? '',
      secOrCninfoUrl: field.url ?? baseline.fields.totalRevenue.url ?? '',
      lineItem: field.tag ?? '', section: field.tag ?? '', quote: field.tag ?? '', verifiedAt: sourceRetrievedOn,
    };
    Object.assign(result, { [key]: { value: field.value, disclosure } });
  };
  for (const [key, field] of Object.entries(baseline.fields)) setField(key as keyof QuarterData, field);
  const derive = (value: number, tag: string) => ({ ...baseline.fields.totalRevenue, value, tag, status: 'derived' });
  setField('totalGrossProfit', derive(revenue - cogs, '营业收入减营业成本'));
  setField('totalGrossMargin', derive(100 * (revenue - cogs) / revenue, '综合毛利除以营业收入'));
  setField('operatingMargin', derive(100 * baseline.fields.operatingProfit.value! / revenue, '营业利润除以营业收入'));
  setField('operatingExpenses', derive(revenue - cogs - baseline.fields.operatingProfit.value!, '毛利减营业利润'));
  if (baseline.fields.operatingCashFlow?.value != null && baseline.fields.capex?.value != null) {
    setField('freeCashFlow', derive(baseline.fields.operatingCashFlow.value - baseline.fields.capex.value, '经营现金流减资本开支'));
  }
  const borrowing = borrowingBridge(baseline);
  if (borrowing) setField('totalDebt', derive(borrowing.totalDebt, '估值口径借款及已确认融资租赁'));
  return result;
}

export function asFiledHistory(companyId: string): QuarterData[] {
  const source = { filingType: '10-K' as const, filingDate: '', accessionNumber: '', secOrCninfoUrl: '',
    section: '', lineItem: '', reportedCurrency: 'USD' as const, quote: '暂无可核验的同口径字段。',
    verified: false, evidenceKind: 'unverified' as const };
  const empty = { value: Number.NaN, disclosure: source };
  const placeholder = { value: 1, disclosure: { ...source, quote: '合并收入预测的计算占位值。' } };
  const quarters = quartersAvailable(companyId).filter(row => row.fields.totalRevenue && row.fields.costOfGoodsSold && row.fields.operatingProfit);
  const financials = [...quarters, ...(data.companies[companyId]?.annual ?? [])];
  return financials.map((row, index) => {
    const isAnnual = index >= quarters.length;
    const period = `${row.fiscalYear}-${isAnnual ? 'FY' : `Q${row.quarter}`}`;
    const template: QuarterData = {
      period, periodLabel: period, isAnnual,
      deliveries: placeholder, asp: placeholder, unitCost: empty, automotiveRevenue: empty, otherRevenue: empty,
      totalRevenue: empty, costOfGoodsSold: empty, automotiveGrossProfit: empty, totalGrossProfit: empty,
      automotiveGrossMargin: empty, totalGrossMargin: empty, rdExpense: empty, sgaExpense: empty, operatingExpenses: empty,
      operatingProfit: empty, operatingMargin: empty, netIncome: empty, operatingCashFlow: empty, capex: empty,
      freeCashFlow: empty, depreciationAmortization: empty, accountsReceivable: empty, inventory: empty, accountsPayable: empty,
      cashAndEquivalents: empty, totalDebt: empty,
    };
    const result = applyResearchBaseline(template, toBaseline(row));
    return isAnnual ? result : { ...result, isAnnual, periodLabel: `FY${row.fiscalYear} Q${row.quarter} · ${row.end}` };
  });
}

export function baselineLabel(baseline: ResearchBaseline) {
  const period = baseline.periodKind === 'ttm' ? 'TTM' : `FY${baseline.fiscalYear}`;
  return `${period} · ${baseline.periodEnd}`;
}
