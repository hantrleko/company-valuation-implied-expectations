// Canonical source: valuation desk. Sync this file and facts.json together.
// No React, browser storage or DCF computations belong in the transport contract.
import facts from './facts.json'
export { facts }
export type Annual = typeof facts.rows[number]
export type Language = 'zh' | 'en'
export type Selection = { axis: number; date: string; time: string }
export const example: Selection = { axis: 2024, date: '2025-02-27', time: '16:00' }
export const ttl = 15 * 60_000
export const issuer = 'nvda'
export const receiptKey = (id: string) => 'ef.industry.v1.receipt.' + id
export const requestKey = (id: string) => 'ef.industry.v1.request.' + id

export function isId(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(value)
}

export function ensure(condition: unknown, message = '研究数据无效 / Invalid research data'): asserts condition {
  if (!condition) throw new Error(message)
}

const eastern = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/New_York', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit',
})
export function newYork(stamp: number) {
  const p = Object.fromEntries(eastern.formatToParts(stamp).map(k => [k.type, k.value]))
  return p.year + '-' + p.month + '-' + p.day + 'T' + p.hour + ':' + p.minute + ':' + p.second
}

export function cutoff({date, time}: Selection) {
  ensure(typeof date === 'string' && typeof time === 'string' && /^20\d\d-\d\d-\d\d$/.test(date) && /^\d\d:\d\d$/.test(time), '请指定美东日期和时间 / Set an ET date and time')
  const expected = date + 'T' + time + ':00'
  const matches = ['-04:00','-05:00'].map(offset => Date.parse(expected + offset))
    .filter(ms => Number.isFinite(ms) && newYork(ms) === expected)
  ensure(matches.length === 1, '美东日期无效或时刻不明确 / Invalid or ambiguous ET time')
  return matches[0]
}

function released(record: {filed: string; acceptedAt: string | null}, date: string, ms: number) {
  const accepted = Date.parse(record.acceptedAt || '')
  if (!Number.isFinite(accepted)) return record.filed < date
  const day = newYork(accepted).slice(0,10)
  if (day < date && record.filed < date) return true
  return day === date && day === record.filed && accepted <= ms
}

export function resolveCohort(selection: Selection) {
  const ms = cutoff(selection)
  ensure([2023,2024,2025].includes(selection.axis), '仅支持 2023–2025 对齐年 / Unsupported cohort year')
  const rows: Annual[] = []
  const missing: string[] = []
  for (const id of facts.members) {
    const versions = facts.rows.filter(row => row.axis === selection.axis && row.id === id
      && row.end <= selection.date && released(row, selection.date, ms)
      && row.sources.every(s => released(s, selection.date, ms)))
    const chosen = versions[versions.length-1]
    if (chosen) rows.push(chosen)
    else missing.push(id)
  }
  return { rows, missing, target: rows.find(r => r.id === issuer) }
}

export function requestFor(selection: Selection, id: string, lang: Language) {
  const {target, rows} = resolveCohort(selection)
  ensure(isId(id) && (lang === 'zh' || lang === 'en'))
  ensure(target && !target.gaps.length, '研究时点没有完整的英伟达年报 / NVDA annual unavailable at cutoff')
  return {
    schema: 'industry-request/v1' as const, id, lang, issuer, axis: selection.axis, date: selection.date,
    time: selection.time, pack: facts.pack, version: facts.version, cohort: facts.cohort,
    fy: target.fy, end: target.end, baselineId: target.baselineId, members: rows.map(r => r.baselineId),
  }
}
export type StudyRequest = ReturnType<typeof requestFor>

export function equalRecord(actual: unknown, expected: unknown): boolean {
  if (actual === expected) return true
  if (!actual || !expected || typeof actual !== 'object' || typeof expected !== 'object'
    || Array.isArray(actual) !== Array.isArray(expected)) return false
  const record = actual as Record<string, unknown>
  const entries = Object.entries(expected)
  return Object.keys(record).length === entries.length && entries.every(([k, v]) => Object.prototype.hasOwnProperty.call(record,k) && equalRecord(record[k],v))
}

export function checkRequest(raw: unknown): StudyRequest {
  const r = raw as StudyRequest
  ensure(r && isId(r.id))
  const value = requestFor(r, r.id, r.lang)
  ensure(equalRecord(r,value), '样本、财年或版本不匹配 / Cohort, period or version mismatch')
  return value
}

