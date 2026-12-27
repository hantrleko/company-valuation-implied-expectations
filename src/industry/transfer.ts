import { freezeResearch, summarizeResearch } from '../utils/researchSnapshots'
import {
  companyWorkspaceKey, defaultDraft, loadWorkspace, readCompanyWorkspace, type SavedScenario,
} from '../utils/workbenchState'
import { readRecord, writeRecord } from '../utils/workspaceStorage'
import {
  checkResult, ensure, equalRecord, isId, issuer, near, receiptKey, requestKey, ttl,
  type StudyRequest, type StudyResult,
} from './contract'
import type { Solution } from './model'

/** Append to the current record, preserving untouched fields and guarding concurrent writers. */
export function saveSnapshot(solution: Solution, result: StudyResult) {
  checkResult(result,solution.output.request)
  const { resultId, createdAt, snapshotId, ...output } = result
  ensure(!snapshotId && equalRecord(output,solution.output))
  const context = solution.archiveContext()
  const key = companyWorkspaceKey(issuer)
  const previous = readRecord(key)
  ensure(near(context.valuation.valuePerShare, result.repriced))
  const id = crypto.randomUUID()
  const note = `利润池历史回放 · ${result.request.date} ET · ${result.request.cohort} · ${resultId} · 非前瞻预测`
  const item: SavedScenario = {
    id, name: `NVDA · 利润池回放 ${result.request.date} · ${(result.growth*100).toFixed(2)}%`, savedAt: createdAt,
    state: { version: 2, companyId: issuer, inputs: context.inputs, basePeriod: solution.basePeriod,
      price: result.price, override: null, accounting: defaultDraft(issuer,result.price).accounting,
      modelVersion: context.modelVersion, baselineId: context.baselineId, researchTime: context.researchTime,
      historicalQuote: context.price.historicalQuote, implied: context.implied, archive: summarizeResearch(context), note },
    archive: freezeResearch(context,note),
  }
  const raw = previous === null ? loadWorkspace(issuer,context.company.currentStockPrice) : JSON.parse(previous)
  if (previous !== null) readCompanyWorkspace(previous,issuer,result.price)
  const updated = JSON.stringify({ ...raw, saved: [...raw.saved,item] })
  readCompanyWorkspace(updated,issuer,result.price)
  writeRecord(key,updated,previous)
  return { ...result, snapshotId:id }
}

export function poolAddress(location: URL, receipt?: string, resume?: string) {
  const url = new URL('/industry-profit-pool/expectations',location.origin)
  if (['127.0.0.1','localhost','[::1]'].includes(location.hostname) && location.port === '5176') url.port = '43123'
  if (receipt && isId(receipt)) url.searchParams.set('receipt',receipt)
  else if (resume && isId(resume)) url.searchParams.set('resume',resume)
  return url
}

export function canReturn(request: StudyRequest) {
  try {
    if (poolAddress(new URL(location.href)).origin !== location.origin) return false
    const pending = JSON.parse(sessionStorage.getItem(requestKey(request.id)) || 'null')
    const age = Date.now() - pending?.issuedAt
    return Number.isFinite(pending?.issuedAt) && age >= 0 && age < ttl && equalRecord(pending?.request,request)
  } catch { return false }
}

export function returnResult(result: StudyResult) {
  checkResult(result)
  ensure(canReturn(result.request),'快捷返回已失效，请下载 JSON，在利润池导入。 / Use the JSON file.')
  const token = crypto.randomUUID()
  const url = poolAddress(new URL(location.href),token)
  sessionStorage.setItem(receiptKey(token), JSON.stringify({ issuedAt: Date.now(),result }))
  return url.href
}

export function downloadResult(result: StudyResult) {
  checkResult(result)
  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob([JSON.stringify(result,null,2)+'\n'],{type:'application/json'}))
  link.download = `NVDA-${result.request.date}-${result.resultId.slice(0,8)}-valuation.json`
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 30000)
}
