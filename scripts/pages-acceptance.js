// Headless, isolated GitHub Pages rehearsal. All requests are intercepted, including Actions.
import { chromium } from 'playwright'
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { resolve, extname, sep } from 'node:path'
import assert from 'node:assert/strict'
import { initial } from '../src/rolling/records.ts'
import { publish } from './rolling-publication.ts'
import { upstream, workflowName, historyURL } from '../src/rolling/publication.ts'

const origin='https://hantrleko.github.io'
const pool=origin+'/industry-profit-pool/expectations/rolling/'
const value=origin+'/company-valuation-implied-expectations/?page=rolling'
const base=process.env.PAGES_REHEARSAL_ROOT||'..'
const now=Date.parse('2026-12-27T04:30:00Z')
const first=await publish(initial.packet,null,'26700001','b'.repeat(40),now-4000)
const revised=structuredClone(initial.packet)
revised.members[0].quote.price+=.01
const second=await publish(revised,first.candidate,'26700002','b'.repeat(40),now-2000)
const third=await publish(revised,second.candidate,'26700003','b'.repeat(40),now-1000)
const api='https://api.github.com/repos/'+upstream
const dispatch=api+'/actions/workflows/'+workflowName+'/dispatches'
const chrome='C:/Program Files/Google/Chrome/Application/chrome.exe'
const types={'.js':'text/javascript','.css':'text/css','.woff2':'font/woff2','.json':'application/json',
  '.html':'text/html','.svg':'image/svg+xml','.png':'image/png','.ico':'image/x-icon','.woff':'font/woff'}
