// End-to-end verification across independent production builds. No user profile or live data.
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join,resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright'
import { solveStudy, validQuotes } from '../src/industry/model.ts'
import { checkResult } from '../src/industry/contract.ts'
import { defaultDraft, snapshotDraft, companyWorkspaceKey } from '../src/utils/workbenchState.ts'

const poolRepo=resolve(process.env.INDUSTRY_REPO || '../industry-profit-pool')
const artifacts=process.env.INDUSTRY_QA_OUTPUT
const home='http://127.0.0.1:43124'
const pool=home+'/industry-profit-pool/'
const study=pool+'expectations'
const split='http://127.0.0.1:43123/industry-profit-pool/expectations'
const services=[[43124,'combined'],[43123,'pool'],[5176,'valuation']]
const owned=[]
const failures=[]
const log=[]
let browser
const button=(p,name)=>p.getByRole('button',{name,exact:true})
const label=(p,name)=>p.getByLabel(name,{exact:true})
const testId=(p,id)=>p.getByTestId(id)
const has=async (p,selector,expected)=> {
  const el=p.locator(selector).first()
  await el.waitFor({state:'visible'})
  assert.ok((await el.innerText()).includes(expected),selector+' expected '+expected+' received '+(await el.innerText()).slice(0,160))
}
const report=note=>{ console.log('PASS '+note); log.push(note) }

async function start(){
  if(artifacts) await mkdir(artifacts,{recursive:true})
  const {serve}=await import(pathToFileURL(join(poolRepo,'scripts/serve-research.mjs')).href)
  for(const [port,mode] of services) {
    if(process.env.INDUSTRY_USE_RUNNING !== '1') owned.push(await serve(port,mode))
    const res=await fetch('http://127.0.0.1:'+port+'/research-health')
    assert.equal(await res.text(),'research-desk-v1-'+mode)
  }
  const demo=JSON.parse(await readFile(join(poolRepo,'src/industry/nvda-example.json'),'utf8'))
  const {request,createdAt,resultId,snapshotId,...expected}=checkResult(demo)
  assert.equal(snapshotId,null)
  const {request:check,...actual}=solveStudy(request,validQuotes(request)[0]).solved.output
  assert.deepEqual(request,check)
  assert.deepEqual(actual,expected)
  report('public example exactly matches the current annual version, quote and unrounded solution')
  const chrome='C:/Program Files/Google/Chrome/Application/chrome.exe'
  const executablePath=process.env.WORKBENCH_CHROMIUM || (existsSync(chrome) ? chrome : undefined)
  browser=await chromium.launch({headless:true,executablePath})
}

async function context(width=1380,height=960) {
  const c=await browser.newContext({viewport:{width,height},acceptDownloads:true,locale:'zh-CN',timezoneId:'Asia/Shanghai',
    reducedMotion:'reduce',isMobile:width<550,hasTouch:width<550})
  c.on('page',p=>{
    p.setDefaultTimeout(12000)
    p.on('pageerror',e=>failures.push(e.message))
    p.on('console',m=>{ if (m.type()==='error') failures.push(m.text().slice(0,180)) })
    p.on('response',res=>{if(res.status()>=400)failures.push(res.status()+' '+res.url())})
  })
  await c.route('**/*',route=>{
    const url=new URL(route.request().url())
    if(url.hostname==='127.0.0.1' && services.some(([port])=>String(port)===url.port)) return route.continue()
    failures.push('Unexpected external network '+url.origin)
    return route.abort()
  })
  return c
}

