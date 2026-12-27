// Run with both production builds. All history and browser state live under isolated test paths.
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdtemp, readdir, readFile, writeFile, unlink, rmdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { spawnSync } from 'node:child_process'
import { chromium } from 'playwright'
import { initial, verifyPacket } from '../src/rolling/records.ts'
import { versionOf, userArchiveKey } from '../src/rolling/history.ts'
import { companyWorkspaceKey } from '../src/utils/workbenchState.ts'

const root=resolve(process.env.INDUSTRY_REPO || '../industry-profit-pool')
const {serve}=await import(pathToFileURL(join(root,'scripts/serve-research.mjs')).href)
const port=Number(process.env.ROLLING_TEST_PORT||43129)
const base='http://127.0.0.1:'+port
const pool=base+'/industry-profit-pool/expectations/rolling'
const valuation=base+'/company-valuation-implied-expectations/?page=rolling'
const header={'X-Research-Desk':'rolling-v1'}
const api=base+'/research-api/rolling'
const live=process.argv.includes('--live')
const dir=await mkdtemp(join(tmpdir(),'ef-rolling-test-'))
process.env.US3_HISTORY_DIR=dir
delete process.env.SEC_USER_AGENT
const file=name=>join(dir,name)
const archive=async()=>await (await fetch(api,{headers:header})).json()
const writeSnapshot=(p)=>{
  const result=spawnSync(process.execPath,['--import','tsx','scripts/commit-rolling.ts'],
    {windowsHide:true,input:JSON.stringify(p),encoding:'utf8',timeout:20000})
  assert.equal(result.status,0,result.stderr)
  return JSON.parse(result.stdout)
}
const previous=structuredClone(initial.packet)
Object.assign(previous,{date:'2026-12-23',time:'16:00',observedAt:'2026-12-23T21:00:00Z'})
previous.members.forEach((m,i)=>Object.assign(m.quote,{
  sessionDate:previous.date,observedAt:previous.observedAt,price:[140.81,487.62,399.65][i]
}))
const previousId=await versionOf(previous)
const clock=Math.max(Date.now(),Date.parse('2026-12-27T03:00:50Z'))
const failures=[]
let server,browser
async function cleanPage(context,at,width=1440,height=960,simulateOffline=false) {
  const page=await context.newPage()
  page.setDefaultTimeout(8000)
  await page.setViewportSize({width,height})
  if(!live) await page.clock.setFixedTime(new Date(clock))
  page.on('pageerror',error=>failures.push(error.message))
  page.on('console',msg=>{
    if(['error','warning'].includes(msg.type()) && !msg.text().includes('422 (Unprocessable')) failures.push(msg.text().slice(0,200))
  })
  page.on('response',r=>{
    if(r.status()>=400 && !(r.status()===422&&r.url()===api+'/refresh')) failures.push(r.status()+' '+r.url())
  })
  if(simulateOffline)await page.route(api,r=>r.fulfill({status:200,contentType:'text/html',body:'Static host'}))
  await page.goto(at,{waitUntil:'networkidle'})
  await page.locator('.ru[aria-busy=false] .ru-summary').waitFor()
  assert.equal(await page.locator('.ru-main-table tbody tr').count(),3)
  assert.equal(await page.locator('[role=dialog]:visible').count(),0)
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1))
  return page
}
async function download(page,text) {
  const pending=page.waitForEvent('download')
  await page.getByRole('button',{name:text,exact:true}).click()
  return readFile(await (await pending).path(),'utf8')
}
async function run(page) {
  const response=page.waitForResponse(r=>r.url()===api+'/refresh',{timeout:180000})
  await page.locator('#ru-run').click()
  const reply=await response
  await page.locator('.ru[aria-busy=false]').waitFor({timeout:20000})
  return {status:reply.status(),body:await reply.json()}
}
const importFile=(page,file)=>page.locator('.ru-file input').setInputFiles({
  name:'history.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(file))
})

