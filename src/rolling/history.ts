import { ensure } from '../industry/contract'
import { initial, original, verifyPacket, type Packet, type Snapshot } from './records'
import { modelId, verifyDefault } from './study'

export type Stored = { id:string; createdAt:string; packet:Packet }
export type Entry = {id:string; data:Snapshot; createdAt:string; origin:'reviewed'|'live'|'import' }
export const defaultEntries:Entry[] = [
  {id:'original',data:original,createdAt:original.observedAt,origin:'reviewed'},
  {id:'reviewed',data:initial,createdAt:initial.observedAt,origin:'reviewed'}
]
export const archiveFormat='us3-rolling-archive/v1'
export const userArchiveKey='ef.us3.rolling.imports.v1'
const canonical = (v:unknown):string => {
  if (Array.isArray(v)) return '['+v.map(canonical).join(',')+']'
  if (v!==null && typeof v==='object') {
    const data=v as Record<string,unknown>
    return '{'+Object.keys(data).sort().filter(k=>data[k]!==undefined)
      .map(k=>JSON.stringify(k)+':'+canonical(data[k])).join(',')+'}'
  }
  return JSON.stringify(v)
}
// Optional quote cross-check availability and the time the button was pressed are not revisions.
function signature(p:Packet) {
  return canonical([modelId,p.schema,p.provider,p.date,p.time,p.observedAt,p.members.map(({id,quote,reports})=>[
    id,quote.price,quote.shareBasis,reports.map(r=>[r.fy,r.quarter,r.end,r.form,r.available,r.acceptedAt||null,r.url.split('?')[0],r.officialUrl||null,
      r.ytd,r.quarterFlow||null,r.comparable||null,r.balance||null,p.provider==='public'?r.sha256:r.accession])])])
}
export async function versionOf(packet:Packet) {
  const text=signature(packet)
  if (text===signature(initial.packet!)) return 'reviewed'
  const data=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text))
  return packet.date+'-'+Array.from(new Uint8Array(data)).map(b=>b.toString(16).padStart(2,'0')).join('')
}
export async function restored(raw:unknown,origin:'live'|'import',now=Date.now()):Promise<Entry> {
  const obj=raw as Stored
  const data=verifyPacket(obj.packet,now)
  ensure(typeof obj.createdAt==='string' && Number.isFinite(Date.parse(obj.createdAt)) &&
    Date.parse(obj.createdAt)>=Date.parse(data.observedAt) && Date.parse(obj.createdAt)<=now+60000,
    '存档时间无效 / Invalid saved time')
  ensure(await versionOf(obj.packet)===obj.id,'数据版本校验不符 / Snapshot revision mismatch')
  verifyDefault(data)
  return {id:obj.id,createdAt:obj.createdAt,data,origin}
}

export function merged(entries:Entry[]) {
  const distinct = new Map<string,Entry>()
  for(const row of entries) {
    if(row.origin==='import' && row.id==='reviewed') continue
    const prev=distinct.get(row.id)
    if(!prev || (prev.origin!=='live' && row.origin==='live')) distinct.set(row.id,row)
  }
  return [...distinct.values()].sort((a,b)=>a.data.date.localeCompare(b.data.date) ||
    Date.parse(a.createdAt)-Date.parse(b.createdAt) || a.id.localeCompare(b.id))
}

export function asStored(row:Entry):Stored {
  ensure(row.data.packet)
  return {id:row.id,createdAt:row.createdAt,packet:row.data.packet}
}

export function backup(entries:Entry[]) {
  return {schema:archiveFormat,model:modelId,records:entries.filter(x=>x.data.packet).map(asStored)}
}
export async function readBackup(value:unknown,now=Date.now()) {
  const file=value as ReturnType<typeof backup>
  ensure(file?.schema===archiveFormat && file.model===modelId && Array.isArray(file.records) &&
    file.records.length>0 && file.records.length<=2000,'请选择滚动研究备份 / Select a rolling archive')
  const entries=await Promise.all(file.records.map(r=>restored(r,'import',now)))
  ensure(new Set(entries.map(row=>row.id)).size===entries.length,'备份包含重复项 / Duplicate records')
  return entries
}


/** Price observations within a filing window remain selectable but need not be the comparison base. */
export function previousStudy(rows:Entry[],current:Entry,differentPeriod=false) {
  const at=rows.findIndex(r=>r.id===current.id)
  ensure(at>0)
  const earlier=rows.slice(0,at).reverse()
  return earlier.find(r=>(current.origin==='import'||r.origin!=='import') &&
    (!differentPeriod || r.data.bases.some((b,i)=>b.end!==current.data.bases[i].end))) ?? rows[0]
}

export function checkChronology(incoming:Snapshot,previous:Snapshot) {
  ensure(incoming.date>=previous.date && incoming.bases.every((b,i)=>b.end>=previous.bases[i].end),
    '来源返回了比已有记录更早的交易日或财报，请等待来源更新。')
}

// Table and CSV always use original assumptions. The selected stress scenario only applies
// to the pair of dates under inspection, not to previously filed snapshots.
export function historySeries(rows:Entry[]) {
  return rows.map((row,i)=>{
    const r=verifyDefault(row.data)
    return {row,members:r.runs.map((run,j)=>{
      const b=row.data.bases[j]
      return {id:b.id,period:b.end,changed:i>0 && rows[i-1].data.bases[j].end!==b.end,
        price:run.price,growth:run.growth,sales:b.revenue,gross:b.grossProfit,
        actual:r.years[0].members[j].share,projected:r.years[5].members[j].share}
    })}
  })
}
