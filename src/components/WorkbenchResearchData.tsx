import { useState } from 'react';
import { ArrowUpRight, CalendarDays, CircleAlert, FileUp } from 'lucide-react';
import { formatCurrency, formatNumber, formatPercent } from '../utils/formatters';
import { baselineLabel, BaselineSelection, borrowingBridge, disclosuresAvailable, isBaselinePublic, latestQuarterWindow, listAnnualVersions,
  quarterVersions, reportSources, ResearchBaseline, selectTrailingBaseline, sourceRetrievedByCompany, trailingDataStatus } from '../utils/researchData';
import { HistoricalQuote, parseHistoricalQuoteCsv, ResearchTime, securitySplit, validResearchTime } from '../utils/researchPrices';
import type { BasePeriodMode } from '../types/financial';
import { WorkbenchDialog } from './WorkbenchDialog';

const names: Record<string, string> = {
  totalRevenue: '营业收入', costOfGoodsSold: '营业成本', operatingProfit: '营业利润',
  operatingCashFlow: '经营现金流', capex: '资本开支', cashAndEquivalents: '现金', shortTermInvestments: '有价证券',
  debtCurrent: '流动借款', debtNoncurrent: '非流动借款', sharesOutstanding: '期末普通股数',
};

type TrailingStatus = NonNullable<ReturnType<typeof trailingDataStatus>>;
const number = (value: number | null | undefined) => value == null ? '待核验' : formatNumber(value);

function trailingMetrics(baseline?: ResearchBaseline | null): Record<string, string> {
  const field = (key: string) => baseline?.fields[key]?.value ?? null;
  const revenue = field('totalRevenue'), cogs = field('costOfGoodsSold');
  const cashFlow = field('operatingCashFlow'), capex = field('capex');
  return {
    '营业收入': number(revenue),
    '毛利率': revenue && cogs != null ? formatPercent((revenue - cogs) / revenue, 2) : '待核验',
    '营业利润': number(field('operatingProfit')),
    '经营现金流': number(cashFlow),
    '资本开支': number(capex),
    '经营现金流减资本开支': number(cashFlow == null || capex == null ? null : cashFlow - capex),
    '期末净债务': number(baseline && borrowingBridge(baseline)?.netDebt),
    '期末普通股数（百万股）': number(field('sharesOutstanding')),
  };
}

function TrailingDetails({ data, asOf, focusGap }: { data: TrailingStatus; asOf?: ResearchTime; focusGap?: boolean }) {
  const { latest, selection, complete, reconciliation } = data;
  const current = selection.disclosed;
  const currentMetrics = trailingMetrics(current);
  const completeMetrics = trailingMetrics(complete);
  const showPrevious = complete && complete.periodEnd !== latest.end;
  const versions = quarterVersions(latest.companyId, latest.end, asOf);
  return <div className="wb-trailing-details">
    {selection.gaps.length > 0 && <div className="wb-notice" aria-label="最新财季待核验字段">
      <strong>待核验 {selection.gaps.map(key => names[key] ?? key).join('、')}</strong>
      {selection.gaps.includes('sharesOutstanding') && <p>{latest.end} 的期末普通股数待正式披露核验。估值需要同一报告期末的实际流通普通股数。</p>}
      <a autoFocus={focusGap} className="wb-inline-link" target="_blank" rel="noreferrer" href={latest.url}>打开本期原始披露 <ArrowUpRight size={13} aria-hidden="true" /></a>
    </div>}
    {current && <><p className="wb-muted">{current.periodStart} 至 {current.periodEnd} · 四个单季加总 · 金额为百万美元</p>
      <div className="wb-table-scroll" tabIndex={0} role="region" aria-label="TTM 经营与期末数据">
        <table className="wb-table wb-trailing-table">
          <thead><tr><th scope="col">指标</th><th scope="col">{latest.end}</th>{showPrevious && <th scope="col">{complete.periodEnd}</th>}</tr></thead>
          <tbody>{Object.entries(currentMetrics).map(([label, value]) => <tr key={label}><th scope="row">{label}</th><td>{value}</td>
            {showPrevious && <td>{completeMetrics[label]}</td>}</tr>)}</tbody>
        </table>
      </div>
      <p className="wb-muted">取数与差分来源 {current.fields.totalRevenue?.sourceIds?.map(id => <a key={id} className="wb-inline-link mx-2"
        target="_blank" rel="noreferrer" href={reportSources[id].url}>{reportSources[id].end}</a>)}</p>
    </>}
    {reconciliation.length > 0 && <details className="wb-data-details" open={focusGap || undefined}>
      <summary>累计披露勾稽</summary>
      <p className="wb-muted">工作台采用各季原始披露加总。以下差额按单季加总减本期公开累计值计算，金额为百万美元。</p>
      <div className="wb-table-scroll" tabIndex={0} role="region" aria-label="累计披露差额"><table className="wb-table wb-trailing-table">
        <thead><tr><th scope="col">指标</th><th scope="col">逐季加总</th><th scope="col">披露累计</th><th scope="col">差额</th></tr></thead>
        <tbody>{reconciliation.map(row => <tr key={row.key}><th scope="row">{names[row.key] ?? row.key}</th>
          <td>{number(row.summed)}</td><td>{number(row.reported)}</td><td>{number(row.delta)}</td></tr>)}</tbody>
      </table></div>
    </details>}
    <div className="wb-actions" aria-label="本财季申报版本">
      {versions.map(row => <a key={row.accession} className="wb-inline-link" href={row.url} target="_blank" rel="noreferrer">
        {row.form} · {row.filed} <ArrowUpRight size={13} aria-hidden="true" /></a>)}
    </div>
  </div>;
}