async function capture(p,name,options={}) {
  await p.evaluate(()=>document.fonts.ready)
  await p.evaluate(()=>new Promise(yes=>requestAnimationFrame(()=>requestAnimationFrame(yes))))
  const excess=await p.evaluate(()=>document.documentElement.scrollWidth-window.innerWidth)
  assert.ok(excess<=1, name+' horizontal overflow '+excess)
  if(!artifacts)return
  const path=join(artifacts,name+'.png')
  if(options.selector)await p.locator(options.selector).first().screenshot({path,animations:'disabled'})
  else await p.screenshot({path,animations:'disabled',fullPage:!!options.full})
}
async function download(p,name,filename) {
  const [file]=await Promise.all([p.waitForEvent('download'),button(p,name).click()])
  const body=await readFile(await file.path(),'utf8')
  if(artifacts && filename)await file.saveAs(join(artifacts,filename))
  return body
}
async function enter(p) {
  await button(p,'到估值台反推增长').click()
  await p.locator('.ip-solver').waitFor()
  assert.equal(new URL(p.url()).search,'?page=valuation&ticker=NVDA')
  assert.ok(!p.url().includes('price') && !p.url().includes('thesis'))
}
async function review(p) {
  await button(p,'带回利润池').click()
  await button(p,'确认带回').click()
  await p.locator('.rs-review').waitFor()
  assert.ok(new URL(p.url()).searchParams.has('receipt'))
}
async function confirm(p) {
  await button(p,'确认并查看份额').click()
  await testId(p,'end-share').waitFor()
  assert.equal(new URL(p.url()).search,'')
  assert.equal(await testId(p,'end-share').innerText(),'74.85%')
}
const values=async p=>p.evaluate(()=>JSON.stringify(Object.fromEntries(Object.entries(localStorage)
  .filter(([key])=>key.startsWith('valuation-')||key==='ippl-judgment-inputs-v1').sort())))
const storage='valuation-research-workspace-v2'
const key=companyWorkspaceKey('nvda')
async function seed(p) {
  const draft=defaultDraft('nvda',166)
  draft.inputs={...draft.inputs,wacc:.134}
  const saved=[{id:'old-scenario',name:'Existing local record',savedAt:'2026-10-31T00:00:00.000Z',state:snapshotDraft('nvda',draft,166)}]
  const local={draft,saved,reference:defaultDraft('nvda',99),selectedId:saved[0].id}
  await p.goto(home+'/research-health')
  await p.evaluate(({data,key,storage})=>{
    localStorage.setItem(storage,JSON.stringify({revision:7,records:{[key]:JSON.stringify(data),'other-record':'unchanged'}}))
    localStorage.setItem('ippl-judgment-inputs-v1',JSON.stringify({original:'untouched'}))
  },{data:local,key,storage})
  // Compare the actual stored value, where JSON omits optional undefined fields.
  return p.evaluate(({storage,key})=>JSON.parse(JSON.parse(localStorage.getItem(storage)).records[key]),{storage,key})
}

