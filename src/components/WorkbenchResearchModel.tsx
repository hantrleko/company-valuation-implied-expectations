import { useMemo, useRef, useState } from 'react';
import { ArrowUpRight } from 'lucide-react';
import { ForecastInputs } from '../types/financial';
import { formatCurrency, formatNumber, formatPercent } from '../utils/formatters';
import { reportedSegments } from '../utils/researchData';
import { calculateWithBasis, explainPrice, ImpliedSettings, ValuationContext } from '../utils/valuationContext';
import { DriverDrafts, readDriverDrafts, reportedDriverDraftKey } from '../utils/workspaceBackup';
import { readRecord, writeRecord } from '../utils/workspaceStorage';

const money = (value: number) => formatCurrency(value, '$', 2);

export function PriceExplanation({ context, onSettings, onApply }: {
  context: ValuationContext; onSettings: (settings: ImpliedSettings) => void;
  onApply: (growth: number, margin: number, laterGrowth: number) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const [adjust, setAdjust] = useState({ current: context.implied, fixedGrowth: '', laterGrowth: '' });
  const [error, setError] = useState('');
  const active = adjust.current.fixedGrowth === context.implied.fixedGrowth && adjust.current.laterGrowth === context.implied.laterGrowth
    ? adjust : { current: context.implied, fixedGrowth: '', laterGrowth: '' };
  const rows = useMemo(() => expanded ? explainPrice(context) : [], [expanded, context]);
  const control = (key: keyof ImpliedSettings, label: string) => <label className="wb-control"><span>{label}</span>
    <input aria-label={label} type="number" inputMode="decimal" min="-30" max="100" step="0.01"
      value={active[key] || (active[key] === '' ? Number((context.implied[key] * 100).toFixed(4)) : '')}
      onChange={event => setAdjust({ ...active, [key]: event.target.value })} />
  </label>;
  return <section className="wb-surface wb-price-explanation" aria-label="解释输入价格">
    <div className="wb-section-top">
      <div><h2>解释这个价格</h2><p className="wb-muted">输入价 {money(context.price.price)} / 股 · {context.baseline.shareBasis}</p></div>
      <button className="wb-button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>{expanded ? '收起组合' : '查看同价组合'}</button>
    </div>
    {expanded && <>
      <form className="wb-price-form" onSubmit={event => {
        event.preventDefault();
        const fixedGrowth = active.fixedGrowth === '' ? context.implied.fixedGrowth : Number(active.fixedGrowth) / 100;
        const laterGrowth = active.laterGrowth === '' ? context.implied.laterGrowth : Number(active.laterGrowth) / 100;
        if (![fixedGrowth, laterGrowth].every(value => Number.isFinite(value) && value >= -.3 && value <= 1)) {
          setError('请填写 -30% 至 100% 的增长率。');
          return;
        }
        setError('');
        onSettings({ fixedGrowth, laterGrowth });
      }}>
        {control('fixedGrowth', '固定前五年增长（%）')}
        {control('laterGrowth', '固定后五年增长（%）')}
        <button className="wb-button" type="submit">重算同价组合</button>
      </form>
      {error && <p role="alert" className="wb-field-error">{error}</p>}
      <p className="wb-muted">按 WACC {formatPercent(context.inputs.wacc)}、终值增长 {formatPercent(context.inputs.terminalGrowthRate)}、
        固定后五年增长 {formatPercent(context.implied.laterGrowth)} 计算。固定前五年增长 {formatPercent(context.implied.fixedGrowth)} 时，
        隐含毛利率为 {context.margin.value === null ? '无有效解' : formatPercent(context.margin.value, 2)}。</p>
      <div className="wb-same-price-list">
        {rows.map(row => <article key={row.growth}>
          <dl><div><dt>前五年增长</dt><dd>{formatPercent(row.growth, 2)}</dd></div>
            <div><dt>毛利率参数</dt><dd>{row.margin === null ? '无有效解' : formatPercent(row.margin, 2)}</dd></div>
            <div><dt>每股回代误差</dt><dd>{row.residual === null ? '—' : formatCurrency(Math.abs(row.residual), '$', 4)}</dd></div></dl>
          <button className="wb-button wb-button-quiet" disabled={row.margin === null}
            onClick={() => row.margin !== null && onApply(row.growth, row.margin, context.implied.laterGrowth)}>载入此组合</button>
        </article>)}
      </div>
      <details className="wb-data-details"><summary>模型分布的采样假设</summary>
        <p className="wb-muted">随机种子 {context.simulation.seed} · {context.simulation.iterations} 次。
          增长、毛利率及 WACC 分别独立采样，标准差为 {formatPercent(context.simulation.growthSigma)}、
          {formatPercent(context.simulation.marginSigma)}、{formatPercent(context.simulation.waccSigma)}。区间随假设变化。</p>
      </details>
    </>}
  </section>;
}

export function ReportedOperatingModel({ context, onApply }: {
  context: ValuationContext; onApply: (inputs: ForecastInputs) => void;
}) {
  const source = reportedSegments(context.baseline);
  const inputs = context.inputs;
  const groupMargin = 1 - context.baseline.fields.costOfGoodsSold.value! / context.baseline.fields.totalRevenue.value!;
  const key = reportedDriverDraftKey(context.company.id);
  const [initialDraft] = useState<{ raw: string | null; drafts: DriverDrafts; warning: string }>(() => {
    try {
      const raw = readRecord(key) ?? null;
      return { raw, drafts: readDriverDrafts(raw), warning: '' };
    } catch { return { raw: null, drafts: {}, warning: '分部草稿无法读取，原记录已保留。' }; }
  });
  const revision = useRef(initialDraft);
  const original = initialDraft.drafts[context.baselineId];
  const [scratch, setScratch] = useState<Record<string, string>>(original?.fields ?? {});
  const [price, setPrice] = useState(original?.price ?? '');
  const [error, setError] = useState(initialDraft.warning);
  function change(fields: Record<string, string>, value: string) {
    setScratch(fields);
    setPrice(value);
    try {
      const drafts = { ...revision.current.drafts, [context.baselineId]: { fields, price: value } };
      const raw = JSON.stringify(drafts);
      writeRecord(key, raw, revision.current.raw);
      revision.current = { raw, drafts, warning: '' };
      setError('');
    } catch (failure) { setError(failure instanceof Error ? failure.message : '分部草稿无法保存。'); }
  }
  if (!source) return <section className="wb-surface wb-unavailable">
    <h2>经营驱动</h2><p className="wb-muted">当前财报未接入可勾稽的分部收入。合并收入及毛利率在估值假设中编辑。</p>
  </section>;

  const defaults = source.items.map(item => {
    const existing = inputs.segmentAnchors ? inputs.segments?.find(segment => segment.id === item.id) : undefined;
    return { ...item, share: item.revenue / context.baseline.fields.totalRevenue.value!, growth: existing?.growth ?? inputs.volumeGrowthYears1to5,
      laterGrowth: existing?.laterGrowth ?? inputs.volumeGrowthYears6to10, margin: existing?.margin ?? item.historicalGrossMargin ?? groupMargin };
  });
  const numeric = (key: string, fallback: number) => scratch[key] === undefined ? fallback
    : scratch[key].trim() === '' ? NaN : Number(scratch[key]) / 100;
  const newSegments = defaults.map(item => ({
    id: item.id, share: item.share, driver: item.driver, growth: numeric(item.id + 'growth', item.growth),
    laterGrowth: numeric(item.id + 'laterGrowth', item.laterGrowth), margin: numeric(item.id + 'margin', item.margin),
  }));
  const candidate = { ...inputs, segments: newSegments,
    aspGrowthYearly: price === '' ? inputs.aspGrowthYearly : Number(price) / 100,
    segmentAnchors: inputs.segmentAnchors ?? { growth: inputs.volumeGrowthYears1to5,
      laterGrowth: inputs.volumeGrowthYears6to10, margin: inputs.targetGrossMargin },
  };
  const preview = (() => {
    try { return calculateWithBasis(context.basis, candidate).valuePerShare; }
    catch { return null; }
  })();
  const labels = ['前五年增长', '后五年增长', '预测毛利率'];
  return <section className="wb-surface wb-operating-model" aria-label="按披露收入建模">
    <div className="wb-section-top"><div><h2>按披露收入建模</h2>
      <p className="wb-muted">{source.section} · 输入为经营假设 · {inputs.segmentAnchors ? '分部驱动已参与估值' : '合并收入驱动正在生效'}</p></div>
      <a className="wb-button wb-button-quiet" href={source.url} target="_blank" rel="noreferrer">查看原表 <ArrowUpRight size={14} /></a>
    </div>
    <div className="wb-driver-grid">{defaults.map(item => <article key={item.id}>
      <h3>{item.name}</h3>
      <p className="wb-muted">披露收入 {formatNumber(item.revenue)} 百万美元 · {item.driver === 'volume-price' ? '交付量 × 售价变化' : '收入增长'}</p>
      <p className="wb-muted">{item.historicalGrossMargin === undefined ? '分部毛利率未披露，初值采用合并毛利率假设。'
        : item.id === 'credits' ? '损益表未单列成本，起始模型按 100% 毛利处理。'
          : `披露收支算出的毛利率 ${formatPercent(item.historicalGrossMargin, 2)}`}</p>
      <div className="wb-driver-fields">{(['growth', 'laterGrowth', 'margin'] as const).map((key, index) => <label className="wb-control" key={key}>
        <span>{labels[index]}（%）</span>
        <input type="number" step="0.01" inputMode="decimal" aria-label={`${item.name}${labels[index]}（%）`}
          value={scratch[item.id + key] ?? Number((item[key] * 100).toFixed(4))}
          onChange={event => change({ ...scratch, [item.id + key]: event.target.value }, price)} />
      </label>)}</div>
    </article>)}</div>
    {defaults.some(item => item.driver === 'volume-price') && <label className="wb-control wb-asp"><span>汽车销售年均单价变化（%）</span>
      <input type="number" aria-label="汽车销售年均单价变化（%）" inputMode="decimal" step="0.01"
        value={price === '' ? Number((inputs.aspGrowthYearly * 100).toFixed(4)) : price} onChange={event => change(scratch, event.target.value)} />
    </label>}
    <div className="wb-apply-strip"><dl><div><dt>当前每股估值</dt><dd>{money(context.valuation.valuePerShare)}</dd></div>
      <div><dt>预览估值</dt><dd>{preview === null ? '输入待校验' : money(preview)}</dd></div>
      <div><dt>变化</dt><dd>{preview === null ? '—' : money(preview - context.valuation.valuePerShare)}</dd></div></dl>
      <button className="wb-button wb-primary" disabled={preview === null} onClick={() => {
        if (preview === null) { setError('请输入有效的增长与毛利率。'); return; }
        onApply(candidate); change({}, '');
      }}>应用分部假设</button>
    </div>
    {error && <p className="wb-field-error" role="alert">{error}</p>}
  </section>;
}

export function ReportedScenarioProjection({ context, onChange }: {
  context: ValuationContext; onChange: (inputs: ForecastInputs) => void;
}) {
  const [yearIndex, setYearIndex] = useState(0);
  const [weightEdits, setWeightEdits] = useState<Record<string,string>>({});
  const labels = { bull: '乐观', base: '基准', bear: '谨慎' };
  const keys = ['bull', 'base', 'bear'] as const;
  const year = context.valuation.forecastYears[yearIndex];
  const segmentNames = reportedSegments(context.baseline)?.items ?? [];
  const weights = Object.fromEntries(keys.map(key => [key, weightEdits[key] === undefined
    ? context.inputs.scenarioWeights[key] : weightEdits[key].trim() ? Number(weightEdits[key]) / 100 : NaN])) as ForecastInputs['scenarioWeights'];
  const weightsValid = Object.values(weights).every(weight => Number.isFinite(weight) && weight >= 0 && weight <= 1)
    && Math.abs(weights.bull + weights.base + weights.bear - 1) < 1e-6;
  const valuation = context.valuation;
  const prices = { bull: valuation.bullPrice, base: valuation.basePrice, bear: valuation.bearPrice };
  return <section className="wb-surface wb-operating-model" aria-label="模型情景预测">
    <div className="wb-section-top"><div><h2>情景预测</h2><p className="wb-muted">乐观和谨慎情景在基准上调整前五年增长与毛利率，概率由研究者设定。</p></div>
      <label className="wb-control"><span>预测年度</span><select aria-label="情景预测年度" value={yearIndex}
        onChange={event => setYearIndex(Number(event.target.value))}>
        {context.valuation.forecastYears.map((row, index) => <option key={row.year} value={index}>Y{row.year} · FY{row.calendarYear}</option>)}
      </select></label></div>
    <div className="wb-actions">{keys.map(key => <label className="wb-control" key={key}><span>{labels[key]} {money(prices[key])} · 权重 %</span>
      <input className="max-w-20" type="number" min={0} max={100} step=".01" aria-label={`${labels[key]}情景权重`}
        value={weightEdits[key] ?? Number((context.inputs.scenarioWeights[key] * 100).toFixed(4))}
        onChange={event => setWeightEdits({ ...weightEdits, [key]: event.target.value })} /></label>)}</div>
    <div className="wb-actions"><strong>概率加权 {money(valuation.expectedValuePerShare)} / 股</strong>
      <button className="wb-button" disabled={!weightsValid || Object.keys(weightEdits).length === 0}
        onClick={() => { onChange({ ...context.inputs, scenarioWeights: weights }); setWeightEdits({}); }}>应用情景权重</button>
      {!weightsValid && <span className="wb-field-error">权重合计须为 100%。</span>}
    </div>
    <div className="wb-table-scroll" tabIndex={0} role="region" aria-label="预测年度分部勾稽">
      <table className="wb-table"><thead><tr>
        {['预测项目', '收入（百万美元）', '毛利（百万美元）', '毛利率'].map(label => <th key={label} scope="col">{label}</th>)}
      </tr></thead><tbody>
        {year.segments?.map(segment => <tr key={segment.id}>
          <th scope="row">{segmentNames.find(item => item.id === segment.id)?.name ?? segment.id}</th>
          <td>{formatNumber(segment.revenue)}</td><td>{formatNumber(segment.grossProfit)}</td>
          <td>{formatPercent(segment.grossProfit / segment.revenue)}</td>
        </tr>)}
        <tr><th scope="row">公司合计</th><td>{formatNumber(year.revenue)}</td><td>{formatNumber(year.grossProfit)}</td>
          <td>{formatPercent(year.grossProfit / year.revenue)}</td></tr>
      </tbody></table>
    </div>
  </section>;
}
