// Public contract shared by the two applications. Valuation stays in the company workbench.
import closes from './closes.json'
import {
  checkPath, cutoff, ensure, equalRecord, facts, isId, keysOnly, newYork, resolveCohort,
  type Annual, type Language, type PricedPath, type Quote, type Selection,
} from './contract'

export { closes }
export const tickers = ['nvda','amd','avgo'] as const
export type Ticker = typeof tickers[number]
export type Focus = Ticker | 'all'
export const batchKey = (id: string) => 'ef.compare.v2.request.' + id
export const batchReceipt = (id: string) => 'ef.compare.v2.receipt.' + id
export const isTicker = (value: unknown): value is Ticker => tickers.some(id => id === value)

export function batchFor(selection: Selection, id: string, lang: Language, focus: Focus = 'all') {
  ensure(isId(id) && (lang === 'zh' || lang === 'en') && (focus === 'all' || isTicker(focus)))
  const {rows} = resolveCohort(selection)
  ensure(equalRecord(facts.members,tickers) && closes.currency === 'USD')
  const active = rows.filter(r => !r.gaps.length && (focus === 'all' || r.id === focus))
  ensure(active.length, '所选公司没有完整可用的年报 / No eligible annual for this selection')
  return {
    schema:'industry-request/v2' as const, id, lang, focus, axis:selection.axis,
    date:selection.date, time:selection.time, cohort:facts.cohort, pack:facts.pack,
    version:facts.version, tape:closes.version, model:facts.model, members:rows.map(r=>r.baselineId),
  }
}
export type BatchRequest = ReturnType<typeof batchFor>
export function checkBatch(raw: unknown) {
  const r = raw as BatchRequest
  ensure(r && isId(r.id))
  const canonical = batchFor(r,r.id,r.lang,r.focus)
  ensure(equalRecord(r,canonical),'研究日、样本、报价或年报版本冲突 / Date, cohort, quote or filing version conflict')
  return canonical
}

export function batchUrl(base: string, r: BatchRequest) {
  checkBatch(r)
  const url = new URL(base)
  url.search = '?page=valuation&ticker=' + (r.focus === 'all' ? 'US3' : r.focus.toUpperCase())
  url.hash = new URLSearchParams({
    ipp:'2', rid:r.id, focus:r.focus, lang:r.lang, axis:String(r.axis), asof:r.date, et:r.time,
    cohort:r.cohort, pack:r.pack, facts:r.version, prices:r.tape, model:r.model, periods:r.members.join(','),
  }).toString()
  return url.href
}
export function checkCanonicalUrl(actual: URL, expected: URL) {
  const normalized = (p: URLSearchParams) => { p.sort(); return p.toString() }
  const hash = (url: URL) => normalized(new URLSearchParams(url.hash.slice(1)))
  ensure(normalized(actual.searchParams) === normalized(expected.searchParams) && hash(actual) === hash(expected),
    '链接已过期或参数冲突，请从利润池重新进入 / Invalid or outdated link')
}
export function readBatchLink(href: string) {
  const url = new URL(href)
  const p = new URLSearchParams(url.hash.slice(1))
  const req = batchFor({axis:Number(p.get('axis')),date:p.get('asof') || '',time:p.get('et') || ''},
    p.get('rid') || '',p.get('lang') as Language,p.get('focus') as Focus)
  checkCanonicalUrl(url,new URL(batchUrl(url.origin,req)))
  return req
}

export function quotesFor(selection: Selection, id: Ticker) {
  const ms = cutoff(selection)
  return closes.quotes.filter(q=>q.companyId === id && q.sessionDate === selection.date && Date.parse(q.observedAt) <= ms)
}

export function checkQuote(q: Quote, target: Annual, selection: Selection) {
  keysOnly(q,['companyId','sessionDate','observedAt','price','shareBasis','sourceUrl'])
  ensure(q.companyId === target.id && q.sessionDate === selection.date && typeof q.observedAt === 'string' &&
    /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(q.observedAt) &&
    Date.parse(q.observedAt) <= cutoff(selection) && newYork(Date.parse(q.observedAt)).slice(0,10) === selection.date &&
    Number.isFinite(q.price) && q.price > 0 && q.price <= 1e7 && typeof q.sourceUrl === 'string' &&
    q.sourceUrl.length <= 2000 && !/[\s<>\u0060\\]/.test(q.sourceUrl),
    '报价与公司、日期或截止时点不匹配 / Quote does not match issuer or cutoff')
  const source = new URL(q.sourceUrl)
  ensure(source.protocol === 'https:' && !source.username && !source.password)
  const entry = closes.splits.find(row=>row.id === target.id)
  ensure(entry)
  const {split} = entry
  const bases = split ? [split.before,split.after] : ['as-filed']
  ensure(bases.includes(q.shareBasis) && bases.includes(target.shareBasis),'股数与拆股口径不符 / Share basis mismatch')
  if (!split || target.shareBasis === q.shareBasis) return q.price
  return q.shareBasis === split.before ? q.price / split.ratio : q.price * split.ratio
}

