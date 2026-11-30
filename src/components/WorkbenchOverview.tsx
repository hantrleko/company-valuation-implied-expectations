import { ArrowRight, GitCompareArrows } from 'lucide-react';
import { ValuationContext } from '../utils/valuationContext';
import { formatCurrency, formatNumber, formatPercent } from '../utils/formatters';
import { SavedScenario } from '../utils/workbenchState';
import { ValuationOutput } from '../types/financial';
import { baselineLabel } from '../utils/researchData';

export type ComparedScenario = { name: string; valuation: ValuationOutput };
const money = (value: number) => formatCurrency(value, '$', 2);

export function WorkbenchOverview({ context, onValuation, onAssumptions }: {
  context: ValuationContext; onValuation: () => void; onAssumptions: () => void;
}) {
  const { valuation, price } = context;
  const { p10Price, p50Price, p90Price } = valuation.monteCarlo;
  const values = [p10Price, p50Price, p90Price, price.price];
  const low = Math.min(...values), high = Math.max(...values);
  const position = (value: number) => `${8 + 84 * (value - low) / (high - low || 1)}%`;
  const last = valuation.forecastYears[9];
  return <div className="wb-overview">
    <section className="wb-surface wb-range-panel" aria-label="估值分布">
      <div className="wb-section-top">
        <div><h2>模型估值分布</h2><p className="wb-muted">蒙特卡洛 P10 至 P90 · 美元 / 股</p></div>
        <button className="wb-button wb-button-quiet" onClick={onValuation}>查看估值推导 <ArrowRight size={15} /></button>
      </div>
      <div className="wb-range" aria-hidden="true">
        <div className="wb-range-track" />
        <div className="wb-range-band" style={{ left: position(p10Price), right: `calc(100% - ${position(p90Price)})` }} />
        <div className="wb-range-mark wb-range-median" style={{ left: position(p50Price) }}><span>P50</span></div>
        <div className="wb-range-mark wb-range-price" style={{ left: position(price.price) }}><span>输入价</span></div>
      </div>
      <dl className="wb-range-key">
        <div><dt>P10</dt><dd>{money(p10Price)}</dd></div>
        <div><dt>P50</dt><dd>{money(p50Price)}</dd></div>
        <div><dt>P90</dt><dd>{money(p90Price)}</dd></div>
        <div><dt>输入价格</dt><dd className="wb-amber">{money(price.price)}</dd></div>
      </dl>
    </section>
    <section className="wb-surface wb-outlook-panel" aria-label="经营推演摘要">
      <div className="wb-section-top">
        <div><h2>经营推演摘要</h2><p className="wb-muted">第 10 年与现有假设</p></div>
        <button className="wb-button wb-button-quiet" onClick={onAssumptions}>调整假设 <ArrowRight size={15} /></button>
      </div>
      <dl className="wb-range-key">
        <div><dt>收入</dt><dd>${formatNumber(last.revenue / 1000, 1)}B</dd></div>
        <div><dt>毛利率</dt><dd>{formatPercent(last.grossProfit / last.revenue)}</dd></div>
        <div><dt>FCFF</dt><dd>${formatNumber(last.fcff / 1000, 1)}B</dd></div>
        <div><dt>终值 / 企业价值</dt><dd>{valuation.enterpriseValue > 0 ? formatPercent(valuation.terminalValueShare) : '不适用'}</dd></div>
      </dl>
    </section>
  </div>;
}

const comparisonMetrics: { label: string; read: (valuation: ValuationOutput) => string }[] = [
  { label: '每股模型估值 · USD', read: v => money(v.valuePerShare) },
  { label: 'Y10 收入 · USD 百万', read: v => formatNumber(v.forecastYears[9].revenue) },
  { label: 'Y10 毛利率', read: v => formatPercent(v.forecastYears[9].grossProfit / v.forecastYears[9].revenue) },
  { label: 'Y10 资本开支 · USD 百万', read: v => formatNumber(v.forecastYears[9].capex) },
  { label: 'Y10 净再投资 · USD 百万', read: v => { const y = v.forecastYears[9]; return formatNumber(y.capex - y.depreciation + y.deltaNwc); } },
  { label: 'Y10 FCFF · USD 百万', read: v => formatNumber(v.forecastYears[9].fcff) },
  { label: '终值 / 企业价值', read: v => v.enterpriseValue > 0 ? formatPercent(v.terminalValueShare) : '不适用' },
];

export function WorkbenchComparison({ context, overrideLabel, saved, selection, rows, fixedPrice, onSelect, onRefresh, onSave, children }: {
  context: ValuationContext; saved: SavedScenario[]; selection: string[]; rows: ComparedScenario[]; fixedPrice: number;
  overrideLabel?: string;
  onSelect: (id: string) => void; onRefresh: () => void; onSave: () => void; children?: React.ReactNode;
}) {
  return <section className="wb-surface wb-comparison" aria-label="场景比较">
    <div className="wb-section-top">
      <div><h2 className="wb-with-icon"><GitCompareArrows size={17} /> 场景比较</h2>
        <p className="wb-muted">统一基准 {baselineLabel(context.baseline)} · 固定输入价 {money(fixedPrice)}
          {overrideLabel && <> · 用户覆盖「{overrideLabel}」</>}</p></div>
      {!!selection.length && <button className="wb-button wb-button-quiet" onClick={onRefresh}>使用当前价格</button>}
    </div>
    {saved.length ? <fieldset className="wb-comp-choices">
      <legend className="wb-muted">从已保存场景选最多两个，与当前假设比较</legend>
      {saved.map(item => <label key={item.id} className="wb-chip">
        <input type="checkbox" checked={selection.includes(item.id)} disabled={selection.length >= 2 && !selection.includes(item.id)}
          onChange={() => onSelect(item.id)} />{item.name}
      </label>)}
    </fieldset> : <div className="wb-empty"><p>保存当前假设，开始比较不同经营路径。</p><button className="wb-button" onClick={onSave}>保存第一个场景</button></div>}
    {rows.length > 1 && <>
      <p className="wb-muted wb-compare-note">对比列仅应用各场景的估值假设，统一使用当前收入基准、股数和固定价格。</p>
      <div className="wb-table-scroll" tabIndex={0} role="region" aria-label="场景对比数值表">
        <table className="wb-table"><thead><tr><th scope="col">指标</th>
          {rows.map((row, index) => <th scope="col" key={`${index}-${row.name}`}>{row.name}</th>)}
        </tr></thead><tbody>{comparisonMetrics.map(metric => <tr key={metric.label}>
          <th scope="row">{metric.label}</th>{rows.map((row, index) => <td key={index}>{metric.read(row.valuation)}</td>)}
        </tr>)}</tbody></table>
      </div>
      {children}
    </>}
  </section>;
}
