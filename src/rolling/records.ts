import frozen from '../industry/us3-example.json'
import bundled from './latest.json'
import { checkComparison, tickers, type Ticker } from '../industry/comparison'
import { sessionTime } from './calendar'
import { cutoff, ensure, facts, near } from '../industry/contract'
import { quoteSource } from '../industry/quoteSource'

export const archived = checkComparison(frozen)
export const names = { nvda:'英伟达', amd:'AMD', avgo:'博通' }
export const catalogURL = 'https://www.nasdaq.com/market-activity/stock-market-holiday-schedule'
const fields = ['revenue','cost','gross','operating'] as const
export type Flow = Record<typeof fields[number],number>
type Balance = {
  shares:number; cash:number; investments:number; investmentRule:'cash-only'|'reported'
  currentDebt:number; longDebt:number; balancePage?:number
}
export type Filing = {
  fy:number; quarter:number; end:string; form:string; available:string; acceptedAt?:string
  sha256:string; url:string; officialUrl?:string; accession?:string; incomePage?:number
  ytd:Flow; comparable?:Flow; quarterFlow?:Flow; balance?:Balance
}
type SessionQuote = {
  companyId:Ticker; price:number; observedAt:string; sessionDate:string; sourceUrl:string
  shareBasis:string; verifiedBy?:string|null
}
export type Packet = {
  schema:'us3-rolling-input/v1'; date:string; time:string; observedAt:string
  provider:'public'|'sec'; calendar:string; notes:string[]
  members:{ id:Ticker; reports:Filing[]; quote:SessionQuote }[]
}
type Quarter = Flow & { end:string; fy:number; quarter:number; derived:boolean }
export type Base = {
  id:Ticker; fy:number; quarter:number; start:string; end:string
  revenue:number; grossProfit:number; shares:number; netDebt:number
  quote:SessionQuote; quarters:Quarter[]; reports:Filing[]; sourceUrl:string; available:string
  acceptedAt?:string; balance?:Balance; difference:number; revenueDifference:number
}
export type Snapshot = {
  date:string; time:string; observedAt:string; bases:Base[]; packet?:Packet; notes:string[]
}
const day = 86400000
const stamp = (value:string) => {
  ensure(typeof value==='string' && /^20\d\d-\d\d-\d\d$/.test(value) &&
    Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0,10)===value,'日期无效 / Invalid date')
  return Date.parse(value)
}
const finite = (v:unknown) => typeof v === 'number' && Number.isFinite(v) && Math.abs(v)<1e10
const validFlow = (f:Flow) => f && fields.every(k=>finite(f[k])) && f.cost>=0 && f.gross>0 && near(f.revenue-f.cost,f.gross)
const diff = (a:Flow,b:Flow):Flow => ({
  revenue:a.revenue-b.revenue, cost:a.cost-b.cost, gross:a.gross-b.gross, operating:a.operating-b.operating
})
const add = (a:Flow,b:Flow):Flow => ({
  revenue:a.revenue+b.revenue, cost:a.cost+b.cost, gross:a.gross+b.gross, operating:a.operating+b.operating
})
const same = (a:Flow,b:Flow,epsilon=1) => fields.every(k=>Math.abs(a[k]-b[k])<=epsilon+1e-7)
const seq = (f:{fy:number;quarter:number}) => f.fy*4+f.quarter
export const gapInQuarters = (a:Base,b:Base) => seq(b)-seq(a)
const ciks = {nvda:'1045810',amd:'2488',avgo:'1730168'}
function isSEC(url:string,id:Ticker) {
  const root='https://www.sec.gov/Archives/edgar/data/'+ciks[id]+'/'
  return typeof url==='string' && url.startsWith(root) && /^\d{18}\/[A-Za-z0-9_-]+\.html?$/.test(url.slice(root.length))
}
function checkQuote(q:SessionQuote, p:Packet, i:number) {
  const id = tickers[i]
  const source = q?.sourceUrl
  ensure(q && q.companyId===id && q.sessionDate===p.date && q.observedAt===p.observedAt &&
    finite(q.price) && q.price>0 && q.shareBasis===archived.runs[i].shareBasis &&
    (source==='https://stockanalysis.com/stocks/'+id+'/history/' ||
      source==='https://api.massive.com/v1/open-close/'+id.toUpperCase()+'/'+p.date+'?adjusted=false') &&
    (!q.verifiedBy || q.verifiedBy==='Massive'),'收盘日、股本口径或来源不符 / Invalid close for '+id.toUpperCase())
}

