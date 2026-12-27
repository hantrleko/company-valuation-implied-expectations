import { quoteSource } from '../industry/quoteSource';
import { useEffect, useRef, useState } from 'react';
import { ArrowUpRight, ChevronRight, CircleAlert, X } from 'lucide-react';
import { FY2025_EXPANSION } from '../data/raw/fy2025Expansion';
import { NVDA_DATA } from '../data/raw/nvdaData';
import { TSLA_DATA } from '../data/raw/tslaData';
import type { AuditedMetric, QuarterData } from '../types/financial';
import type { ValuationContext } from '../utils/valuationContext';
import { baselineLabel, listAnnualVersions, reportSources } from '../utils/researchData';
import { formatCurrency } from '../utils/formatters';

const METRIC_NAMES: Record<string, string> = {
  totalRevenue: '营业收入', costOfGoodsSold: '营业成本', operatingProfit: '营业利润', netIncome: '归属净利润',
  operatingCashFlow: '经营现金流', capex: '资本开支', cashAndEquivalents: '现金及现金等价物',
  shortTermInvestments: '短期投资', debtCurrent: '流动借款', debtNoncurrent: '非流动借款',
  sharesOutstanding: '期末普通股', basicWeightedShares: '基本加权平均股数', dilutedWeightedShares: '稀释加权平均股数',
  rdExpense: '研发费用', sgaExpense: '销售及管理费用', depreciationAmortization: '折旧及摊销',
  depreciationExpense: '折旧费用（附注口径）', depreciationAmortizationImpairment: '折旧、摊销及减值（合并值）',
  accountsReceivable: '应收账款', inventory: '存货', accountsPayable: '应付账款',
  financeLeaseLiabilities: '融资租赁负债', financeLeaseCurrent: '流动融资租赁负债',
  financeLeaseNoncurrent: '非流动融资租赁负债', operatingLeaseCurrent: '流动经营租赁负债',
  operatingLeaseNoncurrent: '非流动经营租赁负债', grossProfitDerived: '毛利', cashFlowDerived: '经营现金流减资本开支',
  marketCap: '输入价格对应的权益价值', netDebt: '净债务桥', totalDebt: '借款及已确认融资租赁', cashAndInvestments: '现金及短期投资合计', totalGrossMargin: '基准综合毛利率',
  deliveries: '基准出货或交付量', asp: '基准单价', forecastDepreciation: '预测折旧占收入比', terminalRoic: '终值投入资本回报率',
};

export function getEvidenceGaps(context: ValuationContext, baseQuarter?: QuarterData) {
  const gaps: { id: string; title: string; impact: string }[] = [];
  if (context.historicalAvailability === 'unavailable') gaps.push({
    id: 'availability', title: '指定日期早于报告披露', impact: '结果只适用于假设场景，禁止标记为当时可得的历史估值。',
  });
  if (context.historicalAvailability === 'same-day-unverified') gaps.push({
    id: 'availability', title: '报价与披露发生在同一天', impact: '盘中先后顺序待核验，历史可得性尚未建立。',
  });
  if (baseQuarter?.totalRevenue.disclosure.evidenceKind === 'assumption') gaps.push({
    id: 'revenue', title: '用户已覆盖收入基准', impact: '改动进入估值起点。年度表同时列出公开披露值与用户输入。',
  });
  if (!context.price.observedAt) gaps.push({
    id: 'price', title: '报价交易时点未核验', impact: '输入价格可用于情景比较，历史可得性与报价新鲜度待确认。',
  });
  if (!context.baseline.debtIncludesFinanceLeases && context.baseline.fields.financeLeaseLiabilities?.value == null) gaps.push({
    id: 'lease', title: '融资租赁负债缺少单独金额', impact: '净债务桥采用已确认借款。可输入增量负债范围，估算对每股价值的影响。',
  });
  gaps.push({ id: 'shares', title: '股数采用报告期末口径', impact: '对应同一基准的估值分母。实时股本或稀释调整仍需另行核对。' });
  if (context.company.id === 'tsla' && context.baseline.fields.depreciationAmortization?.value == null) gaps.push({
    id: 'depreciation', title: 'TSLA 纯折旧摊销仍待拆分', impact: '合并现金流科目含减值。已保存原披露值，预测折旧继续使用独立假设。',
  });
  return gaps;
}

