import { COMPANIES } from '../data/companies'
import { DEFAULT_FORECASTS } from '../data/defaultForecasts'
import { validateForecastInputs } from '../utils/dcfSolver'
import {
  alignReportedDrivers, applyResearchBaseline, asFiledHistory, chooseBaseline, filedHistoryQuotes,
} from '../utils/researchData'
import {
  convertSharePrice, isHistoricalQuote, marketInstant, type HistoricalQuote,
} from '../utils/researchPrices'
import { calculateWithBasis, createValuationContext, MODEL_VERSION } from '../utils/valuationContext'
import {
  checkRequest, checkResult, cutoff, ensure, facts, issuer, modelKeys, near, resolveCohort,
  type Rates, type StudyRequest, type StudyResult, type Selection, type Annual, type PricedPath,
} from './contract'

export function presetFor(id: string) {
  const defaults = DEFAULT_FORECASTS[id]
  return {
    wacc: defaults.wacc,
    targetGrossMargin: defaults.targetGrossMargin,
    volumeGrowthYears6to10: defaults.volumeGrowthYears6to10,
    terminalGrowthRate: defaults.terminalGrowthRate,
  }
}
export const preset = presetFor(issuer)
export type Settings = typeof preset

export function validQuotes(request: StudyRequest, extra: HistoricalQuote[] = []) {
  const ms = cutoff(request)
  const unique = new Map<string, HistoricalQuote>()
  for (const q of [...filedHistoryQuotes, ...extra]) {
    if (isHistoricalQuote(q) && q.companyId === issuer && q.sessionDate === request.date &&
        Date.parse(q.observedAt) <= ms && !/[\s<>\u0060]/.test(q.sourceUrl)) {
      const key = JSON.stringify([Date.parse(q.observedAt), q.price, q.shareBasis, q.sourceUrl])
      if (!unique.has(key)) unique.set(key,q)
    }
  }
  return [...unique.values()]
}

export function baselineFor(raw: StudyRequest) {
  const request = checkRequest(raw)
  const { target } = resolveCohort(request)
  ensure(target)
  return { request, ...annualFor(request, target) }
}

export function annualFor(request: Selection, target: Annual) {
  const { date, time } = request
  const { fy, baselineId, id: companyId } = target
  ensure(resolveCohort(request).rows.some(r=>r === target), '年报时点不符 / Wrong baseline date')
  const researchTime = { date, time }
  const instant = marketInstant(researchTime)
  const company = COMPANIES.find(c => c.id === companyId)
  ensure(instant && Date.parse(instant) === cutoff(request) && company && MODEL_VERSION === facts.model)
  const basePeriod = `${fy}-FY` as const
  const selected = chooseBaseline(companyId,basePeriod,researchTime,baselineId)
  const b = selected.baseline
  const template = asFiledHistory(companyId).find(row => row.isAnnual && row.period === basePeriod)
  ensure(target && template && selected.status === 'available' && b && b.id === baselineId &&
    b.periodKind === 'annual' && b.companyId === companyId && b.currency === 'USD' &&
    b.periodStart === target.start && b.periodEnd === target.end && b.fiscalYear === fy &&
    b.shareBasis === target.shareBasis && b.acceptedAt === target.acceptedAt &&
    b.fields.totalRevenue.unit === facts.unit && b.fields.totalRevenue.value === target.revenue &&
    b.fields.costOfGoodsSold.value === target.cost && b.fields.sharesOutstanding.value === target.shares,
    '该研究时点没有匹配的已公开年报，请在利润池核对数据版本。 / Annual version unavailable.')
  return { researchTime, company, basePeriod, target, baseline: b, row: applyResearchBaseline(template, b) }
}

// Nothing in this module reads, mutates or persists the ordinary workspace.
export function solveStudy(raw: StudyRequest, quote: HistoricalQuote, settings: Settings = preset) {
  const { request, ...data } = baselineFor(raw)
  const { context, solved } = solveAnnual(data,quote,settings,filedHistoryQuotes.includes(quote))
  if (!solved) return { context, solved:null }
  const output: Omit<StudyResult,'resultId' | 'createdAt' | 'snapshotId'> = {
    schema: 'industry-result/v1', request, mode:'historical-replay', model: context.modelVersion,
    unit:'USD million', ...solved.output,
  }
  return { context, solved: { ...solved, output } }
}

