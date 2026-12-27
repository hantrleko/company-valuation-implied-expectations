import { quoteSource } from '../industry/quoteSource';
import { comparisonAddress } from '../industry/batchTransfer';
import { facts } from '../industry/contract';
import { verifiedCloses } from '../industry/verifiedCloses';
import { useEffect, useMemo, useState } from 'react';
import { GitCompareArrows, X } from 'lucide-react';
import { COMPANIES } from '../data/companies';
import { HISTORICAL_DATA } from '../data/historicalData';
import type { Company, ForecastInputs, QuarterData } from '../types/financial';
import { formatCurrency, formatNumber, formatPercent } from '../utils/formatters';
import type { LiveQuoteItem } from '../utils/liveQuoteService';
import { applyResearchBaseline, baselineLabel, quartersAvailable, selectReportedAnnual, selectTrailingBaseline, trailingDataStatus } from '../utils/researchData';
import type { ResearchBaseline } from '../utils/researchData';
import { convertSharePrice, marketInstant } from '../utils/researchPrices';
import type { HistoricalQuote, ResearchTime } from '../utils/researchPrices';
import { createValuationContext } from '../utils/valuationContext';
import type { PriceAnchor, ValuationContext } from '../utils/valuationContext';
import { loadHistoryQuotes } from '../utils/workspaceBackup';

interface PeerDuelModalProps {
  activeContext: ValuationContext;
  isOpen: boolean;
  onClose: () => void;
  initialCompanyA: Company;
  defaultInputsMap: Record<string, ForecastInputs>;
  liveQuotes: Record<string, LiveQuoteItem>;
  onSelectCompanyInLab: (company: Company) => void;
}

interface PeerProfile {
  company: Company;
  baseline?: ResearchBaseline;
  context?: ValuationContext;
  revenueGrowth: number | null;
  price?: PriceAnchor;
  note?: string;
}

const money = (amount: number) => formatCurrency(amount, '$', 2);

function revenueGrowth(companyId: string, baseline: ResearchBaseline, asOf?: ResearchTime) {
  let previous: ResearchBaseline | null = null;
  if (baseline.periodKind === 'ttm') {
    const quarters = quartersAvailable(companyId, asOf);
    const last = quarters.find(row => row.end === baseline.periodEnd);
    const comparable = last && quarters.find(row => row.fiscalYear === last.fiscalYear - 1 && row.quarter === last.quarter);
    if (comparable) previous = selectTrailingBaseline(companyId, comparable.end, asOf).baseline;
  } else {
    previous = selectReportedAnnual(companyId, baseline.fiscalYear - 1, asOf).baseline;
  }
  const priorRevenue = previous?.fields.totalRevenue?.value;
  const revenue = baseline.fields.totalRevenue?.value;
  return priorRevenue && revenue != null ? revenue / priorRevenue - 1 : null;
}

function documentedQuote(companyId: string, researchTime: ResearchTime, quotes: HistoricalQuote[]) {
  const cutoff = marketInstant(researchTime);
  return quotes.find(quote => quote.companyId === companyId && quote.sessionDate === researchTime.date
    && (!cutoff || Date.parse(quote.observedAt) <= Date.parse(cutoff)));
}

function selectPeerPrice(company: Company, baseline: ResearchBaseline, active: ValuationContext, primary: boolean,
  quotes: HistoricalQuote[], manual: string, liveQuote?: LiveQuoteItem): PriceAnchor | undefined {
  if (manual.trim()) {
    const price = Number(manual);
    return Number.isFinite(price) && price > 0 && price <= 1e7
      ? { price, source: 'custom', currency: 'USD', fetchedAt: '', observedAt: null } : undefined;
  }

  if (active.researchTime) {
    if (primary && active.price.source === 'custom') return active.price;
    const candidates = primary && active.price.historicalQuote ? [active.price.historicalQuote, ...quotes] : quotes;
    const quote = documentedQuote(company.id, active.researchTime, candidates);
    if (!quote) return;
    return {
      price: convertSharePrice(quote.price, quote.shareBasis, baseline.shareBasis),
      source: 'historical', currency: 'USD', fetchedAt: '', observedAt: quote.observedAt, historicalQuote: quote,
    };
  }

  if (primary) return active.price;
  return {
    price: liveQuote?.price ?? company.currentStockPrice, observedAt: liveQuote?.observedAt ?? null,
    fetchedAt: liveQuote?.fetchedAt ?? '', currency: 'USD', source: liveQuote?.source ?? 'snapshot',
  };
}

function valuationQuarter(companyId: string, baseline: ResearchBaseline, active?: ValuationContext): QuarterData | undefined {
  const rows = HISTORICAL_DATA[companyId] || [];
  const template = rows.find(row => row.period === `${baseline.fiscalYear}-FY`)
    ?? rows.find(row => row.isAnnual) ?? rows[0];
  if (!template) return;
  const quarter = applyResearchBaseline(template, baseline);
  if (!active) return quarter;
  const current = active.basis;
  return {
    ...quarter, deliveries: { ...quarter.deliveries, value: current.deliveries },
    asp: { ...quarter.asp, value: current.asp },
    totalRevenue: { ...quarter.totalRevenue, value: current.revenue },
  };
}