try {
  // Seed a price-only prior session in this isolated archive. No network or production writes.
  if(Date.now()>=Date.parse(previous.observedAt)){
    assert.ok(writeSnapshot(previous).saved)
    assert.equal(writeSnapshot(previous).saved,false)
  }else{
    await writeFile(file(previousId+'.json'),JSON.stringify({record:{id:previousId,createdAt:previous.observedAt,packet:previous}}))
  }
  server=await serve(port)
  assert.equal((await archive()).records.length,1)
  assert.equal((await fetch(api)).status,403)
  for(const [path,options,status] of [
    ['/refresh',{method:'GET',headers:header},405],
    ['/refresh',{method:'POST',headers:{...header,Origin:'https://other.invalid'}},403],
    ['/refresh',{method:'POST',headers:{...header,Origin:base},body:'unexpected'},403],
    ['/sec',{method:'POST',headers:{...header,Origin:base}},409],
  ])assert.equal((await fetch(api+path,options)).status,status)
  console.log('PASS isolated archive, duplicate replay and allowed local operations')
  const chrome='C:/Program Files/Google/Chrome/Application/chrome.exe'
  browser=await chromium.launch({headless:true,executablePath:process.env.WORKBENCH_CHROMIUM || (existsSync(chrome)?chrome:undefined)})
  const context=await browser.newContext({locale:'zh-CN',timezoneId:'Asia/Shanghai',acceptDownloads:true})
  const page=await cleanPage(context,pool)
  const draft=companyWorkspaceKey('amd')
  await page.evaluate(k=>localStorage.setItem(k,'existing draft'),draft)
  assert.equal(await page.locator('#ru-prior').inputValue(),previousId)
  assert.equal(await page.locator('#ru-current').inputValue(),'reviewed')
  assert.equal(await page.locator('#ru-run').isEnabled(),true)
  assert.ok(await page.locator('.ru-provider input').isDisabled())
  await page.locator('#ru-last-filing').click()
  assert.equal(await page.locator('#ru-prior').inputValue(),'original')
  const table=await page.locator('.ru-main-table').innerText()
  for(const expected of ['22.73%','1.34%','44.39%','27.13%','73.56%','6.62%','19.81%'])assert.ok(table.includes(expected),expected)
  await page.locator('[data-lens=fixed]').click()
  assert.ok((await page.locator('.ru-shares').innerText()).includes('54.89%'))
  await page.locator('[data-lens=rolling]').click()
  assert.ok((await page.locator('.ru-shares').innerText()).includes('42.02%'))
  await page.locator('.ru-name').nth(1).click()
  await page.locator('#ru-scenario').selectOption('high')
  assert.notEqual(await page.locator('.ru-main-table').innerText(),table)
  await page.locator('.ru-jump').click()
  await page.locator('.ru-val[aria-busy=false]').waitFor()
  assert.ok(page.url().startsWith(valuation))
  assert.equal(await page.locator('[data-focus=amd]').getAttribute('aria-pressed'),'true')
  assert.equal(await page.locator('[data-lens=rolling]').getAttribute('aria-pressed'),'true')
  assert.equal(await page.locator('#ru-scenario').inputValue(),'high')
  assert.equal(await page.locator('#ru-prior').inputValue(),'original')
  await page.locator('[data-focus=avgo]').click()
  assert.match(await page.locator('.ru-nav a').first().getAttribute('href'),/AVGO/)
  await page.locator('#ru-scenario').selectOption('default')
  await page.locator('.ru-history summary').click()
  await page.locator('.ru-history tbody tr').last().waitFor()
  assert.equal(await page.locator('.ru-history tbody tr').count(),3)
  await page.locator('.ru-evidence summary').first().click()
  assert.equal(await page.locator('.ru-evidence details').first().locator('tbody tr').count(),4)
  assert.equal(await page.evaluate(k=>localStorage.getItem(k),draft),'existing draft')
  console.log('PASS dates, fiscal window shortcut, growth, all share horizons, evidence and cross-desk state')
  const brief=await download(page,'对比 CSV')
  assert.equal(brief.trim().split('\n').length,4)
  const series=await download(page,'全部历史 CSV')
  assert.equal(series.trim().split('\n').length,10)
  const report=JSON.parse(await download(page,'估值及路径 JSON'))
  assert.equal(report.analysis.latest.years.length,6)
  assert.equal(report.analysis.changes.length,3)
  const backup=JSON.parse(await download(page,'备份滚动研究'))
  assert.equal(backup.records.length,2)
  const alt=await browser.newContext({locale:'zh-CN',timezoneId:'America/New_York'})
  const restore=await cleanPage(alt,pool,390,844,true)
  assert.ok(await restore.locator('#ru-run').isDisabled())
  assert.ok((await restore.locator('.ru-status').innerText()).includes('离线'))
  const wrong=structuredClone(backup)
  wrong.records[0].packet.members[1].quote.price+=1
  await importFile(restore,wrong)
  await restore.locator('.ru-warn[role=alert]').waitFor()
  assert.equal(await restore.evaluate(k=>localStorage.getItem(k),userArchiveKey),null)
  await importFile(restore,backup)
  await restore.locator('.ru-preview button').first().click()
  await restore.locator('.ru-preview').waitFor({state:'hidden'})
  assert.equal(await restore.locator('#ru-current').inputValue(),previousId)
  await restore.reload({waitUntil:'networkidle'})
  assert.equal(await restore.locator('#ru-current').inputValue(),previousId)
  await importFile(restore,backup)
  await restore.getByText('备份与已有版本相同。',{exact:true}).waitFor()
  assert.equal((await archive()).records.length,1)
  await alt.close()
  console.log('PASS CSV, JSON, restored history, duplicate imports, invalid backup rejection and clean-profile persistence')

  await page.getByRole('button',{name:'EN',exact:true}).click()
  await page.locator('.ru-jump').click()
  await page.locator('.ru-pool[aria-busy=false]').waitFor()
  assert.equal(await page.locator('.ru').getAttribute('lang'),'en')
  assert.equal(await page.locator('[data-focus=avgo]').getAttribute('aria-pressed'),'true')
  for(const w of [320,390,768,1024,1440]){
    await page.setViewportSize({width:w,height:900})
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'viewport '+w)
  }
  await page.locator('#ru-current').selectOption(previousId)
  assert.equal(await page.locator('#ru-prior').inputValue(),'original')
  assert.equal(await page.locator('#ru-scenario option').count(),9)
  await page.locator('#ru-current').selectOption('reviewed')
  assert.equal(await page.locator('#ru-scenario option').count(),12)
  const second=await cleanPage(context,valuation,390,844)
  const saved=await page.locator('.ru-main-table').innerText()
  const python=process.env.RESEARCH_PYTHON
  process.env.RESEARCH_PYTHON=join(dir,'missing-python')
  const failure=await run(page)
  assert.equal(failure.status,422)
  assert.ok(await page.locator('.ru-warn[role=alert]').isVisible())
  assert.equal(await page.locator('.ru-main-table').innerText(),saved)
  assert.equal((await archive()).records.length,1)
  if(python)process.env.RESEARCH_PYTHON=python
  else delete process.env.RESEARCH_PYTHON
  console.log('PASS 320–1440px EN and ZH, dated assumption filtering and failed refresh retains results')
  if(live){
    const first=await run(page)
    assert.equal(first.status,200,first.body.error)
    assert.equal(first.body.saved,true)
    const data=verifyPacket(first.body.record.packet)
    assert.equal(data.bases.length,3)
    const repeated=await run(second)
    assert.equal(repeated.status,200,repeated.body.error)
    assert.equal(repeated.body.saved,false,'A new close or source revision may have arrived during the test')
    assert.equal(repeated.body.record.id,first.body.record.id)
    assert.equal((await archive()).records.length,2)
    assert.equal(await page.locator('#ru-current').inputValue(),first.body.record.id)
    assert.equal(await second.locator('#ru-current').inputValue(),first.body.record.id)
    console.log('PASS both buttons, live public sources, shared archive and no duplicate',data.date,
      data.bases.map(m=>[m.id,m.end,m.quote.price]))
  }
  assert.equal(await page.evaluate(k=>localStorage.getItem(k),draft),'existing draft')
  assert.deepEqual(failures,[])
  console.log('PASS no unintended client or HTTP errors, previous personal draft intact')
}finally{
  await browser?.close()
  if(server)await new Promise(done=>server.close(done))
  for(const name of await readdir(dir)){
    if(/^(reviewed|20\d\d-\d\d-\d\d-[a-f0-9]{64})\.json$/.test(name))await unlink(file(name))
  }
  await rmdir(dir)
}
