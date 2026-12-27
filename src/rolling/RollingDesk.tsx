import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react'
import { tickers, saveText, type Ticker } from '../industry/comparison'
import Analysis, { HistoryPanel, type Lens, type Translate } from './Analysis'
import { backup, defaultEntries, merged, readBackup, previousStudy, type Entry } from './history'
import { compare, scenarios, scenarioIds, supportsScenario, type Scenario } from './study'
import { eventKey, fetchLatest, importEntries, loadDisk, loadImported, resultFile } from './client'
import { csvReport, historyCsv } from './output'
import { loadPublication, rememberRun } from './cloud'
import { onPages, protectPublishedHistory, validJob, type PublishedHistory } from './publication'
import OnlineUpdate from './OnlineUpdate'
import './desk.css'

type Options={ valuation:boolean; lang:'zh'|'en'; other:string; back:string }
type Readout={rows:Entry[];online:boolean;sec:boolean;rejected:number;importError:boolean;feed:PublishedHistory|null}
const fromURL=()=>new URLSearchParams(location.search)
const message=(e:unknown)=>e instanceof Error?e.message.slice(0,400):'数据读取失败'
function label(e:Entry,t:Translate) {
  const origin=e.origin==='import'?t('导入','Imported'):e.id==='original'?t('原研究','Original'):e.id==='reviewed'?t('已核对','Reviewed'):
    e.data.packet?.provider==='sec'?'SEC':t('公开财报','Public')
  return e.data.date+' · '+origin+(e.id.length>20?' · '+e.id.slice(11,17):'')
}
function errorOf(run:()=>ReturnType<typeof compare>) {
  try {return {analysis:run(),failure:''}} catch (e) {return {analysis:null,failure:message(e)}}
}
function useComparison(prior:Entry, current:Entry, scenario:Scenario) {
  return useMemo(()=>errorOf(()=>compare(prior.data,current.data,scenario)),[prior,current,scenario])
}
async function readAll(signal:AbortSignal):Promise<Readout> {
  const [disk,local,published]=await Promise.allSettled([
    loadDisk(signal),loadImported(),onPages()?loadPublication(signal):Promise.resolve(null)
  ])
  const server=disk.status==='fulfilled'?disk.value:null
  const feed=published.status==='fulfilled'?published.value:null
  const rows=merged([...defaultEntries,...(server?.entries||[]),...(feed?.entries||[]),...(local.status==='fulfilled'?local.value:[])])
  return {rows,online:!!server,sec:!!server?.secReady,rejected:server?.rejected||0,importError:local.status==='rejected',feed}
}
export default function RollingDesk({valuation,lang,other,back}:Options) {
  const t:Translate=(zh,en)=>lang==='en'?en:zh
  const [params]=useState(fromURL)
  const pages=onPages()
  const [job,setJob]=useState(()=>{const value=params.get('job');return pages&&validJob(value)?value:''})
  const [info,setInfo]=useState<Readout|null>(null)
  const [currentId,setCurrent]=useState(params.get('run')||'')
  const [priorId,setPrior]=useState(params.get('prior')||'')
  const [choice,setChoice]=useState((params.get('scenario')||'default') as Scenario)
  const [horizon,setLens]=useState<Lens>(params.get('lens')==='fixed'?'fixed':params.get('lens')==='rolling'?'rolling':'actual')
  const [focus,setFocus]=useState<Ticker>(tickers.find(id=>id===params.get('focus'))||'nvda')
  const [busy,setBusy]=useState(false)
  const [useSEC,setSEC]=useState(false)
  const [error,setError]=useState('')
  const [notice,setNotice]=useState('')
  const [pending,setPending]=useState<Entry[]|null>(null)
  const [reload,setReload]=useState(0)
  const channel=useRef<BroadcastChannel|null>(null)
  // Send and receive on the same instance: a second instance also wakes this tab.
  const notifyOtherTabs=useCallback(()=>{
    try{channel.current?.postMessage('reload')}catch{ /* Reload on the next visit. */ }
  },[])
  useEffect(()=>{
    const ac=new AbortController()
    void readAll(ac.signal).then(data=>{
      if(ac.signal.aborted)return
      setInfo(prev=>{
        if(prev?.feed) {
          if(!data.feed)return prev
          try{protectPublishedHistory(prev.feed,data.feed)}catch{return prev}
        }
        return data
      })
    })
    return ()=>ac.abort()
  },[reload])
  useEffect(()=>{
    if(typeof BroadcastChannel==='undefined')return
    const bus=new BroadcastChannel(eventKey)
    channel.current=bus
    bus.onmessage=e=>{if(e.data==='reload')setReload(x=>x+1)}
    return ()=>{channel.current=null;bus.close()}
  },[])
  const rows=info?.rows||defaultEntries
  const newest=rows.slice().reverse().find(r=>r.origin!=='import')!
  const current=rows.find(x=>x.id===currentId && !!x.data.packet)??newest
  const available=rows.slice(0,rows.indexOf(current))
  const previous=previousStudy(rows,current)
  const previousPeriod=previousStudy(rows,current,true)
  const prior=available.find(r=>r.id===priorId)??previous
  const scenario=supportsScenario(current.data,choice)?choice:'default'
  const {analysis,failure}=useComparison(prior,current,scenario)
  useEffect(()=>{
    const old=document.title
    document.title=lang==='en' ? (valuation?'Valuation':'Profit pool')+' · Rolling US3' :
      (valuation?'公司估值工作台':'行业利润池')+' · 三家滚动四季'
    return ()=>{document.title=old}
  },[valuation,lang])
  const lens=horizon==='fixed'&&!analysis?.aligned?'rolling':horizon
  const otherURL=new URL(other,location.href)
  if(job)otherURL.searchParams.set('job',job)
  const state={run:current.id,prior:prior.id,scenario,lens,focus,lang}
  for (const [key,value] of Object.entries(state)) otherURL.searchParams.set(key,value)
  const missing=!!(info && ((currentId&&current.id!==currentId)||(priorId&&prior.id!==priorId)))
  useEffect(()=>{
    if(!info || missing) return
    const url=new URL(location.href)
    const values={run:current.id,prior:prior.id,scenario,lens,focus,lang}
    for(const [k,v] of Object.entries(values)) url.searchParams.set(k,v)
    if(job)url.searchParams.set('job',job)
    else url.searchParams.delete('job')
    history.replaceState(history.state,'',url.href)
  },[info,missing,current.id,prior.id,scenario,lens,focus,lang,job])

  function pickBase(id:string) {
    setPrior(id);setNotice('');setError('')
  }
  function select(row:Entry) {
    setNotice('');setError('')
    setCurrent(row.id);setPrior('');setChoice(supportsScenario(row.data,scenario)?scenario:'default')
  }
  const applyCloud=useCallback((feed:PublishedHistory)=>{
    if(!info)throw Error('Not ready')
    if(info.feed)protectPublishedHistory(info.feed,feed)
    const row=feed.entries[feed.entries.length-1]
    const next=merged([...defaultEntries,...feed.entries,...info.rows.filter(x=>x.origin==='import')])
    const base=previousStudy(next,row)
    const same=info.rows.some(x=>x.id===row.id && x.origin!=='import')
    setInfo({...info,rows:next,feed})
    setCurrent(row.id);setPrior('');setChoice('default');setError('')
    const note=lang==='en'?(same?'Same inputs, repriced':'New data verified and repriced'):
      (same?'数据未变，已按原始假设复算':'已同步新数据并复算')
    rememberRun(feed.metadata.job)
    setNotice(note+' · '+row.data.date+' '+(lang==='en'?'vs':'对比')+' '+base.data.date)
    notifyOtherTabs()
  },[info,lang,notifyOtherTabs])
  async function refresh() {
    setError('');setNotice('');setBusy(true)
    try {
      if(pages) {
        try{applyCloud(await loadPublication())}
        catch{setError(t('未能取得更新且完整的云端归档，已保留上次核验结果。','Could not verify an up-to-date archive. Previous results retained.'))}
        return
      }
      const {row,saved}=await fetchLatest(useSEC)
      const next=merged([...rows,row])
      setInfo(prev=>prev&&{...prev,rows:next})
      setCurrent(row.id);setPrior('');setChoice('default')
      const changed=previousStudy(next,row)
      const text=saved?t('已核验并归档','Verified and saved'):t('数据未变，已复算并复用原版本','Unchanged inputs. Recomputed without a duplicate')
      setNotice(text+' · '+row.data.date+'　'+t('对比','vs')+' '+changed.data.date)
      notifyOtherTabs()
    } catch(e) {setError(message(e)+'　'+t('保留当前结果。','Current results retained.'))}
    finally {setBusy(false)}
  }
  async function reviewImport(event:ChangeEvent<HTMLInputElement>) {
    const file=event.target.files?.[0]
    event.target.value=''
    if (!file) return
    setError('');setPending(null);setNotice('')
    try {
      if(file.size>32_000_000)throw Error(t('文件超过 32 MB。','File exceeds 32 MB.'))
      const entries=await readBackup(JSON.parse(await file.text()))
      const add=merged([...rows,...entries]).filter(r=>!rows.some(x=>x.id===r.id))
      if(add.length) setPending(add)
      else setNotice(t('备份与已有版本相同。','All versions already present.'))
    } catch(e) {setError(t('未导入。','Import declined. ')+message(e))}
  }
  async function confirmImport() {
    if(!pending?.length) return
    try {
      const incoming=await importEntries(pending)
      setInfo(prev=>prev&&{...prev,rows:merged([...prev.rows,...incoming])})
      select(pending[pending.length-1]);setPending(null);notifyOtherTabs()
      setNotice(t('已另存到当前浏览器，未改动本机公开财报归档。','Saved separately in this browser. Public archives are unchanged.'))
    } catch {setError(t('浏览器存储不可用，未导入。','Storage unavailable. Import cancelled.'))}
  }
  const id='US3-'+current.data.date+'-vs-'+prior.data.date+'-'+scenario
  const disabled=busy||!info||!!job
  return <div className={'ru '+(valuation?'ru-val':'ru-pool')} lang={lang} aria-busy={!info||busy||!!job}>
    <div className="ru-nav">
      <a href={valuation?back+focus.toUpperCase():back}>← {valuation?t('单公司估值','Company valuation'):t('年报研究','Annual comparisons')}</a>
      <a className="ru-jump" href={otherURL.href}>{valuation?t('到利润池看份额','Open profit pool'):t('到估值台看假设','Open valuation desk')} →</a>
    </div>
    <div className="ru-heading">
      <div><div className="ru-kicker">NVDA　/　AMD　/　AVGO　<span>·　{t('滚动四季','TRAILING FOUR QUARTERS')}</span></div>
        <h2>{valuation?t('股价要求多快的增长？','What growth do prices require?'):t('隐含增长与毛利份额','Implied growth and profit shares')}</h2></div>
      <button id="ru-run" className="ru-primary" type="button" disabled={disabled || (!pages && !info?.online) || !!pending} onClick={refresh}>
        <svg className={busy?'ru-spin':''} width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M20 11A8 8 0 1 0 18 17M20 4v7h-7"/></svg>
        {job?t('正在等待云端…','Waiting for cloud…'):busy?t('正在核对三家公司…','Checking all three…'):pages?t('同步数据并重跑','Sync & reprice'):t('更新财报和收盘价并重跑','Refresh filings & reprice')}</button>
    </div>
    <div className="ru-controls">
      <label>{t('基准研究','Compare from')}
        <select id="ru-prior" disabled={disabled} value={prior.id} onChange={e=>pickBase(e.target.value)}>{available.map(r=><option key={r.id} value={r.id}>{label(r,t)}</option>)}</select>
      </label>
      <label>{t('本次研究','Compare to')}
        <select id="ru-current" disabled={disabled} value={current.id} onChange={e=>select(rows.find(x=>x.id===e.target.value)!)}>{rows.slice(1).reverse().map(r=><option key={r.id} value={r.id}>{label(r,t)}</option>)}</select>
      </label>
      <label>{t('两期估值假设','Valuation assumptions')}
        <select id="ru-scenario" disabled={disabled} value={scenario} onChange={e=>setChoice(e.target.value as Scenario)}>
          {scenarioIds.filter(x=>supportsScenario(current.data,x)).map(x=><option key={x} value={x}>{t(scenarios[x][0],scenarios[x][1])}</option>)}
        </select>
      </label>
      <button type="button" disabled={disabled} onClick={()=>{select(newest);setChoice('default');setLens('actual');setError('');setNotice('')}}>{t('回到最新','Latest')}</button>
    </div>


    {available.length>1&&<div className="ru-quick">
      <span>{t('快速选择基准','Compare with')}</span>
      <div className="ru-choice" role="group" aria-label={t('快速选择基准','Comparison shortcuts')}>
        {previousPeriod.id!==previous.id&&<button disabled={disabled} aria-pressed={prior.id===previous.id} onClick={()=>pickBase(previous.id)}>{t('上个版本','Previous')}</button>}
        <button disabled={disabled} id="ru-last-filing" aria-pressed={prior.id===previousPeriod.id}
          onClick={()=>pickBase(previousPeriod.id)}>{t('上次不同财报','Last filing change')}</button>
        {previousPeriod.id!=='original'&&<button disabled={disabled} aria-pressed={prior.id==='original'} onClick={()=>pickBase('original')}>{t('最初研究','Original')}</button>}
      </div>
      <span>{t('上次不同财报','Prior filing window')} · {previousPeriod.data.date}</span>
    </div>}
    <div className="ru-status" role="status" aria-live="polite">
      {!info?t('正在读取研究历史…','Reading archive…'):pages?
        (job?'':busy?t('正在核验云端归档并重跑估值…','Verifying the archive and repricing…'):
          notice||t('同步会读取已发布数据，按原始假设复算三家公司并对比上一版本。','Sync reads published data and reprices all three issuers against the previous study.')):
        busy?t('正在匹配最新完成的交易日、核对财季和代回股价。首轮取数可能需要约一分钟。','Checking completed closes, filings and solver residuals. The first run can take a minute.'):
        notice||(!info.online?t('当前为离线回放。双击利润池项目中的 Start-Research.cmd 可联网更新。','Offline replay. Run Start-Research.cmd to refresh from source.'):
          t('重跑会使用原始假设，按最近一个已收盘交易日另存，并对比上一版本。','Refresh uses original assumptions and compares the latest completed session with the previous version.'))}
    </div>
    {pages&&info&&<OnlineUpdate t={t} feed={info.feed} job={job} setJob={setJob}
      disabled={busy||!!pending} apply={applyCloud}/>}
    {!pages&&info&&<details className="ru-provider"><summary>{t('更新来源','Update source')} · {useSEC?'SEC':t('公开申报文件','Public filings')}</summary>
      <p>{t('默认读取 Stock Analysis 收录、Quartr 提供的 10-Q / 10-K 原文与常规收盘价。公告日早于申报日时沿用已核对的正式报表。','Uses the US forms published via Stock Analysis and Quartr, with regular closes. A release alone does not replace a periodic statement.')}</p>
      <label><input type="checkbox" disabled={!info.sec||disabled} checked={useSEC} onChange={e=>setSEC(e.target.checked)}/> {t('改用 SEC 官方接口','Use SEC EDGAR instead')}</label>
      {!info.sec&&<p>{t('直连可选。将机构名和联系邮箱配置为本机 SEC_USER_AGENT，重启本机服务即可。当前公开来源不需要此项。','Optional. Set the local SEC_USER_AGENT to your organization and contact email, then restart the local desk.')}</p>}
    </details>}
    {info?.rejected||info?.importError?<p role="alert" className="ru-warn">{t('有历史记录无法校验，已跳过并保留原文件。','Unverified records skipped. Original files retained.')}</p>:null}
    {info&&!missing&&current.id!==newest.id&&<p className="ru-caption" role="status">
      {t('正在查看已选版本。点“回到最新”可查看最近核验的研究。','Selected study. Use Latest to view the most recent verified study.')} {label(newest,t)}</p>}
    {missing&&<p className="ru-warn" role="alert">{t('指定版本不在当前设备。现展示本机可用的版本，请核对日期或导入备份。','Requested version unavailable. Check displayed dates or restore the backup.')}</p>}
    {(current.origin==='import'||prior.origin==='import')&&<p className="ru-warn">{t('包含导入数据。已按模型复核计算，未联网验证文件出处。','Imported data. Calculations verified, provenance not checked online.')}</p>}
    {current.data.notes.map((s,i)=><p className="ru-warn" key={i}>{s}</p>)}
    {(error||failure)&&<p className="ru-warn" role="alert">{error||failure}</p>}
    {analysis&&<Analysis {...{t,prior,current,result:analysis,lens,setLens,focus,setFocus,valuation}}/>}
    <HistoryPanel rows={rows} current={current} t={t} focus={focus} setFocus={setFocus}
      select={select} disabled={disabled} label={r=>label(r,t)}/>
    <section className="ru-card ru-files">
      <div className="ru-title"><h3>{t('导出与恢复','Export and restore')}</h3><small>{rows.length} {t('个可选版本，含原研究','versions including original')}</small></div>
      <div className="ru-buttons">
        <button disabled={!analysis||disabled} onClick={()=>analysis&&saveText(csvReport(prior,current,analysis),id+'.csv','text/csv')}>{t('对比 CSV','Comparison CSV')}</button>
        <button disabled={!analysis||disabled} onClick={()=>analysis&&saveText(JSON.stringify(resultFile(prior,current,analysis),null,2),id+'.json')}>{t('估值及路径 JSON','Valuation JSON')}</button>
        <button disabled={disabled} onClick={()=>saveText(historyCsv(rows),'US3-history-'+newest.data.date+'.csv','text/csv')}>{t('全部历史 CSV','History CSV')}</button>
        <button disabled={disabled} onClick={()=>saveText(JSON.stringify(backup(rows)),'US3-rolling-archive-'+newest.data.date+'.json')}>{t('备份滚动研究','Back up history')}</button>
        <label className="ru-file">{t('导入滚动备份','Restore history')}<input type="file" accept=".json,application/json" disabled={disabled} onChange={reviewImport}/></label>
        <button onClick={()=>window.print()}>{t('打印','Print')}</button>
      </div>
      {pending&&<div role="group" className="ru-preview"><p>{t('将新增到本浏览器的版本','New browser records')} · {pending.map(r=>r.data.date).join(' / ')}</p>
        <button onClick={confirmImport}>{t('确认导入','Confirm import')}</button> <button onClick={()=>setPending(null)}>{t('取消','Cancel')}</button></div>}
      <p className="ru-caption">{pages?t('已发布的历史在两个工作台共享。导入记录仅存在本浏览器，不会上传个人草稿。','Published versions are shared. Restored files remain in this browser. Personal drafts are never uploaded.'):t('本机成功更新后自动留档。跨设备请使用滚动备份，年报研究、个人草稿和预测记录仍在原工作区。','Local refreshes are saved automatically. Transfer with the rolling backup. Annual studies and personal drafts remain separate.')}</p>
    </section>
  </div>
}
