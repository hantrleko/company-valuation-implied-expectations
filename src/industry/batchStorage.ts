import { freezeResearch, summarizeResearch } from '../utils/researchSnapshots'
import { companyWorkspaceKey, defaultDraft, loadWorkspace, readCompanyWorkspace, type SavedScenario } from '../utils/workbenchState'
import { readRecord, readWorkspaceRecords, writeWorkspaceRecords } from '../utils/workspaceStorage'
import { ensure, equalRecord, near } from './contract'
import { checkComparison, type Comparison } from './comparison'
import { assemble, type Evaluation } from './batchModel'

export const comparisonKey = 'industry-comparisons-v2'

export function readComparisons(raw: string | null): Comparison[] {
  const records = JSON.parse(raw ?? '[]')
  ensure(Array.isArray(records))
  const checked = records.map(v=>checkComparison(v))
  const ids = checked.flatMap(v=>v.runs.map(run=>run.snapshotId))
  ensure(!ids.includes(null) && new Set(ids).size===ids.length &&
    new Set(checked.map(c=>c.resultId)).size===checked.length,'估值关联重复或缺失 / Duplicate or missing snapshot')
  return checked
}

export function linkedSnapshots(batch: Comparison, read: (key:string)=>string|null = readRecord) {
  return batch.runs.map(run=>{
    const raw = read(companyWorkspaceKey(run.id))
    ensure(raw,run.id.toUpperCase()+' · 缺估值记录 / Missing workspace')
    const saved = readCompanyWorkspace(raw,run.id,run.price).saved.find(s=>s.id===run.snapshotId)
    ensure(saved && saved.archive && saved.state.baselineId===run.baselineId &&
      saved.state.modelVersion===batch.request.model && saved.state.price===run.price &&
      saved.state.inputs.volumeGrowthYears1to5===run.growth && saved.state.researchTime?.date===batch.request.date &&
      saved.state.researchTime.time===batch.request.time && saved.savedAt===batch.createdAt &&
      Object.entries(run.input).every(([k,v])=>saved.state.inputs[k as keyof typeof saved.state.inputs]===v),
      run.id.toUpperCase()+' · 快照丢失或已冲突 / Missing or conflicting snapshot')
    return saved
  })
}

export function saveComparison(result: Comparison, evaluations: Evaluation[]) {
  checkComparison(result)
  ensure(result.runs.every(r=>!r.snapshotId) && equalRecord(result,
    assemble(result.request,evaluations,result.resultId,result.createdAt)))
  const keys = result.runs.map(r=>companyWorkspaceKey(r.id))
  const previous = readWorkspaceRecords([comparisonKey,...keys])
  const prior = readComparisons(previous.records[comparisonKey])
  const updates: Record<string,string> = {}
  const runs = result.runs.map(run=>{
    const ev = evaluations.find(row=>row.id===run.id)
    ensure(ev?.status==='priced')
    const context = ev.solved.archiveContext()
    ensure(near(context.valuation.valuePerShare,run.repriced) && context.baselineId===run.baselineId)
    const snapshotId = crypto.randomUUID()
    const key = companyWorkspaceKey(run.id)
    const existing = previous.records[key]
    const base = existing===null ? loadWorkspace(run.id,context.company.currentStockPrice) : JSON.parse(existing)
    if (existing!==null) readCompanyWorkspace(existing,run.id,run.price)
    const note = `利润池 · ${result.request.date} ET · ${result.request.cohort} · ${result.resultId} · 历史回放，不计前瞻成绩`
    const item: SavedScenario = {
      id:snapshotId, savedAt:result.createdAt,
      name:`${run.id.toUpperCase()} · 同日研究 ${result.request.date} · ${(run.growth*100).toFixed(2)}%`,
      state:{ version:2, companyId:run.id, inputs:context.inputs, basePeriod:ev.solved.basePeriod,
        price:run.price, override:null, accounting:defaultDraft(run.id,run.price).accounting,
        modelVersion:context.modelVersion, baselineId:context.baselineId, researchTime:context.researchTime,
        historicalQuote:context.price.historicalQuote, implied:context.implied, archive:summarizeResearch(context),note },
      archive:freezeResearch(context,note),
    }
    updates[key] = JSON.stringify({...base,saved:[...base.saved,item]})
    return {...run,snapshotId}
  })
  const saved = checkComparison({...result,runs})
  linkedSnapshots(saved,k=>updates[k])
  updates[comparisonKey] = JSON.stringify([...prior,saved])
  readComparisons(updates[comparisonKey])
  // All scenarios and their links share one version check and one localStorage write.
  writeWorkspaceRecords(updates,previous)
  return saved
}

export function findBatch(id: string) {
  const found = readComparisons(readRecord(comparisonKey)).find(c=>c.resultId===id)
  ensure(found,'此浏览器没有对应研究，请先恢复估值台备份 / Restore the matching valuation backup first')
  linkedSnapshots(found)
  return found
}
