import test from 'node:test'
import assert from 'node:assert/strict'
import { publish } from '../scripts/rolling-publication.ts'
import { initial } from '../src/rolling/records.ts'
import { completedSession, readPublication, protectPublishedHistory, validJob } from '../src/rolling/publication.ts'

const now=Date.parse('2026-12-27T04:10:00Z')
const sha='b'.repeat(40)
const packet=()=>structuredClone(initial.packet)
const first=()=>publish(packet(),null,'101',sha,now)
function nextDay(){
  const p=packet()
  p.date='2026-12-28'
  p.time='16:00'
  p.observedAt=p.date+'T21:00:00Z'
  for(const m of p.members)Object.assign(m.quote,{observedAt:p.observedAt,sessionDate:p.date})
  p.members[0].quote.price+=1
  return p
}

test('cloud publication is deduplicated, tracks the last check, and preserves the original record',async()=>{
  const {candidate,summary}=await first()
  assert.equal(candidate.current,'reviewed')
  assert.match(summary,/NVDA.+141\.83.+1\.34%/)
  assert.equal(candidate.records.length,1)
  const original=JSON.stringify(candidate)
  const again=await publish(packet(),candidate,'102',sha,now+10000)
  assert.equal(again.changed,false)
  assert.deepEqual(again.candidate.records,candidate.records)
  assert.equal(again.candidate.job,'102')
  assert.equal(JSON.stringify(candidate),original)
  const update=await publish(nextDay(),candidate,'103',sha,Date.parse('2026-12-28T21:05:00Z'))
  assert.ok(update.changed)
  assert.equal(update.candidate.records.length,2)
  const previous=await readPublication(candidate,now)
  const next=await readPublication(update.candidate,Date.parse('2026-12-28T21:05:00Z'))
  assert.doesNotThrow(()=>protectPublishedHistory(previous,next))
  assert.throws(()=>protectPublishedHistory(next,previous))
  assert.throws(()=>protectPublishedHistory(previous,{...next,entries:next.entries.slice(1)}))
})

test('no stale session, malformed code or job, future filing, data loss or conflicting rollback',async()=>{
  const {candidate}=await first()
  assert.equal(completedSession(now),'2026-12-24')
  assert.equal(completedSession(Date.parse('2026-12-24T17:59:59Z')),'2026-12-23')
  assert.equal(completedSession(Date.parse('2027-03-15T19:59:59Z')),'2027-03-12')
  assert.equal(completedSession(Date.parse('2027-03-15T20:00:00Z')),'2027-03-15')
  await assert.rejects(publish(packet(),candidate,'104',sha,Date.parse('2026-12-28T21:00:00Z')))
  for(const change of [x=>x.job='wrong',x=>x.code='invalid',x=>x.model='changed',x=>x.current='no',
    x=>x.records.push(x.records[0]),x=>x.records[0].packet.members.pop(),
    x=>x.records[0].packet.members[0].reports.at(-1).available='2026-12-27',
    x=>x.records[0].packet.members[2].quote.price+=1,x=>x.checkedAt='2027-01-01T00:00:00.000Z']){
    const copy=structuredClone(candidate)
    change(copy)
    await assert.rejects(readPublication(copy,now))
  }
  const revised=packet()
  revised.members[1].quote.price+=.01
  const revision=await publish(revised,candidate,'105',sha,now+20000)
  assert.equal(revision.candidate.records.length,2)
  await assert.rejects(publish(packet(),revision.candidate,'106',sha,now+30000))
  assert.ok(!validJob('new-run')&&!validJob('1/../')&&validJob('51993153449'))
})
