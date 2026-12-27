import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { example } from '../src/industry/contract.ts'
import { batchFor,checkComparison,tickers } from '../src/industry/comparison.ts'
import { assemble,evaluate,initialForm,availableQuotes,standardBatch } from '../src/industry/batchModel.ts'
import { saveComparison,comparisonKey,findBatch } from '../src/industry/batchStorage.ts'
import { trackFor,readTrack,trackUrl,checkUpdate } from '../src/industry/tracking.ts'
import { ledgerAt,linkedUpdate,linkForecast,logEvidence,reviewThesis } from '../src/industry/ledgerLink.ts'
import { companyWorkspaceKey,loadWorkspace } from '../src/utils/workbenchState.ts'
import { exportWorkspace,previewWorkspaceRestore,restoreWorkspace } from '../src/utils/workspaceBackup.ts'
import { readRecord,writeRecord } from '../src/utils/workspaceStorage.ts'
import { verifiedCloses } from '../src/industry/verifiedCloses.ts'

const request = (focus='all',sel=example)=>batchFor(sel,randomUUID(),'zh',focus)
function state() {
  const map=new Map()
  Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{
    setItem:(k,v)=>map.set(k,v),getItem:k=>map.get(k)??null,removeItem:k=>map.delete(k),
  }})
  return map
}
const batch = ()=>{
  const req=request()
  const evaluations=standardBatch(req)
  return {evaluations,r:assemble(req,evaluations)}
}

test('Three independent consolidated solutions reprice at the same observed instant',()=>{
  const {evaluations,r}=batch()
  assert.deepEqual(r.runs.map(x=>x.id),tickers)
  assert.deepEqual(r.runs.map(x=>x.baselineId.slice(0,4)),['nvda','amd-','avgo'])
  assert.deepEqual(r.runs.map(x=>x.growth),[.22733154296875,.1613555908203125,.2822586059570313])
  assert.deepEqual(r.runs.map(x=>x.basis.grossProfit),[97858,12725,32509])
  assert.deepEqual(r.runs.map(x=>x.quote.observedAt),Array(3).fill('2025-02-27T21:00:00Z'))
  assert.equal(verifiedCloses.length,7)
  assert.equal(evaluations[2].margin,null)
  for(const e of evaluations) {
    const solved=e.solved.archiveContext()
    assert.equal(e.run.repriced,solved.valuation.valuePerShare)
    assert.ok(Math.abs(e.run.residualPerShare)<.005)
    assert.equal(solved.inputs.volumeGrowthYears1to5,e.run.growth)
    assert.equal(e.run.path[4].grossProfit,solved.valuation.forecastYears[4].grossProfit)
    const one=request(e.id)
    assert.deepEqual(assemble(one,standardBatch(one)).runs,[e.run])
  }
})

test('Common WACC is an explicit counterfactual and single-company edits do not move peers',()=>{
  const {r,evaluations}=batch()
  const change=(id,w)=>evaluate(r.request,id,{...initialForm(id),wacc:w},availableQuotes(r.request,id)[0])
  const rows=tickers.map(id=>change(id,'9.2'))
  const common=assemble(r.request,rows)
  assert.deepEqual(common.runs.map(x=>(100*x.growth).toFixed(2)),['22.73','14.95','29.11'])
  assert.equal(common.runs[1].input.wacc,.092)
  assert.deepEqual(common.runs.map(x=>x.price),r.runs.map(x=>x.price))
  assert.deepEqual(assemble(r.request,[evaluations[0],rows[1],evaluations[2]]).runs[2],r.runs[2])
  assert.equal(change('avgo','').reason,'invalid')
  assert.equal(change('amd','2.5').reason,'invalid')
  assert.equal(change('amd','99').reason,'unsolved')
})

test('Missing and conflicting quotes do not fall back to another session or split',()=>{
  const early=request('all',{...example,time:'15:59'})
  const incomplete=standardBatch(early)
  assert.deepEqual(incomplete.map(x=>x.reason),Array(3).fill('quote'))
  assert.throws(()=>assemble(early,incomplete))
  const req=request()
  const avgo=availableQuotes(req,'avgo')[0]
  const adjusted={...avgo,shareBasis:'pre-July-2024-split',price:1978}
  const converted=evaluate(req,'avgo',initialForm('avgo'),adjusted)
  assert.equal(converted.run.price,197.8)
  assert.equal(converted.run.quoteOrigin,'csv')
  assert.equal(evaluate(req,'avgo',initialForm('avgo'),{...avgo,shareBasis:'pre-June-2024-split'}).reason,'invalid')
  assert.equal(evaluate(req,'amd',initialForm('amd'),avgo).reason,'invalid')
  assert.equal(evaluate(req,'avgo',initialForm('avgo'),{...avgo,observedAt:'2025-02-27T21:00:01Z'}).reason,'invalid')
  const two=standardBatch(req)
  two[1]=evaluate(req,'amd',initialForm('amd'))
  assert.deepEqual(checkComparison(assemble(req,two)).blocked,[{id:'amd',reason:'quote'}])
  two[1]=evaluate(req,'amd',initialForm('amd'),{...availableQuotes(req,'amd')[0],observedAt:'2025-02-27T20:58:00Z'})
  assert.throws(()=>assemble(req,two))
})

