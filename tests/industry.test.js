import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import {
  checkRequest, checkResult, cutoff, example, facts, readLink, requestFor, requestUrl, resolveCohort,
} from '../src/industry/contract.ts'
import { baselineFor, makeResult, preset, solveStudy, validQuotes } from '../src/industry/model.ts'
import { poolAddress, saveSnapshot } from '../src/industry/transfer.ts'
import { chooseBaseline, filedHistoryQuotes, trailingDataStatus } from '../src/utils/researchData.ts'
import { marketInstant, parseHistoricalQuoteCsv } from '../src/utils/researchPrices.ts'
import { companyWorkspaceKey, loadWorkspace, persistWorkspace } from '../src/utils/workbenchState.ts'
import { readRecord } from '../src/utils/workspaceStorage.ts'

const request = (selection = example) => requestFor(selection,randomUUID(),'zh')
const first = {axis:2023,date:'2024-02-22',time:'16:00'}
const latest = {axis:2025,date:'2026-11-20',time:'16:00'}
const quoteOf = req => validQuotes(req)[0]
function exercise(req,settings = preset) {
  const { solved } = solveStudy(req,quoteOf(req),settings)
  assert.ok(solved)
  return makeResult(solved)
}

test('versions come from the same year, locked period and public timestamp as the desk', () => {
  assert.equal(facts.rows.length,12)
  assert.deepEqual(facts.rows.filter(r => r.gaps.length).map(r => [r.id,r.fy,r.gaps]),[['nvda',2023,['capex']]])
  for (const selection of [example, first, {...example,axis:2023}, latest]) {
    const req = request(selection)
    const { target, baseline } = baselineFor(req)
    assert.equal(target.baselineId,baseline.id)
    assert.equal(req.fy,selection.axis+1)
    assert.equal(cutoff(selection),Date.parse(marketInstant(selection)))
    for (const row of resolveCohort(selection).rows) {
      const pinned = chooseBaseline(row.id,`${row.fy}-FY`,selection,row.baselineId)
      assert.equal(pinned.status,'available')
      assert.equal(pinned.baseline.periodEnd,row.end)
      assert.equal(pinned.baseline.fields.totalRevenue.value-pinned.baseline.fields.costOfGoodsSold.value,row.grossProfit)
    }
  }
})

test('after-close filings and the FY2024 comparison column never leak into earlier sessions', () => {
  for (const [axis,date,lastMinute,firstMinute] of [[2023,'2024-02-21','16:36','16:37'],[2024,'2025-02-26','16:48','16:49']]) {
    assert.throws(()=>request({axis,date,time:'16:00'}))
    assert.throws(()=>request({axis,date,time:lastMinute}))
    assert.throws(()=>request({axis,date,time:''}))
    assert.ok(request({axis,date,time:firstMinute}))
  }
  assert.equal(request(first).baselineId,'nvda-FY2024-0001045810-24-000029')
  assert.equal(request({...example,axis:2023}).baselineId,'nvda-FY2024-0001045810-25-000023')
  assert.throws(()=>request({...example,axis:2025}))
  assert.throws(()=>request({...example,date:'2025-11-02',time:'01:30'}))
  assert.throws(()=>request({...example,date:'2025-03-09',time:'02:30'}))
})

test('special bridge links cannot import a legacy scenario, old data, arbitrary source, or issuer', () => {
  const req = request()
  const href = requestUrl('https://example.org/company-valuation-implied-expectations/',req)
  assert.deepEqual(readLink(href), req)
  for (const invalid of [href+'&ipp=1',href+'&base=2024-FY',href.replace('NVDA','TSLA'),href.replace('fy=2025','fy=2024'),
    href.replace('page=valuation','page=valuation&scenario=x'),href+'&return=https://example.org',href+'&growth=25',
    href.replace(facts.version,'old'),href.replace('ipp=1','ipp=2')]) assert.throws(()=>readLink(invalid))
  assert.throws(()=>checkRequest({...req,issuer:'amd'}))
  assert.throws(()=>checkRequest({...req,members:req.members.slice(0,-1)}))
  assert.equal(poolAddress(new URL('http://127.0.0.1:5176/?return=abc')).port,'43123')
  assert.equal(poolAddress(new URL('http://127.0.0.1:43124/')).pathname,'/industry-profit-pool/expectations')
})

test('the solved growth, not the unedited 24 percent path, is sent and repriced', () => {
  const req = request()
  const result = exercise(req)
  assert.equal(result.price,120.15)
  assert.equal(result.quoteOrigin,'filing')
  assert.equal(result.input.targetGrossMargin,.745)
  assert.equal(result.growth,.22733154296875)
  assert.equal(result.path.length,5)
  assert.ok(Math.abs(result.path[4].grossProfit-270748.63772477425)<1e-6)
  assert.notEqual(result.path[0].revenue,130497*1.24)
  assert.ok(Math.abs(result.repriced-120.14528797177125)<1e-9)
  assert.ok(Math.abs(result.residualPerShare)<.005)
  for (const [wacc,rate] of [[.082,'18.08'],[.092,'22.73'],[.102,'26.96']]) {
    const output = exercise(req,{...preset,wacc})
    assert.equal((output.growth*100).toFixed(2),rate)
    assert.ok(Math.abs(output.residualPerShare) <= Math.max(.01,output.price*.0001)/2)
    assert.equal(output.price,result.price)
  }
})

