import { ensure, near } from '../industry/contract'
import { tickers, type Ticker } from '../industry/comparison'

export type Amounts = { revenue:number; grossProfit:number }
type Path = { id:Ticker; basis:Amounts; path:(Amounts & {year:number})[] }

// All three members, always. Never turn a partial solution into a smaller denominator.
export function allocate(runs:Path[], reportedTotal?:number) {
  ensure(runs.length === tickers.length && runs.every((r,i) =>
    r.id===tickers[i] && r.path.length===5 && r.path.every((point,j)=>point.year===j+1)))
  return Array.from({length:6},(_,year)=>{
    const points = runs.map(r=>{
      const {revenue,grossProfit}=year ? r.path[year-1] : r.basis
      ensure(Number.isFinite(revenue) && revenue>0 && Number.isFinite(grossProfit))
      return {id:r.id,revenue,grossProfit}
    })
    const total = points.reduce((sum,p)=>sum+p.grossProfit,0)
    ensure(total>0 && Number.isFinite(total) && (year>0 || reportedTotal===undefined || total===reportedTotal))
    const members = points.map(p=>({...p,share:p.grossProfit/total}))
    ensure(near(members.reduce((sum,p)=>sum+p.share,0),1))
    return {year,total,members}
  })
}
