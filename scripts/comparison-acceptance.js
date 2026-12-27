// Run against production builds with an isolated Chromium profile. No prices are fetched online.
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdir,readFile,writeFile } from 'node:fs/promises'
import { join,resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright'
import { checkComparison,tickers } from '../src/industry/comparison.ts'
import { comparisonKey,findBatch } from '../src/industry/batchStorage.ts'
import { companyWorkspaceKey } from '../src/utils/workbenchState.ts'
import { exportWorkspace,previewWorkspaceRestore,restoreWorkspace } from '../src/utils/workspaceBackup.ts'
import { initialForm,evaluate,assemble,availableQuotes } from '../src/industry/batchModel.ts'
import { batchFor } from '../src/industry/comparison.ts'
import { example } from '../src/industry/contract.ts'

const root=resolve(process.env.INDUSTRY_REPO || '../industry-profit-pool')
const output=process.env.COMPARISON_QA_OUTPUT
const local='http://127.0.0.1:43124'
const base=local+'/industry-profit-pool/'
const entry=base+'expectations/compare'
const separate='http://127.0.0.1:43123/industry-profit-pool/expectations/compare'
const ports=[[43124,'combined'],[43123,'pool'],[5176,'valuation']]
const servers=[],errors=[],reports=[]
const store='valuation-research-workspace-v2'
const shelf='ippl-same-day-cases-v2'
const log=s=>{reports.push(s);console.log('PASS '+s)}
const by=(p,x)=>p.getByTestId(x)
const button=(p,name)=>p.getByRole('button',{name,exact:true})
const text=(p,selector)=>p.locator(selector).first().innerText()
const focus=(p,n)=>p.locator('.bp-members button').nth(n)
const read=(p,k)=>p.evaluate(key=>localStorage.getItem(key),k)
let browser

async function start() {
  if(output)await mkdir(output,{recursive:true})
  const {serve}=await import(pathToFileURL(join(root,'scripts/serve-research.mjs')).href)
  for(const [port,mode] of ports) {
    if(process.env.INDUSTRY_USE_RUNNING!=='1')servers.push(await serve(port,mode))
    assert.equal(await (await fetch('http://127.0.0.1:'+port+'/research-health')).text(),'research-desk-v1-'+mode)
  }
  const chrome='C:/Program Files/Google/Chrome/Application/chrome.exe'
  browser=await chromium.launch({headless:true,executablePath:process.env.WORKBENCH_CHROMIUM || (existsSync(chrome)?chrome:undefined)})
}

async function context(width=1440,height=1080,regular=false) {
  const c=await browser.newContext({viewport:{width,height},acceptDownloads:true,timezoneId:'Asia/Shanghai',locale:'zh-CN',
    reducedMotion:'reduce',isMobile:width<550,hasTouch:width<550})
  c.on('page',p=>{
    p.setDefaultTimeout(10000)
    p.on('pageerror',err=>errors.push(err.message))
    p.on('console',m=>{if(m.type()==='error')errors.push(m.text().slice(0,160))})
    p.on('response',r=>{if(r.status()>=400)errors.push(r.status()+' '+r.url())})
  })
  await c.route('**/*',route=>{
    const url=new URL(route.request().url())
    if(url.hostname==='127.0.0.1' && ports.some(([port])=>''+port===url.port))return route.continue()
    if(regular)return route.fulfill({status:200,body:url.hostname==='fonts.googleapis.com'?'':'{}'})
    errors.push('Unexpected external origin '+url.origin)
    return route.abort()
  })
  return c
}
async function snap(p,name,selector,fullPage=false) {
  await p.locator(selector).first().waitFor({state:'visible'})
  await p.evaluate(()=>document.fonts.ready)
  await p.evaluate(()=>new Promise(ok=>requestAnimationFrame(()=>requestAnimationFrame(ok))))
  const overflow=await p.evaluate(()=>document.documentElement.scrollWidth-innerWidth)
  assert.ok(overflow<=1,name+' horizontal overflow '+overflow)
  if(output)await p.screenshot({path:join(output,name+'.png'),fullPage,animations:'disabled'})
}
async function download(p,control,name) {
  const ready=p.waitForEvent('download')
  await control.click()
  const file=await ready
  if (output && name)await file.saveAs(join(output,name))
  return readFile(await file.path(),'utf8')
}
async function quote(p) {
  await by(p,'run-valuation').click()
  await p.locator('.bp-members').waitFor()
}
async function freeze(p) {
  await p.locator('.bp-transfer .ip-actions').first().getByRole('button',{name:/保存估值快照|Save snapshots/}).click()
  await p.locator('.bp-transfer [role=status]').waitFor()
}
async function send(p) {
  await button(p,'带回利润池').click()
  await button(p,'确认带回').click()
  await p.locator('.cp-incoming').first().waitFor()
}
async function accept(p) {
  await button(p,'确认打开研究').click()
  await p.locator('.cp-study').waitFor()
}
async function snapshotArchive(p,basename) {
  const raw=await read(p,store)
  const m=new Map([[store,raw]])
  Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{getItem:k=>m.get(k)??null,setItem:(k,v)=>m.set(k,v)}})
  const backup=exportWorkspace()
  const {records}=JSON.parse(backup)
  const cases=JSON.parse(records[comparisonKey])
  assert.ok(cases.length)
  for (const run of cases)assert.deepEqual(findBatch(run.resultId),run)
  m.clear()
  const plan=previewWorkspaceRestore(backup)
  assert.deepEqual(plan.conflicts,[])
  restoreWorkspace(plan)
  for(const run of cases)assert.deepEqual(findBatch(run.resultId),run)
  assert.equal(previewWorkspaceRestore(backup).additions,0)
  if (output&&basename)await writeFile(join(output,basename),backup+'\n')
  return records
}
async function exportStudy(p,stamp,expected) {
  const raw=await download(p,button(p,'估值 JSON'),stamp+'-valuation.json')
  const result=checkComparison(JSON.parse(raw))
  assert.deepEqual(result.runs.map(({snapshotId,...other})=>other),expected.runs.map(({snapshotId,...other})=>other))
  assert.ok(result.runs.every(x=>x.snapshotId))
  const csv=await download(p,button(p,'路径 CSV'),stamp+'-paths.csv')
  const md=await download(p,button(p,'备忘录 MD'),stamp+'-memo.md')
  assert.equal(csv.trim().split(/\r?\n/).length,19)
  assert.ok(md.includes(result.resultId) && md.includes('0001730168-24-000139'))
  await p.evaluate(()=>document.fonts.ready)
  const pdf=await p.pdf({format:'A4',margin:{top:'13mm',right:'13mm',bottom:'13mm',left:'13mm'},printBackground:true})
  assert.equal((pdf.toString('binary').match(/\/Type\s*\/Page\b/g)??[]).length,1)
  if(output)await writeFile(join(output,stamp+'-memo.pdf'),pdf)
  return result
}
async function mainResearch() {
  const c=await context()
  const p=await c.newPage()
  await p.goto(entry+'#l=zh&seg=design')
  await snap(p,'01-setup','.cp-setup')
  assert.ok((await text(p,'.cp-setup')).includes('143,092'))
  await quote(p)
  assert.equal(await read(p,store),null)
  assert.equal(await read(p,shelf),null)
  assert.equal(new URL(p.url()).searchParams.get('ticker'),'US3')
  await snap(p,'02-valuation','.bp-members')
  for(const [i,id] of tickers.entries()) {
    await by(p,'select-'+id).focus()
    await p.keyboard.press('Enter')
    assert.equal(await by(p,'active-growth').innerText(),['22.73%','16.14%','28.23%'][i])
  }
  assert.ok((await text(p,'.ip-solver')).includes('无解'))
  await p.getByLabel('WACC',{exact:true}).fill('99')
  assert.equal(await by(p,'active-growth').count(),0)
  assert.ok((await text(p,'.bp-transfer')).includes('只能带回'))
  await button(p,'全部恢复').click()
  assert.equal(await read(p,store),null)
  await freeze(p)
  const before=await read(p,store)
  const snapshot=JSON.parse(before).records
  for (const id of tickers)assert.equal(JSON.parse(snapshot[companyWorkspaceKey(id)]).saved.length,1)
  await send(p)
  const receipt=p.url()
  await snap(p,'03-confirm','.cp-incoming')
  assert.equal(await read(p,shelf),null)
  await accept(p)
  await snap(p,'04-comparison','.cp-chart')
  const projected=await text(p,'.cp-chart')
  for (const x of ['143,092','422,277','64.12%','28.79%','7.10%'])assert.ok(projected.includes(x),x)
  assert.equal(await p.locator('.cp-chart-row').count(),6)
  assert.ok(!(await text(p,'body')).includes('2025-05-28'))
  assert.ok(!(await text(p,'body')).includes('213,909'))
  assert.equal(await read(p,store),before)
  await button(p,'毛利').click()
  assert.ok((await text(p,'.cp-chart')).includes('121,568'))
  await button(p,'收入').click()
  assert.ok((await text(p,'.cp-chart')).includes('130,497'))
  await button(p,'占比').click()
  await p.locator('.cp-chart-head button').nth(1).click()
  assert.equal(await p.locator('.cp-solo').count(),6)
  await button(p,'显示全部公司').click()
  const pair=by(p,'pair-check')
  await pair.locator('summary').click()
  await button(p,'AMD / AVGO').click()
  assert.ok((await text(p,'.cp-pair')).includes('7.10%') && (await text(p,'.cp-pair')).includes('28.79%'))
  assert.ok((await text(p,'.cp-pair')).includes('−12.09 pp'))
  await pair.locator('summary').click()
  await by(p,'common-sensitivity').locator('summary').click()
  assert.ok((await text(p,'.cp-common')).includes('29.60%'))
  await p.locator('.cp-common').scrollIntoViewIfNeeded()
  await snap(p,'05-sensitivity','.cp-common')
  const fields=p.locator('.cp-journal textarea')
  await fields.nth(0).fill('按各自预设，博通的隐含收入增速最高，毛利份额增加 6.07 个百分点。英伟达毛利增长仍快，但慢于三家合计。')
  await fields.nth(1).fill('博通合并毛利率能否达到 68%？并购后业务组合的变化能否持续？下一季度只作阶段检查。')
  await button(p,'保存研究版本').click()
  await p.locator('.rs-saved').first().waitFor()
  const r=batchFor(example,crypto.randomUUID(),'zh')
  const def=assemble(r,tickers.map(id=>{
    return evaluate(r,id,initialForm(id),availableQuotes(r,id)[0])
  }))
  const primary=await exportStudy(p,'US3-default',def)
  const amdFile='https://www.sec.gov/Archives/edgar/data/1665650/000121390025018660/ea0232631-01_424b2.htm'
  assert.equal(await p.locator('.cp-matrix a').nth(1).getAttribute('href'),amdFile)
  assert.ok(primary.runs[1].quote.sourceUrl.endsWith('/19617/000121390025018660/ea0232631-01_424b2.htm'))
  await button(p,'查看下一次披露').click()
  const releases=await text(p,'.cp-post')
  for (const x of ['2025-05-28','2025-05-06','2025-03-06','26,668','3,736','10,145'])assert.ok(releases.includes(x))
  for (const x of ['213,909','71.74%','8.02%','20.24%','+5.73 pp','−4.64 pp'])assert.ok(releases.includes(x),x)
  const gap=await download(p,button(p,'复核 CSV'),'US3-year-one-review.csv')
  assert.equal(gap.trim().split(/\r?\n/).length,4)
  assert.ok(gap.includes('000104581026000021'))
  await by(p,'year-one-check').locator('summary').click()
  const components=await text(p,'.cp-decomp')
  for(const x of ['160,163 → 215,938','74.50% → 71.07%','+41,552','-7,411','+34,142','+682','-1,675'])assert.ok(components.includes(x),x)
  await snap(p,'06-check','.cp-post',true)
  assert.equal(await read(p,store),before)
  await button(p,'收起后续披露').click()
  await p.locator('.cp-heading .btn-copper').click()
  assert.ok((await text(p,'.ip-intro')).includes(primary.resultId.slice(0,8)))
  await button(p,'三家统一为 9.2% WACC').click()
  for (const [i,id] of tickers.entries())assert.ok((await by(p,'select-'+id).innerText()).includes(['22.73%','14.95%','29.11%'][i]))
  await freeze(p)
  await send(p);await accept(p)
  const altReq=batchFor(example,crypto.randomUUID(),'zh')
  const alt=assemble(altReq,tickers.map(id=>evaluate(altReq,id,{...initialForm(id),wacc:'9.2'},availableQuotes(altReq,id)[0])))
  await fields.nth(0).fill('三家 WACC 同取 9.2%，其余条件保持各自预设。博通第五年份额为 29.60%，份额扩大的方向保持不变。')
  await fields.nth(1).fill('统一折现率仅用于敏感性比较。仍需分别检查毛利率、研发支出和持续增长假设。')
  await button(p,'保存研究版本').click()
  await p.locator('.rs-saved').nth(1).waitFor()
  await p.locator('.cp-version select').selectOption({index:1})
  assert.ok((await text(p,'.cp-version')).includes('28.79% → 29.60% (+0.81 pp)'))
  assert.ok((await p.locator('.rs-saved .cp-rates').first().innerText()).includes('统一 WACC 9.20%'))
  assert.ok((await p.locator('.rs-saved .cp-rates').last().innerText()).includes('9.20% / 9.50% / 9.00%'))
  const second=await exportStudy(p,'US3-common-9.2',alt)
  assert.notEqual(primary.resultId,second.resultId)
  const backup=await download(p,button(p,'备份全部比较'),'US3-pool-backup.json')
  assert.equal(JSON.parse(backup).cases.length,2)
  const records=await snapshotArchive(p,'US3-valuation-backup.json')
  assert.equal(JSON.parse(records[comparisonKey]).length,2)
  assert.deepEqual(Object.keys(records).sort(),[comparisonKey,...tickers.map(companyWorkspaceKey)].sort())
  for(const id of tickers)assert.equal(JSON.parse(records[companyWorkspaceKey(id)]).saved.length,2)
  await p.locator('.cp-heading .btn-copper').click()
  assert.equal(await p.getByLabel('WACC',{exact:true}).inputValue(),'9.2')
  await by(p,'select-amd').click()
  assert.equal(await p.getByLabel('WACC',{exact:true}).inputValue(),'9.2')
  await p.getByRole('link',{name:'回利润池'}).click()
  await p.locator('.cp-chart').waitFor()
  assert.ok((await text(p,'.cp-matrix')).includes('29.60%'))
  await p.goto(receipt)
  assert.ok((await text(p,'.rs-alert')).includes('返回编号'))
  await c.close()
  log('Three independent DCFs, same-time repricing, two linked archives, sensitivity, quarterly and annual follow-up, one-page memos and duplicate receipt rejection')
  return {backup,primary,records}
}