test('No partial commits on bad company data and exact workspace restoration with old records',()=>{
  const records=state()
  const {r,evaluations}=batch()
  const nvda=companyWorkspaceKey('nvda')
  const draft=loadWorkspace('nvda',210)
  draft.draft.customPrice=178.45
  writeRecord(nvda,JSON.stringify(draft))
  const old=exportWorkspace()
  const avgo=companyWorkspaceKey('avgo')
  writeRecord(avgo,'broken')
  assert.throws(()=>saveComparison(r,evaluations))
  assert.equal(readRecord(comparisonKey),null)
  assert.deepEqual(JSON.parse(readRecord(nvda)),draft)
  records.clear()
  restoreWorkspace(previewWorkspaceRestore(old))
  const frozen=saveComparison(r,evaluations)
  const raw=exportWorkspace()
  assert.equal(JSON.parse(readRecord(nvda)).draft.customPrice,178.45)
  assert.deepEqual(findBatch(frozen.resultId),frozen)
  assert.throws(()=>saveComparison(r,evaluations))
  assert.equal(exportWorkspace().split('"records"')[1],raw.split('"records"')[1])
  records.clear()
  const orphan=JSON.parse(raw)
  delete orphan.records[avgo]
  const preview=previewWorkspaceRestore(JSON.stringify(orphan))
  assert.equal(preview.changes[comparisonKey],undefined)
  assert.ok(preview.conflicts.length)
  restoreWorkspace(previewWorkspaceRestore(raw))
  assert.deepEqual(findBatch(frozen.resultId),frozen)
  assert.equal(previewWorkspaceRestore(raw).additions,0)
  assert.equal(previewWorkspaceRestore(old).additions,0)
})

test('Linked forecast freeze, evidence, correction and thesis review stay distinct and restore',()=>{
  const records=state()
  const clock=Date
  const days=86400000
  const today=clock.now()
  const future=n=>new clock(today+n*days).toISOString().slice(0,10)
  let offset=0
  globalThis.Date=class extends clock {
    constructor(...args){ super(...(args.length?args:[today+offset*days])) }
    static now(){ return today+offset*days }
  }
  try {
    const {r,evaluations}=batch()
    const frozen=saveComparison(r,evaluations)
    assert.deepEqual(ledgerAt(frozen,'amd').linked,[])
    const track=trackFor(frozen.resultId,'en',randomUUID())
    const url=trackUrl('http://127.0.0.1:5176/',track)
    assert.deepEqual(readTrack(url),track)
    assert.throws(()=>readTrack(url+'&forecast=123'))
    assert.throws(()=>linkedUpdate(frozen,track))
    const start=ledgerAt(frozen,'amd')
    assert.throws(()=>linkForecast(start,'2025-03-29',49,55,future(12)+'T11:00'))
    const pending=linkForecast(start,future(5),49,55,future(10)+'T11:00')
    assert.throws(()=>linkForecast(start,future(9),50,55,future(10)+'T11:00'))
    const entry=pending.linked[0]
    const update=linkedUpdate(frozen,track)
    assert.equal(update.entries[0].snapshotId,frozen.runs[1].snapshotId)
    assert.equal(update.entries[0].outcome,'pending')
    assert.throws(()=>logEvidence(pending,entry.id,49,'https://example.org/first',future(11)+'T11:00',''))
    offset=25
    const first=logEvidence(pending,entry.id,50,'https://example.org/first',future(11)+'T11:00','')
    assert.equal(linkedUpdate(frozen,track).entries[0].outcome,'within')
    const reviewed=reviewThesis(first,entry.id,'inconclusive','Short-run evidence only')
    assert.throws(()=>logEvidence(reviewed,entry.id,48,'https://example.org/revision',future(12)+'T11:00',''))
    logEvidence(reviewed,entry.id,48,'https://example.org/revision',future(12)+'T11:00','Test restatement')
    const now=checkUpdate(linkedUpdate(frozen,track),frozen,track)
    assert.equal(now.entries[0].outcome,'below')
    assert.equal(now.entries[0].evidence.length,2)
    assert.equal(now.entries[0].reviews[0].evidenceCount,1)
    assert.equal(now.entries[0].firstPublishedAt,now.entries[0].evidence[0].publishedAt)
    assert.deepEqual(ledgerAt(frozen,'nvda').linked,[])
    const backup=exportWorkspace()
    records.clear()
    restoreWorkspace(previewWorkspaceRestore(backup))
    assert.deepEqual(linkedUpdate(findBatch(frozen.resultId),track),now)
    const late=linkForecast(ledgerAt(frozen,'avgo'),future(27),58,62,future(30)+'T11:00')
    offset=40
    logEvidence(late,late.linked[0].id,60,'https://example.org/late',future(28)+'T15:00','')
    assert.equal(linkedUpdate(frozen,track).entries[1].outcome,'ineligible')
  } finally { globalThis.Date=clock }
})
