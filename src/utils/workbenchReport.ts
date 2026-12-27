import { quoteSource } from '../industry/quoteSource';
import { formatCurrency, formatNumber, formatPercent } from './formatters';
import { ValuationContext } from './valuationContext';
import { baselineLabel } from './researchData';

const money = (value: number) => formatCurrency(value, '$', 2);

export function workbenchReport(context: ValuationContext, shareUrl?: string, note = '') {
  const { baseline, company, inputs, price, valuation, growth, margin } = context;
  const simulation = valuation.monteCarlo;
  const shareSource = { live: '接入报价', snapshot: '演示快照', custom: '情景价格', filing: '旧价假设', historical: '历史收盘价' }[price.source];
  const metrics = valuation.forecastYears.map(year => (
    `| Y${year.year} | ${formatNumber(year.revenue)} | ${formatPercent(year.grossProfit / year.revenue)} | ${formatNumber(year.nopat)} | ${formatNumber(year.capex)} | ${formatNumber(year.depreciation)} | ${formatNumber(year.deltaNwc)} | ${formatNumber(year.fcff)} | ${formatPercent(year.remainingFraction)} | ${formatNumber(year.pvFcff)} |`
  )).join('\n');
  const describeSolution = (solution: typeof growth) => solution.value === null
    ? '在支持区间内无有效解'
    : `${formatPercent(solution.value)}（市值残差 ${formatNumber(solution.residual ?? 0, 2)} USD 百万）`;
  return `# ${company.ticker} ${company.chineseName}估值快照

- 财报基准 ${baselineLabel(baseline)}，披露日期 ${baseline.availableFrom}。${baseline.acceptedAt ? ` EDGAR 接收 ${baseline.acceptedAt}。` : ''}
- 基准 ID **${context.baselineId}**，模型 **${context.modelVersion}**
- 折现日期 ${context.valuationDate}${context.researchTime?.time ? `，美东 ${context.researchTime.time}` : ''}，股数及净债务日期 ${baseline.periodEnd}
- 输入价格 ${money(price.price)} / 股，${shareSource}。交易时点 ${price.observedAt || '未知'}，抓取时间 ${price.fetchedAt || '不适用'}
- 股数 ${formatNumber(company.sharesOutstanding)} 百万股，拆股口径 ${baseline.shareBasis}，净债务 ${formatNumber(company.netDebt)} USD 百万
${price.historicalQuote ? `- [历史收盘价来源](${quoteSource(price.historicalQuote.sourceUrl)})，原价 ${money(price.historicalQuote.price)}，原股数口径 ${price.historicalQuote.shareBasis}\n` : ''}${shareUrl ? `- [还原模型假设和固定价](${shareUrl})\n` : ''}
${note ? `## 研究者判断\n\n${note}\n` : ''}

## 估值和隐含预期

- 基准 DCF ${money(valuation.valuePerShare)} / 股，蒙特卡洛 P10–P90 ${money(simulation.p10Price)}–${money(simulation.p90Price)} / 股
- 概率加权情景值 ${money(valuation.expectedValuePerShare)} / 股。基准 DCF 相对输入价差 ${formatPercent(valuation.upsideToBase)}（以输入价为分母），输入价相对基准估值的折价率 ${valuation.discountToBase === null ? '不适用' : formatPercent(valuation.discountToBase)}（以基准估值为分母）。
- 隐含前五年增长 ${describeSolution(growth)}。后五年固定增长 ${formatPercent(context.implied.laterGrowth)}。
- 固定前五年增长 ${formatPercent(context.implied.fixedGrowth)}、后五年增长 ${formatPercent(context.implied.laterGrowth)} 时，隐含毛利率 ${describeSolution(margin)}。
- WACC ${formatPercent(inputs.wacc)}，终值增长率 ${formatPercent(inputs.terminalGrowthRate)}，终值 ROIC ${formatPercent(inputs.terminalRoic ?? .15)}
- 预测期现金流现值 ${formatNumber(valuation.pvExplicitFcff)}，终值现值 ${formatNumber(valuation.pvTerminalValue)}，单位 USD 百万。
- 模拟次数 ${context.simulation.iterations}，随机种子 ${context.simulation.seed}，增长、毛利及 WACC 的采样标准差分别为 ${formatPercent(context.simulation.growthSigma)}、${formatPercent(context.simulation.marginSigma)}、${formatPercent(context.simulation.waccSigma)}。

## 现金流预测

金额单位为 USD 百万。

| 预测年 | 收入 | 毛利率 | NOPAT | 资本开支 | 折旧 | 营运资本增量 | FCFF | 剩余比例 | FCFF 现值 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
${metrics}

## 数据与证据

模型推演，投资评级暂停。历史可得性状态 **${context.historicalAvailability}**。

${baseline.fields.totalRevenue.url ? `- [财报原件](${baseline.fields.totalRevenue.url})\n` : ''}
${context.warnings.map(warning => `- ${warning}`).join('\n')}
`;
}
