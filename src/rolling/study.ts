import { ensure, near } from '../industry/contract'
import { tickers } from '../industry/comparison'
import { calculateBaseDCF, solveBracketed, yearsFromPeriodEnd, type ForecastInputs } from './projection'
import { allocate } from './allocation'
import { archived, gapInQuarters, initial, original, type Snapshot } from './records'

export const scenarios = {
  default:['原始参数','Original inputs'],
  common:['统一 WACC 9.2%','WACC 9.2%'],
  low:['统一 WACC 8.2%','WACC 8.2%'],
  high:['统一 WACC 10.2%','WACC 10.2%'],
  margin:['目标毛利率各下调 5 个百分点','Gross margins −5 pp'],
  later:['第 6 至 10 年均增长 5%','Years 6–10 at 5%'],
  flat:['十年等速增长','Constant ten-year growth'],
  reported:['维持当期实际毛利率','Keep reported margins'],
  rounding:['用四个单季之和复算','Sum individual quarters'],
  equity:['英伟达不抵扣流动股权证券','NVDA without liquid equity credit'],
  shares:['AMD 换用 11 月 18 日股数','AMD with Nov 18 share count'],
  credit:['博通纳入附注证券','AVGO with note securities'],
} as const
export type Scenario = keyof typeof scenarios
export const scenarioIds = Object.keys(scenarios) as Scenario[]
export const modelId = 'us3-consolidated-dcf/v1'
export const isDated = (s:Scenario) => ['credit','shares','equity'].includes(s)
export const factors = ['price','revenue','capital','elapsed'] as const

// Only use the supplementary November/December disclosures with their reviewed observation.
export function supportsScenario(snapshot:Snapshot, scenario:Scenario) {
  return scenarioIds.includes(scenario) && (!isDated(scenario) || (snapshot.date===initial.date &&
    snapshot.bases.every((b,i)=>b.reports[4]?.sha256===initial.bases[i].reports[4].sha256)))
}
function solve(before:Snapshot, after:Snapshot, i:number, mask:number, scenario:Scenario) {
  const priceBase = (mask&1?after:before).bases[i]
  const sales = (mask&2?after:before).bases[i]
  const capital = (mask&4?after:before).bases[i]
  const time = mask&8?after:before
  const anchor = time.bases[i]
  const {id}=anchor
  let {revenue,grossProfit}=sales
  let {netDebt,shares}=capital
  const price=priceBase.quote.price
  if (isDated(scenario) && mask===15) {
    if (scenario==='equity' && id==='nvda') netDebt+=44219
    if (scenario==='shares' && id==='amd') shares=1656.317509
    if (scenario==='credit' && id==='avgo') netDebt-=984
  }
  if (scenario==='rounding') {
    revenue-=sales.revenueDifference
    grossProfit-=sales.difference
  }
  const basis = {revenue,grossProfit,shares,netDebt}
  const input={...archived.runs[i].input,elapsedYears:yearsFromPeriodEnd(anchor.end,time.date)}
  if (scenario==='low') input.wacc=.082
  if (scenario==='common') input.wacc=.092
  if (scenario==='high') input.wacc=.102
  if (scenario==='margin') input.targetGrossMargin-=.05
  if (scenario==='reported') input.targetGrossMargin=grossProfit/revenue
  if (scenario==='later') input.volumeGrowthYears6to10=.05
  const project=(growth:number)=>{
    const inputs:ForecastInputs = {...input,baseYear:anchor.fy,revenueModel:'consolidated',aspGrowthYearly:0,
      volumeGrowthYears1to5:growth,volumeGrowthYears6to10:scenario==='flat'?growth:input.volumeGrowthYears6to10,
      scenarioWeights:{bull:0,base:1,bear:0}}
    return calculateBaseDCF(1,1,revenue,inputs,netDebt,shares,price)
  }
  const tolerance=Math.max(.01,price*.0001)/2
  const growth=solveBracketed(price,-.3,1,g=>project(g).valuePerShare,tolerance)
  ensure(Number.isFinite(growth),id.toUpperCase()+' · 在 −30% 至 100% 区间无解 / No supported solution')
  if (scenario==='flat') input.volumeGrowthYears6to10=growth
  const result=project(growth)
  const residual=result.valuePerShare-price
  ensure(Math.abs(residual)<=tolerance,id.toUpperCase()+' · 代回误差过大 / Price residual')
  const enterprise=price*shares+netDebt
  const path=result.forecastYears.slice(0,5).map(({year,revenue,grossProfit})=>({year,revenue,grossProfit}))
  return {id,input,basis,price,growth,repriced:result.valuePerShare,residual,enterprise,evSales:enterprise/revenue,
    pvTerminalFraction:result.terminalValueShare,path}
}

