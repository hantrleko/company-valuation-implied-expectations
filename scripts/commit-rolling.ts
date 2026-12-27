// Only the loopback launcher supplies the archive directory. The request body is a data packet.
import { mkdir, readdir, readFile, writeFile, link, unlink } from 'node:fs/promises'
import { resolve } from 'node:path'
import { initial, verifyPacket, type Packet, type Snapshot } from '../src/rolling/records'
import { verifyDefault, modelId } from '../src/rolling/study'
import { checkChronology, versionOf, restored, type Stored } from '../src/rolling/history'

const dir=process.env.US3_HISTORY_DIR!

async function previousRevisions(incoming:Snapshot) {
  const dates:Snapshot[]=[]
  if(incoming.date>=initial.date) dates.push(initial)
  const files=(await readdir(dir,{withFileTypes:true}))
    .filter(f=>f.isFile() && /^20\d\d-\d\d-\d\d-[a-f0-9]{64}\.json$/.test(f.name))
    .map(f=>f.name).sort().reverse()
  let lastDay=''
  for(const name of files) {
    if(lastDay && !name.startsWith(lastDay)) break
    try {
      const file=JSON.parse(await readFile(resolve(dir,name),'utf8'))
      if(file.model!==modelId || file.record?.id+'.json'!==name) continue
      const row=await restored(file.record,'live')
      lastDay=row.data.date
      dates.push(row.data)
    } catch { /* The history reader reports damaged files individually. */ }
  }
  return dates
}

async function commit(packet:Packet) {
  const data=verifyPacket(packet)
  const result=verifyDefault(data)
  const id=await versionOf(packet)
  const record:Stored={id,createdAt:new Date().toISOString(),packet}
  const workfile=resolve(dir,'.'+crypto.randomUUID()+'.tmp')
  const filename=resolve(dir,id+'.json')
  await mkdir(dir,{recursive:true})
  // Never roll back an issuer to an older financial period if a source temporarily drops a filing.
  for(const prior of await previousRevisions(data)) checkChronology(data,prior)
  await writeFile(workfile,JSON.stringify({model:modelId,record,result})+'\n',{flag:'wx'})
  try {
    await link(workfile,filename)
    return {saved:true,record}
  } catch(e) {
    if((e as NodeJS.ErrnoException).code!=='EEXIST') throw e
    const existing=JSON.parse(await readFile(filename,'utf8'))
    if(existing.model!==modelId || existing.record.id!==id) throw Error('Archive collision')
    await restored(existing.record,'live')
    // Verification notes may change between clicks. Preserve the original physical record.
    return {saved:false,record:{...record,createdAt:existing.record.createdAt}}
  } finally {
    await unlink(workfile)
  }
}

const body:Buffer[]=[]
for await (const chunk of process.stdin) body.push(chunk)
try {
  const response=await commit(JSON.parse(Buffer.concat(body).toString('utf8')))
  process.stdout.write(JSON.stringify(response))
} catch(e) {
  const message=e instanceof Error ? e.message : ''
  // Only pass through controlled validation errors. No OS paths, subprocess logs or secrets.
  const error=/^(?:NVDA|AVGO|AMD) · |^(?:来源返回|研究日或收盘时点|数据版本或公司集合)/.test(message)
    ? message.slice(0,300) : '三家公司校验、反解或本机归档失败，原有版本未被覆盖。'
  process.stdout.write(JSON.stringify({error}))
  process.exitCode=1
}
