import {
  appendThesisReview, freezeForecast, getEvidenceHistory, getFirstPublishedAt, getRangeOutcome,
  readLedgerEntries, reconcileForecast, type LedgerEntry,
} from '../utils/forecastLedger'
import { ledgerKey } from '../utils/workspaceBackup'
import { readRecord, writeRecord } from '../utils/workspaceStorage'
import { cutoff, ensure, newYork } from './contract'
import { type Comparison, type Ticker } from './comparison'
import { checkUpdate, type Conclusion, type Followed, type TrackRequest } from './tracking'
import { linkedSnapshots } from './batchStorage'

export function ledgerAt(batch: Comparison, id: Ticker) {
  const snapshotId = batch.runs.find(run=>run.id===id)?.snapshotId
  ensure(snapshotId)
  const key = ledgerKey(id)
  const raw = readRecord(key)
  const rows = readLedgerEntries(JSON.parse(raw ?? '[]'),id)
  return { key, raw, rows, id, batch, snapshotId, linked:rows.filter(e=>e.snapshotId===snapshotId) }
}
export type Ledger = ReturnType<typeof ledgerAt>
function persist(ledger:Ledger, entry:LedgerEntry) {
  linkedSnapshots(ledger.batch)
  const next = [entry,...ledger.rows.filter(e=>e.id!==entry.id)]
  readLedgerEntries(next,ledger.id)
  writeRecord(ledger.key,JSON.stringify(next),ledger.raw)
  return ledgerAt(ledger.batch,ledger.id)
}
export function easternInstant(value:string) {
  const [date,time] = value.split('T')
  return new Date(cutoff({date,time,axis:2024})).toISOString()
}
export function linkForecast(ledger:Ledger, period:string, lower:number, upper:number, deadlineET:string) {
  const now = new Date().toISOString()
  const deadline = easternInstant(deadlineET)
  ensure(/^\d{4}-\d\d-\d\d$/.test(period) && new Date(period).toISOString().slice(0,10)===period &&
    period>newYork(Date.parse(now)).slice(0,10) && Number.isFinite(lower) && Number.isFinite(upper) &&
    lower>=-100 && upper<=100 && lower<=upper && Date.parse(deadline)>Date.parse(now),
    '请选未来季末和截止时间，区间从低至高填写 / Use a future quarter end, future deadline and ordered range')
  ensure(!ledger.linked.some(e=>e.period===period && e.lower===lower && e.upper===upper && e.deadline===deadline),
    '已封存相同预测 / Already frozen')
  return persist(ledger,freezeForecast({companyId:ledger.id,metric:'GAAP gross margin',unit:'%',period,lower,upper,
    deadline,snapshotId:ledger.snapshotId},now))
}

export function logEvidence(ledger:Ledger, id:string, value:number, url:string, publishedET:string, reason:string) {
  const current = ledger.linked.find(e=>e.id===id)
  ensure(current && Number.isFinite(value) && url.length<=2000 && !/[\s<>\u0060]/.test(url))
  const stamp = easternInstant(publishedET)
  if (current.metric==='GAAP gross margin' && current.unit==='%') {
    ensure(value>=-100 && value<=100 && (!current.period || !/^\d{4}-\d\d-\d\d$/.test(current.period) ||
      current.period<=publishedET.slice(0,10)),'核对报告期和实际毛利率 / Check the period and margin')
  }
  return persist(ledger,reconcileForecast(current,value,url,stamp,undefined,reason))
}
export function reviewThesis(ledger:Ledger,id:string,verdict:Conclusion,note:string) {
  const current = ledger.linked.find(e=>e.id===id)
  ensure(current && note.trim() && note.length<=3000)
  return persist(ledger,appendThesisReview(current,verdict,note))
}
export function linkedUpdate(batch:Comparison, request:TrackRequest) {
  linkedSnapshots(batch)
  const entries: Followed[] = batch.runs.flatMap(run=>ledgerAt(batch,run.id).linked.map(e=>({
    companyId:run.id,id:e.id,snapshotId:run.snapshotId!,metric:e.metric,unit:e.unit,period:e.period ?? '',
    lower:e.lower,upper:e.upper,frozenAt:e.frozenAt,deadline:e.deadline,
    firstPublishedAt:getFirstPublishedAt(e),outcome:getRangeOutcome(e),
    evidence:getEvidenceHistory(e).map(p=>({...p,correctionReason:p.correctionReason ?? null})),
    reviews:e.thesisReviews ?? [],
  })))
  ensure(entries.length,'没有与本研究关联的预测 / No linked predictions')
  return checkUpdate({schema:'industry-review/v1',request,createdAt:new Date().toISOString(),entries},batch,request)
}