export function requestUrl(base: string, r: StudyRequest) {
  const url = new URL(base)
  url.search = '?page=valuation&ticker=NVDA'
  url.hash = new URLSearchParams({
    ipp:'1', rid:r.id, lang:r.lang, axis:String(r.axis), fy:String(r.fy), end:r.end, asof:r.date, et:r.time,
    cohort:r.cohort, pack:r.pack, facts:r.version, baseline:r.baselineId,
  }).toString()
  return url.href
}

export function readLink(href: string) {
  const url = new URL(href)
  const p = new URLSearchParams(url.hash.slice(1))
  const req = requestFor({axis:Number(p.get('axis')),date:p.get('asof') || '',time:p.get('et') || ''},
    p.get('rid') || '',p.get('lang') as Language)
  const canonical = new URL(requestUrl(url.origin,req))
  const sorted = (params: URLSearchParams) => { params.sort(); return params.toString() }
  ensure(sorted(url.searchParams) === sorted(canonical.searchParams) &&
    sorted(p) === sorted(new URLSearchParams(canonical.hash.slice(1))),
    '链接过期或含冲突参数，请从利润池重新进入 / Outdated or conflicting link')
  return req
}

export const modelKeys = [
  'wacc','targetGrossMargin','volumeGrowthYears6to10','terminalGrowthRate','terminalRoic',
  'taxRate','rdRatioOfRevenue','sgaRatioOfRevenue','capexRatioOfRevenue','deltaNwcRatioOfRevenue',
  'depreciationRatioOfRevenue','elapsedYears',
] as const
export type Rates = Record<typeof modelKeys[number], number>
export interface Quote {
  companyId: string; sessionDate: string; observedAt: string; price: number; shareBasis: string; sourceUrl: string
}
export interface StudyResult {
  schema: 'industry-result/v1'
  request: StudyRequest
  resultId: string
  snapshotId: string | null
  createdAt: string
  model: string
  unit: 'USD million'
  mode: 'historical-replay'
  input: Rates
  quote: Quote
  quoteOrigin: 'filing' | 'csv'
  solver: { status: 'solved'; revenueModel: 'consolidated'; bounds: [number, number] }
  basis: { revenue: number; grossProfit: number; netDebt: number; shares: number }
  price: number
  shareBasis: string
  growth: number
  repriced: number
  residualPerShare: number
  path: {year: number; revenue: number; grossProfit: number}[]
}

export function near(a: number, b: number) {
  return Number.isFinite(a) && Number.isFinite(b) && Math.abs(a-b) <= Math.max(1, Math.abs(b))*1e-10
}
export function keysOnly(obj: object, keys: readonly string[]) {
  ensure(obj && typeof obj === 'object' && !Array.isArray(obj) && Object.keys(obj).length === keys.length &&
    keys.every(k => Object.prototype.hasOwnProperty.call(obj,k)))
}
export function checkResult(raw: unknown, expected?: StudyRequest): StudyResult {
  const r = raw as StudyResult
  keysOnly(r,['schema','request','resultId','snapshotId','createdAt','model','unit','mode','input','quote','quoteOrigin','solver','basis',
    'price','shareBasis','growth','repriced','residualPerShare','path'])
  const req = checkRequest(r.request)
  if (expected) ensure(equalRecord(req,expected), '其他研究请求的结果 / Result belongs to another request')
  const {target} = resolveCohort(req)
  ensure(target && r.schema === 'industry-result/v1' && r.model === facts.model &&
    r.unit === facts.unit && r.mode === 'historical-replay' && isId(r.resultId) &&
    (r.snapshotId === null || isId(r.snapshotId)) && typeof r.createdAt === 'string' &&
    new Date(r.createdAt).toISOString() === r.createdAt)
  ensure(equalRecord(r.solver,{status:'solved',revenueModel:'consolidated',bounds:[-.3,1]}) &&
    equalRecord(r.basis,{revenue:target.revenue,grossProfit:target.grossProfit,netDebt:target.netDebt,shares:target.shares})
    && (r.quoteOrigin === 'filing' || r.quoteOrigin === 'csv'))
  const q = r.quote
  keysOnly(q,['companyId','sessionDate','observedAt','price','shareBasis','sourceUrl'])
  ensure(q.companyId === issuer && q.sessionDate === req.date && typeof q.observedAt === 'string' &&
    /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(q.observedAt) &&
    Date.parse(q.observedAt) <= cutoff(req) && newYork(Date.parse(q.observedAt)).slice(0,10) === req.date &&
    Number.isFinite(q.price) && q.price > 0 && q.price <= 1e7 && typeof q.sourceUrl === 'string' && q.sourceUrl.length <= 2000)
  const source = new URL(q.sourceUrl)
  ensure(!/[\s<>\u0060]/.test(q.sourceUrl) && source.protocol === 'https:' && !source.username && !source.password)
  if (r.quoteOrigin === 'filing') {
    ensure(facts.quoteDates.includes(q.sessionDate) && source.hostname === 'www.sec.gov' &&
      source.pathname.startsWith('/Archives/edgar/data/'), '内置报价来源不一致 / Unrecognized filing source')
  }
  const split = facts.split
  ensure((q.shareBasis === split.before || q.shareBasis === split.after) && target.shareBasis === r.shareBasis)
  const converted = q.shareBasis === r.shareBasis ? q.price :
    q.shareBasis === split.before ? q.price / split.ratio : q.price * split.ratio
  checkPath(r, target, req, converted)
  return r
}

