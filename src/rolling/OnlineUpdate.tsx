import { useEffect, useRef, useState } from 'react'
import { newYork } from '../industry/contract'
import { inspectJob, loadPublication, readRun, startPublication } from './cloud'
import { completedSession, runURL, validJob, workflowURL, type PublishedHistory } from './publication'
import type { Translate } from './Analysis'

type Props={
  t:Translate; feed:PublishedHistory|null; disabled:boolean
  job:string; setJob:(id:string)=>void
  apply:(feed:PublishedHistory)=>void
}
const jobMount='us3-cloud-status'
const msg=(error:unknown)=>error instanceof Error?error.message:'GitHub Actions'

export default function OnlineUpdate({t,feed,disabled,job,setJob,apply}:Props) {
  const input=useRef<HTMLInputElement>(null)
  const [starting,setStarting]=useState(false)
  const [issue,setIssue]=useState<{message:string;feed:Props['feed']}|null>(null)
  const failure=issue?.feed===feed ? issue.message : ''
  const [state,setState]=useState<'queued'|'running'|'success'|'unknown'>('queued')
  const active=validJob(job)
  const last=feed?.entries[feed.entries.length-1]
  const target=completedSession()
  const stale=last && last.data.date<target
  const allowDispatch=window.self===window.top
  const submitting=useRef(false)
  const disabledNow=starting||disabled||active

  useEffect(()=>{
    const clean=()=>{if(input.current)input.current.value=''}
    window.addEventListener('pagehide',clean)
    return ()=>window.removeEventListener('pagehide',clean)
  },[])
  useEffect(()=>{
    if(!active)return
    const controller=new AbortController()
    const signal=controller.signal
    let timer:number|undefined
    const start=Date.now()
    let ticks=0
    let nextReceipt=0
    let status:Awaited<ReturnType<typeof inspectJob>>='unknown'
    function finish(message:string){
      if(signal.aborted)return
      setIssue(message?{message,feed}:null)
      setJob('')
    }
    async function check(){
      try{
        // The execution ID is checked in the verified data, even if the Actions read API is rate limited.
        if(feed?.metadata.job===job){
          apply(feed)
          finish('')
          return
        }
        if(ticks%3===0)status=await inspectJob(job,signal)
        if(signal.aborted)return
        if(status==='failed'||status==='unrelated'){
          finish('任务未能发布，已保留原研究。 / The job did not publish. Previous study retained.')
          return
        }
        setState(status)
        // A rate-limited visitor can still verify this run without ever using a private token.
        // Give the collector time to publish before probing a path that may not exist yet.
        const due=status==='success'||(status==='unknown'&&Date.now()-start>=90_000)
        let result=await loadPublication(signal,status!=='success').catch(()=>null)
        if(signal.aborted)return
        if(due&&Date.now()>=nextReceipt&&(!result||BigInt(result.metadata.job)<BigInt(job))){
          nextReceipt=Date.now()+60_000
          result=await readRun(job,signal)
          if(signal.aborted)return
        }
        if(result&&(result.metadata.job===job || (status==='success'&&BigInt(result.metadata.job)>BigInt(job)))) {
          try{apply(result)}catch{finish('线上归档未通过校验，保留原版本。 / Archive verification failed.');return}
          finish('')
          return
        }
      }catch{ /* Leave earlier figures in place while a new ref is propagating. */ }
      if(signal.aborted)return
      if(Date.now()-start>12*60_000) {
        finish('暂未收到本次发布结果。可查看 Actions 记录，完成后手动同步。 / Check Actions and sync after publication.')
        return
      }
      ticks++
      timer=window.setTimeout(check,ticks<6?6000:12000)
    }
    void check()
    return ()=>{controller.abort();window.clearTimeout(timer)}
  },[active,job,apply,setJob,feed])

  async function dispatch() {
    if(!input.current||disabledNow||submitting.current)return
    submitting.current=true
    const credential=input.current.value.trim()
    input.current.value=''
    setIssue(null);setStarting(true)
    try{
      const id=await startPublication(credential)
      setState('queued')
      setJob(id)
    }catch(e){setIssue({message:msg(e),feed})}
    finally{setStarting(false);submitting.current=false}
  }
  return <div className="ru-cloud" id={jobMount}>
    <div className="ru-cloud-info">
      <span><span className="ru-cloud-dot" data-ok={!!feed&&!stale}/>
        {last&&feed?<>{t('云端收盘日','Published close')} <b>{last.data.date}</b>　{t('源站核验','Source check')} {newYork(Date.parse(feed.metadata.checkedAt)).slice(0,16).replace('T',' ')} ET</>:
          t('云端归档暂不可用，保留已有研究。可重试同步。','Online history unavailable. Earlier results retained. Retry sync.')}</span>
      {feed&&<a href={runURL(feed.metadata.job)} target="_blank" rel="noopener noreferrer">{t('核验记录','Check log')} ↗</a>}
    </div>
    {feed?.mirror&&<p className="ru-caption" role="status">{t('已读取公开镜像，最近发布可能有几分钟延迟。请核对上方时间。','Using the public mirror. Publication can lag by several minutes. Check the time above.')}</p>}
    {stale&&<p className="ru-warn" role="status">{t('最近计划收盘日','Latest scheduled close')} {target} · {t('还没有这一天的核验记录。','No verified record for this session yet.')}</p>}
    {active&&<div className="ru-cloud-job" role="status">
      <span>{state==='success'?t('取数已完成，等待归档同步…','Fetching published archive…'):
        state==='queued'?t('云端任务已排队…','Cloud job queued…'):
        state==='unknown'?t('任务状态暂不可读，正按任务编号等待核验结果…','Status unavailable. Checking for this run’s verified result…'):
        t('正在核对三家财报和收盘价，完成后自动重跑…','Checking inputs. Results will update here once published…')}</span>
      <a href={runURL(job)} target="_blank" rel="noopener noreferrer">{t('查看任务','Track run')} ↗</a>
      <button type="button" onClick={()=>setJob('')}>{t('停止等待','Stop watching')}</button>
    </div>}
    {failure&&<p className="ru-warn" role="alert">{failure}</p>}
    <details className="ru-owner" onToggle={e=>{if(!e.currentTarget.open&&input.current)input.current.value=''}}>
      <summary>{t('从源站更新财报和收盘价 · 维护者','Update filings and prices at source · Maintainers')}</summary>
      <p>{t('两台共用一份公开归档。访客可直接同步并复算。维护者可在 GitHub 运行任务，或在已登录 GitHub CLI 的电脑双击 Update-Online.cmd。','Both desks use the same public archive. Visitors can sync and reprice. Maintainers can use GitHub Actions or Update-Online.cmd on a computer signed in to the GitHub CLI.')}</p>
      <p><a href={workflowURL} target="_blank" rel="noopener noreferrer">{t('在 GitHub 运行更新任务','Open GitHub Actions')} ↗</a>
        <span>　{t('选择 Run workflow，完成后回到此页同步。','Choose Run workflow, then return here and sync.')}</span></p>
      {allowDispatch&&<details>
        <summary>{t('在本页发起一次云端取数','Start one cloud refresh from this page')}</summary>
        <p>{t('仅限仓库维护者。只使用为估值仓库单独签发、仅授予 Actions 读写的短期细粒度令牌。凭据只随本次请求直发 api.github.com，页面不会保存。也可直接用上方 GitHub 入口。','Maintainers only. Use a short-lived fine-grained token for the valuation repository with Actions read/write only. Sent once to api.github.com and never saved by this page. Alternatively, use the GitHub link above.')}</p>
        <div className="ru-auth">
          <input ref={input} type="password" autoComplete="off" spellCheck={false} disabled={disabledNow}
            aria-label={t('单次 GitHub 细粒度授权','One-use GitHub authorization')} placeholder={t('单次 GitHub 授权','One-use GitHub authorization')}/>
          <button type="button" disabled={disabledNow} onClick={dispatch}>{starting?t('正在提交…','Submitting…'):t('更新源数据并重跑','Update sources & reprice')}</button>
        </div>
      </details>}
    </details>
  </div>
}