try {
  await start()
  const handoff=await mainResearch()
  if (process.env.COMPARISON_MAIN_ONLY!=='1') {
    await recovery(handoff)
    await forecasts()
    await splitAndMobile()
    await gaps()
  }
  assert.deepEqual(errors,[])
  log('No page exceptions, console errors, HTTP errors or unexpected requests in research mode')
  if(output)await writeFile(join(output,'checks.json'),JSON.stringify({reports,errors},null,2)+'\n')
} catch(e) {
  console.error(e.stack)
  if(errors.length)console.error(errors.slice(0,6))
  for(const c of browser?.contexts()??[])for(const p of c.pages()) {
    console.error(p.url().slice(0,170), (await p.locator('body').innerText({timeout:2000}).catch(()=>'' )).slice(-650))
    if(output)await p.screenshot({path:join(output,'failure.png')}).catch(()=>{})
  }
  process.exitCode=1
} finally {
  await browser?.close()
  for(const s of servers){s.closeAllConnections();s.close()}
}

function jsonFile(value,name='study.json') {
  const data=typeof value==='string'?value:JSON.stringify(value)
  return {name,mimeType:'application/json',buffer:Buffer.from(data)}
}
async function recovery({backup,primary,records}) {
  const c=await context(1280,970,true)
  const p=await c.newPage()
  // This regular workspace is offline. Only its normal backup restore UI writes the records.
  await p.goto(local+'/company-valuation-implied-expectations/?page=research&ticker=NVDA')
  await button(p,'研究记录').click()
  await p.getByLabel('导入完整工作区').setInputFiles(jsonFile({schema:1,records},'workbench.json'))
  await button(p,'确认合并备份').click()
  await p.getByText(/已恢复 .* 项，当前版本已保留/).waitFor()
  const restored=JSON.parse(await read(p,store)).records
  for(const id of tickers)assert.equal(JSON.parse(restored[companyWorkspaceKey(id)]).saved.length,2)
  assert.equal(JSON.parse(restored[comparisonKey])[0].resultId,primary.resultId)
  await button(p,'估值与预期').click()
  await button(p,'双公司对比').click()
  const linked=p.locator('.wb-peer-panel a[href*="expectations/compare"]')
  assert.ok((await linked.getAttribute('href')).startsWith(entry))
  await p.goto(entry)
  const file=p.locator('.cp-work input[type=file]').first()
  await file.setInputFiles(jsonFile(backup))
  await button(p,'确认合并').waitFor()
  assert.equal(await read(p,shelf),null)
  await button(p,'确认合并').click()
  assert.equal(await p.locator('.rs-saved').count(),2)
  await file.setInputFiles(jsonFile(backup))
  await button(p,'确认合并').waitFor()
  assert.ok(await button(p,'确认合并').isDisabled())
  await button(p,'取消').click()
  const saved=JSON.parse(await read(p,shelf))
  assert.equal(saved.cases.length,2)
  const conflict=JSON.parse(backup)
  conflict.cases[0].watch='Changed after preview'
  await file.setInputFiles(jsonFile(conflict))
  await p.locator('.rs-banner[role=alert]').first().waitFor()
  assert.deepEqual(JSON.parse(await read(p,shelf)),saved)
  await button(p,'打开版本').last().click()
  await p.locator('.cp-study').waitFor()
  assert.ok((await text(p,'.cp-matrix')).includes('28.79%'))
  assert.ok((await p.locator('.cp-journal textarea').first().inputValue()).includes('6.07'))
  await button(p,'去估值台跟踪 →').click()
  await snap(p,'07-linked-restoration','.bp-track')
  for(const [i,run] of primary.runs.entries())assert.ok((await focus(p,i).innerText()).includes(run.snapshotId.slice(0,8)))
  await c.close()
  log('Clean-browser restore in both interfaces, all six original scenarios, duplicate/conflict prevention and matching forecast IDs')
}