async function desktop() {
  const c=await context()
  const p=await c.newPage()
  await p.goto(pool+'#l=zh&seg=design&sk=15&dl=amd&dr=nvda')
  await has(p,'.rs-change','75.69%')
  await has(p,'.rs-change','59.31%')
  await capture(p,'01-design',{selector:'.rs-change'})
  await p.locator('.rs-change button').click()
  await has(p,'.rs-drawer','143,092')
  await has(p,'.rs-drawer','68.39%')
  assert.doesNotMatch(await p.locator('.rs-sources').innerText(),/FY2026|215,938|153,463/)
  assert.equal(await p.locator('.drawer-panel svg').count(),0)
  await capture(p,'02-drawer')
  const scroll=await p.evaluate(()=>window.scrollY)
  await enter(p)
  assert.equal(await testId(p,'implied-growth').innerText(),'22.73%')
  await capture(p,'03-valuation')
  const stress=[]
  for(const [wacc,expected] of [['8.2%','18.08%'],['10.2%','26.96%'],['9.2%','22.73%']]){
    await button(p,wacc).click()
    assert.equal(await testId(p,'implied-growth').innerText(),expected)
    assert.equal(await testId(p,'historical-price').innerText(),'$120.15')
    const r=checkResult(JSON.parse(await download(p,'下载结果 JSON')))
    stress.push({wacc:r.input.wacc,price:r.price,implied:r.growth,year5GrossProfit:r.path[4].grossProfit,repriced:r.repriced,residual:r.residualPerShare})
  }
  if(artifacts)await writeFile(join(artifacts,'wacc-stress.json'),JSON.stringify(stress,null,2)+'\n')
  const valuation=JSON.parse(await download(p,'下载结果 JSON','NVDA-valuation.json'))
  const demo=checkResult(JSON.parse(await readFile(join(poolRepo,'src/industry/nvda-example.json'),'utf8')))
  assert.deepEqual(valuation, { ...demo, resultId:valuation.resultId, createdAt:valuation.createdAt,
    request:{...demo.request,id:valuation.request.id} })
  await review(p)
  const receiptUrl=p.url()
  await p.reload()
  await p.locator('.rs-review').waitFor()
  await capture(p,'04-confirm')
  await confirm(p)
  assert.equal(await testId(p,'result-growth').innerText(),'22.73%')
  assert.equal(await testId(p,'threshold').innerText(),'22.57%')
  assert.equal(await p.evaluate(()=>Object.keys(sessionStorage).filter(k=>k.startsWith('ef.industry.v1.')).length),0)
  assert.ok(p.url().includes('seg=design') && p.url().includes('sk=15') && p.url().includes('dl=amd&dr=nvda'))
  await capture(p,'05-result')
  await button(p,'25%').click()
  assert.equal(await testId(p,'end-share').innerText(),'66.23%')
  assert.equal(await testId(p,'result-growth').innerText(),'22.73%')
  await has(p,'.rs-intro','$120.15')
  await capture(p,'06-peers-25')
  await button(p,'恢复默认').click()
  await p.locator('#peer-rate').press('ArrowRight')
  assert.equal(await p.locator('#peer-rate').inputValue(),'15.5')
  await button(p,'15%').click()
  await p.locator('.rs-notes textarea').nth(0).fill('15% 是同行毛利增长的情景假设。若 AMD 与博通合计毛利年增 25%，英伟达第五年占比降至 66.23%。博通合并口径包含 VMware，需要分开核查软件与半导体的贡献。')
  await p.locator('.rs-notes textarea').nth(1).fill('核对英伟达下一份 10-Q 的合并收入和毛利，以毛利除以收入，对照模型的 74.5% 目标。若持续低于该水平，固定股价和折现率，重新反解收入增速。单季偏离不足以推翻五年路径。')
  await button(p,'保存研究').click()
  await has(p,'.rs-journal','已另存')
  const saved=await download(p,'导出研究 JSON','NVDA-case.json')
  const memo=await download(p,'导出备忘录','NVDA-memo.md')
  assert.deepEqual(JSON.parse(saved).result,valuation)
  for(const s of ['22.73%','74.85%','66.23%','120.1453','22.57%','270,749','VMware',valuation.resultId])assert.ok(memo.includes(s))
  if(artifacts)await p.pdf({path:join(artifacts,'NVDA-memo.pdf'),format:'A4',printBackground:true,
    margin:{top:'13mm',bottom:'13mm',left:'15mm',right:'15mm'},tagged:true})
  await capture(p,'07-full-study',{full:true})
  await p.reload()
  await testId(p,'end-share').waitFor()
  assert.equal(await p.locator('.rs-notes textarea').first().inputValue(),JSON.parse(saved).thesis)
  await button(p,'25%').click()
  await button(p,'另存研究副本').click()
  await has(p,'.rs-archive','副本')
  assert.equal(await p.locator('.rs-saved').count(),2)
  await p.getByRole('button',{name:'回到英伟达详情'}).click()
  await p.locator('.rs-drawer').waitFor()
  await p.evaluate(()=>document.fonts.ready)
  await p.waitForFunction(y=>Math.abs(window.scrollY-y)<2,scroll,{timeout:3000})
  assert.ok(Math.abs((await p.evaluate(()=>window.scrollY))-scroll)<2,'scroll position restored')
  await p.keyboard.press('Escape')
  await p.locator('.drawer-panel').waitFor({state:'hidden'})
  await p.waitForFunction(()=>document.activeElement?.id==='nvda-replay-open')
  await p.goto(receiptUrl)
  await has(p,'.rs-banner','已使用')
  assert.equal(await p.locator('.rs-saved').count(),2)
  await c.close()
  report('desktop round trip from drawer, three WACCs, peer cases, keyboard, saved versions, restore, replay rejection, JSON and one-page memo')
  return {saved,valuation}
}

