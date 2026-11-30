import { useId, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import type { ForecastYear, QuarterData, ValuationOutput } from '../types/financial';
import { calculateBaseDCF } from '../utils/dcfSolver';
import { formatCurrency, formatNumber, formatPercent } from '../utils/formatters';
import type { ValuationContext } from '../utils/valuationContext';

type Section = 'bridge' | 'contributions' | 'sensitivity';
type ValuationSummary = Pick<ValuationOutput, 'forecastYears' | 'pvExplicitFcff' | 'pvTerminalValue' | 'enterpriseValue' | 'valuePerShare' | 'terminalValueShare'>;
const allSections: readonly Section[] = ['bridge', 'contributions', 'sensitivity'];
const sectionClass = 'min-w-0 rounded-xl border border-slate-700/70 bg-slate-900/65 p-4 sm:p-5';
const secondaryButton = 'min-h-10 rounded-md border border-slate-600 bg-slate-800 px-3 py-1.5 text-sm text-slate-100 hover:bg-slate-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-cyan-300';
const cellClass = 'border-b border-slate-800 px-3 py-2.5 whitespace-nowrap';

interface ChartPanelProps {
  title: string;
  description: string;
  actions?: ReactNode;
  children: ReactNode;
}

function ChartPanel({ title, description, actions, children }: ChartPanelProps) {
  const id = useId();
  return (
    <section aria-labelledby={id} className={sectionClass}>
      <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 id={id} className="text-base font-semibold text-slate-100">{title}</h2>
          <p className="mt-1 text-sm leading-relaxed text-slate-400">{description}</p>
        </div>
        {actions}
      </div>
      {children}
    </section>
  );
}

function ChartTable({ label, children }: { label: string; children: ReactNode }) {
  return (
    <details className="mt-4 border-t border-slate-700/70 pt-3 text-sm">
      <summary className="w-fit cursor-pointer rounded font-medium text-cyan-300 focus-visible:outline focus-visible:outline-2 focus-visible:outline-cyan-300">查看数值表</summary>
      <div role="region" aria-label={label} tabIndex={0} className="mt-3 overflow-x-auto rounded-md border border-slate-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-cyan-300">
        <table aria-label={label} className="w-full border-separate border-spacing-0 text-left text-sm tabular-nums text-slate-200 [&_tr>:first-child]:sticky [&_tr>:first-child]:left-0 [&_tr>:first-child]:bg-slate-900">{children}</table>
      </div>
    </details>
  );
}

function signedNumber(value: number, decimals = 1) {
  return `${value > 0 ? '+' : ''}${formatNumber(value, decimals)}`;
}

function CashFlowBridge({ context }: { context: ValuationContext }) {
  const [yearIndex, setYearIndex] = useState(0);
  const [selectedId, setSelectedId] = useState('fcff');
  const year = context.valuation.forecastYears[yearIndex];
  const assumptions = context.inputs;
  const growth = formatPercent(yearIndex < 5 ? assumptions.volumeGrowthYears1to5 : assumptions.volumeGrowthYears6to10);
  const priceChange = formatPercent(assumptions.aspGrowthYearly);
  const revenueFormula = year.segments ? '各分部收入加总'
    : assumptions.revenueModel === 'consolidated' ? '上一年收入 ×（1 + 合并收入增长率）' : '基期收入 × 量指数 × 单价指数';
  const revenueAssumption = assumptions.segmentAnchors ?
    `各分部按自身驱动推演，增长调节参数 ${growth}。${assumptions.segments?.some(item => item.driver === 'volume-price')
      ? `汽车销售单价年变动 ${priceChange}。` : ''}` :
    assumptions.revenueModel === 'consolidated' && !year.segments ? `合并收入增长率 ${growth}。`
      : `兼容情景的量增长 ${growth}，单价年变化率 ${priceChange}。`;
  const bridge = [
    { id: 'revenue', label: '收入', start: 0, end: year.revenue, formula: revenueFormula, assumption: revenueAssumption },
    { id: 'cogs', label: '收入成本', start: year.revenue, end: year.grossProfit, formula: '−（收入 − 毛利）',
      assumption: `本年模型毛利率为 ${formatPercent(year.grossProfit / year.revenue)}。` },
    { id: 'gross', label: '毛利', start: 0, end: year.grossProfit, formula: '收入 − 收入成本',
      assumption: year.segments ? '各分部毛利加总。' : `目标毛利率为 ${formatPercent(assumptions.targetGrossMargin)}。` },
    { id: 'expenses', label: '经营费用', start: year.grossProfit, end: year.ebit, formula: '−收入 ×（研发费率 + 销管费率）',
      assumption: `研发费率 ${formatPercent(assumptions.rdRatioOfRevenue)}，销管费率 ${formatPercent(assumptions.sgaRatioOfRevenue)}。` },
    { id: 'ebit', label: '经营利润', start: 0, end: year.ebit, formula: '毛利 − 经营费用',
      assumption: `经营利润率为 ${formatPercent(year.ebit / year.revenue)}。` },
    { id: 'tax', label: '经营所得税', start: year.ebit, end: year.nopat, formula: '−max（经营利润, 0）× 税率',
      assumption: `税率 ${formatPercent(assumptions.taxRate)}。模型只对正经营利润计税。` },
    { id: 'nopat', label: 'NOPAT', start: 0, end: year.nopat, formula: '经营利润 − 经营所得税', assumption: '用于计算自由现金流的税后经营利润。' },
    { id: 'reinvestment', label: '净再投资', start: year.nopat, end: year.fcff, formula: '−（资本开支 − 折旧 + 营运资本变动）',
      assumption: `资本开支 ${formatNumber(year.capex)}，折旧 ${formatNumber(year.depreciation)}，营运资本变动 ${formatNumber(year.deltaNwc)}，单位均为百万美元。` },
    { id: 'fcff', label: 'FCFF', start: 0, end: year.fcff, formula: 'NOPAT + 折旧 − 资本开支 − 营运资本变动',
      assumption: `折旧占收入 ${formatPercent(assumptions.depreciationRatioOfRevenue ?? .03)}，资本开支占收入 ${formatPercent(assumptions.capexRatioOfRevenue)}。` },
  ].map(step => ({ ...step, subtotal: ['revenue', 'gross', 'ebit', 'nopat', 'fcff'].includes(step.id) }));
  const selected = bridge.find(step => step.id === selectedId) ?? bridge[0];
  const min = Math.min(0, ...bridge.flatMap(step => [step.start, step.end]));
  const max = Math.max(0, ...bridge.flatMap(step => [step.start, step.end]));
  const width = Math.max(max - min, 1);
  const axis = -min / width * 100;
  const options = (
    <label className="flex items-center gap-2 text-sm text-slate-300">
      预测年
      <select aria-label="预测年" className={secondaryButton} value={yearIndex} onChange={event => setYearIndex(Number(event.target.value))}>
        {context.valuation.forecastYears.map((entry, index) => <option key={entry.year} value={index}>Y{entry.year} · FY{entry.calendarYear}</option>)}
      </select>
    </label>
  );
  return (
    <ChartPanel title="从收入到自由现金流" description="百万美元 · 点击项目查看公式和模型假设。调整项显示对下一小计的增减。" actions={options}>
      <div className="grid gap-0.5">
        {bridge.map(step => (
          <button key={step.id} type="button" aria-pressed={step.id === selected.id} onClick={() => setSelectedId(step.id)}
            className={`grid min-h-9 grid-cols-[5rem_1fr_minmax(5.25rem,auto)] items-center gap-1.5 rounded-md px-2 text-left text-sm hover:bg-slate-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-cyan-300 sm:grid-cols-[7rem_1fr_minmax(6rem,auto)] sm:gap-3 ${step.id === selected.id ? 'bg-slate-800 ring-1 ring-inset ring-cyan-700' : ''}`}>
            <span className={step.subtotal ? 'font-semibold text-slate-100' : 'text-slate-400'}>{step.label}</span>
            <span aria-hidden="true" className="relative block h-4 min-w-0 rounded bg-slate-800/60">
              <span className="absolute inset-y-0 w-px bg-slate-400/60" style={{ left: `${axis}%` }} />
              <span className={`absolute top-0.5 bottom-0.5 min-w-px rounded-sm ${step.id === 'fcff' ? 'bg-cyan-300' : step.subtotal ? 'bg-cyan-600' : step.end < step.start ? 'bg-amber-500' : 'bg-slate-400'}`}
                style={{ left: `${(Math.min(step.start, step.end) - min) / width * 100}%`, width: `${Math.abs(step.end - step.start) / width * 100}%` }} />
            </span>
            <span className="text-right tabular-nums text-slate-100">
              {step.subtotal ? formatNumber(step.end) : signedNumber(step.end - step.start, 0)}
            </span>
          </button>
        ))}
      </div>
      <div aria-live="polite" className="mt-4 min-h-24 rounded-lg border border-slate-700 bg-slate-950/45 p-3 text-sm leading-relaxed">
        <p className="font-semibold text-slate-100">{selected.label} · {selected.formula}</p>
        <p className="mt-1 text-slate-400">{selected.assumption}</p>
      </div>
      <ChartTable label="收入到 FCFF 数值表">
        <thead className="bg-slate-800"><tr><th scope="col" className={cellClass}>项目</th><th scope="col" className={cellClass}>金额 / 百万美元</th><th scope="col" className={cellClass}>公式</th></tr></thead>
        <tbody>
          {bridge.map(step => (
            <tr key={step.id}><th scope="row" className={`${cellClass} font-medium`}>{step.label}</th><td className={cellClass}>{step.subtotal ? formatNumber(step.end, 1) : signedNumber(step.end - step.start)}</td><td className={cellClass}>{step.formula}</td></tr>
          ))}
        </tbody>
      </ChartTable>
    </ChartPanel>
  );
}

function DiscountedContributions({ context }: { context: ValuationContext }) {
  const { valuation } = context;
  const [activeYear, setActiveYear] = useState(0);
  const year = valuation.forecastYears[activeYear];
  const annual = valuation.forecastYears.map(entry => entry.pvFcff);
  const low = Math.min(0, ...annual);
  const high = Math.max(0, ...annual);
  const span = Math.max(high - low, 1);
  const pv = [
    { label: '预测期现金流现值', amount: valuation.pvExplicitFcff, className: 'bg-cyan-500' },
    { label: '终值现值', amount: valuation.pvTerminalValue, className: 'bg-amber-500' },
  ];
  const pvLow = Math.min(0, ...pv.map(item => item.amount));
  const pvHigh = Math.max(0, ...pv.map(item => item.amount));
  const pvSpan = Math.max(1, pvHigh - pvLow);

  return (
    <ChartPanel title="十年现金流与终值贡献" description="百万美元 · 上方按年度比较折现后的 FCFF，下方以同一尺度比较预测期与终值。">
      <div className="grid grid-cols-10 gap-1 sm:gap-2">
        {valuation.forecastYears.map((entry, index) => (
          <button type="button" key={entry.year} aria-pressed={activeYear === index}
            aria-label={`Y${entry.year}，FY${entry.calendarYear}，${formatNumber(entry.pvFcff)} 百万美元`}
            onClick={() => setActiveYear(index)}
            className={`rounded-md px-0.5 pb-1 pt-2 text-xs font-medium hover:bg-slate-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-cyan-300 sm:px-1 ${activeYear === index ? 'bg-slate-800 text-cyan-200 ring-1 ring-inset ring-cyan-700' : 'text-slate-400'}`}>
            <span aria-hidden="true" className="relative block h-24">
              <span className="absolute inset-x-0 h-px bg-slate-600" style={{ top: `${high / span * 100}%` }} />
              <span className={`absolute inset-x-[15%] min-h-px rounded-sm ${entry.pvFcff < 0 ? 'bg-amber-400' : activeYear === index ? 'bg-cyan-300' : 'bg-cyan-600'}`}
                style={{ top: `${(high - Math.max(0, entry.pvFcff)) / span * 100}%`, height: `${Math.abs(entry.pvFcff) / span * 100}%` }} />
            </span>
            <span className="mt-2 block">Y{entry.year}</span>
          </button>
        ))}
      </div>
      <p aria-live="polite" className="mt-3 text-sm leading-relaxed text-slate-300">
        FY{year.calendarYear} · FCFF {formatNumber(year.fcff)} × 剩余比例 {formatPercent(year.remainingFraction)} × 折现系数 {formatNumber(year.discountFactor, 3)} ≈ <strong className="font-semibold text-cyan-300">{formatNumber(year.pvFcff)}</strong>
      </p>
      <div className="mt-4 space-y-2.5 border-t border-slate-700 pt-4">
        {pv.map(item => (
          <div key={item.label}>
            <p className="mb-1 flex flex-wrap justify-between gap-x-3 text-sm text-slate-300"><span>{item.label}</span><strong className="font-semibold tabular-nums text-slate-100">{formatNumber(item.amount)}</strong></p>
            <div aria-hidden="true" className="relative h-2.5 rounded bg-slate-800">
              <div className="absolute inset-y-0 w-px bg-slate-400" style={{ left: `${-pvLow / pvSpan * 100}%` }} />
              <div className={`absolute inset-y-0 rounded ${item.className}`}
                style={{ left: `${(Math.min(0, item.amount) - pvLow) / pvSpan * 100}%`, width: `${Math.abs(item.amount) / pvSpan * 100}%` }} />
            </div>
          </div>
        ))}
        <p className="text-xs leading-relaxed text-slate-400">
          企业价值 {formatNumber(valuation.enterpriseValue)} · {valuation.enterpriseValue > 0 ? `终值占比 ${formatPercent(valuation.pvTerminalValue / valuation.enterpriseValue)}` : '企业价值非正，终值占比不适用'}
        </p>
      </div>
      <ChartTable label="年度现金流与终值数值表">
        <thead className="bg-slate-800"><tr><th scope="col" className={cellClass}>预测年</th><th scope="col" className={cellClass}>未折现 FCFF</th><th scope="col" className={cellClass}>剩余比例</th><th scope="col" className={cellClass}>折现系数</th><th scope="col" className={cellClass}>现值</th></tr></thead>
        <tbody>
          {valuation.forecastYears.map(entry => (
            <tr key={entry.year}><th scope="row" className={`${cellClass} font-medium`}>Y{entry.year} · FY{entry.calendarYear}</th><td className={cellClass}>{formatNumber(entry.fcff, 1)}</td><td className={cellClass}>{formatPercent(entry.remainingFraction)}</td><td className={cellClass}>{formatNumber(entry.discountFactor, 4)}</td><td className={cellClass}>{formatNumber(entry.pvFcff, 1)}</td></tr>
          ))}
          {pv.map(item => <tr key={item.label}><th scope="row" className={`${cellClass} font-medium`} colSpan={4}>{item.label}</th><td className={cellClass}>{formatNumber(item.amount, 1)}</td></tr>)}
        </tbody>
      </ChartTable>
    </ChartPanel>
  );
}

type HeatCell = { growth: number; margin: number; price: number | null };

function ticks(current: number, steps: number[], lower: number, upper: number) {
  const values = steps.map(step => Math.max(lower, Math.min(upper, step))).sort((a, b) => a - b);
  const unique = values.filter((value, index) => index === 0 || Math.abs(value - values[index - 1]) > 1e-8);
  return [...unique.filter(value => Math.abs(value - current) > 1e-8), current].sort((a, b) => a - b);
}

function SensitivityMap({ context, baseQuarter, onApply }: { context: ValuationContext; baseQuarter: QuarterData; onApply?: (growth: number, margin: number) => void }) {
  const [wide, setWide] = useState(false);
  const [selected, setSelected] = useState<{ growth: number; margin: number } | null>(null);
  const inputs = context.inputs;
  const referencePrice = context.price.price;
  const { company } = context;
  const baseRevenue = baseQuarter.totalRevenue.value;
  const baseDeliveries = baseQuarter.deliveries.value;
  const baseAsp = baseQuarter.asp.value;
  const grid = useMemo(() => {
    const growth = inputs.volumeGrowthYears1to5;
    const margin = inputs.targetGrossMargin;
    const growthTicks = ticks(growth, wide ? [-.30, 0, .25, .5, .75, 1] : [-.2, -.1, .1, .2].map(offset => growth + offset), -.95, Math.max(1, growth));
    const marginTicks = ticks(margin, wide ? [0, .2, .4, .6, .8, 1] : [-.15, -.075, .075, .15].map(offset => margin + offset), 0, 1).reverse();
    const rows = marginTicks.map(rowMargin => growthTicks.map(rowGrowth => {
      const cell: HeatCell = { growth: rowGrowth, margin: rowMargin, price: null };
      try {
        const result = calculateBaseDCF(baseDeliveries, baseAsp, baseRevenue, {
          ...inputs, volumeGrowthYears1to5: rowGrowth, targetGrossMargin: rowMargin
        }, company.netDebt, company.sharesOutstanding, referencePrice);
        if (Number.isFinite(result.valuePerShare)) cell.price = result.valuePerShare;
      } catch {
        // Leave out unsupported cells and keep the other scenario values inspectable.
      }
      return cell;
    }));
    return { growthTicks, marginTicks, rows };
  }, [inputs, baseDeliveries, baseAsp, baseRevenue, company.netDebt, company.sharesOutstanding, referencePrice, wide]);

  const isCurrent = (cell: HeatCell) => cell.growth === inputs.volumeGrowthYears1to5 && cell.margin === inputs.targetGrossMargin;
  const allCells = grid.rows.flat();
  const currentCell = allCells.find(isCurrent)!;
  const active = allCells.find(cell => selected?.growth === cell.growth && selected?.margin === cell.margin) ?? currentCell;
  const prices = allCells.flatMap(cell => cell.price === null ? [] : [cell.price]);
  const level = (value: number | null) => {
    if (value === null) return { text: '无效', symbol: '×', fill: 'border-slate-700 bg-slate-800 text-slate-400' };
    const gap = (value - referencePrice) / referencePrice;
    if (Math.abs(gap) <= .05) return { text: '接近输入价', symbol: '≈', fill: 'border-amber-600/80 bg-amber-950/55 text-amber-200' };
    return gap > 0
      ? { text: '高于输入价', symbol: '↑', fill: 'border-cyan-700/75 bg-cyan-950/55 text-cyan-200' }
      : { text: '低于输入价', symbol: '↓', fill: 'border-slate-700 bg-slate-800/70 text-slate-300' };
  };
  const gridStatus = !prices.length ? '输入无效，此网格没有可计算的估值。'
    : referencePrice < Math.min(...prices) || referencePrice > Math.max(...prices)
      ? '输入价格超出已采样的估值范围。'
      : '输入价格位于网格估值范围内。';
  const unavailableSolvers = [
    context.growth.status === 'solved' ? null : '隐含增速',
    context.margin.status === 'solved' ? null : '隐含毛利率'
  ].filter((label): label is string => label !== null);
  const cellLabel = (cell: HeatCell) => `增长 ${formatPercent(cell.growth)}，毛利率 ${formatPercent(cell.margin)}，${cell.price === null ? '输入无效' : formatCurrency(cell.price, '$', 2)}${isCurrent(cell) ? '，当前假设' : ''}`;
  const crossesReference = (cell: HeatCell, neighbor?: HeatCell) =>
    cell.price !== null && neighbor?.price !== null && neighbor?.price !== undefined
    && (cell.price - referencePrice) * (neighbor.price - referencePrice) < 0;

  return (
    <ChartPanel title="增长与毛利率估值地图" description="每股美元 · 变动前五年增长参数和目标毛利率，点选格子查看与输入价的差额。"
      actions={<button type="button" aria-pressed={wide} className={secondaryButton} onClick={() => { setWide(!wide); setSelected(null); }}>{wide ? '查看当前假设附近' : '扩大范围'}</button>}>
      <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-300">
        <span><strong className="text-cyan-200">↑</strong> 高于输入价</span>
        <span><strong className="text-amber-200">≈</strong> 接近输入价（±5%）</span>
        <span><strong>↓</strong> 低于输入价</span>
        <span><strong className="text-amber-200">│</strong> 输入价介于两格之间</span>
        <span><strong>当</strong> 当前假设</span>
      </div>
      <div role="region" aria-label="增长和毛利率网格，可横向滚动" tabIndex={0} className="overflow-x-auto rounded-md focus-visible:outline focus-visible:outline-2 focus-visible:outline-cyan-300">
        <table aria-label="每股模型估值地图" className="w-full min-w-[27rem] border-separate border-spacing-1 text-center text-xs tabular-nums">
          <thead><tr><th scope="col" className="sticky left-0 z-10 min-w-20 bg-slate-900 px-1 pb-1 text-slate-400">毛利率 / 增速</th>{grid.growthTicks.map(growth => <th scope="col" key={growth} className="px-1 pb-1 font-medium text-slate-300">{formatPercent(growth)}</th>)}</tr></thead>
          <tbody>
            {grid.rows.map((row, index) => (
              <tr key={grid.marginTicks[index]}>
                <th scope="row" className="sticky left-0 z-10 bg-slate-900 px-1 font-medium text-slate-300">{formatPercent(grid.marginTicks[index])}</th>
                {row.map((cell, column) => {
                  const status = level(cell.price);
                  const next = crossesReference(cell, row[column + 1]);
                  return (
                    <td key={cell.growth} className="relative min-w-[3.2rem]">
                      {next && <span aria-hidden="true" className="pointer-events-none absolute inset-y-1 -right-1 w-0.5 rounded bg-amber-300" />}
                      <button type="button" aria-label={`${cellLabel(cell)}${next ? '，输入价介于本格与下一增速格之间' : ''}`} aria-pressed={cell === active}
                        className={`flex min-h-10 w-full flex-col items-center justify-center rounded-md border px-1 py-0.5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-cyan-300 ${status.fill} ${cell === active ? 'ring-1 ring-inset ring-slate-100' : 'hover:brightness-125'}`}
                        onClick={() => setSelected({ growth: cell.growth, margin: cell.margin })}>
                        <span className="whitespace-nowrap">{cell.price === null ? '×' : formatCurrency(cell.price, '$', 0)}</span>
                        <span aria-hidden="true" className="text-[11px] opacity-90">{isCurrent(cell) ? '当 ' : ''}{status.symbol}</span>
                      </button>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-700 bg-slate-950/45 p-3">
        <div aria-live="polite" className="text-sm leading-relaxed text-slate-300">
          <p className="font-medium text-slate-100">{cellLabel(active)}</p>
          <p>{active.price === null ? '该组合未能产生有效估值。' : `${level(active.price).text} ${formatCurrency(referencePrice, '$', 2)}，相差 ${signedNumber(active.price - referencePrice, 2)} 美元/股。`}</p>
        </div>
        {onApply && active.price !== null && !isCurrent(active) && <button type="button" className={secondaryButton}
          onClick={() => onApply(active.growth, active.margin)}>应用到当前假设</button>}
      </div>
      <p className="mt-3 text-xs leading-relaxed text-slate-400">{gridStatus}{unavailableSolvers.length > 0 && ` ${unavailableSolvers.join('、')}在各自的求解条件下无有效解。`}</p>
      <ChartTable label="估值地图数值表">
        <thead className="bg-slate-800"><tr><th scope="col" className={cellClass}>前五年增速</th><th scope="col" className={cellClass}>目标毛利率</th><th scope="col" className={cellClass}>模型估值 / 股</th><th scope="col" className={cellClass}>价格差额 / 股</th></tr></thead>
        <tbody>
          {allCells.map(cell => (
            <tr key={`${cell.margin}:${cell.growth}`}>
              <td className={cellClass}>{formatPercent(cell.growth)}{isCurrent(cell) ? ' · 当前' : ''}</td><td className={cellClass}>{formatPercent(cell.margin)}</td>
              <td className={cellClass}>{cell.price === null ? '输入无效' : formatCurrency(cell.price, '$', 2)}</td><td className={cellClass}>{cell.price === null ? '—' : signedNumber(cell.price - referencePrice, 2)}</td>
            </tr>
          ))}
        </tbody>
      </ChartTable>
    </ChartPanel>
  );
}

export function WorkbenchCharts({ context, baseQuarter, sections = allSections, onApplySensitivity }: {
  context: ValuationContext;
  baseQuarter: QuarterData;
  sections?: readonly Section[];
  onApplySensitivity?: (growth: number, margin: number) => void;
}) {
  return (
    <div className="grid min-w-0 gap-4">
      {sections.includes('bridge') && <CashFlowBridge context={context} />}
      {sections.includes('contributions') && <DiscountedContributions context={context} />}
      {sections.includes('sensitivity') && <SensitivityMap context={context} baseQuarter={baseQuarter} onApply={onApplySensitivity} />}
    </div>
  );
}

const scenarioMetrics = [
  { label: 'Y10 收入', unit: '百万美元', decimals: 0, extract: (_valuation: ValuationSummary, year: ForecastYear) => year.revenue },
  { label: 'Y10 毛利率', unit: '百分点', decimals: 1, extract: (_valuation: ValuationSummary, year: ForecastYear) => year.grossProfit / year.revenue * 100 },
  { label: 'Y10 资本开支', unit: '百万美元', decimals: 0, extract: (_valuation: ValuationSummary, year: ForecastYear) => year.capex },
  { label: 'Y10 净再投资', unit: '百万美元', decimals: 0, extract: (_valuation: ValuationSummary, year: ForecastYear) => year.capex - year.depreciation + year.deltaNwc },
  { label: 'Y10 FCFF', unit: '百万美元', decimals: 0, extract: (_valuation: ValuationSummary, year: ForecastYear) => year.fcff },
  { label: '终值占比', unit: '百分点', decimals: 1, extract: (valuation: ValuationSummary) => valuation.enterpriseValue > 0 ? valuation.pvTerminalValue / valuation.enterpriseValue * 100 : NaN },
  { label: '每股模型估值', unit: '美元/股', decimals: 2, extract: (valuation: ValuationSummary) => valuation.valuePerShare },
];

export function ScenarioDifferenceChart({ scenarios }: { scenarios: readonly { name: string; valuation: ValuationSummary }[] }) {
  const [baseIndex, setBaseIndex] = useState(0);
  if (scenarios.length < 2) return null;
  const baselineIndex = baseIndex < scenarios.length ? baseIndex : 0;
  const baseline = scenarios[baselineIndex];
  const rows = scenarioMetrics.map(metric => {
    const baselineValue = metric.extract(baseline.valuation, baseline.valuation.forecastYears[9]);
    const changes = scenarios.flatMap(({ name, valuation }, index) => index === baselineIndex ? [] : [{
      index, name, delta: metric.extract(valuation, valuation.forecastYears[9]) - baselineValue
    }]);
    return { ...metric, changes, scale: Math.max(1e-9, ...changes.map(change => Number.isFinite(change.delta) ? Math.abs(change.delta) : 0)) };
  });
  return (
    <ChartPanel title="场景差异" description="各指标独立缩放。左右方向表示低于或高于所选场景，数值为两种场景直接相减。"
      actions={<label className="flex items-center gap-2 text-sm text-slate-300">比较基准<select aria-label="比较基准" className={`${secondaryButton} max-w-[12rem]`} value={baselineIndex} onChange={event => setBaseIndex(Number(event.target.value))}>
        {scenarios.map((scenario, index) => <option key={index} value={index}>{scenario.name}</option>)}
      </select></label>}>
      <div className="grid gap-4 sm:grid-cols-2">
        {rows.map(row => (
          <div key={row.label} className="rounded-lg border border-slate-700 bg-slate-950/40 p-3">
            <p className="mb-2 text-sm font-medium text-slate-100">{row.label} <span className="font-normal text-slate-400">· {row.unit}</span></p>
            {row.changes.map(change => (
              <div key={change.index} className="mb-1.5 grid grid-cols-[minmax(3rem,1fr)_1.5fr_minmax(3rem,auto)] items-center gap-2 text-xs">
                <span className="break-words text-slate-300">{change.name}</span>
                <div aria-hidden="true" className="relative h-3 rounded bg-slate-800">
                  <span className="absolute inset-y-0 left-1/2 w-px bg-slate-400" />
                  {Number.isFinite(change.delta) && <span className={`absolute inset-y-0.5 rounded-sm ${change.delta < 0 ? 'right-1/2 bg-amber-500' : 'left-1/2 bg-cyan-500'}`}
                    style={{ width: `${Math.abs(change.delta) / row.scale * 50}%` }} />}
                </div>
                <span className="text-right tabular-nums text-slate-200">{Number.isFinite(change.delta) ? signedNumber(change.delta, row.decimals) : '不适用'}</span>
              </div>
            ))}
          </div>
        ))}
      </div>
      <ChartTable label="场景差异数值表">
        <thead className="bg-slate-800"><tr><th scope="col" className={cellClass}>指标</th><th scope="col" className={cellClass}>单位</th>{rows[0].changes.map(change => <th key={change.index} scope="col" className={cellClass}>{change.name}</th>)}</tr></thead>
        <tbody>
          {rows.map(row => <tr key={row.label}><th scope="row" className={cellClass}>{row.label}</th><td className={cellClass}>{row.unit}</td>{row.changes.map(change => <td key={change.index} className={cellClass}>{Number.isFinite(change.delta) ? signedNumber(change.delta, row.decimals) : '不适用'}</td>)}</tr>)}
        </tbody>
      </ChartTable>
    </ChartPanel>
  );
}