export function TrailingDataNotice({ companyId, current, asOf, data, onSelect }: {
  companyId: string; current?: ResearchBaseline | null; asOf?: ResearchTime;
  data?: TrailingStatus; onSelect: (period: BasePeriodMode) => void;
}) {
  const [dialog, setDialog] = useState<'operations' | 'evidence'>();
  if (!data) return null;
  const { latest, selection, complete } = data;
  const gapNames = selection.gaps.map(key => names[key] ?? key);
  return <section className="wb-trailing-notice" aria-label="最新财务披露">
    <div>
      <p><strong>最新披露 {latest.end}</strong><span className="wb-muted"> · {latest.form} · {latest.filed}</span></p>
      <p className="wb-muted">当前估值基准 {current ? baselineLabel(current) : '待选可用基准'}
        {complete && complete.periodEnd !== current?.periodEnd ? ` · 最近完整 TTM ${complete.periodEnd}` : ''}</p>
      {gapNames.length > 0 && <p className="wb-amber"><CircleAlert size={14} aria-hidden="true" />{gapNames.join('、')}待核验</p>}
    </div>
    <div className="wb-actions">
      {selection.disclosed && <button type="button" className="wb-button wb-button-quiet" onClick={() => setDialog('operations')}>看本期经营数据</button>}
      {gapNames.length > 0 && <button type="button" className="wb-button wb-button-quiet" onClick={() => setDialog('evidence')}>
        {selection.gaps.includes('sharesOutstanding') ? '核验股数' : '查看缺口'}</button>}
      {complete && complete.id !== current?.id && <button type="button" className="wb-button" onClick={() => onSelect(`TTM:${complete.periodEnd}`)}>使用最新完整 TTM</button>}
    </div>
    <WorkbenchDialog key={companyId} open={!!dialog} title={dialog === 'evidence' ? '本期数据缺口' : '本期 TTM 经营数据'} onClose={() => setDialog(undefined)}>
      <TrailingDetails data={data} asOf={asOf} focusGap={dialog === 'evidence'} />
    </WorkbenchDialog>
  </section>;
}

export function ResearchTimeControl({ value, onChange }: { value?: ResearchTime; onChange: (next?: ResearchTime) => void }) {
  const [warning, setWarning] = useState('');
  function update(next?: ResearchTime) {
    if (next && !validResearchTime(next)) {
      setWarning('请选择有效的美东日期或时间。');
      return;
    }
    setWarning('');
    onChange(next);
  }
  return <div className="wb-time-controls">
    <label className="wb-control"><span><CalendarDays size={13} aria-hidden="true" /> 研究日（美东）</span>
      <input type="date" aria-label="研究日（美东）" value={value?.date ?? ''}
        onChange={event => update(event.target.value ? { date: event.target.value, time: value?.time } : undefined)} />
    </label>
    {value && <label className="wb-control"><span>美东时刻</span>
      <input type="time" aria-label="美东时刻" value={value.time ?? ''} step={1}
        onChange={event => update({ date: value.date, time: event.target.value || undefined })} />
    </label>}
    {warning && <p className="wb-field-error" role="alert">{warning}</p>}
  </div>;
}

