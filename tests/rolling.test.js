import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { allocate } from '../src/rolling/allocation.ts'
import { sessionTime } from '../src/rolling/calendar.ts'
import { initial, original, verifyPacket } from '../src/rolling/records.ts'
import { backup, checkChronology, defaultEntries, merged, previousStudy, readBackup, restored, versionOf } from '../src/rolling/history.ts'
import { compare, verifyDefault, supportsScenario, scenarioIds } from '../src/rolling/study.ts'
import { csvReport, historyCsv } from '../src/rolling/output.ts'

const pinned=JSON.parse(readFileSync(new URL('./fixtures/us3-rolling-reference.json',import.meta.url),'utf8'))
const anchor=Date.parse('2026-12-27T03:00:50Z')
const packet=()=>structuredClone(initial.packet)
const eq=(x,y)=>assert.ok(Math.abs(x-y)<1e-10, 'Expected '+y+' but got '+x)
const stamp=(p,date,time,utc)=>{
  Object.assign(p,{date,time,observedAt:date+'T'+utc+':00Z'})
  for(const m of p.members)Object.assign(m.quote,{observedAt:p.observedAt,sessionDate:date})
  return p
}
function earlier() {
  const p=stamp(packet(),'2026-12-23','16:00','21:00')
  p.members.forEach((m,i)=>{m.quote.price=[140.81,487.62,399.65][i]})
  return p
}

test('TTM matches the three reviewed fiscal windows, basic shares and net debt',()=>{
  const actual=initial.bases.map(b=>[b.id,b.start,b.end,b.revenue,b.grossProfit,b.shares,b.netDebt,b.quote.price])
  assert.deepEqual(actual,[
    ['nvda','2025-10-27','2026-10-25',361808,271069,24063,-65360,141.83],
    ['amd','2025-09-28','2026-09-26',45436,24406,1640,-8697,481.1],
    ['avgo','2025-11-03','2026-11-01',106531,73013,4784,28599,398.38]])
  assert.equal(initial.observedAt,'2026-12-24T18:00:00Z')
  for(const b of initial.bases){
    assert.equal(b.quarters.length,4)
    assert.equal(b.quarters.filter(x=>x.derived).length,1)
    assert.equal(b.grossProfit-b.quarters.reduce((s,x)=>s+x.gross,0),b.difference)
  }
  assert.equal(verifyDefault(original).years[0].total,143092)
  assert.equal(verifyDefault(initial).years[0].total,368488)
})

test('all 12 scenarios reproduce the prior report at both endpoints under the same model',()=>{
  assert.deepEqual([...scenarioIds].sort(),Object.keys(pinned.scenarios).sort())
  const before=JSON.stringify([original,initial])
  for(const scenario of scenarioIds){
    const result=compare(original,initial,scenario)
    for(const key of ['prior','latest']){
      const expected=pinned.scenarios[scenario][key]
      result[key].runs.forEach((r,i)=>{
        eq(r.growth,expected.growth[i])
        assert.ok(Math.abs(r.repriced-r.price)<=Math.max(.01,r.price*.0001)/2)
        eq(result[key].years[5].members[i].share,expected.gpShareY5[i])
      })
      for (const year of result[key].years)eq(year.members.reduce((s,x)=>s+x.share,0),1)
    }
  }
  assert.equal(JSON.stringify([original,initial]),before)
})

test('fixed endpoint and factor contributions reconcile to the archived observations',()=>{
  const result=compare(original,initial)
  assert.deepEqual(result.aligned.members.map(m=>m.remainingYears),[3.25,3.25,3])
  result.aligned.members.forEach((m,i)=>eq(m.share,pinned.aligned[i]))
  result.changes.forEach((c,i)=>{
    for (const key of ['growth','share']){
      const row=c[key]
      eq(row.parts.reduce((s,x)=>s+x,0),row.total)
      ;[...row.parts,row.total].forEach((v,j)=>eq(v,pinned.attribution[i][key][j]))
    }
  })
  const expired=structuredClone(original)
  expired.bases[2].fy-=5
  assert.equal(compare(expired,initial).aligned,null)
  assert.throws(()=>compare(initial,original))
})