async function forecasts() {
  // Test-only clock and synthetic numbers. Neither forecasts nor reviews enter the deliverable workspaces.
  const c=await context(1280,950)
  const p=await c.newPage()
  await p.clock.setFixedTime(new Date('2031-01-02T18:00:00Z'))
  await p.goto(entry)
  await quote(p)
  await freeze(p)
  await send(p);await accept(p)
  await button(p,'保存研究版本').click()
  const original=JSON.parse(await read(p,shelf)).cases[0]
  const prior=JSON.parse(await read(p,store)).records
  async function openLedger(){
    await button(p,'去估值台跟踪 →').click()
    await p.locator('.bp-track').waitFor()
    await focus(p,1).click()
  }
  async function home() {
    await p.locator('button').filter({hasText:'预览并带回复核'}).click()
    await button(p,'确认带回复核').click()
    await accept(p)
    await button(p,'保存研究版本').click()
    await p.locator('.cp-note').first().waitFor()
  }
  const value=async(name,v)=>p.locator('.bp-track [name="'+name+'"]').fill(v)
  await openLedger()
  await value('period','2025-03-29')
  await value('lower','45');await value('upper','55')
  await value('deadline','2031-04-30T09:00')
  await button(p,'封存新预测').click()
  await p.getByRole('alert').waitFor()
  assert.equal(await p.locator('.bp-forecast').count(),0)
  await value('period','2031-03-29')
  await button(p,'封存新预测').click()
  await p.locator('.bp-forecast').waitFor()
  await home()
  assert.ok((await text(p,'.cp-review-row')).includes('待披露'))
  await p.clock.setFixedTime(new Date('2031-05-20T18:00:00Z'))
  await openLedger()
  await value('actual','50')
  await value('published','2031-05-05T16:05')
  await value('url','https://example.org/test-only/first')
  await button(p,'追加披露证据').click()
  assert.ok((await text(p,'.bp-forecast')).includes('区间内'))
  await value('note','Test-only observation is inconclusive.')
  await button(p,'追加论点复核').click()
  const correction=p.locator('.bp-forecast details')
  if(!await correction.evaluate(el=>el.open))await correction.locator('summary').click()
  await value('actual','44')
  await value('published','2031-05-06T16:30')
  await value('url','https://example.org/test-only/amended')
  await value('reason','Test-only correction.')
  await button(p,'追加披露证据').click()
  assert.ok((await text(p,'.bp-forecast')).includes('低于区间'))
  await home()
  const update=await text(p,'.cp-review-row')
  assert.ok(update.includes('低于区间') && update.includes('证据不足') && update.includes('Test-only correction.'))
  const next=JSON.parse(await read(p,shelf)).cases
  assert.equal(next.length,3)
  assert.deepEqual(next[2],original)
  assert.equal(next[1].updates[0].entries[0].outcome,'pending')
  assert.equal(next[0].updates[1].entries[0].evidence.length,2)
  assert.equal(next[0].updates[1].entries[0].reviews[0].evidenceCount,1)
  const posted=await snapshotArchive(p)
  assert.equal(posted[comparisonKey],prior[comparisonKey])
  for(const id of tickers)assert.equal(posted[companyWorkspaceKey(id)],prior[companyWorkspaceKey(id)])
  await c.close()
  log('Isolated simulated clock, no backdating, independent score and thesis, first evidence retained after correction, original snapshot unchanged')
}