export function ResearchPriceImport({ onImport }: { onImport: (rows: HistoricalQuote[]) => void }) {
  const [status, setStatus] = useState<{ text: string; error?: boolean }>();
  const load = async (file: File) => {
    try {
      if (file.size > 2_000_000) throw new Error('请导入不超过 2 MB 的价格 CSV。');
      const rows = parseHistoricalQuoteCsv(await file.text());
      onImport(rows);
      setStatus({ text: `已导入 ${rows.length} 个交易日的价格。` });
    } catch (error) {
      setStatus({ text: error instanceof Error ? error.message : '价格读取失败。', error: true });
    }
  };
  return <details className="wb-data-details">
    <summary>导入历史价格 CSV</summary>
    <p className="wb-muted">美元普通股的官方收盘价。时间戳需包含时区，价格按原始拆股口径记录。</p>
    <code className="wb-wrap">ticker,session_date,observed_at,price,share_basis,source_url</code>
    <p className="wb-muted">TSLA、AMD 填 as-filed。NVDA 使用 pre-June-2024-split 或 post-June-2024-split。AVGO 使用 pre-July-2024-split 或 post-July-2024-split。</p>
    <label className="wb-button wb-file-button"><FileUp size={15} /> 选择价格文件
      <input type="file" accept=".csv,text/csv" aria-label="选择历史价格 CSV" onChange={event => {
        const file = event.target.files?.[0];
        if (file) void load(file);
        event.target.value = '';
      }} />
    </label>
    {status && <p role={status.error ? 'alert' : 'status'} className={status.error ? 'wb-field-error' : 'wb-muted'}>{status.text}</p>}
  </details>;
}

export function BaselineNotice({ selection, missingPrice, calculationError, onEvidence, onCustom }: {
  selection: BaselineSelection; missingPrice: boolean; calculationError?: string; onEvidence: () => void; onCustom: () => void;
}) {
  const reason = missingPrice && selection.status === 'available' ? '此研究时点没有可用收盘价。'
    : selection.status === 'same-day-unverified' ? '财报与研究日同日，公开顺序待核验。'
      : selection.status === 'incomplete' ? `估值所需资料未齐。 ${selection.gaps.map(key => names[key] ?? key).join('、')}`
        : calculationError || '所选财报版本在这一研究时点尚未公开。';
  return <section className="wb-surface wb-unavailable" aria-label="估值可用性">
    <h2>当前时点的估值暂不可用</h2>
    <p>{reason}</p>
    <div className="wb-actions">
      <button className="wb-button" onClick={onEvidence}>查看财报版本与价格</button>
      {missingPrice && <button className="wb-button" onClick={onCustom}>输入情景价格</button>}
    </div>
  </section>;
}

