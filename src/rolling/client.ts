import { ensure } from '../industry/contract'
import { asStored, backup, merged, readBackup, restored, userArchiveKey, type Entry, type Stored } from './history'

const apiRoot='/research-api/rolling'
const headers={'X-Research-Desk':'rolling-v1'}
export const localHost=()=>['localhost','127.0.0.1'].includes(location.hostname) && !['43123','5176'].includes(location.port)
export const eventKey='ef-us3-history-updated'

export async function loadDisk(signal:AbortSignal) {
  if(!localHost()) return null
  const res=await fetch(apiRoot,{headers,signal,cache:'no-store',redirect:'error'})
  if(!res.ok || !res.headers.get('content-type')?.includes('application/json')) return null
  const file=await res.json() as {records:Stored[];rejected:number;secReady:boolean}
  ensure(Array.isArray(file.records))
  const values=await Promise.allSettled(file.records.map(r=>restored(r,'live')))
  return {entries:values.flatMap(x=>x.status==='fulfilled'?[x.value]:[]),
    rejected:file.rejected+values.filter(x=>x.status==='rejected').length,secReady:file.secReady}
}
export async function loadImported() {
  const saved=localStorage.getItem(userArchiveKey)
  return saved ? readBackup(JSON.parse(saved)) : []
}
export async function importEntries(incoming:Entry[]) {
  const rows=merged([...(await loadImported()),...incoming])
  if(rows.length) localStorage.setItem(userArchiveKey,JSON.stringify(backup(rows)))
  return rows
}
export async function fetchLatest(useSEC:boolean) {
  const controller=new AbortController()
  const timeout=setTimeout(()=>controller.abort(),175000)
  try {
    const res=await fetch(apiRoot+(useSEC?'/sec':'/refresh'),{
      method:'POST',headers,signal:controller.signal,cache:'no-store',redirect:'error'})
    if (!res.headers.get('content-type')?.includes('application/json')) throw Error('请用 Start-Research.cmd 启动本机双工作台。')
    const value=await res.json()
    if (!res.ok) throw Error(typeof value.error==='string'?value.error:'刷新未完成。')
    const row=await restored(value.record,'live')
    return {row,saved:value.saved===true}
  } finally {clearTimeout(timeout)}
}
export function resultFile(prior:Entry,current:Entry,analysis:unknown) {
  return {schema:'us3-rolling-result/v1',base:prior.data.packet?asStored(prior):'2025-02-27 / us3-example.json',
    current:asStored(current),analysis}
}