async function historicalAndDrafts() {
  const c=await context()
  const p=await c.newPage()
  const previous=await seed(p)
  const before=await values(p)
  await p.goto(pool+'#l=zh&seg=design')
  await p.locator('.ticker-pill').filter({hasText:'NVDA'}).first().click()
  await button(p,'按研究日回放').click()
  const date=p.locator('.rs-fields [type=date]')
  const time=p.locator('.rs-fields [type=time]')
  const axis=p.locator('.rs-fields select')
  const go=button(p,'到估值台反推增长')
  await date.fill('2025-02-26')
  assert.ok(await go.isDisabled())
  await has(p,'.rs-sources','16:48:33 ET')
  await time.fill('')
  await has(p,'.rs-setup','缺少时刻')
  await time.fill('16:00')
  await axis.selectOption('2023')
  await date.fill('2024-02-21')
  assert.ok(await go.isDisabled())
  await has(p,'.rs-sources','16:36:57 ET')
  await date.fill('2024-02-22')
  await enter(p)
  await has(p,'.ip-evidence','785.38')
  assert.equal(await testId(p,'implied-growth').innerText(),'32.13%')
  await p.locator('.ip-method summary').click()
  await has(p,'.ip-method','0–100% 内无解')
  await button(p,'10.2%').click()
  await p.reload()
  await has(p,'.ip-rate','32.13%')
  assert.equal(await values(p),before)
  await p.getByRole('link',{name:'退出预览'}).click()
  await p.locator('.rs-drawer').waitFor()
  assert.equal(await date.inputValue(),'2024-02-22')
  assert.equal(await values(p),before)
  await button(p,'载入英伟达示例').click()
  await axis.selectOption('2025')
  assert.ok(await go.isDisabled())
  await date.fill('2026-11-20')
  await has(p,'.rs-drawer','FY2026')
  await enter(p)
  await has(p,'.ip-evidence','没有英伟达的同日报价')
  assert.equal(await button(p,'带回利润池').count(),0)
  await p.locator('[type=file]').setInputFiles({name:'test.csv',mimeType:'text/csv',buffer:Buffer.from(
    'ticker,session_date,observed_at,price,share_basis,source_url\nNVDA,2026-11-20,2026-11-20T21:00:00Z,150,post-June-2024-split,https://example.org/test-only')})
  await button(p,'带回利润池').waitFor()
  const imported=checkResult(JSON.parse(await download(p,'下载结果 JSON')))
  assert.equal(imported.quoteOrigin,'csv')
  assert.equal(imported.request.fy,2026)
  assert.equal(await values(p),before)
  await p.getByRole('link',{name:'退出预览'}).click()
  await button(p,'载入英伟达示例').click()
  await enter(p)
  const href=p.url()
  await p.goto(href.replace('ticker=NVDA','ticker=XYZ'))
  await has(p,'.ip-intro','研究链接无法解析')
  assert.equal(await values(p),before)
  await p.goto(href.replace('page=valuation','page=valuation&base=2025-FY'))
  await has(p,'.ip-intro','研究链接无法解析')
  await p.goto(href)
  await label(p,'折现率 WACC').fill('2')
  await has(p,'.ip-solver','低于 WACC')
  assert.equal(await button(p,'带回利润池').count(),0)
  await button(p,'恢复预设').click()
  await label(p,'目标毛利率').fill('70')
  assert.notEqual(await testId(p,'implied-growth').innerText(),'22.73%')
  await button(p,'恢复预设').click()
  assert.equal(await values(p),before)
  await button(p,'另存估值快照').click()
  await has(p,'.ip-solver','快照已保存')
  const after=JSON.parse(await p.evaluate(k=>localStorage.getItem(k),storage))
  const workspace=JSON.parse(after.records[key])
  assert.equal(after.records['other-record'],'unchanged')
  assert.deepEqual(workspace.draft,previous.draft)
  assert.deepEqual(workspace.reference,previous.reference)
  assert.equal(workspace.selectedId,previous.selectedId)
  assert.deepEqual(workspace.saved[0],previous.saved[0])
  assert.equal(workspace.saved.length,2)
  const linked=checkResult(JSON.parse(await download(p,'下载结果 JSON')))
  assert.equal(workspace.saved[1].id,linked.snapshotId)
  assert.equal(workspace.saved[1].archive.valuation.valuePerShare,linked.repriced)
  await review(p)
  await confirm(p)
  await p.getByText('财报出处、价格与全部假设',{exact:true}).click()
  await has(p,'.rs-study',linked.snapshotId)
  assert.deepEqual(await p.evaluate(()=>JSON.parse(localStorage.getItem('ippl-judgment-inputs-v1'))),{original:'untouched'})
  await c.close()
  report('after-close cutoffs, pre-split baseline, missing quote, local CSV, invalid links, draft preservation, explicit snapshot, old judgment')
}

