import { historySeries, type Entry } from './history'
import { modelId, type Study } from './study'

export function csvReport(prior:Entry,current:Entry,study:Study) {
  const header=['prior_session','prior_version','current_session','current_version','scenario','ticker','prior_end','latest_end',
    'prior_price_USD','close_USD','prior_growth_pct','growth_pct','delta_growth_pp','prior_gp_share_pct',
    'gp_share_pct','delta_actual_pp','prior_y5_pct','y5_pct','delta_rolling_pp','original_target_fy','same_target_pct','delta_same_target_pp',
    'ttm_sales_USDm','ttm_gp_USDm','shares_m','net_debt_USDm','ev_sales','y5_sales_USDm','y5_gp_USDm',
    'wacc_pct','target_margin_pct','growth_y6_y10_pct','terminal_pct','reprice_USD','residual_USD',
    'quote_datetime_utc','price_source','financial_statement','method','model']
  const rows=study.latest.runs.map((r,i)=>{
    const b=current.data.bases[i],a=prior.data.bases[i],o=study.prior.runs[i]
    const start=study.prior.years[0].members[i].share,end=study.latest.years[0].members[i].share
    const prev5=study.prior.years[5].members[i].share,new5=study.latest.years[5].members[i].share
    const aligned=study.aligned?.members[i]
    return [prior.data.date,prior.id,current.data.date,current.id,study.scenario,r.id.toUpperCase(),a.end,b.end,
      o.price,r.price,o.growth*100,r.growth*100,(r.growth-o.growth)*100,start*100,end*100,(end-start)*100,
      prev5*100,new5*100,(new5-prev5)*100,aligned?.fy??'',aligned?aligned.share*100:'',aligned?(aligned.share-prev5)*100:'',
      r.basis.revenue,r.basis.grossProfit,r.basis.shares,r.basis.netDebt,r.evSales,r.path[4].revenue,r.path[4].grossProfit,
      r.input.wacc*100,r.input.targetGrossMargin*100,r.input.volumeGrowthYears6to10*100,r.input.terminalGrowthRate*100,
      r.repriced,r.residual,b.quote.observedAt,b.quote.sourceUrl,b.sourceUrl,b.quarter===4?'FY':'FY+YTD-priorYTD',study.model]
  })
  return '\uFEFF'+[header,...rows].map(row=>row.map(v=>'"'+String(v).replace(/"/g,'""')+'"').join(',')).join('\r\n')+'\r\n'
}


export function historyCsv(entries:Entry[]) {
  const head=['session','time_ET','version','origin','ticker','fiscal_end','new_period_since_previous',
    'price_USD','sales_USDm','gross_profit_USDm','implied_growth_pct','actual_share_pct',
    'projected_y5_share_pct','scenario','model']
  const rows=historySeries(entries).flatMap(({row,members})=>members.map(m=>[
    row.data.date,row.data.time,row.id,row.origin,m.id.toUpperCase(),m.period,m.changed?1:0,
    m.price,m.sales,m.gross,m.growth*100,m.actual*100,m.projected*100,'default',modelId
  ]))
  return '\uFEFF'+[head,...rows].map(row=>row.map(v=>'"'+String(v).replace(/"/g,'""')+'"').join(',')).join('\r\n')+'\r\n'
}
