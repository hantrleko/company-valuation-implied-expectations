import { ensure, isId, keysOnly, equalRecord, type Language } from './contract'
import { checkCanonicalUrl, type Comparison, type Ticker } from './comparison'

export type TrackRequest = {schema:'industry-follow/v1'; id:string; resultId:string; lang:Language}
export function trackFor(resultId:string, lang: Language, id:string): TrackRequest {
  ensure(isId(resultId) && isId(id) && (lang==='zh'||lang==='en'))
  return {schema:'industry-follow/v1',id,resultId,lang}
}
export function trackUrl(base:string, r:TrackRequest) {
  ensure(equalRecord(r,trackFor(r.resultId,r.lang,r.id)))
  const url = new URL(base)
  url.search = '?page=valuation&ticker=US3'
  url.hash = new URLSearchParams({ipp:'track',rid:r.id,batch:r.resultId,lang:r.lang}).toString()
  return url.href
}
export function readTrack(href:string) {
  const url = new URL(href)
  const p = new URLSearchParams(url.hash.slice(1))
  const r = trackFor(p.get('batch') || '',p.get('lang') as Language,p.get('rid') || '')
  checkCanonicalUrl(url,new URL(trackUrl(url.origin,r)))
  return r
}

export type Conclusion = 'supported' | 'falsified' | 'inconclusive'
type Proof = {value:number; sourceUrl:string; publishedAt:string; recordedAt:string; correctionReason:string|null}
type Review = {conclusion:Conclusion; note:string; recordedAt:string; evidenceCount:number}
// The company ledger is the scoring authority. No projected cash flow or historical quarter becomes a prediction.
export interface Followed {
  companyId:Ticker; id:string; snapshotId:string; metric:string; period:string; unit:string
  lower:number; upper:number; frozenAt:string; deadline:string
  firstPublishedAt:string|null
  outcome:'pending'|'below'|'within'|'above'|'ineligible'|'unverified'
  evidence:Proof[]; reviews:Review[]
}
export type Update = {
  schema:'industry-review/v1'; request:TrackRequest; createdAt:string; entries:Followed[]
}
function time(value:string) {
  ensure(typeof value==='string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d+)?)?(Z|[+-]\d\d:\d\d)$/.test(value) &&
    Number.isFinite(Date.parse(value)))
  return Date.parse(value)
}
function text(value: string) { return typeof value==='string' && !!value.trim() && value.length<=6000 }
export function checkUpdate(raw:unknown, batch:Comparison, pending?:TrackRequest) {
  const data = raw as Update
  keysOnly(data,['schema','request','createdAt','entries'])
  const r = data.request
  ensure(data.schema==='industry-review/v1' && equalRecord(r,trackFor(batch.resultId,r.lang,r.id)) &&
    (!pending || equalRecord(r,pending)) && Array.isArray(data.entries) && data.entries.length>0 &&
    new Set(data.entries.map(x=>x.id)).size===data.entries.length,'复核记录归属不符 / Review does not match this case')
  const sent = time(data.createdAt)
  for (const e of data.entries) {
    keysOnly(e,['companyId','id','snapshotId','metric','period','unit','lower','upper','frozenAt','deadline',
      'firstPublishedAt','outcome','evidence','reviews'])
    const run = batch.runs.find(v=>v.id===e.companyId)
    ensure(run && run.snapshotId && run.snapshotId===e.snapshotId && text(e.id) && text(e.metric) && text(e.unit) &&
      typeof e.period==='string' && e.period.length<=500 && Number.isFinite(e.lower) && Number.isFinite(e.upper) &&
      e.lower<=e.upper && time(e.frozenAt)>=time(batch.createdAt) && time(e.frozenAt)<=sent &&
      time(e.deadline)>time(e.frozenAt) && Array.isArray(e.evidence) && Array.isArray(e.reviews))
    const first = e.firstPublishedAt === null ? null : time(e.firstPublishedAt)
    let last = time(e.frozenAt)
    for (const [index,p] of e.evidence.entries()) {
      keysOnly(p,['value','sourceUrl','publishedAt','recordedAt','correctionReason'])
      const source = new URL(p.sourceUrl)
      ensure(Number.isFinite(p.value) && text(p.sourceUrl) && source.protocol==='https:' && !source.username && !source.password &&
        time(p.publishedAt)<=time(p.recordedAt) && (first===null || time(p.publishedAt)>=first) &&
        last<=time(p.recordedAt) && time(p.recordedAt)<=sent && (index===0 && p.correctionReason===null || text(p.correctionReason!)))
      last = time(p.recordedAt)
    }
    const latest = e.evidence[e.evidence.length-1]
    if (!latest) ensure(e.outcome==='pending' && first===null)
    else if (first===null) ensure(e.outcome==='unverified')
    else if (time(e.deadline)>first) ensure(e.outcome==='ineligible')
    else ensure((e.outcome==='within' && latest.value>=e.lower && latest.value<=e.upper) ||
      (e.outcome==='below' && latest.value<e.lower) || (e.outcome==='above' && latest.value>e.upper))
    for (const v of e.reviews) {
      keysOnly(v,['conclusion','note','recordedAt','evidenceCount'])
      ensure(['supported','falsified','inconclusive'].includes(v.conclusion) && text(v.note) &&
        Number.isInteger(v.evidenceCount) && v.evidenceCount>0 && v.evidenceCount<=e.evidence.length &&
        time(v.recordedAt)>=time(e.evidence[v.evidenceCount-1].recordedAt) && time(v.recordedAt)<=sent)
    }
  }
  return data
}

// Accept only extensions of existing evidence histories. Imports can never replace a frozen range.
export function mergeEntries(before:Followed[], incoming:Followed[]) {
  const indexed = new Map(before.map(e=>[e.id,e]))
  for (const entry of incoming) {
    const old = indexed.get(entry.id)
    if (old) {
      const core = (e:Followed)=>[e.id,e.companyId,e.snapshotId,e.metric,e.unit,e.period,e.lower,e.upper,e.frozenAt,e.deadline]
      ensure(equalRecord(core(old),core(entry)) && (!old.evidence.length || old.firstPublishedAt===entry.firstPublishedAt) &&
        equalRecord(old.evidence,entry.evidence.slice(0,old.evidence.length)) &&
        equalRecord(old.reviews,entry.reviews.slice(0,old.reviews.length)),
        '复核版本过旧或与原记录冲突 / Conflicting or stale review history')
    }
    indexed.set(entry.id,entry)
  }
  return [...indexed.values()]
}