async function splitAndMobile() {
  const c=await context(390,844)
  const p=await c.newPage()
  await p.goto(separate+'#l=en&seg=design')
  await snap(p,'08-mobile-setup','.cp-setup',true)
  assert.ok((await text(p,'.cp-setup')).includes('Research cutoff'))
  await quote(p)
  assert.equal(new URL(p.url()).port,'5176')
  await by(p,'select-amd').tap()
  assert.equal(await by(p,'active-growth').innerText(),'16.14%')
  await p.setViewportSize({width:320,height:720})
  await snap(p,'09-mobile-value','.bp-members',true)
  await button(p,'Return to pool').click()
  await p.locator('dialog[open]').waitFor()
  assert.equal(await button(p,'Confirm return').count(),0)
  const file=await download(p,p.locator('dialog[open]').getByRole('button',{name:'Download JSON'}))
  const result=checkComparison(JSON.parse(file))
  assert.equal(result.runs.length,3)
  await p.getByRole('link',{name:'Go to import'}).click()
  assert.equal(new URL(p.url()).port,'43123')
  const upload=p.locator('.cp-work input[type=file]').first()
  await upload.setInputFiles(jsonFile(file))
  await button(p,'Open study').click()
  await p.locator('.cp-chart').waitFor()
  assert.ok((await text(p,'.cp-matrix')).includes('28.79%'))
  assert.ok((await text(p,'.cp-work')).includes('Includes external files'))
  await by(p,'common-sensitivity').locator('summary').click()
  await button(p,'Show next disclosure').click()
  await snap(p,'10-mobile-result-en','.cp-post',true)
  await p.locator('.lang-toggle').click()
  await p.getByText('三家公司估值与毛利份额',{exact:true}).waitFor()
  await snap(p,'11-mobile-result-zh','.cp-chart',true)
  await p.goto(base+'#l=zh&seg=design')
  for(const id of ['amd','avgo']) {
    await p.locator('.ticker-pill').filter({hasText:id.toUpperCase()}).first().click()
    await button(p,'按研究日回放').click()
    const drawer=p.locator('.drawer-panel .cp-setup')
    await drawer.waitFor()
    const active=drawer.locator('button[aria-pressed=true]')
    assert.equal(await active.innerText(),id.toUpperCase())
    await snap(p,'12-drawer-'+id,'.cp-compact')
    await quote(p)
    assert.equal(new URL(p.url()).searchParams.get('ticker'),id.toUpperCase())
    assert.equal(await p.locator('.bp-members button').count(),1)
    await send(p);await accept(p)
    await p.locator('.cp-single').waitFor()
    assert.equal(await p.locator('.cp-chart').count(),0)
    const before=await text(p,'.cp-single')
    await p.locator('.cp-single input').focus()
    await p.keyboard.press('ArrowRight')
    assert.notEqual(await text(p,'.cp-single'),before)
    await button(p,'25%').click()
    const oneCsv=await download(p,button(p,'路径 CSV'))
    const last=oneCsv.trim().split(/\r?\n/).at(-1).split(',')
    assert.equal(last.at(-3),'assumed_peers')
    assert.equal(last.at(-2),'0.25')
    assert.ok(Number(last[20])>0 && Number(last[20])<1)
    await button(p,'保存研究版本').click()
    await button(p,'15%').click()
    await p.locator('.cp-version select').selectOption({index:1})
    assert.ok((await text(p,'.cp-version')).includes('25.00% → 15.00%'))
    assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1))
    await button(p,'← 回到公司详情').click()
    await drawer.waitFor()
    assert.equal(await active.innerText(),id.toUpperCase())
    await p.keyboard.press('Escape')
    await drawer.waitFor({state:'hidden'})
  }
  await c.close()
  log('Cross-port file return, 320px bilingual and 390px touch, two new company drawers, keyboard peer controls and correct drawer restoration')
}

