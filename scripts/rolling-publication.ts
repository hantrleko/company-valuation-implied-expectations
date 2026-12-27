// No credential access or network. Build one candidate public archive from verified provider inputs.
import { checkChronology, defaultEntries, versionOf, type Stored } from '../src/rolling/history'
import { verifyPacket, type Packet } from '../src/rolling/records'
import { compare, modelId, verifyDefault } from '../src/rolling/study'
import { completedSession, publicationSchema, readPublication, protectPublishedHistory, type Publication } from '../src/rolling/publication'
import { ensure } from '../src/industry/contract'

export async function publish(packet:Packet,previous:Publication|null,job:string,code:string,now=Date.now()) {
  const input=verifyPacket(packet,now)
  ensure(input.date===completedSession(now),'The packet does not use the latest completed US trading session.')
  verifyDefault(input)
  const existing=previous?await readPublication(previous,now):null
  const prior=existing?.entries.at(-1) || defaultEntries[1]
  checkChronology(input,prior.data)
  const checkedAt=new Date(now).toISOString()
  const id=await versionOf(packet)
  const records:Stored[]=[...(previous?.records||[])]
  const changed=!records.some(r=>r.id===id)
  if(changed) records.push({id,createdAt:checkedAt,packet})
  else ensure(id===prior.id,'Source reverted to an earlier same-day revision. Inspect the inputs before publishing.')
  const candidate:Publication={schema:publicationSchema,model:modelId,job,code,checkedAt,current:id,records}
  const checked=await readPublication(candidate,now)
  if(existing) protectPublishedHistory(existing,checked)
  const base=checked.entries.at(-2) ?? (id==='reviewed'?defaultEntries[0]:defaultEntries[1])
  const research=compare(base.data,input)
  const metrics=research.latest.runs.map((r,i)=>[r.id.toUpperCase(),input.bases[i].end,r.price.toFixed(2),
    (100*r.growth).toFixed(2)+'%',(100*research.latest.years[0].members[i].share).toFixed(2)+'%',
    (100*research.latest.years[5].members[i].share).toFixed(2)+'%'])
  const summary=[
    '## US3 · '+input.date+' '+input.time+' ET',
    (changed?'新增核验版本':'输入相同，复用已验证版本')+' · '+records.length+' 份线上记录 · 对比 '+base.data.date,
    '', '| 公司 | 财报期末 | 收盘价 USD | 隐含增速 | 实际毛利份额 | 第五年份额 |',
    '|---|---|---:|---:|---:|---:|',...metrics.map(row=>'| '+row.join(' | ')+' |'),'',
    '分母仅含三家公司合并毛利，包括博通软件。增速和未来份额取决于估值假设。',
    '', '[利润池](https://hantrleko.github.io/industry-profit-pool/expectations/rolling/) · [估值台](https://hantrleko.github.io/company-valuation-implied-expectations/?page=rolling)',''
  ].join('\n')
  return {candidate,changed,summary}
}