function toBase(p:Packet,i:number):Base {
  const member=p.members[i], id=tickers[i], label=id.toUpperCase()+' · '
  ensure(member?.id===id && Array.isArray(member.reports) && member.reports.length===5,
    label+'需要本季与四个前序报告期 / Five filing dates required')
  const { reports, quote }=member
  checkQuote(quote,p,i)
  const quarters:Quarter[]=[]
  const instant=Date.parse(p.observedAt)
  reports.forEach((r,j)=>{
    ensure(r && Number.isInteger(r.fy) && Number.isInteger(r.quarter) && r.quarter>=1 && r.quarter<=4 &&
      r.fy===Number(r.end.slice(0,4)) + Number(id==='nvda' && r.quarter!==4) &&
      r.form===(r.quarter===4?'10-K':'10-Q') && validFlow(r.ytd),label+'财年、表单或累计毛利不符 / Invalid fiscal period')
    const filed=stamp(r.available), end=stamp(r.end)
    ensure([r.incomePage,r.balance?.balancePage].every(n=>n===undefined || (Number.isInteger(n)&&n>0&&n<10000)),
      label+'原文页码无效 / Invalid filing page')
    ensure(end<filed && r.available<=p.date &&
      (r.available<p.date || !!r.acceptedAt) &&
      (!r.acceptedAt || (/Z$/.test(r.acceptedAt) && Date.parse(r.acceptedAt)>end && Date.parse(r.acceptedAt)<=instant)),
      label+'财报在收盘时尚不可用 / Report unavailable at close')
    ensure(typeof r.sha256==='string' && /^[a-f0-9]{64}$/.test(r.sha256) && (!r.officialUrl || isSEC(r.officialUrl,id)) &&
      (p.provider==='sec' ? isSEC(r.url,id) && !!r.acceptedAt :
        /^https:\/\/files\.quartr\.com\/reports\/[a-f0-9-]+\.pdf(?:\?ref=[A-Za-z0-9=]+)?$/.test(r.url)),
      label+'财报来源无效 / Invalid filing source')
    if (!j) return
    const prev=reports[j-1]
    ensure(seq(r)-seq(prev)===1 && [91,98].includes((end-stamp(prev.end))/day) && prev.available<=r.available,
      label+'季度重复、缺失或顺序不符 / Discontinuous quarters')
    const delta=r.quarter===1?r.ytd:diff(r.ytd,prev.ytd)
    const flow=r.quarter===4?delta:r.quarterFlow
    ensure(flow && validFlow(flow) && same(flow,delta),label+'单季与累计数不符 / Quarter does not tie to YTD')
    quarters.push({...flow,end:r.end,fy:r.fy,quarter:r.quarter,derived:r.quarter===4})
  })
  const last=reports[4], first=reports[0]
  ensure([364,371].includes((stamp(last.end)-stamp(first.end))/day) && stamp(p.date)-stamp(last.end)<=185*day,
    label+'四季跨度异常或财报过期 / Stale fiscal window')
  const fy=reports.slice(1).find(r=>r.quarter===4)
  ensure(fy)
  let trailing=fy.ytd
  if (last.quarter!==4) {
    ensure(last.comparable && validFlow(last.comparable) && same(last.comparable,first.ytd),
      label+'上年累计数可能有重述 / Comparative period changed')
    trailing=diff(add(fy.ytd,last.ytd),last.comparable)
  }
  const sum=quarters.reduce<Flow>(add,{revenue:0,cost:0,gross:0,operating:0})
  ensure(validFlow(trailing) && same(sum,trailing,2),label+'滚动四季与累计法不符 / TTM reconciliation failed')
  const b=last.balance
  ensure(b && [b.cash,b.investments,b.currentDebt,b.longDebt,b.shares].every(x=>finite(x)&&x>=0) && b.shares>0 &&
    (b.investmentRule==='reported'||(b.investmentRule==='cash-only'&&id==='avgo'&&b.investments===0)),
    label+'缺期末股数、流动资产或借款 / Incomplete balance sheet')
  const start=new Date(stamp(first.end)+day).toISOString().slice(0,10)
  return {id,quote,reports,quarters,fy:last.fy,quarter:last.quarter,start,end:last.end,balance:b,
    revenue:trailing.revenue,grossProfit:trailing.gross,shares:b.shares,netDebt:b.currentDebt+b.longDebt-b.cash-b.investments,
    sourceUrl:last.officialUrl||last.url,available:last.available,acceptedAt:last.acceptedAt,
    difference:trailing.gross-sum.gross,revenueDifference:trailing.revenue-sum.revenue}
}

export function verifyPacket(raw:unknown,now=Date.now()):Snapshot {
  const p=raw as Packet
  ensure(p?.schema==='us3-rolling-input/v1' && (p.provider==='public'||p.provider==='sec') && p.calendar===catalogURL &&
    Array.isArray(p.notes) && p.notes.every(s=>typeof s==='string'&&s.length<500) &&
    Array.isArray(p.members) && p.members.length===3,'数据版本或公司集合不匹配 / Invalid US3 packet')
  const ms=cutoff({date:p.date,time:p.time,axis:0})
  stamp(p.date)
  ensure(sessionTime(p.date)===p.time && p.date>archived.request.date && ms<=now &&
    new Date(ms).toISOString().replace('.000Z','Z')===p.observedAt,'研究日或收盘时点无效 / Invalid market cutoff')
  return {date:p.date,time:p.time,observedAt:p.observedAt,packet:p,notes:p.notes,bases:tickers.map((_,i)=>toBase(p,i))}
}

export const original:Snapshot={
  date:archived.request.date,time:archived.request.time,observedAt:archived.runs[0].quote.observedAt,
  notes:[],bases:archived.runs.map(run=>{
    const row=facts.rows.find(r=>r.baselineId===run.baselineId)
    ensure(row && row.id===run.id && row.revenue===run.basis.revenue && row.grossProfit===run.basis.grossProfit)
    return {id:run.id,...run.basis,fy:row.fy,quarter:4,start:row.start,end:row.end,sourceUrl:row.sources[0].url,
      available:row.filed,acceptedAt:row.acceptedAt,quote:{...run.quote,companyId:run.id,sourceUrl:quoteSource(run.quote.sourceUrl)},
      reports:[],quarters:[],difference:0,revenueDifference:0}
  })
}
// This approved historical input is immutable, including when the system clock is behind the study.
export const initial=verifyPacket(bundled,Date.parse(bundled.observedAt))