const browser=await chromium.launch({headless:true,executablePath:process.env.WORKBENCH_CHROMIUM || (existsSync(chrome)?chrome:undefined)})
const context=await browser.newContext({locale:'zh-CN',timezoneId:'Asia/Shanghai',viewport:{width:1440,height:960}})
const errors=[],unknown=[]
let pub=first.candidate,posts=0,reads=0,rawReads=0,receiptReads=0,simulateLimit=false
const example=['github','pat','z'.repeat(26)].join('_')
const headers={'access-control-allow-origin':'*'}
try {
  await context.route('**/*',async route=>{
    const req=route.request()
    const url=new URL(req.url())
    const addr=url.origin+url.pathname
    if(req.method()==='OPTIONS')return route.fulfill({status:204,headers:{...headers,
      'access-control-allow-methods':'GET, POST','access-control-allow-headers':'content-type, authorization, x-github-api-version'}})
    if(req.url().includes(example)||req.postData()?.includes(example))unknown.push('credential in URL or request body')
    if(addr!==dispatch && req.headers().authorization)unknown.push('unexpected authorization header')
    if(url.origin===origin){
      const [,desk,...rest]=url.pathname.split('/')
      const root=resolve(base,desk,'dist')
      const file=resolve(root,rest.join('/'))
      const target=url.pathname.endsWith('/expectations/rolling/')||!rest.join('/')?resolve(root,'index.html'):file
      if(!['industry-profit-pool','company-valuation-implied-expectations'].includes(desk)||!target.startsWith(root+sep)||!existsSync(target)){
        unknown.push(url.pathname)
        return route.abort()
      }
      return route.fulfill({status:200,body:await readFile(target),contentType:types[extname(target)]||'application/octet-stream'})
    }
    if(addr===api+'/contents/us3.json' && url.searchParams.get('ref')==='rolling-data') {
      assert.equal(req.headers().accept,'application/vnd.github.raw+json')
      reads++
      if(simulateLimit)return route.fulfill({status:429,headers:{...headers,'retry-after':'480',
        'access-control-expose-headers':'retry-after'},body:'read quota'})
      return route.fulfill({json:pub,headers})
    }
    if(addr===new URL('runs/26700003.json',historyURL).href){
      receiptReads++
      return route.fulfill({json:third.candidate,headers})
    }
    if(addr===historyURL) {
      rawReads++
      return route.fulfill({json:first.candidate,headers})
    }
    if(addr===dispatch&&req.method()==='POST'){
      assert.equal(req.headers().authorization,'Bearer '+example)
      assert.deepEqual(req.postDataJSON(),{ref:'main'})
      assert.equal(req.headers()['x-github-api-version'],'2026-03-10')
      posts++
      pub=third.candidate
      return route.fulfill({json:{workflow_run_id:26700003},headers})
    }
    if(addr===api+'/actions/runs/26700003')return route.fulfill({json:{id:26700003,
      path:'.github/workflows/'+workflowName,event:'workflow_dispatch',head_branch:'main',status:'completed',conclusion:'success'},headers})
    unknown.push(url.origin+url.pathname)
    return route.abort()
  })
  for(const entry of [pool,value]){
    const rawBefore=rawReads
    pub=first.candidate
    const page=await context.newPage()
    page.setDefaultTimeout(9000)
    page.on('pageerror',e=>errors.push(e.message))
    page.on('console',m=>{
      if(m.type()==='error'&&!(simulateLimit&&m.text().includes('429')&&m.location().url.startsWith(api+'/contents/us3.json')))errors.push(m.text())
    })
    await page.clock.install({time:new Date(now)})
    await page.goto(entry,{waitUntil:'networkidle'})
    await page.locator('.ru[aria-busy=false] .ru-cloud').waitFor()
    assert.equal(await page.locator('#ru-run').isEnabled(),true)
    assert.match(await page.locator('.ru-cloud-info').innerText(),/2026-12-24/)
    assert.equal(await page.locator('.ru-main-table tbody tr').count(),3)
    assert.match(await page.locator('.ru-main-table').innerText(),/141\.83/)
    // A stale mirror must not hide a newer source revision fetched by manual sync.
    assert.equal(rawReads,rawBefore)
    pub=second.candidate
    await page.locator('#ru-run').click()
    await page.waitForFunction(()=>document.querySelector('#ru-current').value!=='reviewed')
    assert.match(await page.locator('.ru-main-table').innerText(),/141\.84/)
    const current=await page.locator('#ru-current').inputValue()
    assert.equal(await page.locator('#ru-prior').inputValue(),'reviewed')
    pub=first.candidate
    await page.locator('#ru-run').click()
    await page.locator('.ru-warn[role=alert]').waitFor()
    assert.equal(await page.locator('#ru-current').inputValue(),current)
    const broken=structuredClone(second.candidate)
    broken.records[0].packet.members.pop()
    pub=broken
    const before=reads
    await page.locator('#ru-run').click()
    await page.locator('.ru[aria-busy=false]').waitFor()
    assert.ok(reads>before)
    assert.equal(await page.locator('#ru-current').inputValue(),current)
    pub=second.candidate
    await page.locator('#ru-run').click()
    await page.locator('.ru[aria-busy=false]').waitFor()
    await page.locator('.ru-owner > summary').click()
    await page.locator('.ru-owner details summary').click()
    const box=page.locator('.ru-auth input')
    await box.fill(example)
    await page.locator('.ru-auth button').click()
    await page.locator('.ru-cloud-info a[href$="26700003"]').waitFor()
    assert.equal(rawReads,rawBefore)
    assert.equal(await box.inputValue(),'')
    assert.ok(!await page.evaluate(v=>[location.href,document.documentElement.innerHTML,JSON.stringify(localStorage),
      JSON.stringify(sessionStorage),JSON.stringify(history.state)].some(x=>x.includes(v)),example))
    assert.doesNotMatch(page.url(),/job=/)
    assert.equal(await page.locator('#ru-current').inputValue(),current)
    await page.locator('#ru-prior').selectOption('original')
    await page.locator('[data-focus=amd]').click()
    await page.locator('[data-lens=fixed]').click()
    await page.locator('.ru-jump').click()
    await page.locator('.ru[aria-busy=false] .ru-cloud').waitFor()
    assert.equal(await page.locator('#ru-current').inputValue(),current)
    assert.equal(await page.locator('#ru-prior').inputValue(),'original')
    assert.equal(await page.locator('[data-focus=amd]').getAttribute('aria-pressed'),'true')
    assert.equal(await page.locator('[data-lens=fixed]').getAttribute('aria-pressed'),'true')
    await page.setViewportSize({width:360,height:800})
    await page.locator('.ru-owner > summary').click()
    await page.locator('.ru-owner details summary').click()
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1))
    // A transport failure on a fresh visit can still display the dated, marked backup.
    await page.evaluate(()=>localStorage.removeItem('ef-us3-published-job'))
    simulateLimit=true
    await page.goto(entry,{waitUntil:'networkidle'})
    await page.locator('.ru[aria-busy=false] .ru-cloud').waitFor()
    assert.match(await page.locator('.ru-cloud').innerText(),/公开镜像/)
    assert.ok(rawReads>rawBefore)
    assert.match(await page.locator('.ru-main-table').innerText(),/141\.83/)
    const beforeReceipt=receiptReads, beforeReads=reads
    const link=new URL(entry)
    link.searchParams.set('job','26700003')
    await page.goto(link.href,{waitUntil:'networkidle'})
    await page.locator('.ru-cloud-job').waitFor()
    // This session is still limited. The older raw mirror cannot acknowledge the new job.
    assert.match(await page.locator('.ru-cloud-job').innerText(),/任务状态暂不可读/)
    await page.clock.fastForward(97000)
    await page.locator('.ru[aria-busy=false] .ru-cloud-info a[href$="26700003"]').waitFor()
    assert.equal(receiptReads,beforeReceipt+1)
    assert.equal(await page.locator('#ru-current').inputValue(),current)
    await page.locator('.ru-jump').click()
    await page.locator('.ru[aria-busy=false] .ru-cloud-info a[href$="26700003"]').waitFor()
    assert.equal(receiptReads,beforeReceipt+2)
    assert.equal(reads,beforeReads)
    assert.match(await page.locator('.ru-main-table').innerText(),/141\.84/)
    simulateLimit=false
    await page.close()
    console.log('PASS',entry,'sync, stale and incomplete archive rejection, simulated dispatch, throttled run recovery, cross-desk state and mobile')
  }
  assert.equal(posts,2)
  assert.deepEqual(unknown,[])
  assert.deepEqual(errors,[])
  console.log('PASS only the fixed GitHub endpoint received simulated one-use authorization. No external calls.')
}finally{await browser.close()}