const importFile=(p,body)=>p.locator('.rs-file input').setInputFiles({name:'case.json',mimeType:'application/json',buffer:Buffer.from(body)})
async function fileTransfer({saved,valuation}) {
  const c=await context()
  const p=await c.newPage()
  await p.goto(split)
  await enter(p)
  assert.equal(new URL(p.url()).port,'5176')
  await button(p,'带回利润池').click()
  await has(p,'dialog','跨端口')
  const file=await download(p,'保存 JSON')
  const other=checkResult(JSON.parse(file))
  assert.equal(other.repriced,valuation.repriced)
  assert.deepEqual(other.path,valuation.path)
  await p.getByRole('link',{name:'回利润池导入'}).click()
  await p.locator('.rs-file').waitFor()
  assert.equal(new URL(p.url()).port,'43123')
  await importFile(p,file)
  await has(p,'.rs-review','未在本机重算')
  await confirm(p)
  await button(p,'保存研究').click()
  await has(p,'.rs-archive','外部导入')
  const draft = p.locator('.rs-notes textarea').first()
  await draft.fill('uncommitted notes')
  await importFile(p,file)
  await button(p,'取消').click()
  assert.equal(await draft.inputValue(),'uncommitted notes')
  await importFile(p,file)
  await has(p,'.rs-review','本地已有')
  await confirm(p)
  await button(p,'保存研究').click()
  await has(p,'.rs-journal','已保存')
  assert.equal(await p.locator('.rs-saved').count(),1)
  await importFile(p,JSON.stringify({...other,createdAt:'2026-08-01T00:00:00.000Z'}))
  await has(p,'.rs-review','同一编号')
  await button(p,'打开独立副本').click()
  assert.equal(await p.locator('.rs-saved').count(),1)
  await importFile(p,JSON.stringify({...other,quote:{...other.quote,sourceUrl:'javascript:bad'}}))
  await p.locator('.rs-banner').waitFor()
  await importFile(p,JSON.stringify({...other,model:'obsolete'}))
  await p.locator('.rs-banner').waitFor()
  await importFile(p,' '.repeat(65537))
  await has(p,'.rs-banner','64 KB')
  await importFile(p,saved)
  await confirm(p)
  assert.equal(await p.locator('.rs-notes textarea').first().inputValue(),JSON.parse(saved).thesis)
  await c.close()
  report('ports 43123 and 5176, explicit file return, duplicate, conflict, invalid source, wrong version, oversized file, case restore')
}