interface EvidenceRow {
  key: string;
  value: number | null;
  oldValue?: number;
  unit: string;
  kind: 'reported' | 'derived' | 'assumption' | 'unverified';
  source?: { url?: string; location: string; accession?: string; filed?: string; period: string };
  sourceIds?: string[];
  explanation?: string;
}

const KIND_NAMES = {
  reported: '原始披露', derived: '派生计算', assumption: '用户假设', unverified: '待核验',
};

const num = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 4 });
const displayNumber = (value?: number | null) => value == null ? '—' : num.format(value);
const unitLabel = (unit: string) => unit === 'USD million' ? '百万美元' : unit === 'million shares' ? '百万股' : unit;

function filingLocation(key: string, companyId: string, fiscalYear: number) {
  if (key.startsWith('financeLease') || key.startsWith('operatingLease')) {
    if (companyId === 'nvda') return 'Note 17 · Leases';
    return companyId === 'tsla' ? `Note ${fiscalYear === 2024 ? 11 : 10} · Leases` : '租赁附注';
  }
  if (key === 'debtCurrent' || key === 'debtNoncurrent') {
    return companyId === 'nvda' ? 'Note 11 · Debt' : companyId === 'tsla' ? `Note ${fiscalYear === 2024 ? 10 : 9} · Debt` : '合并资产负债表及债务附注';
  }
  if (key === 'depreciationExpense') return '固定资产附注';
  if (['operatingCashFlow','capex','depreciationAmortization','depreciationAmortizationImpairment'].includes(key)) return '合并现金流量表';
  if (['totalRevenue','costOfGoodsSold','operatingProfit','netIncome','rdExpense','sgaExpense','basicWeightedShares','dilutedWeightedShares'].includes(key)) return '合并损益表';
  return '合并资产负债表';
}

