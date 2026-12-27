import { ensure } from '../industry/contract'
import { historyFile, historyRef, historyURL, onPages, protectPublishedHistory, readPublication, upstream, validJob,
  workflowName, type PublishedHistory } from './publication'

const api='https://api.github.com/repos/'+upstream
const jobRoot=api+'/actions/runs/'
const quotaKey='ef-us3-read-reset'
const receiptKey='ef-us3-published-job'
let pauseUntil=0
function retryAt(){
  try{const v=Number(sessionStorage.getItem(quotaKey))
    if(Number.isFinite(v)&&v<=Date.now()+3_601_000)pauseUntil=Math.max(pauseUntil,v)
  }catch{ /* Storage disabled. */ }
  return pauseUntil
}
function checkQuota(r:Response){
  if(![403,429].includes(r.status)&&r.headers.get('x-ratelimit-remaining')!=='0')return
  const now=Date.now()
  const reset=Number(r.headers.get('x-ratelimit-reset'))*1000
  const after=Number(r.headers.get('retry-after'))*1000
  pauseUntil=Math.min(now+3_601_000,Math.max(now+60000,now+(after||0),
    r.headers.get('x-ratelimit-remaining')==='0'?reset||0:0))
  try{sessionStorage.setItem(quotaKey,String(pauseUntil))}catch{ /* In memory only. */ }
}
const defaults:RequestInit={credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',cache:'no-store'}

async function request(url:string,options:RequestInit,signal?:AbortSignal) {
  const anonymous=url.startsWith(api+'/')&&options.method!=='POST'
  if(anonymous&&retryAt()>Date.now())throw Error('Read quota')
  const controller=new AbortController()
  const abort=()=>controller.abort()
  if(signal?.aborted)abort()
  signal?.addEventListener('abort',abort,{once:true})
  const timer=setTimeout(abort,15000)
  try{
    const r=await fetch(url,{...defaults,...options,signal:controller.signal})
    if(anonymous)checkQuota(r)
    if(!r.ok)throw Error(String(r.status))
    if(r.status===204)return null
    if(Number(r.headers.get('content-length'))>32_000_000)throw Error('File too large')
    const body=await r.text()
    if(body.length>32_000_000)throw Error('File too large')
    return JSON.parse(body)
  }finally{
    clearTimeout(timer)
    signal?.removeEventListener('abort',abort)
  }
}

// A changing query string does not reliably invalidate GitHub's raw branch CDN.
// Ask the contents API on page load, on explicit sync and after a successful job.
// While the job is still running, only poll the public mirror to conserve the read quota.
export async function loadPublication(signal?:AbortSignal, mirrorOnly=false):Promise<PublishedHistory>{
  if(!mirrorOnly){
    let data:unknown
    try {
      data=await request(api+'/contents/'+historyFile+'?ref='+historyRef+'&v='+Date.now(),
        {headers:{Accept:'application/vnd.github.raw+json'}},signal)
    }catch(e){
      if(signal?.aborted)throw Error('Cancelled')
      if(e instanceof SyntaxError || (e instanceof Error&&e.message==='File too large'))throw e
    }
    // A malformed or inconsistent primary archive must not be silently replaced by older data.
    if(data!==undefined)return readPublication(data)
  }
  const data=await request(historyURL+'?v='+Date.now(),{},signal)
  const checked=await readPublication(data)
  // A verified run can be newer than the shared mirror, including on a cross-desk jump.
  if(!mirrorOnly){
    try{
      const hint=localStorage.getItem(receiptKey)
      if(validJob(hint)&&BigInt(hint)>BigInt(checked.metadata.job)){
        const recent=await readRun(hint,signal)
        protectPublishedHistory(checked,recent)
        return {...recent,mirror:true}
      }
    }catch{ /* No local hint or the job URL is not yet available. */ }
  }
  return {...checked,mirror:true}
}

export async function readRun(job:string,signal?:AbortSignal){
  ensure(validJob(job))
  const url=new URL('runs/'+job+'.json',historyURL)
  const data=await readPublication(await request(url.href,{},signal))
  ensure(data.metadata.job===job)
  return data
}

// This is only a public lookup hint. All data is fetched and verified anew.
export function rememberRun(id:string){
  try{
    const prev=localStorage.getItem(receiptKey)
    if(validJob(id)&&(!validJob(prev)||BigInt(id)>BigInt(prev)))localStorage.setItem(receiptKey,id)
  }catch{ /* Storage disabled. */ }
}

export async function startPublication(credential:string) {
  ensure(onPages() && window.self===window.top && /^github_pat_[a-zA-Z0-9_]{20,}$/.test(credential),
    '仅接受 GitHub 细粒度授权。 / A fine-grained GitHub credential is required.')
  // One direct request to GitHub, never to an application server. No retries on ambiguous dispatch.
  try {
    const receipt=await request(api+'/actions/workflows/'+workflowName+'/dispatches',{
      method:'POST',headers:{'Accept':'application/vnd.github+json','Content-Type':'application/json',
        'X-GitHub-Api-Version':'2026-03-10',Authorization:'Bearer '+credential},
      body:JSON.stringify({ref:'main'})
    })
    const job=String(receipt?.workflow_run_id)
    if(validJob(job))return job
  }catch(e) {
    if(e instanceof Error&&['401','403','404'].includes(e.message)){
      throw Error('GitHub 未授权，请核对仓库和 Actions 写权限。 / Check repository and Actions write access.')
    }
  }
  throw Error('没有收到任务编号，请先在 GitHub 核对任务，避免重复启动。 / Check GitHub before retrying.')
}

export async function inspectJob(job:string,signal?:AbortSignal){
  ensure(validJob(job))
  let data
  try{data=await request(jobRoot+job,{headers:{Accept:'application/vnd.github+json'}},signal)}
  catch{return 'unknown'}
  if(!data || String(data.id)!==job || data.path!=='.github/workflows/'+workflowName ||
    data.event!=='workflow_dispatch'||data.head_branch!=='main') return 'unrelated'
  if(data.status!=='completed')return data.status==='queued'?'queued':'running'
  return data.conclusion==='success'?'success':'failed'
}