test('early closes, EST and EDT, weekends, holidays, cutoffs and same-day filings',()=>{
  for(const d of ['2026-01-01','2026-04-03','2026-07-03','2026-12-25','2026-12-26','2027-03-26'])assert.equal(sessionTime(d),null)
  for(const d of ['2026-12-24','2026-11-27','2027-11-26'])assert.equal(sessionTime(d),'13:00')
  assert.equal(sessionTime('2026-12-23'),'16:00')
  for(const p of [stamp(packet(),'2026-12-24','16:00','21:00'),stamp(packet(),'2026-12-26','16:00','21:00'),
    stamp(packet(),'2026-12-25','16:00','21:00'),stamp(packet(),'2026-12-23','13:00','18:00'),stamp(packet(),'2026-12-24','13:00','17:00')]){
    assert.throws(()=>verifyPacket(p,anchor))
  }
  assert.throws(()=>verifyPacket(packet(),Date.parse('2026-12-24T17:59:59Z')))
  const p=packet(),r=p.members[0].reports[4]
  r.available=p.date
  delete r.acceptedAt
  assert.throws(()=>verifyPacket(p,anchor))
  r.acceptedAt='2026-12-24T18:00:01Z'
  assert.throws(()=>verifyPacket(p,anchor))
  r.acceptedAt='2026-12-24T17:58:01Z'
  verifyPacket(p,anchor)
})

test('no partial basket, wrong price, basis, form, currency source, restatement or broken TTM',()=>{
  for (const corrupt of [
    p=>p.members.pop(),p=>p.members.reverse(),p=>p.members[1].quote.companyId='avgo',
    p=>p.members[0].quote.price=NaN,p=>p.members[2].quote.price=-1,p=>p.members[1].quote.sessionDate='2026-12-23',
    p=>p.members[1].quote.sourceUrl='https://stockanalysis.com/stocks/nvda/history/',
    p=>p.members[2].quote.observedAt='2026-12-24T21:00:00Z',p=>p.members[2].quote.shareBasis='pre-split',
    p=>p.members[1].reports.pop(),p=>p.members[0].reports[3]=p.members[0].reports[2],
    p=>p.members[1].reports[4].quarterFlow.operating+=10,
    p=>p.members[1].reports[4].comparable.gross+=20,p=>p.members[0].reports[4].ytd.revenue+=200,
    p=>p.members[1].reports[4].available='2026-12-27',p=>p.members[2].reports[4].form='10-K/A',
    p=>p.members[2].reports[4].url='https://unknown.invalid/filing.pdf',
    p=>p.members[1].reports[4].officialUrl=p.members[0].reports[4].officialUrl,
    p=>p.members[1].reports[4].balance.shares=0,p=>delete p.members[1].reports[4].balance.currentDebt,
    p=>p.members[0].reports[4].balance.investmentRule='cash-only',
  ]) {
    const p=packet()
    corrupt(p)
    assert.throws(()=>verifyPacket(p,anchor),String(corrupt))
  }
  const stale=stamp(packet(),'2027-06-10','16:00','20:00')
  assert.throws(()=>verifyPacket(stale,Date.parse('2027-06-11T12:00:00Z')))
  const p=packet()
  p.members[0].quote.price=1e8
  assert.throws(()=>verifyDefault(verifyPacket(p,anchor)))
  assert.throws(()=>allocate(verifyDefault(initial).runs.slice(0,2)))
})

test('different close with unchanged statements leaves actual shares fixed and suppresses dated assumptions',()=>{
  const prior=verifyPacket(earlier(),anchor)
  assert.equal(supportsScenario(prior,'credit'),false)
  assert.throws(()=>compare(original,prior,'shares'))
  const result=compare(prior,initial)
  assert.deepEqual(result.prior.years[0],result.latest.years[0])
  result.changes.forEach((c,i)=>{
    assert.notEqual(c.growth.total,0)
    eq(c.growth.parts[1],0)
    eq(c.growth.parts[2],0)
    eq(result.aligned.members[i].share,result.latest.years[5].members[i].share)
  })
})