function makeRows(context: ValuationContext, baseQuarter?: QuarterData): EvidenceRow[] {
  const { companyId, fiscalYear, fields, periodEnd } = context.baseline;
  const originals = companyId === 'tsla' ? TSLA_DATA : companyId === 'nvda' ? NVDA_DATA : [];
  const old = context.baseline.periodKind === 'ttm' ? undefined
    : [...originals, ...FY2025_EXPANSION[companyId]].find(row => row.period === `${fiscalYear}-FY`);
  const oldMetric = (key: string) => {
    const metric = old?.[key as keyof QuarterData] as AuditedMetric<number> | undefined;
    return typeof metric?.value === 'number' ? metric.value : undefined;
  };
  const rows: EvidenceRow[] = Object.entries(fields).map(([key, field]) => ({
    key, value: field.value, oldValue: key === 'cashAndEquivalents' ? undefined : oldMetric(key),
    unit: field.unit ?? (key === 'sharesOutstanding' ? 'million shares' : 'USD million'),
    kind: field.value === null ? 'unverified' : field.status === 'derived' || field.status === 'assumption' ? field.status : 'reported',
    sourceIds: field.sourceIds,
    source: 'tag' in field ? { url: field.url, location: `${filingLocation(key, companyId, fiscalYear)} · ${field.tag}`,
      accession: field.accession, filed: field.filed,
      period: field.start ? `${field.start} 至 ${field.end}` : `截至 ${field.end}` }
      : { url: fields.totalRevenue.url, location: filingLocation(key, companyId, fiscalYear),
        accession: fields.totalRevenue.accession, filed: context.baseline.availableFrom, period: `截至 ${periodEnd}` },
    explanation: key === 'depreciationAmortization' && companyId === 'tsla'
      ? '请对照同期公开的折旧费用附注和含减值的现金流合并值。此处保留空值。'
      : key.startsWith('financeLease') && field.value === null
        ? '该期 10-K 的经营租赁附注及标准标签未提供可独立核实的融资租赁负债金额。'
        : key === 'cashAndEquivalents' && old ? '旧记录含短期投资，可在现金及短期投资合计一行对照。' : undefined,
  }));
  rows.unshift({ key: 'netDebt', value: context.company.netDebt,
    oldValue: old ? old.totalDebt.value - old.cashAndEquivalents.value : undefined, unit: 'USD million', kind: 'derived',
    explanation: context.baseline.debtIncludesFinanceLeases ? '流动及非流动账面借款 − 现金及等价物 − 可独立抵扣的短期投资。已含融资租赁按账面借款计一次。'
      : companyId === 'tsla' ? '流动借款 + 非流动借款 + 融资租赁负债 − 现金及等价物 − 短期投资。经营租赁仍按经营费用处理。'
      : '流动借款 + 非流动借款 − 现金及等价物 − 短期投资。经营租赁仍按经营费用处理，融资租赁负债金额待确认。' });
  rows.push({ key: 'totalDebt', value: context.company.totalDebt, oldValue: companyId === 'tsla' ? oldMetric('totalDebt') : undefined,
    unit: 'USD million', kind: 'derived', explanation: '流动借款 + 非流动借款 + 已确认的融资租赁负债。' });
  rows.push({ key: 'cashAndInvestments', value: context.company.cashAndEquivalents, oldValue: oldMetric('cashAndEquivalents'),
    unit: 'USD million', kind: 'derived', explanation: '现金及等价物 + 可独立抵扣的短期投资。' });
  rows.push({ key: 'marketCap', value: context.company.marketCap, unit: 'USD million', kind: 'derived',
    explanation: `输入价格 × 截至 ${periodEnd} 的期末普通股数。` });
  rows.push({ key: 'grossProfitDerived', value: fields.totalRevenue.value! - fields.costOfGoodsSold.value!,
    oldValue: oldMetric('totalGrossProfit'), unit: 'USD million', kind: 'derived', explanation: '年度披露收入 − 年度披露营业成本。' });
  rows.push({ key: 'cashFlowDerived', value: fields.operatingCashFlow.value! - fields.capex.value!,
    oldValue: oldMetric('freeCashFlow'), unit: 'USD million', kind: 'derived', explanation: '经营现金流 − 资本开支。用于核对披露口径。' });
  if (baseQuarter) {
    const editable: { key: 'totalRevenue' | 'totalGrossMargin' | 'deliveries' | 'asp'; unit: string }[] = [
      { key: 'totalRevenue', unit: 'USD million' }, { key: 'totalGrossMargin', unit: '%' },
      { key: 'deliveries', unit: context.company.volumeUnitLabel }, { key: 'asp', unit: context.company.aspUnitLabel },
    ];
    editable.forEach(({ key, unit }) => {
      const metric = baseQuarter[key];
      const isAssumed = metric.disclosure.evidenceKind === 'assumption';
      if ((key === 'totalRevenue' || key === 'totalGrossMargin') && !isAssumed) return;
      if ((key === 'deliveries' || key === 'asp') && context.inputs.revenueModel === 'consolidated' && !isAssumed) return;
      const title = key === 'totalRevenue' ? '当前输入营业收入' : METRIC_NAMES[key];
      rows.unshift({ key: title, value: metric.value, oldValue: oldMetric(key), unit,
        kind: isAssumed ? 'assumption' : 'unverified', explanation: isAssumed
          ? '当前场景使用本地覆盖。公开披露保留在年度财报字段中。' : '原项目记录。年度财报标准标签尚未核实该经营指标。' });
    });
  }
  rows.push({ key: 'forecastDepreciation', value: (context.inputs.depreciationRatioOfRevenue ?? .03) * 100,
    unit: '%', kind: 'assumption', explanation: '预测折旧 = 预测营业收入 × 此处比例。' });
  rows.push({ key: 'terminalRoic', value: (context.inputs.terminalRoic ?? .15) * 100,
    unit: '%', kind: 'assumption', explanation: '终值再投资率 = 永续增长率 ÷ 终值投入资本回报率。' });
  return rows;
}