async function gaps() {
  const c=await context()
  const p=await c.newPage()
  await p.goto(entry+'?axis=2024&date=2025-02-27&time=15%3A59')
  assert.equal(await p.locator('.cp-setup [type=time]').inputValue(),'15:59')
  assert.equal(await p.locator('.cp-prices a').count(),0)
  await quote(p)
  assert.equal(await p.locator('.bp-gap').count(),3)
  assert.ok(await button(p,'带回利润池').isDisabled())
  const input=p.locator('input[type=file]')
  const csv=rows=>input.setInputFiles({name:'test.csv',mimeType:'text/csv',
    buffer:Buffer.from('ticker,session_date,observed_at,price,share_basis,source_url\n'+rows.join('\n'))})
  const amd='AMD,2025-02-27,2025-02-27T20:59:00Z,100,as-filed,https://example.org/test/amd'
  const nvidia='NVDA,2025-02-27,2025-02-27T20:59:00Z,120,post-June-2024-split,https://example.org/test/nvda'
  await csv([amd.replace('20:59:00','21:00:00')])
  await p.getByText(/截止之后的报价/).waitFor()
  assert.equal(await p.locator('.bp-gap').count(),3)
  await csv([amd.replace('as-filed','pre-June-2024-split')])
  await p.getByText(/拆股口径或来源无效/).waitFor()
  await csv([amd,amd])
  await p.getByText(/重复填报/).waitFor()
  await csv([amd,nvidia])
  await p.getByText(/已临时载入/).waitFor()
  assert.equal(await p.locator('.bp-gap').count(),1)
  assert.equal(await read(p,store),null)
  await snap(p,'13-incomplete','.bp-transfer')
  const url=p.url()
  await send(p);await accept(p)
  assert.equal(await p.locator('.cp-matrix-row').count(),2)
  assert.equal(await p.locator('.cp-chart,.cp-single').count(),0)
  assert.ok((await text(p,'.cp-study')).includes('三家联合份额暂停'))
  await p.goto(url+'&ipp=2')
  await p.getByRole('alert').waitFor()
  assert.equal(await p.locator('.bp-members').count(),0)
  assert.equal(await read(p,store),null)
  await p.goto(entry)
  await quote(p)
  await send(p)
  await p.evaluate(()=>{
    const key=Object.keys(sessionStorage).find(k=>k.startsWith('ef.compare.v2.receipt.'))
    const v=JSON.parse(sessionStorage.getItem(key))
    v.issuedAt-=900001
    sessionStorage.setItem(key,JSON.stringify(v))
  })
  await button(p,'确认打开研究').click()
  assert.ok((await text(p,'.rs-banner')).includes('返回编号'))
  assert.equal(await read(p,shelf),null)
  await p.goto(entry)
  await quote(p)
  const peer=await c.newPage()
  await peer.goto(p.url())
  await peer.locator('.bp-transfer').waitFor()
  assert.ok((await text(peer,'.bp-transfer')).includes('快捷返回不可用'))
  await c.close()

  const blocked=await context(360,760)
  await blocked.addInitScript(()=>{
    for(const key of ['sessionStorage','localStorage'])Object.defineProperty(window,key,{
      get(){throw new DOMException('Disabled','SecurityError')},configurable:true,
    })
  })
  const b=await blocked.newPage()
  await b.goto(entry+'?example=us3')
  await b.locator('.cp-chart').waitFor()
  assert.equal(checkComparison(JSON.parse(await download(b,button(b,'估值 JSON')))).runs.length,3)
  await b.locator('.cp-heading .btn-copper').click()
  await b.locator('.bp-transfer').waitFor()
  assert.ok((await text(b,'.bp-transfer')).includes('快捷返回不可用'))
  const alt=checkComparison(JSON.parse(await download(b,b.locator('.bp-transfer>.ip-actions').getByRole('button',{name:'下载结果 JSON'}))))
  assert.equal(alt.runs.length,3)
  await blocked.close()
  log('No early close, duplicate/wrong-basis/late CSV rejection, paired solutions without silent denominator reduction, invalid link, TTL, tab isolation and disabled-storage fallback')
}