test('split-adjusted prices preserve the model basis and margin remains a separate solve', () => {
  const req=request(first), q=quoteOf(req)
  const before=solveStudy(req,q)
  assert.equal(q.price,785.38)
  assert.equal((before.context.growth.value*100).toFixed(2),'32.13')
  assert.equal(before.context.margin.status,'no-supported-solution')
  assert.equal(before.context.margin.value,null)
  const after=solveStudy(req,{...q,price:q.price/10,shareBasis:facts.split.after})
  assert.ok(Math.abs(after.solved.output.price-q.price)<1e-9)
  assert.equal(after.solved.output.growth,before.solved.output.growth)
  assert.equal(makeResult(after.solved).quoteOrigin,'csv')
  assert.throws(()=>solveStudy(req,{...q,shareBasis:'as-filed'}))
})

test('missing, late and conflicting prices require a valid matching quote', () => {
  const req = request(latest)
  assert.equal(req.fy,2026)
  assert.deepEqual(validQuotes(req),[])
  assert.deepEqual(validQuotes(request({...example,time:'15:59'})),[])
  assert.throws(()=>solveStudy(req,quoteOf(request())))
  const q=quoteOf(request())
  assert.equal(validQuotes(request(),[q,{...q,price:q.price+1}]).length,2)
  assert.equal(validQuotes(request(),[{...q,observedAt:'2025-02-27T21:00:01Z'}]).length,1)
  assert.throws(()=>solveStudy(request(),{...q,companyId:'amd'}))
  assert.throws(()=>solveStudy(request(),{...q,price:0}))
  assert.throws(()=>solveStudy(request(),{...q,observedAt:'2025-02-27T21:00:01Z'}))
  const header = 'ticker,session_date,observed_at,price,share_basis,source_url\n'
  const csv = header+'NVDA,2026-11-20,2026-11-20T21:00:00Z,150,post-June-2024-split,https://example.org/fixture'
  const imported = validQuotes(req,parseHistoricalQuoteCsv(csv))[0]
  assert.equal(makeResult(solveStudy(req,imported).solved).quoteOrigin,'csv')
  assert.equal(filedHistoryQuotes.length,5)
})

test('invalid rates or an out-of-range price cannot generate a path', () => {
  const req=request(), q=quoteOf(req)
  for (const input of [{wacc:NaN},{wacc:.01},{targetGrossMargin:1.5},{targetGrossMargin:0},
    {volumeGrowthYears6to10:-.31},{terminalGrowthRate:.15,wacc:.2}]) {
    assert.throws(()=>solveStudy(req,q,{...preset,...input}))
  }
  const run = solveStudy(req,{...q,price:1e6})
  assert.equal(run.context.growth.status,'no-supported-solution')
  assert.equal(run.solved,null)
  assert.throws(()=>checkResult({...exercise(req),path:[]}))
})

test('only an explicit snapshot appends a solved archive, preserving drafts and prior history', () => {
  const items = new Map()
  const prior = Object.getOwnPropertyDescriptor(globalThis,'localStorage')
  Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{
    getItem:key=>items.get(key)??null, setItem:(k,v)=>items.set(k,v),
  }})
  try {
    const seed = loadWorkspace('nvda',99)
    seed.draft = {...seed.draft,inputs:{...seed.draft.inputs,wacc:.134}}
    const key = companyWorkspaceKey('nvda')
    persistWorkspace('nvda',seed)
    const original = readRecord(key)
    const req=request(), solution=solveStudy(req,quoteOf(req)).solved
    const result=makeResult(solution)
    assert.equal(readRecord(key),original)
    const next=saveSnapshot(solution,result)
    const stored=JSON.parse(readRecord(key))
    assert.deepEqual(stored.draft,JSON.parse(original).draft)
    assert.deepEqual(stored.reference,JSON.parse(original).reference)
    assert.equal(stored.saved[0].id,next.snapshotId)
    assert.equal(stored.saved[0].archive.valuation.valuePerShare,result.repriced)
    assert.equal(stored.saved[0].state.inputs.volumeGrowthYears1to5,result.growth)
    assert.throws(()=>saveSnapshot(solution,next))
    saveSnapshot(solution,makeResult(solution))
    assert.deepEqual(JSON.parse(readRecord(key)).saved[0],stored.saved[0])
    assert.equal(loadWorkspace('nvda',99).saved.length,2)
  } finally {
    if(prior) Object.defineProperty(globalThis,'localStorage',prior)
    else delete globalThis.localStorage
  }
})

test('the latest TTM remains incomplete and is not substituted into the annual flow', () => {
  const status=trailingDataStatus('nvda',latest)
  assert.equal(status.latest.end,'2026-10-25')
  assert.equal(status.complete.periodEnd,'2026-07-26')
  assert.ok(status.selection.gaps.includes('sharesOutstanding'))
  assert.throws(()=>checkRequest({...request(latest),baselineId:status.complete.id}))
})
