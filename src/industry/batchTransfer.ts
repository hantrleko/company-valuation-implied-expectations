import { poolAddress } from './transfer'
import { ensure, equalRecord, isId, ttl } from './contract'
import { batchKey, batchReceipt, checkComparison, saveText, type BatchRequest, type Comparison } from './comparison'
import { type TrackRequest, type Update, checkUpdate } from './tracking'

export function comparisonAddress(location: URL, receipt?:string, resume?:string) {
  const url = poolAddress(location,receipt,resume)
  url.pathname += '/compare'
  return url
}
export function canSend(r:BatchRequest|TrackRequest) {
  try {
    if (comparisonAddress(new URL(location.href)).origin!==location.origin) return false
    const pending = JSON.parse(sessionStorage.getItem(batchKey(r.id)) ?? 'null')
    const age = Date.now()-pending?.issuedAt
    return Number.isSafeInteger(pending?.issuedAt) && age>=0 && age<ttl && equalRecord(pending?.request,r)
  } catch { return false }
}
export function previousValuation(req:BatchRequest) {
  try {
    if (!canSend(req)) return
    const seed = JSON.parse(sessionStorage.getItem(batchKey(req.id))??'null')?.seed
    if (!seed) return
    const prior = checkComparison(seed)
    if (equalRecord({...prior.request,id:req.id,lang:req.lang},req)) return prior
  } catch { /* Start from the public reference inputs if prior paths cannot be recovered. */ }
}
export function sendBatch(data: Comparison|Update, linked?:Comparison) {
  if (data.schema==='industry-review/v1') { ensure(linked); checkUpdate(data,linked) }
  else checkComparison(data)
  ensure(canSend(data.request),'请改用 JSON 文件 / Return expired. Download JSON.')
  const id = crypto.randomUUID()
  ensure(isId(id))
  const url = comparisonAddress(new URL(location.href),id)
  sessionStorage.setItem(batchReceipt(id),JSON.stringify({issuedAt:Date.now(),data}))
  return url.href
}
export function downloadBatch(data: Comparison|Update) {
  const name = data.schema==='industry-comparison/v2' ?
    data.runs.map(r=>r.id.toUpperCase()).join('-')+'-'+data.request.date+'-'+data.resultId.slice(0,8)
    : 'follow-'+data.request.resultId.slice(0,8)
  saveText(JSON.stringify(data,null,2)+'\n',name+'.json')
}