test('immutable revisions, deduplication, backup verification and three-row CSV',async()=>{
  const p=packet()
  p.members[0].quote.verifiedBy='Massive'
  assert.equal(await versionOf(p),'reviewed')
  p.members[1].quote.price+=.01
  const id=await versionOf(p)
  assert.notEqual(id,'reviewed')
  const stored={id,packet:p,createdAt:'2026-12-26T10:00:00Z'}
  const live=await restored(stored,'live',anchor)
  const copy=await restored(stored,'import',anchor)
  const rows=merged([...defaultEntries,copy,live,copy])
  assert.deepEqual(rows.map(x=>x.id),['original','reviewed',id])
  assert.equal(rows[2].origin,'live')
  const file=JSON.parse(JSON.stringify(backup(rows)))
  const imported=await readBackup(file,anchor)
  assert.deepEqual(imported.map(x=>x.id),['reviewed',id])
  await assert.rejects(readBackup({...file,model:'wrong'},anchor))
  await assert.rejects(readBackup({...file,records:[...file.records,file.records[1]]},anchor))
  file.records[1].packet.members[2].quote.price+=1
  await assert.rejects(readBackup(file,anchor))
  const out=csvReport(...defaultEntries,compare(original,initial))
  const lines=out.trim().split('\r\n')
  assert.equal(lines.length,4)
  for(let i=1;i<4;i++){
    assert.equal(lines[i].split('","').length,lines[0].split('","').length)
    assert.match(lines[i],/2025-02-27.+2026-12-24/)
    assert.ok(lines[i].includes(initial.bases[i-1].id.toUpperCase()))
  }
})

test('rolling a quarter changes the TTM window while previous data stays frozen (synthetic next FY)',async()=>{
  const p=stamp(packet(),'2027-02-25','16:00','21:00')
  const rows=p.members[0].reports
  rows.shift()
  const q3=rows.at(-1)
  const advance={fy:2027,quarter:4,end:'2027-01-24',available:'2027-02-24',form:'10-K',balance:{...q3.balance},
    sha256:'b'.repeat(64),url:'https://files.quartr.com/reports/abcd-2027-02-24-21-00-00.pdf',
    ytd:{revenue:q3.ytd.revenue+100000,gross:q3.ytd.gross+70000,cost:q3.ytd.cost+30000,operating:q3.ytd.operating+61000}}
  rows.push(advance)
  const next=verifyPacket(p,Date.parse('2027-02-26T01:01:01Z'))
  const result=compare(initial,next)
  assert.equal(next.bases[0].revenue,advance.ytd.revenue)
  assert.equal(next.bases[0].quarters[3].gross,70000)
  assert.equal(initial.bases[0].end,'2026-10-25')
  assert.equal(next.bases[0].start,'2026-01-26')
  assert.deepEqual(result.aligned.members.map(x=>x.remainingYears),[4.75,5,5])
  assert.equal(supportsScenario(next,'equity'),false)
  assert.notEqual(await versionOf(p),'reviewed')
})

test('filing shortcut skips price-only runs, guards against source rollback and exports all versions',async()=>{
  const p=earlier()
  const middle=await restored({id:await versionOf(p),createdAt:p.observedAt,packet:p},'live',anchor)
  const rows=merged([middle,...defaultEntries])
  assert.equal(previousStudy(rows,rows[2]).id,middle.id)
  assert.equal(previousStudy(rows,rows[2],true).id,'original')
  assert.equal(previousStudy(rows,rows[1]).id,'original')
  assert.doesNotThrow(()=>checkChronology(initial,middle.data))
  assert.throws(()=>checkChronology(middle.data,initial))
  const delayed=structuredClone(initial)
  delayed.bases[2].end=original.bases[2].end
  assert.throws(()=>checkChronology(delayed,initial))
  assert.equal(historyCsv(rows).trim().split('\r\n').length,10)
})