async function narrow() {
  const c=await context(390,844)
  const p=await c.newPage()
  await p.goto(pool+'#l=zh&seg=design')
  await p.locator('.rs-change button').click()
  await p.locator('.rs-drawer').waitFor()
  await capture(p,'08-mobile-drawer')
  await enter(p)
  await capture(p,'09-mobile-preview')
  await review(p)
  await capture(p,'10-mobile-review')
  await confirm(p)
  await capture(p,'11-mobile-result')
  await button(p,'25%').click()
  assert.equal(await testId(p,'end-share').innerText(),'66.23%')
  await p.setViewportSize({width:320,height:700})
  await capture(p,'12-narrow-320',{full:true})
  await p.goto(study+'?example=nvda-fy2025#l=en')
  await testId(p,'end-share').waitFor()
  await has(p,'.rs-board','74.85%')
  await has(p,'.rs-study','How much')
  await capture(p,'13-narrow-en',{full:true})
  await p.getByRole('button',{name:'Edit in valuation'}).click()
  await has(p,'.ip-rate','22.73%')
  await capture(p,'14-narrow-valuation-en')
  await c.close()
  report('390px touch navigation, 320px Chinese and English layouts, public example, edit assumptions')
}

async function isolation({saved}) {
  const c=await context()
  const p=await c.newPage(),other=await c.newPage()
  await p.goto(study)
  await enter(p)
  await review(p)
  const url=p.url()
  await other.goto(url)
  await has(other,'.rs-banner','其他标签页')
  await p.evaluate(()=>{
    for(const k of Object.keys(sessionStorage)) if(k.includes('receipt.')){
      const r=JSON.parse(sessionStorage.getItem(k))
      r.issuedAt-=901000
      sessionStorage.setItem(k,JSON.stringify(r))
    }
  })
  await button(p,'确认并查看份额').click()
  await has(p,'.rs-banner','过期')
  assert.equal(await testId(p,'end-share').count(),0)
  await importFile(p,saved)
  await confirm(p)
  await c.close()
  const locked=await context()
  await locked.addInitScript(()=>{
    for(const k of ['sessionStorage','localStorage']) Object.defineProperty(window,k,{
      get(){throw new DOMException('Storage is disabled','SecurityError')},configurable:true,
    })
  })
  const a=await locked.newPage()
  await a.goto(study)
  await enter(a)
  const file=await download(a,'下载结果 JSON')
  assert.equal(JSON.parse(file).price,120.15)
  await button(a,'带回利润池').click()
  await has(a,'dialog','存储不可用')
  await a.getByRole('link',{name:'回利润池导入'}).click()
  await importFile(a,file)
  await confirm(a)
  await button(a,'保存研究').click()
  await has(a,'.rs-journal','存储不可用')
  assert.ok((await download(a,'导出备忘录')).includes('74.85%'))
  await locked.close()
  report('separate tabs, expiry after preview, disabled storage and portable export fallback')
}

try {
  await start()
  const files=await desktop()
  await historicalAndDrafts()
  await fileTransfer(files)
  await narrow()
  await isolation(files)
  assert.deepEqual(failures,[])
  report('no client exceptions, console errors, unexpected requests or HTTP failures')
  if (artifacts) await writeFile(join(artifacts,'acceptance.json'),JSON.stringify({
    version:browser.version(),time:new Date().toISOString(),log,failures,
  },null,2)+'\n')
} catch(e) {
  if(artifacts && browser) {
    let i=0
    for(const ctx of browser.contexts())for(const p of ctx.pages()){
      console.log('Page',p.url().slice(0,150))
      await p.screenshot({path:join(artifacts,'debug-'+(++i)+'.png'),timeout:3500}).catch(()=>{})
    }
  }
  console.error('Browser issues',failures)
  throw e
} finally {
  await browser?.close()
  for(const service of owned) {
    service.closeAllConnections()
    service.close()
  }
}