export type PricedPath = Pick<StudyResult,'input'|'solver'|'quote'|'quoteOrigin'|'basis'|'price'|'shareBasis'|'growth'|'repriced'|'residualPerShare'|'path'>

export function checkPath(r: PricedPath, target: Annual, req: Selection, converted: number) {
  ensure(near(r.price,converted) && r.price > 0 && Number.isFinite(r.repriced) && r.repriced > 0 && near(r.repriced-r.price,r.residualPerShare) &&
    Math.abs(r.residualPerShare) <= Math.max(.01,r.price*.0001)/2, '价格未能代回 / Failed price check')
  const p = r.input
  keysOnly(p,modelKeys)
  ensure(modelKeys.every(k=>Number.isFinite(p[k])) && p.wacc > p.terminalGrowthRate && p.terminalGrowthRate >= 0 &&
    p.terminalRoic > p.terminalGrowthRate && p.elapsedYears >= 0 && p.elapsedYears < 10 &&
    p.targetGrossMargin > 0 && p.targetGrossMargin <= 1 && p.taxRate >= 0 && p.taxRate <= 1 &&
    p.volumeGrowthYears6to10 > -1 && Math.min(p.rdRatioOfRevenue,p.sgaRatioOfRevenue,p.capexRatioOfRevenue,p.depreciationRatioOfRevenue) >= 0)
  // Confirm actual/actual elapsed years against each issuer's own reporting date.
  const year = new Date(target.end).getUTCFullYear() + Math.floor(p.elapsedYears)
  const anniversary = (y: number) => Date.parse(String(y) + target.end.slice(4))
  ensure(near(p.elapsedYears, Math.floor(p.elapsedYears) +
    (Date.parse(req.date) - anniversary(year)) / (anniversary(year+1) - anniversary(year))))
  ensure(p.wacc <= 1 && p.volumeGrowthYears6to10 >= -.3 && p.volumeGrowthYears6to10 <= 1 &&
    p.terminalRoic <= 1 && Math.max(p.rdRatioOfRevenue,p.sgaRatioOfRevenue,p.capexRatioOfRevenue,
    p.depreciationRatioOfRevenue,Math.abs(p.deltaNwcRatioOfRevenue)) <= 1)
  ensure(Number.isFinite(r.growth) && r.growth >= -.3 && r.growth <= 1 && Array.isArray(r.path) && r.path.length === 5)
  r.path.forEach((point,index) => {
    keysOnly(point,['year','revenue','grossProfit'])
    ensure(point.year === index+1 && point.revenue > 0 && point.grossProfit > 0 &&
      near(point.revenue,target.revenue*(1+r.growth)**point.year) &&
      near(point.grossProfit,point.revenue*p.targetGrossMargin), '反解路径与基期或假设矛盾 / Inconsistent implied path')
  })
  return r
}