function evaluate(before:Snapshot,after:Snapshot,mask:number,scenario:Scenario) {
  const runs=tickers.map((_,i)=>solve(before,after,i,mask,scenario))
  return {runs,years:allocate(runs)}
}
type Result=ReturnType<typeof evaluate>

export function verifyDefault(data:Snapshot) {
  const projection=evaluate(data,data,15,'default')
  if (data===original) projection.runs.forEach((r,i)=>{
    const pin=archived.runs[i]
    ensure(near(r.growth,pin.growth) && near(r.repriced,pin.repriced) &&
      r.path.every((p,j)=>near(p.grossProfit,pin.path[j].grossProfit)), '历史估值快照不匹配 / Prior model drift')
  })
  return projection
}
function alignedShares(a:Snapshot,b:Snapshot,p:Result) {
  const points=p.runs.map((r,i)=>{
    const prior=a.bases[i], current=b.bases[i]
    const remainingYears=5-gapInQuarters(prior,current)/4
    const revenue=r.basis.revenue*(1+r.growth)**remainingYears
    return {id:r.id,fy:prior.fy+5,quarter:prior.quarter,remainingYears,revenue,grossProfit:revenue*r.input.targetGrossMargin}
  })
  if (points.some(x=>x.remainingYears<=0||x.remainingYears>5)) return null
  const total=points.reduce((s,m)=>s+m.grossProfit,0)
  return {total,members:points.map(m=>({...m,share:m.grossProfit/total}))}
}
function attribution(a:Snapshot,b:Snapshot) {
  // Four input groups, sixteen distinct repricings. Average each marginal over 24 orderings.
  const cube=Array.from({length:16},(_,mask)=>evaluate(a,b,mask,'default'))
  function split(value:(r:Result)=>number) {
    const parts=factors.map((_,j)=>{
      let part=0
      for (let mask=0;mask<16;mask++) {
        if (mask&(1<<j)) continue
        const count=mask.toString(2).split('1').length-1
        part+=(value(cube[mask|(1<<j)])-value(cube[mask]))*[1/4,1/12,1/12,1/4][count]
      }
      return part
    })
    const total=value(cube[15])-value(cube[0])
    ensure(near(parts.reduce((v,x)=>v+x,0),total))
    return {parts,total}
  }
  return tickers.map((id,i)=>({id,growth:split(v=>v.runs[i].growth),share:split(v=>v.years[5].members[i].share)}))
}
export function compare(a:Snapshot,b:Snapshot,scenario:Scenario='default') {
  ensure(a.date<=b.date && supportsScenario(b,scenario),'请选择有效基准和情景 / Select a valid comparison')
  const prior=evaluate(a,b,0,scenario)
  const latest=evaluate(a,b,15,scenario)
  const aligned=alignedShares(a,b,latest)
  // A counterfactual outside the solver bounds must not suppress valid observations.
  let changes:ReturnType<typeof attribution>|null=null
  if (scenario==='default') {
    try { changes=attribution(a,b) } catch { /* keep both original valuations visible */ }
  }
  return {model:modelId,scenario,prior,latest,aligned,changes}
}
export type Study=ReturnType<typeof compare>