const SOURCE_LABELS = { live: '服务商报价', snapshot: '本地演示快照', custom: '情景价格', filing: '旧价格假设', historical: '历史收盘价' };
const AVAILABILITY_LABELS = {
  unavailable: '历史时点不可用', unverified: '历史可得性未知',
  'same-day-unverified': '同日顺序待核验', 'available-after-filing': '研究时点已公开',
};

export type EvidenceFilter = 'all' | 'valuation' | 'missing' | 'changed';

export function WorkbenchEvidence({ context, baseQuarter, filter, onFilter }: {
  context: ValuationContext; baseQuarter?: QuarterData; filter: EvidenceFilter; onFilter: (filter: EvidenceFilter) => void;
}) {
  const gaps = getEvidenceGaps(context, baseQuarter);
  const [showTable, setShowTable] = useState(() => typeof window === 'undefined' || window.matchMedia('(min-width: 721px)').matches);
  const [debt, setDebt] = useState({ low: '', high: '' });
  const modelKeys = ['netDebt','totalDebt','cashAndInvestments','marketCap','totalRevenue','sharesOutstanding','debtCurrent',
    'debtNoncurrent','cashAndEquivalents','shortTermInvestments','forecastDepreciation','terminalRoic','financeLeaseLiabilities'];
  const versions = context.baseline.periodKind === 'ttm' ? [] : listAnnualVersions(context.company.id, context.baseline.fiscalYear)
    .filter(item => item.id !== context.baseline.id && item.availableFrom <= context.baseline.availableFrom);
  const older = versions[versions.length - 1];
  const rows = makeRows(context, baseQuarter).filter(row => filter === 'all'
    || (filter === 'valuation' && (modelKeys.includes(row.key) || row.kind === 'assumption'))
    || (filter === 'missing' && row.kind === 'unverified')
    || (filter === 'changed' && (row.oldValue !== undefined && row.value !== row.oldValue
      || older?.fields[row.key]?.value != null && older.fields[row.key].value !== row.value)));
  const [selected, setSelected] = useState<EvidenceRow | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const modal = dialog.current;
    if (selected && modal && !modal.open) modal.showModal();
    if (!selected && modal?.open) modal.close();
  }, [selected]);

  const { observedAt, fetchedAt, rawObservedAt, source, historicalQuote } = context.price;
  const hoursSinceTrade = observedAt ? (Date.parse(fetchedAt) - Date.parse(observedAt)) / 3_600_000 : NaN;
  const freshness = Number.isFinite(hoursSinceTrade) && hoursSinceTrade >= 0
    ? hoursSinceTrade > 24 ? '超过 24 小时' : '24 小时内' : '未知';

  return <section aria-labelledby="evidence-title" className="min-w-0 space-y-6">
    <div className="grid gap-4 lg:grid-cols-[1.25fr_1fr]">
      <article className="rounded-xl border border-slate-700/70 bg-slate-900/60 p-5">
        <h2 id="evidence-title" className="text-lg font-semibold">核验事项</h2>
        <ol className="mt-3 space-y-3">
          {gaps.map(gap => <li key={gap.id} className="flex items-start gap-3">
            <CircleAlert aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
            <div><strong className="text-sm font-medium">{gap.title}</strong><p className="mt-1 text-sm text-slate-400">{gap.impact}</p></div>
          </li>)}
        </ol>
      </article>
      <article className="rounded-xl border border-slate-700/70 bg-slate-900/60 p-5">
        <h2 className="text-lg font-semibold">财报与价格时点</h2>
        <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
          <dt className="text-slate-400">财年结束</dt><dd>{context.baseline.periodEnd}</dd>
          <dt className="text-slate-400">报告披露</dt><dd>{context.baseline.availableFrom}</dd>
          <dt className="text-slate-400">估值折现日</dt><dd>{context.valuationDate}</dd>
          <dt className="text-slate-400">历史可得性</dt><dd className={context.historicalAvailability === 'unavailable' ? 'text-amber-300' : ''}>{AVAILABILITY_LABELS[context.historicalAvailability]}</dd>
          <dt className="text-slate-400">价格来源</dt><dd>{SOURCE_LABELS[source]}</dd>
          <dt className="text-slate-400">交易时点</dt><dd>{observedAt || '未知'}{rawObservedAt && !observedAt && <small className="block break-all text-slate-400">服务商原值 {rawObservedAt}，时区待核验</small>}</dd>
          <dt className="text-slate-400">获取时间</dt><dd className="break-all">{source === 'live' ? fetchedAt : '不适用'}</dd>
          <dt className="text-slate-400">报价时效</dt><dd>{freshness}</dd>
          {historicalQuote && <><dt className="text-slate-400">收盘价原件</dt><dd><a className="wb-inline-link" href={quoteSource(historicalQuote.sourceUrl)}
            target="_blank" rel="noreferrer">查看报价</a> · {historicalQuote.shareBasis}</dd></>}
          <dt className="text-slate-400">模型版本</dt><dd>{context.modelVersion}</dd>
        </dl>
      </article>
    </div>
    <article className="rounded-xl border border-slate-700/70 bg-slate-900/60">
      <div className="flex flex-wrap items-start justify-between gap-2 p-5">
        <div><h2 className="text-lg font-semibold">来源与差异</h2><p className="mt-1 text-sm text-slate-400">{baselineLabel(context.baseline)} · 打开字段核对原始口径。</p></div>
        <span className="max-w-full break-all text-xs text-slate-400">{context.baselineId}</span>
      </div>
      <div className="wb-actions px-5 pb-3"><label className="wb-control"><span>证据筛选</span><select aria-label="证据筛选" value={filter}
        onChange={event => onFilter(event.target.value as EvidenceFilter)}>
        <option value="all">全部字段</option><option value="valuation">影响当前估值</option><option value="missing">待核验</option><option value="changed">有数据变更</option>
      </select></label></div>
      <div className="wb-evidence-cards">{rows.map(row => <button type="button" key={row.key} className="wb-evidence-card" onClick={() => setSelected(row)}>
        <span>{METRIC_NAMES[row.key] || row.key}</span><strong>{displayNumber(row.value)} {unitLabel(row.unit)}</strong>
        <small>{KIND_NAMES[row.kind]}{row.source ? ` · ${row.source.filed}` : ''}</small></button>)}</div>
      <details className="wb-evidence-table" open={showTable} onToggle={event => setShowTable(event.currentTarget.open)}><summary>完整来源表</summary>
      <div className="max-w-full overflow-x-auto" tabIndex={0} role="region" aria-label="可横向滚动的年度来源表">
        <table className="w-full min-w-[640px] text-left text-sm">
          <thead className="text-slate-400"><tr className="border-y border-slate-700/70"><th scope="col" className="px-5 py-3">字段</th><th scope="col">状态</th><th scope="col" className="text-right">旧记录</th><th scope="col" className="text-right">来源 / 模型值</th><th scope="col" className="px-5 text-right">差值</th></tr></thead>
          <tbody>{rows.map(row => <tr key={row.key} className="border-b border-slate-800 last:border-b-0 hover:bg-slate-800/40">
            <th scope="row" className="sticky left-0 bg-slate-900 px-5 py-2.5 font-medium"><button type="button" onClick={() => setSelected(row)} className="inline-flex items-center gap-2 text-left hover:text-cyan-200">{METRIC_NAMES[row.key] || row.key}<ChevronRight aria-hidden="true" className="h-3.5 w-3.5 text-slate-400" /></button></th>
            <td className={row.kind === 'unverified' ? 'text-amber-300' : 'text-slate-300'}>{KIND_NAMES[row.kind]}</td>
            <td className="text-right tabular-nums text-slate-400">{displayNumber(row.oldValue)}</td>
            <td className="text-right tabular-nums">{displayNumber(row.value)} <span className="text-xs text-slate-500">{unitLabel(row.unit)}</span></td>
            <td className="px-5 text-right tabular-nums">{displayNumber(row.value != null && row.oldValue != null ? row.value - row.oldValue : null)}</td>
          </tr>)}</tbody>
        </table>
      </div>
      </details>
    </article>
    {!context.baseline.debtIncludesFinanceLeases && context.baseline.fields.financeLeaseLiabilities?.value == null && <article className="wb-surface wb-debt-sensitivity">
      <h2>负债缺口对每股估值的影响</h2>
      <p className="wb-muted">输入尚待查实的额外负债范围，单位为百万美元。</p>
      <div className="wb-actions">{(['low','high'] as const).map((key, index) => <label key={key} className="wb-control">
        <span>{index ? '负债上限' : '负债下限'}</span><input type="number" min="0" step="any" value={debt[key]}
          onChange={event => setDebt({ ...debt, [key]: event.target.value })} /></label>)}</div>
      {debt.low !== '' && debt.high !== '' && <p role="status">{Number(debt.low) < 0 || Number(debt.high) < Number(debt.low)
        ? '请填写非负且顺序正确的区间。'
        : `每股估值 ${formatCurrency(context.valuation.valuePerShare - Number(debt.high) / context.basis.shares, '$', 2)} 至 ${formatCurrency(context.valuation.valuePerShare - Number(debt.low) / context.basis.shares, '$', 2)}`}</p>}
    </article>}
    <dialog ref={dialog} onClose={() => setSelected(null)} aria-labelledby="evidence-field-title" className="fixed inset-y-0 left-auto right-0 m-0 h-dvh max-h-dvh w-full max-w-lg overflow-y-auto border-l border-slate-700 bg-slate-900 p-6 text-slate-100 backdrop:bg-slate-950/75">
      {selected && <>
        <header className="flex items-start justify-between gap-4"><div>
          <p className="text-sm text-slate-400">{KIND_NAMES[selected.kind]}</p><h2 id="evidence-field-title" className="mt-1 text-xl font-semibold">{METRIC_NAMES[selected.key] || selected.key}</h2>
        </div><button type="button" autoFocus onClick={() => dialog.current?.close()} aria-label="关闭字段证据" className="rounded-md p-2 hover:bg-slate-800"><X aria-hidden="true" className="h-5 w-5" /></button></header>
        <dl className="mt-6 space-y-3 text-sm">
          <div><dt className="text-slate-400">来源 / 模型值</dt><dd className="text-lg tabular-nums">{displayNumber(selected.value)} {unitLabel(selected.unit)}</dd></div>
          <div><dt className="text-slate-400">旧记录</dt><dd>{displayNumber(selected.oldValue)} {unitLabel(selected.unit)}</dd></div>
          {selected.source && <>
            <div><dt className="text-slate-400">取数期间及披露日</dt><dd>{selected.source.period} · 披露于 {selected.source.filed}</dd></div>
            <div><dt className="text-slate-400">报告编号及来源位置</dt><dd className="break-words">{selected.source.accession}<br />{selected.source.location}</dd></div>
          </>}
          {selected.explanation && <div><dt className="text-slate-400">计算或处理说明</dt><dd>{selected.explanation}</dd></div>}
        </dl>
        {older?.fields[selected.key]?.value != null && <p className="mt-3 text-sm">先前申报 {older.availableFrom} · {displayNumber(older.fields[selected.key].value)}</p>}
        {selected.source?.url && <a className="mt-6 inline-flex items-center gap-1 text-sm text-cyan-200 hover:underline" href={selected.source.url} target="_blank" rel="noreferrer">打开 SEC 原始财报<ArrowUpRight aria-hidden="true" className="h-4 w-4" /></a>}
        {selected.sourceIds && selected.sourceIds.length > 1 && <ul className="mt-3 space-y-2">
          {selected.sourceIds.map(id => reportSources[id] && <li key={id}><a className="wb-inline-link" href={reportSources[id].url}
            target="_blank" rel="noreferrer">{reportSources[id].end} · {reportSources[id].form}</a></li>)}</ul>}
      </>}
    </dialog>
  </section>;
}
