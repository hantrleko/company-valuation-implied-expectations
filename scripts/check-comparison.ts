import { strict as assert } from 'node:assert'
import { readFileSync, writeFileSync } from 'node:fs'
import { assemble, availableQuotes, evaluate, initialForm, standardBatch } from '../src/industry/batchModel'
import { batchFor, tickers } from '../src/industry/comparison'
import { example, resolveCohort } from '../src/industry/contract'
import { quarterVersions } from '../src/utils/researchData'
import release from '../src/industry/release-check.json'

const req = batchFor(example,'bfe38f85-93cf-4662-b502-d3c30bd90041','zh')
const result = assemble(req,standardBatch(req),'a26e490d-2fe7-48d8-8c58-7a01c4258ead','2026-12-26T13:54:57.976Z')
assert.deepEqual(result.runs.map(r=>r.id),tickers)
assert.deepEqual(result.runs.map(r=>r.price),[120.15,99.51,197.8])
assert.equal(release.date,req.date)
assert.equal(release.axis,req.axis)
assert.deepEqual(release.releases.map(r=>r.id),tickers)
for (const item of release.releases) {
  const q = quarterVersions(item.id,item.end)[0]
  const annual = resolveCohort(req).rows.find(r=>r.id===item.id)!
  assert.ok(item.released>req.date && item.released<=q.filed)
  assert.ok(item.url.startsWith('https://www.sec.gov/Archives/edgar/data/'+Number(annual.cik)+'/'))
  assert.equal(Date.parse(q.start)-Date.parse(annual.end),86400000)
  assert.equal(item.revenue,q.fields.totalRevenue.value)
  assert.equal(item.grossProfit,item.revenue-q.fields.costOfGoodsSold.value!)
}
const output = new URL('../src/industry/us3-example.json',import.meta.url)
const serialized = JSON.stringify(result,null,2)+'\n'
if (process.argv.includes('--write')) writeFileSync(output,serialized)
else assert.equal(readFileSync(output,'utf8').replace(/\r\n/g,'\n'),serialized,'Review and refresh the same-day replay')
console.log('US3 · 3 independently repriced histories · 3 subsequent releases reconciled')

// Sensitivity controls only the discount rate and leaves the company-specific margins and tail unchanged.
const scenarios = ['8.2','9.2','10.2'].map((wacc,i) => {
  const scenario = batchFor(example,'771831de-9231-4baa-b4d5-70dc63da83b'+i,'zh')
  const priced = tickers.map(id=>evaluate(scenario,id,{...initialForm(id),wacc},availableQuotes(scenario,id)[0]))
  const paths = assemble(scenario,priced,'6e86d3fc-cac9-44f2-b39b-53a2c6930fc'+i,'2026-12-26T14:18:16.000Z')
  assert.deepEqual(paths.runs.map(x=>x.id),tickers)
  return paths
})
const sensitivity = new URL('../src/industry/us3-sensitivity.json',import.meta.url)
const grid = JSON.stringify(scenarios,null,2)+'\n'
if (process.argv.includes('--write')) writeFileSync(sensitivity,grid)
else assert.equal(readFileSync(sensitivity,'utf8').replace(/\r\n/g,'\n'),grid,'Reconcile the common discount scenarios')
console.log('US3 · verified 9 common-WACC solutions')
