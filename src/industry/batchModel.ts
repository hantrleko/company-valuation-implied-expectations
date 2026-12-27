import { checkBatch, checkComparison, checkQuote, quotesFor, requested, type BatchRequest,
  type BlockedMember, type Comparison, type PricedMember, type Ticker } from './comparison'
import { ensure, equalRecord, resolveCohort, type Annual } from './contract'
import { isHistoricalQuote, type HistoricalQuote } from '../utils/researchPrices'
import { annualFor, presetFor, solveAnnual, type Settings } from './model'

export const controls = ['wacc','targetGrossMargin','volumeGrowthYears6to10','terminalGrowthRate'] as const
export type Form = Record<keyof Settings, string>
export function initialForm(id: Ticker): Form {
  const rates = presetFor(id)
  return Object.fromEntries(controls.map(k=>[k,String(Number((100*rates[k]).toFixed(6)))])) as Form
}
export function getSettings(form: Form) {
  return Object.fromEntries(controls.map(k=>{
    const text = form[k].trim()
    ensure(/^-?(?:\d+\.?\d*|\.\d+)$/.test(text), '请填写完整的百分比 / Enter all four percentages')
    return [k,Number(text+'e-2')]
  })) as Settings
}

export function availableQuotes(req: BatchRequest, id: Ticker, extra: HistoricalQuote[] = []) {
  const row = resolveCohort(req).rows.find(x=>x.id===id)
  if (!row) return []
  const list: HistoricalQuote[] = []
  for (const q of [...quotesFor(req,id),...extra]) {
    if (!isHistoricalQuote(q) || q.companyId !== id) continue
    try { checkQuote(q,row,req) } catch { continue }
    if (!list.some(x=>x.price===q.price && x.shareBasis===q.shareBasis && x.sourceUrl===q.sourceUrl &&
      Date.parse(x.observedAt)===Date.parse(q.observedAt))) list.push(q)
  }
  return list
}
type Solved = NonNullable<ReturnType<typeof solveAnnual>['solved']>
export type Priced = {
  status:'priced'; id:Ticker; row:Annual; run:PricedMember; solved:Solved; margin:number|null
}
export type Evaluation = Priced | {
  status:'blocked'; id:Ticker; row?:Annual; reason:BlockedMember['reason']; error?:string
}
export function evaluate(req: BatchRequest, id: Ticker, form: Form, quote?: HistoricalQuote): Evaluation {
  checkBatch(req)
  ensure(requested(req).includes(id))
  const row = resolveCohort(req).rows.find(r=>r.id===id)
  if (!row || row.gaps.length) return {status:'blocked',id,row,reason:'annual'}
  if (!quote) return {status:'blocked',id,row,reason:'quote'}
  try {
    checkQuote(quote,row,req)
    const filing = quotesFor(req,id).some(q=>equalRecord(quote,q))
    const {context,solved} = solveAnnual(annualFor(req,row),quote,getSettings(form),filing)
    if (!solved) return {status:'blocked',id,row,reason:'unsolved'}
    const run = {id,baselineId:row.baselineId,snapshotId:null,...solved.output}
    const margin = context.margin.status==='solved' ? context.margin.value : null
    return {status:'priced',id,row,run,solved,margin}
  } catch (e) {
    return {status:'blocked',id,row,reason:'invalid',error:String((e as Error).message)}
  }
}
export function standardBatch(req: BatchRequest) {
  return requested(req).map(id=>evaluate(req,id,initialForm(id),availableQuotes(req,id)[0]))
}
export function assemble(req: BatchRequest, evaluations: Evaluation[], resultId=crypto.randomUUID() as string,
  createdAt=new Date().toISOString()) {
  ensure(equalRecord(evaluations.map(ev=>ev.id),requested(req)))
  const runs = evaluations.flatMap(ev=>ev.status==='priced' ? [ev.run] : [])
  const blocked = evaluations.flatMap(ev=>ev.status==='blocked' ? [{id:ev.id,reason:ev.reason}] : [])
  ensure(runs.length>0,'缺报价、年报或有效解 / No priced members')
  const result: Comparison = {schema:'industry-comparison/v2',request:req,resultId,createdAt,
    unit:'USD million',mode:'historical-replay',runs,blocked}
  return checkComparison(result,req)
}