export function solveAnnual(data: ReturnType<typeof annualFor>, quote: HistoricalQuote, settings: Settings, filing: boolean) {
  const { researchTime, company, target, baseline, row, basePeriod } = data
  const defaults = DEFAULT_FORECASTS[target.id]
  ensure(isHistoricalQuote(quote) && quote.companyId === target.id && quote.sessionDate === researchTime.date &&
    Date.parse(quote.observedAt) <= cutoff({ ...researchTime, axis:target.axis }) && !/[\s<>\u0060]/.test(quote.sourceUrl),
    '缺同日且不晚于研究时点的报价。 / Missing same-day historical quote.')
  const { companyId, sessionDate, observedAt, price: rawPrice, shareBasis, sourceUrl } = quote
  const historicalQuote = { companyId, sessionDate, observedAt, price: rawPrice, shareBasis, sourceUrl }
  const price = {
    price: convertSharePrice(rawPrice, shareBasis, baseline.shareBasis), source: 'historical' as const,
    currency: 'USD' as const, observedAt, fetchedAt: '', historicalQuote,
  }
  const { wacc, targetGrossMargin, volumeGrowthYears6to10, terminalGrowthRate } = settings
  ensure(wacc > terminalGrowthRate && wacc <= 1 && terminalGrowthRate >= 0 &&
    terminalGrowthRate < (defaults.terminalRoic ?? .15),
    '永续增长率须非负且低于 WACC 和终值 ROIC，WACC 最高 100%。 / Check discount and terminal rates.')
  ensure(targetGrossMargin > 0 && targetGrossMargin <= 1 &&
    volumeGrowthYears6to10 >= -.3 && volumeGrowthYears6to10 <= 1,
    '毛利率须在 0% 以上至 100%，后五年增速须在 −30% 至 100%。 / Check margin and growth.')
  const inputs = alignReportedDrivers({
    ...defaults, wacc, targetGrossMargin, volumeGrowthYears6to10, terminalGrowthRate,
    terminalRoic: defaults.terminalRoic ?? .15, depreciationRatioOfRevenue: defaults.depreciationRatioOfRevenue ?? .03,
  },baseline)
  ensure(inputs.revenueModel === 'consolidated' && !inputs.segments && !inputs.segmentAnchors,
    '仅支持合并收入口径。 / Consolidated model only.')
  validateForecastInputs(inputs)
  const options = { baseline, researchTime }
  const context = createValuationContext(company,row,inputs,target.fy,price,undefined,options)
  const { growth, implied, basis } = context
  ensure(basis.shares === target.shares && basis.netDebt === target.netDebt && basis.revenue === target.revenue)
  if (growth.status !== 'solved' || growth.value === null) return { context, solved: null }

  // Only the repriced solution belongs in a research result.
  const solvedInputs = { ...context.inputs, volumeGrowthYears1to5: growth.value, volumeGrowthYears6to10: implied.laterGrowth }
  const { forecastYears, valuePerShare } = calculateWithBasis(basis,solvedInputs)
  const residualPerShare = valuePerShare - price.price
  ensure(near(residualPerShare, growth.priceResidual!) &&
    Math.abs(residualPerShare) <= Math.max(.01, price.price * .0001) / 2,
    '代回误差超出求解容差。 / Price residual exceeds tolerance.')
  const output: PricedPath = {
    input: Object.fromEntries(modelKeys.map(k => [k,solvedInputs[k]])) as Rates,
    solver: { status:'solved', bounds:growth.bounds, revenueModel:'consolidated' },
    basis: { revenue: basis.revenue, grossProfit: target.grossProfit, shares: basis.shares, netDebt:basis.netDebt },
    quote: historicalQuote, quoteOrigin: filing ? 'filing' : 'csv',
    price: price.price, shareBasis: baseline.shareBasis, growth: growth.value, repriced: valuePerShare,
    residualPerShare, path: forecastYears.slice(0,5).map(({year,revenue,grossProfit}) => ({year,revenue,grossProfit})),
  }
  const archiveContext = () => createValuationContext(company,row,solvedInputs,target.fy,price,undefined,options)
  return { context, solved: { output, basePeriod, archiveContext } }
}

export type Solution = NonNullable<ReturnType<typeof solveStudy>['solved']>
export function makeResult(solution: Solution, snapshotId: string | null = null) {
  return checkResult({ ...solution.output, resultId: crypto.randomUUID(), createdAt: new Date().toISOString(), snapshotId })
}