export function ResearchPeriodEvidence({ companyId, period, asOf, selection, quote, trailing, onSelect }: {
  companyId: string; period: BasePeriodMode; asOf?: ResearchTime; selection: BaselineSelection;
  quote?: HistoricalQuote; trailing?: TrailingStatus; onSelect: (period: BasePeriodMode) => void;
}) {
  const quarterRows = latestQuarterWindow(companyId, asOf);
  const split = securitySplit(companyId);
  const versions = period.startsWith('TTM:') ? [] : listAnnualVersions(companyId, Number(period.slice(0, 4)));
  const events = disclosuresAvailable(companyId, asOf).filter(item =>
    item.form !== '8-K earnings release' || item.title.startsWith(`FY${period.slice(0, 4)} `));
  return <section className="wb-surface wb-period-evidence" aria-label="财报版本与滚动数据">
    <div className="wb-section-top"><div><h2>财报版本与滚动数据</h2><p className="wb-muted">底稿快照 {sourceRetrievedByCompany[companyId]} · USD 百万，股数为百万股</p></div></div>
    {trailing && <details className="wb-data-details"><summary>最新披露及 TTM 勾稽 · {trailing.latest.end}</summary>
      <TrailingDetails data={trailing} asOf={asOf} />
    </details>}
    {versions.length > 0 && <div className="wb-filing-list">
      {versions.map((item, index) => <article key={item.id}>
        <div><strong>{index === 0 ? '原始年度报告' : '后续比较列'}</strong>
          {item.id === selection.baseline?.id && <span className="wb-source-tag">采用</span>}
          <p className="wb-muted">{item.availableFrom} · {isBaselinePublic(item, asOf)
            ? `期末普通股 ${formatNumber(item.fields.sharesOutstanding?.value ?? NaN)} 百万股`
            : '该研究时点尚未采用'}</p>
          {item.acceptedAt && <p className="wb-muted">EDGAR 接收 {item.acceptedAt}</p>}
        </div>
        {item.fields.totalRevenue.url && <a className="wb-button wb-button-quiet" target="_blank" rel="noreferrer"
          href={item.fields.totalRevenue.url}>财报原件 <ArrowUpRight size={14} /></a>}
      </article>)}
    </div>}
    {events.length > 0 && <div className="wb-filing-list">
      {events.map(event => <article key={event.title}><div><strong>{event.title}</strong>
        <p className="wb-muted">{event.date} · {event.note}</p></div>
        <a className="wb-button wb-button-quiet" href={event.sourceUrl} target="_blank" rel="noreferrer">{event.form} <ArrowUpRight size={14} /></a></article>)}
    </div>}
    {split && <p className="wb-muted"><a className="wb-inline-link" href={split.sourceUrl} target="_blank" rel="noreferrer">
      {split.effectiveDate} 开盘起按 1 拆 {split.ratio} 股交易</a>。各版本股数保留原报告精度。</p>}
    {quote && <p className="wb-muted">{quote.sessionDate} 收盘 {formatCurrency(quote.price, '$', 2)} · {quote.shareBasis} · <a
      className="wb-inline-link" href={quote.sourceUrl} target="_blank" rel="noreferrer">价格来源</a></p>}
    <details open={period.startsWith('TTM:')} className="wb-data-details">
      <summary>最近八个已公开财季</summary>
      {quarterRows.length === 0 ? <p className="wb-muted">此研究日早于已收录的季度底稿。</p> :
        <div className="wb-table-scroll" tabIndex={0} role="region" aria-label="已披露季度数据">
          <table className="wb-table wb-quarter-table"><thead><tr>
            {['财季及来源', '收入', '毛利率', '营业利润', '经营现金流', '资本开支', '现金及有价证券', '借款', '期末股数', '滚动基准']
              .map(label => <th scope="col" key={label}>{label}</th>)}
          </tr></thead><tbody>
            {[...quarterRows].reverse().map(row => {
              const n = (key: string) => row.fields[key]?.value ?? null;
              const sum = (a: string, b: string) => n(a) === null || n(b) === null ? null : n(a)! + n(b)!;
              const revenue = n('totalRevenue'), cogs = n('costOfGoodsSold');
              const ttm = selectTrailingBaseline(companyId, row.end, asOf);
              const display = (value: number | null) => value === null ? '待核' : formatNumber(value);
              return <tr key={row.end}>
                <th scope="row"><a className="wb-inline-link" href={row.url} target="_blank" rel="noreferrer">
                  FY{row.fiscalYear} Q{row.quarter}</a><small>{row.end} · {row.form}</small></th>
                <td>{display(revenue)}</td><td>{revenue && cogs != null ? formatPercent((revenue - cogs) / revenue) : '待核'}</td>
                <td>{display(n('operatingProfit'))}</td>
                {['operatingCashFlow', 'capex'].map(key => <td key={key}>{display(n(key))}
                  {(row.fields[key]?.sourceIds.length ?? 0) > 1 && <small>累计差额</small>}</td>)}
                <td>{display(sum('cashAndEquivalents', 'shortTermInvestments'))}</td>
                <td>{display(sum('debtCurrent', 'debtNoncurrent'))}</td><td>{display(n('sharesOutstanding'))}</td>
                <td>{ttm.baseline ? <button type="button" className="wb-button wb-button-quiet" onClick={() => onSelect(`TTM:${row.end}`)}>采用 TTM</button>
                  : <small>{ttm.gaps.map(key => names[key] ?? key).join('、') || '未具备可用条件'}</small>}</td>
              </tr>;
            })}
          </tbody></table>
        </div>}
    </details>
    {selection.baseline?.periodKind === 'ttm' && <p className="wb-muted">四季流量来源 {selection.baseline.fields.totalRevenue.sourceIds?.map(id => (
      <a key={id} className="wb-inline-link mx-2" target="_blank" rel="noreferrer" href={reportSources[id].url}>{reportSources[id].end}</a>
    ))}</p>}
  </section>;
}