export type PricedMember = PricedPath & { id: Ticker; baselineId: string; snapshotId: string | null }
export type BlockedMember = { id: Ticker; reason: 'annual' | 'quote' | 'unsolved' | 'invalid' }
export interface Comparison {
  schema: 'industry-comparison/v2'
  request: BatchRequest
  resultId: string
  createdAt: string
  unit: 'USD million'
  mode: 'historical-replay'
  runs: PricedMember[]
  blocked: BlockedMember[]
}

export function requested(r: BatchRequest): readonly Ticker[] {
  return r.focus === 'all' ? tickers : [r.focus]
}

export function checkComparison(raw: unknown, pending?: BatchRequest): Comparison {
  const r = raw as Comparison
  keysOnly(r,['schema','request','resultId','createdAt','unit','mode','runs','blocked'])
  const req = checkBatch(r.request)
  if (pending) ensure(equalRecord(req,pending),'与待返回请求不匹配 / Wrong request')
  ensure(r.schema==='industry-comparison/v2' && r.unit===facts.unit && r.mode==='historical-replay' &&
    isId(r.resultId) && typeof r.createdAt==='string' && new Date(r.createdAt).toISOString()===r.createdAt &&
    Array.isArray(r.runs) && r.runs.length >= 1 && Array.isArray(r.blocked))
  const {rows} = resolveCohort(req)
  const expected = requested(req)
  ensure(r.runs.length + r.blocked.length === expected.length &&
    equalRecord(r.runs.map(x=>x.id),expected.filter(id=>r.runs.some(x=>x.id===id))) &&
    equalRecord(r.blocked.map(x=>x.id),expected.filter(id=>!r.runs.some(x=>x.id===id))),
    '公司重复或不完整 / Duplicate or missing member')
  for (const gap of r.blocked) {
    keysOnly(gap,['id','reason'])
    ensure(['annual','quote','unsolved','invalid'].includes(gap.reason))
    ensure((gap.reason === 'annual') === !rows.some(row=>row.id===gap.id && !row.gaps.length))
  }
  const snapshotIds = new Set<string>()
  for (const run of r.runs) {
    keysOnly(run,['id','baselineId','snapshotId','input','quote','quoteOrigin','solver','basis','price',
      'shareBasis','growth','repriced','residualPerShare','path'])
    const row = rows.find(v=>v.id===run.id)
    ensure(row && !row.gaps.length && row.baselineId === run.baselineId && row.shareBasis === run.shareBasis &&
      equalRecord(run.solver,{status:'solved',revenueModel:'consolidated',bounds:[-.3,1]}) &&
      equalRecord(run.basis,{revenue:row.revenue,grossProfit:row.grossProfit,netDebt:row.netDebt,shares:row.shares}))
    const converted = checkQuote(run.quote,row,req)
    ensure(run.quoteOrigin === 'csv' || run.quoteOrigin === 'filing' &&
      quotesFor(req,run.id).some(q=>equalRecord(q,run.quote)), '内置报价不匹配 / Unrecognized close')
    if (run.snapshotId !== null) {
      ensure(isId(run.snapshotId) && !snapshotIds.has(run.snapshotId))
      snapshotIds.add(run.snapshotId)
    }
    checkPath(run,row,req,converted)
  }
  ensure(!snapshotIds.size || snapshotIds.size===r.runs.length,'保存的快照不完整 / Partial save')
  ensure(new Set(r.runs.map(run=>Date.parse(run.quote.observedAt))).size === 1,
    '同日比较须使用完全相同的报价时点 / Quote timestamps differ')
  return r
}

export function batchSummary(r: Comparison) {
  checkComparison(r)
  return r.request.date + ' · ' + r.runs.map(run=>run.id.toUpperCase()).join(' / ')
}
export function saveText(text: string, filename: string, mime = 'application/json') {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([text],{type:mime+';charset=utf-8'}))
  a.download = filename
  a.click()
  setTimeout(()=>URL.revokeObjectURL(a.href),30_000)
}
