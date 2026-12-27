import { cutoff, ensure } from '../industry/contract'
import { sessionTime } from './calendar'
import { defaultEntries, checkChronology, merged, restored, type Entry, type Stored } from './history'
import { modelId } from './study'

export const publicationSchema='us3-pages/v1'
export const upstream='hantrleko/company-valuation-implied-expectations'
export const workflowName='refresh-rolling.yml'
export const workflowURL='https://github.com/'+upstream+'/actions/workflows/'+workflowName
export const historyRef='rolling-data'
export const historyFile='us3.json'
export const historyURL='https://raw.githubusercontent.com/'+upstream+'/'+historyRef+'/'+historyFile
export const onPages=()=>location.origin==='https://hantrleko.github.io' &&
  ['/industry-profit-pool/','/company-valuation-implied-expectations/'].some(p=>location.pathname.startsWith(p))
export const validJob=(id:unknown):id is string=>typeof id==='string' && /^[1-9]\d{0,17}$/.test(id)
export const runURL=(id:string)=>'https://github.com/'+upstream+'/actions/runs/'+id

export type Publication={
  schema:typeof publicationSchema
  model:typeof modelId
  checkedAt:string
  job:string
  code:string
  current:string
  records:Stored[]
}
export type PublishedHistory={metadata:Omit<Publication,'records'>;entries:Entry[];mirror?:boolean}

// Reject a malformed or partial feed as a unit. Never trust server-supplied calculated fields.
export async function readPublication(input:unknown, now=Date.now()):Promise<PublishedHistory> {
  const p=input as Publication
  ensure(p?.schema===publicationSchema && p.model===modelId && validJob(p.job) &&
    typeof p.code==='string' && /^[a-f0-9]{40}$/.test(p.code) && typeof p.checkedAt==='string' &&
    /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(p.checkedAt) && Date.parse(p.checkedAt)<=now+60000 &&
    Array.isArray(p.records) && p.records.length>0 && p.records.length<=2000,
    '线上归档版本或时间不符 / Invalid online archive')
  const entries=await Promise.all(p.records.map(r=>restored(r,'live',now)))
  const distinct=merged(entries)
  ensure(distinct.length===entries.length && entries.every((r,i)=>r===distinct[i] &&
    Date.parse(r.createdAt)<=Date.parse(p.checkedAt)) && entries[entries.length-1].id===p.current,
    '线上归档顺序或版本不符 / Inconsistent archive order')
  for(let i=0;i<entries.length;i++) checkChronology(entries[i].data,(entries[i-1]||defaultEntries[1]).data)
  ensure(completedSession(Date.parse(p.checkedAt))===entries[entries.length-1].data.date,
    '归档核验日与收盘日不符 / Archive cutoff mismatch')
  const {schema,model,job,code,current,checkedAt}=p
  return {metadata:{schema,model,job,code,current,checkedAt},entries}
}

export function protectPublishedHistory(previous:PublishedHistory, next:PublishedHistory) {
  ensure(Date.parse(next.metadata.checkedAt)>=Date.parse(previous.metadata.checkedAt) &&
    previous.entries.every((r,i)=>next.entries[i]?.id===r.id && next.entries[i]?.createdAt===r.createdAt),
    '线上归档较旧或缺少历史，保留已核验版本。 / Archive behind or incomplete.')
}

/** Latest scheduled regular close, solely for freshness checks. A missing quote never becomes a new date. */
export function completedSession(now=Date.now()) {
  for(let offset=0;offset<=10;offset++) {
    const date=new Date(now-offset*86400000).toISOString().slice(0,10)
    const time=sessionTime(date)
    if(time && cutoff({date,time,axis:0})<=now) return date
  }
  throw new Error('无法确定交易日 / No completed session')
}