function peerProfile(company: Company, active: ValuationContext, inputs: ForecastInputs | undefined,
  quotes: HistoricalQuote[], manual: string, liveQuote?: LiveQuoteItem): PeerProfile {
  const primary = company.id === active.company.id;
  const asOf = active.researchTime;
  const rolling = !primary && active.baseline.periodKind === 'ttm' ? trailingDataStatus(company.id, asOf) : undefined;
  const baseline = primary ? active.baseline
    : active.baseline.periodKind === 'ttm' ? rolling?.complete ?? undefined
      : selectReportedAnnual(company.id, active.baseline.fiscalYear, asOf).baseline ?? undefined;
  if (!baseline) return {
    company, revenueGrowth: null,
    note: active.baseline.periodKind === 'ttm' ? '当前研究时点缺少可用的完整滚动基准。' : '当前研究时点缺所选财年的可用申报。',
  };
  const profile: PeerProfile = { company, baseline, revenueGrowth: revenueGrowth(company.id, baseline, asOf) };
  if (rolling && rolling.latest.end !== baseline.periodEnd) {
    profile.note = `最近披露截至 ${rolling.latest.end}，对照采用较早的完整 TTM。`;
  }
  try {
    const price = selectPeerPrice(company, baseline, active, primary, quotes, manual, liveQuote);
    if (!price) return {
      ...profile, note: [profile.note, manual.trim() ? '请输入大于 0 且不超过 10,000,000 的价格。'
        : '缺同一研究日、时点可用的历史报价，可填该列情景价格。'].filter(Boolean).join(' '),
    };
    if (primary && !manual.trim() && price.price === active.price.price && price.source === active.price.source
      && price.observedAt === active.price.observedAt) return { ...profile, context: active, price };
    const quarter = valuationQuarter(company.id, baseline, primary ? active : undefined);
    const forecast = primary ? active.inputs : inputs;
    if (!quarter || !forecast) return { ...profile, price, note: '该公司缺少估值模型输入。' };
    const context = createValuationContext(company, quarter, forecast, baseline.fiscalYear, price,
      undefined, { baseline, researchTime: asOf, implied: primary ? active.implied : undefined });
    return { ...profile, context, price };
  } catch (failure) {
    return { ...profile, note: failure instanceof Error ? failure.message : '该列缺少完整估值输入。' };
  }
}

const sourceLabels: Record<PriceAnchor['source'], string> = {
  historical: '有来源的历史报价', custom: '情景价格', live: '接入报价', filing: '旧价格假设', snapshot: '演示快照',
};

function initialPair(first: string) {
  const left = COMPANIES.find(company => company.id === first) ?? COMPANIES[0];
  return { left: left.id, right: COMPANIES.find(company => company.id !== left.id)?.id ?? '' };
}

export function PeerDuelModal({ activeContext, isOpen, onClose, initialCompanyA, defaultInputsMap, liveQuotes, onSelectCompanyInLab }: PeerDuelModalProps) {
  const [pair, setPair] = useState(() => initialPair(initialCompanyA.id));
  const [manualPrices, setManualPrices] = useState<Record<string, string>>({});
  useEffect(() => {
    if (isOpen) {
      setPair(initialPair(initialCompanyA.id));
      setManualPrices({});
    }
  }, [isOpen, initialCompanyA.id]);

  const quotes = useMemo(() => isOpen && activeContext.researchTime
    ? [...loadHistoryQuotes(), ...verifiedCloses] : [], [isOpen, activeContext.researchTime]);
  const profiles = useMemo(() => !isOpen ? [] : [pair.left, pair.right].flatMap(id => {
    const company = COMPANIES.find(item => item.id === id);
    return company ? [peerProfile(company, activeContext, defaultInputsMap[id], quotes, manualPrices[id] ?? '', liveQuotes[id])] : [];
  }), [pair, isOpen, activeContext, defaultInputsMap, quotes, manualPrices, liveQuotes]);

  function select(side: 'left' | 'right', id: string) {
    const other = side === 'left' ? 'right' : 'left';
    setPair(previous => id === previous[other]
      ? { left: previous.right, right: previous.left }
      : { ...previous, [side]: id });
  }
  if (!isOpen) return null;

  const period = activeContext.baseline.periodKind === 'ttm' ? 'TTM' : `FY${activeContext.baseline.fiscalYear}`;
  const researchTime = activeContext.researchTime;
  const comparison = typeof window === 'undefined' ? null : comparisonAddress(new URL(window.location.href));
  const matched = facts.rows.find(row=>row.baselineId===activeContext.baseline.id);
  const aligned = matched && researchTime?.time;
  if (comparison && matched && researchTime?.time) {
    comparison.search = new URLSearchParams({axis:String(matched.axis),date:researchTime.date,time:researchTime.time}).toString();
  }
  const rows: { label: string; value: (item: PeerProfile) => string }[] = [
    { label: '营业收入（百万美元）', value: item => item.baseline ? formatNumber(item.baseline.fields.totalRevenue.value!) : '缺本期财报' },
    { label: `${period} 营收同比`, value: item => item.revenueGrowth === null ? '缺已核验上期' : formatPercent(item.revenueGrowth) },
    { label: `${period} 综合毛利率`, value: item => {
      const fields = item.baseline?.fields;
      const cost = fields?.costOfGoodsSold?.value;
      return cost == null || !fields?.totalRevenue?.value ? '待核验' : formatPercent(1 - cost / fields.totalRevenue.value);
    } },
    { label: '经营现金流减资本开支（百万美元）', value: item => {
      const ocf = item.baseline?.fields.operatingCashFlow?.value;
      const capex = item.baseline?.fields.capex?.value;
      return ocf == null || capex == null ? '待核验' : formatNumber(ocf - capex);
    } },
    { label: '每股基准 DCF', value: item => item.context ? money(item.context.valuation.valuePerShare) : '待核验' },
    { label: '基准 DCF 相对输入价差', value: item => item.context ? formatPercent(item.context.valuation.upsideToBase) : '待核验' },
    { label: '基准 DCF 折价率', value: item => item.context?.valuation.discountToBase != null
      ? formatPercent(item.context.valuation.discountToBase) : '不适用' },
    { label: '前五年隐含增长参数', value: item => item.context?.growth.value != null ? formatPercent(item.context.growth.value) : '无有效解或待核' },
  ];

  return <div className="wb-peer-panel wb-surface">
    <div className="wb-section-top">
      <div><h2 className="wb-with-icon"><GitCompareArrows size={17} /> 双公司对比 · {period}</h2>
        <p className="wb-muted">{researchTime
          ? `共同研究时点 ${researchTime.date}${researchTime.time ? ` ${researchTime.time}` : ''}（美东）`
          : '按各公司披露期末折现'}。财报期间列于表头。活动公司沿用工作台假设，其余公司使用默认假设。</p></div>
      <button type="button" className="wb-icon-button" aria-label="关闭公司对比" onClick={onClose}><X size={18} /></button>
    </div>
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      {(['left', 'right'] as const).map(side => {
        const label = side === 'left' ? '左侧公司' : '右侧公司';
        const profile = profiles.find(item => item.company.id === pair[side]);
        const id = pair[side];
        const value = manualPrices[id] ?? '';
        const invalid = Boolean(value.trim()) && !(Number(value) > 0 && Number(value) <= 1e7);
        return <div key={side} className="min-w-0 space-y-2 rounded-lg border border-slate-700/70 p-3">
          <label className="wb-control"><span>{label}</span>
            <select value={id} aria-label={label} onChange={event => select(side, event.target.value)}>
              {COMPANIES.map(company => <option key={company.id} value={company.id}>{company.ticker} · {company.chineseName}</option>)}
            </select></label>
          {profile?.baseline && <label className="wb-control"><span>情景价格（美元 / 股，选填）</span>
            <input aria-label={`${side === 'left' ? '左侧' : '右侧'}情景价格`} inputMode="decimal" value={value}
              aria-invalid={invalid} placeholder={profile.price ? String(profile.price.price.toFixed(2)) : '按本列股数口径输入'}
              onChange={event => setManualPrices(current => ({ ...current, [id]: event.target.value }))} />
          </label>}
          {profile?.note && <p className="wb-muted wb-wrap">{profile.note}</p>}
        </div>;
      })}
    </div>
    <div className="wb-table-scroll" tabIndex={0} role="region" aria-label="双公司比较数值表">
      <table className="wb-table wb-peer-table"><thead><tr><th scope="col">指标</th>
        {profiles.map(item => <th key={item.company.id} scope="col">{item.company.ticker}
          <small>{item.baseline ? baselineLabel(item.baseline) : '缺可用财报'}</small>
          {item.baseline && <small>期间 {item.baseline.periodStart} 至 {item.baseline.periodEnd}</small>}
          {item.price && <small>输入价 {money(item.price.price)} · {sourceLabels[item.price.source]}</small>}
          {item.price?.historicalQuote && <small><a className="wb-inline-link" href={quoteSource(item.price.historicalQuote.sourceUrl)}
            target="_blank" rel="noreferrer">报价来源</a> · {item.price.observedAt}</small>}
        </th>)}</tr></thead>
        <tbody>{rows.map(row => <tr key={row.label}><th scope="row">{row.label}</th>
          {profiles.map(item => <td key={item.company.id}>{row.value(item)}</td>)}</tr>)}</tbody>
      </table>
    </div>
    <p className="wb-muted">相对输入价差以输入价为分母，折价率以基准 DCF 为分母。</p>
    <div className="wb-actions">{profiles.map(item => <button className="wb-button" type="button" key={item.company.id}
      onClick={() => { onSelectCompanyInLab(item.company); onClose(); }}>打开 {item.company.ticker}</button>)}
      {comparison && <a className="wb-button" href={comparison.href} target="_blank" rel="noreferrer">
        {aligned ? '同日比较三家毛利份额' : '新建三家年度比较'} ↗
      </a>}
    </div>
  </div>;
}
