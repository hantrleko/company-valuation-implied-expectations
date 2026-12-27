import { useMemo, useState, type ReactNode } from 'react'
import { tickers, type Ticker } from '../industry/comparison'
import { catalogURL, names, type Base } from './records'
import { scenarios, type Study } from './study'
import { historySeries, type Entry } from './history'

export type Translate=(zh:string,en:string)=>string
export type Lens='actual'|'fixed'|'rolling'
const number = (v:number,n=2)=>v.toLocaleString('en-US',{minimumFractionDigits:n,maximumFractionDigits:n})
const pct = (v:number)=>number(100*v)+'%'
const bn = (millions:number)=>number(millions/1000)
const signed = (v:number)=> (Math.abs(v)<.00005?'':v>0?'+':'−')+number(Math.abs(v)*100)
function Dot({id}:{id:Ticker}) { return <span aria-hidden="true" className={'ru-dot ru-'+id}/> }
function Delta({v}:{v:number}) {
  return <span className={'ru-number '+(Math.abs(v)<.00005?'':v>0?'ru-up':'ru-down')}>{signed(v)}</span>
}
function Split({values}:{values:number[]}) {
  return <div className="ru-bar" role="img" aria-label={values.map((v,i)=>tickers[i].toUpperCase()+' '+pct(v)).join(' · ')}>
    {values.map((v,i)=><span key={tickers[i]} title={tickers[i].toUpperCase()+' '+pct(v)}
      className={'ru-'+tickers[i]} style={{width:100*v+'%'}}/>)}
  </div>
}
function Table({head,rows,className=''}:{head:string[];rows:ReactNode[][];className?:string}) {
  return <div className="ru-wrap"><table className={className}><thead><tr>{head.map((h,i)=><th key={i} scope="col">{h}</th>)}</tr></thead>
    <tbody>{rows.map((row,i)=><tr key={i}>{row.map((v,j)=>j===0?<th key={j} scope="row">{v}</th>:<td key={j} data-label={head[j]}>{v}</td>)}</tr>)}</tbody>
  </table></div>
}
function Pair({a,b,price=false}:{a:number;b:number;price?:boolean}) {
  const fmt=price?(x:number)=>number(x):pct
  return <span className="ru-pair">{fmt(a)}<span> → </span><b>{fmt(b)}</b></span>
}
function Link({url,children}:{url:string;children:ReactNode}) {
  return <a href={url} target="_blank" rel="noopener noreferrer">{children} ↗</a>
}
function Company({id,t}:{id:Ticker;t:Translate}) {
  return <span className="ru-company"><Dot id={id}/>{t(names[id],id.toUpperCase())}</span>
}
export type ViewProps={
  t:Translate; prior:Entry; current:Entry; result:Study; lens:Lens; setLens:(v:Lens)=>void
  focus:Ticker; setFocus:(v:Ticker)=>void; valuation:boolean
}

function ShareComparison({t,prior,current,result,lens,setLens}:ViewProps) {
  const fixed=lens==='fixed' && result.aligned
  const old=result.prior.years[lens==='actual'?0:5], now=fixed||result.latest.years[lens==='actual'?0:5]
  return <section className="ru-card ru-shares">
    <div className="ru-title"><h3>{t('毛利份额对比','Gross profit shares')}</h3>
      <div role="group" aria-label={t('份额口径','Share horizon')} className="ru-choice">
        {(['actual','fixed','rolling'] as const).map((key,i)=><button type="button" key={key} data-lens={key}
          disabled={key==='fixed'&&!result.aligned} onClick={()=>setLens(key)} aria-pressed={key===lens}>
          {[t('已披露','Actual'),t('固定原终点','Fixed end'),t('滚动五年','Year 5')][i]}</button>)}
      </div>
    </div>
    <div className="ru-legend">{tickers.map(id=><Company key={id} id={id} t={t}/>)}</div>
    {[old,now].map((y,i)=><div className="ru-distribution" key={i}>
      <div><b>{i?t('本次','Current'):t('基准','Base')} · {(i?current:prior).data.date}</b>
        <span>{bn(y.total)} {t('十亿美元','USD bn')}</span></div>
      <Split values={y.members.map(m=>m.share)}/>
    </div>)}
    <Table className="ru-small" head={[t('公司','Issuer'),t('基准','Base'),t('本次','Now'),t('变化 · 百分点','Δ pp')]}
      rows={now.members.map((m,i)=>[<Company key="issuer" id={m.id} t={t}/>,pct(old.members[i].share),<b key="share">{pct(m.share)}</b>,<Delta key="change" v={m.share-old.members[i].share}/>])}/>
    <p className="ru-caption">{fixed?
      t('对齐到基准财报期末往后五年，按本次增速均匀复合并采用目标毛利率，未校正季节性。','Five years after the original fiscal endpoint, using smooth growth and the target margin without a seasonal adjustment.'):
      lens==='actual'?t('最近四季合并毛利。每家保留自己的财报期末。','Trailing gross profit at each issuer’s own period end.'):
        t('各自从报表期末起算五年。两次的目标财年可能不同。','Five years from each reported period. The target fiscal years can differ.')}</p>
    {fixed&&<p className="ru-caption">{fixed.members.map(m=>m.id.toUpperCase()+' FY'+m.fy+' Q'+m.quarter+' · '+m.remainingYears+t(' 年','y')).join('　')}</p>}
    {!result.aligned&&<p className="ru-warn">{t('原目标已到期或不在模型期内。','Prior endpoint outside projection.')}</p>}
  </section>
}

function Path({t,result}:ViewProps) {
  return <section className="ru-card">
    <div className="ru-title"><h3>{t('本次毛利分布','Current gross profit path')}</h3><small>{t('合计为十亿美元','USD bn')}</small></div>
    <Table className="ru-small ru-path"
      head={[t('年度','Year'),t('合计','Total'),t('份额构成','Mix'),...tickers.map(s=>s.toUpperCase())]}
      rows={result.latest.years.map(y=>[y.year?'Y'+y.year:t('实际','Base'),bn(y.total),
        <Split key="mix" values={y.members.map(m=>m.share)}/>,...y.members.map(m=>pct(m.share))])}/>
    <p className="ru-caption">{t('从已披露到模型第五年的变化（百分点）','Reported to model year five (pp)')}</p>
    <div className="ru-deltas">{tickers.map((id,i)=><div key={id}><Company id={id} t={t}/>
      <Delta v={result.latest.years[5].members[i].share-result.latest.years[0].members[i].share}/></div>)}</div>
  </section>
}


function IssuerDetail({t,current,prior,result,focus,setFocus}:ViewProps) {
  const i=tickers.indexOf(focus), r=result.latest.runs[i], prev=result.prior.runs[i]
  const base=current.data.bases[i], money=t('十亿美元','USD bn')
  const change=(v:number,old:number)=>pct(v/old-1)
  return <section className="ru-card ru-issuer" id="rolling-issuer">
    <div className="ru-title"><h3>{t('价格对应的经营要求','What the price requires')}</h3>
      <div role="group" className="ru-choice" aria-label={t('查看公司','Select company')}>
        {tickers.map(id=><button type="button" key={id} data-focus={id} onClick={()=>setFocus(id)} aria-pressed={id===focus}><Dot id={id}/>{id.toUpperCase()}</button>)}
      </div>
    </div>
    <div className="ru-stats">
      {[[t('收盘价变动','Price change'),change(r.price,prev.price),t('不含股息','Excludes dividends')],
        [t('收入基数变动','Sales change'),change(r.basis.revenue,prev.basis.revenue),prior.data.bases[i].end+' → '+base.end],
        [t('企业价值 / 收入','EV / sales'),number(r.evSales)+'×',t('基准 ','Base ')+number(prev.evSales)+'×'],
        [t('第五年收入','Year 5 sales'),bn(r.path[4].revenue),money+' · '+number(r.path[4].revenue/r.basis.revenue)+'×']].map(([label,value,note])=>
          <div key={label}><span>{label}</span><b>{value}</b><small>{note}</small></div>)}
    </div>
    <Table className="ru-small ru-mobile" head={[t('方案','Study'),t('折现率','WACC'),t('目标毛利率','Target margin'),t('第 6–10 年','Y6–10'),t('永续增长','Terminal g'),t('终值占比','TV / EV'),t('代回价 $','Repriced $'),t('误差 $','Error $')]}
      rows={[prev,r].map((row,j)=>[(j?current:prior).data.date,pct(row.input.wacc),pct(row.input.targetGrossMargin),pct(row.input.volumeGrowthYears6to10),
        pct(row.input.terminalGrowthRate),pct(row.pvTerminalFraction),number(row.repriced,4),number(row.residual,4)])}/>
    <details className="ru-extra"><summary>{t('查看逐年收入、毛利与其余假设','Annual sales, gross profit and other assumptions')}</summary>
      <Table className="ru-small" head={[money,t('收入','Sales'),t('毛利','GP'),t('毛利率','GM'),t('毛利份额','Share')]}
        rows={result.latest.years.map(y=>{const m=y.members[i];return [y.year?'Y'+y.year:t('实际','Base'),bn(m.revenue),bn(m.grossProfit),pct(m.grossProfit/m.revenue),pct(m.share)]})}/>
      <p className="ru-caption">{t('研发 / 收入','R&D / sales')} {pct(r.input.rdRatioOfRevenue)}　{t('销售管理 / 收入','SG&A / sales')} {pct(r.input.sgaRatioOfRevenue)}　{t('税率','Tax')} {pct(r.input.taxRate)}　
        {t('资本开支 / 收入','Capex / sales')} {pct(r.input.capexRatioOfRevenue)}　{t('折旧 / 收入','D&A / sales')} {pct(r.input.depreciationRatioOfRevenue)}　
        {t('营运资本 / 收入增量','NWC / incremental sales')} {pct(r.input.deltaNwcRatioOfRevenue)}　{t('终值 ROIC','Terminal ROIC')} {pct(r.input.terminalRoic)}</p>
    </details>
    <p className="ru-caption">{t('按合并口径折现十年企业自由现金流。首期已按财报期末至收盘经过的时间折算。价格反解取决于所选假设，不代表管理层指引。','Consolidated ten-year FCFF, with a partial first period. The result depends on the assumptions and does not represent company guidance.')}</p>
  </section>
}

function EvidenceRow({base,t}:{base:Base;t:Translate}) {
  const q=base.quote, b=base.balance, r=base.reports[4]
  return <details className="ru-extra">
    <summary>{base.id.toUpperCase()}　{base.start} — {base.end}　·　{t('申报和收盘价','Filings and price')}</summary>
    <p><Link url={base.sourceUrl}>{r?.form||'10-K'}</Link>　{t('公开日','Public')} {base.available}　{base.acceptedAt&&'SEC '+base.acceptedAt}　<Link url={q.sourceUrl}>{q.sessionDate} · {'$'+number(q.price)}</Link> {q.verifiedBy&&' · '+t('复核','Checked')+' '+q.verifiedBy}</p>
    {b&&<p>{t('净债务（百万美元）','Net debt (USD m)')}　{number(b.currentDebt,0)} + {number(b.longDebt,0)} − {number(b.cash,0)} − {number(b.investments,0)} = <b>{number(base.netDebt,0)}</b>　{t('期末股数（百万股）','Shares (m)')} {number(b.shares,0)}</p>}
    {r?.incomePage&&<p>{t('本期 PDF 页码','Current filing pages')}　<Link url={r.url+'#page='+r.incomePage}>{t('利润表','Income statement')} {r.incomePage}</Link>
      {b?.balancePage&&<>　<Link url={r.url+'#page='+b.balancePage}>{t('资产负债表','Balance sheet')} {b.balancePage}</Link></>}</p>}
    {b?.investmentRule==='cash-only'&&<p>{t('博通含软件，借款已含融资租赁。未单列的流动投资不额外抵扣。','Broadcom includes software. Debt includes finance leases. Only separately reported cash is credited.')}</p>}
    {r&&<>
      <Table className="ru-small" head={[t('财季','Period'),t('报告期末','End'),t('收入 · 百万','Sales m'),t('毛利 · 百万','GP m'),t('原文','Filing')]}
        rows={base.quarters.map((x,i)=>['FY'+x.fy+' Q'+x.quarter+(x.derived?' *':''),x.end,number(x.revenue,0),number(x.gross,0),<Link key="filing" url={base.reports[i+1].url+(base.reports[i+1].incomePage?'#page='+base.reports[i+1].incomePage:'')}>{base.reports[i+1].form}</Link>])}/>
      <p>{t('星号表示年报减前三季。累计法与单季加总的差额（百万美元）','* Annual less nine months. Cumulative less quarterly totals, USD m')}　
        {t('收入','Sales')} {base.revenueDifference}　{t('毛利','GP')} {base.difference}　<Link url={base.reports[0].url}>{t('上年同期','Prior period')}</Link></p>
      {r.comparable&&<p>{t('毛利勾稽','Gross profit tie-out')}　{number(base.reports.find(x=>x.quarter===4)!.ytd.gross,0)} + {number(r.ytd.gross,0)} − {number(r.comparable.gross,0)} = {number(base.grossProfit,0)}</p>}
      {base.end==='2026-10-25'&&base.id==='nvda'&&<p>{t('本期英伟达披露财报内控重大缺陷，公司称未造成当季或既往报表错报。','NVIDIA disclosed control weaknesses and reported no resulting historical or current misstatement.')}</p>}
    </>}
  </details>
}


export default function Analysis(props:ViewProps) {
  const {result,current,prior,valuation,t}=props
  const {scenario,latest,prior:before,changes}=result
  const [attributeShares,setAttributeShares]=useState(false)
  const changed=current.data.bases.filter((b,i)=>b.end!==prior.data.bases[i].end)
  const footnotes:Partial<Record<typeof scenario,string>>={
    shares:t('仅本次将 AMD 股数换为 2026-11-18 的 1,656.317509 百万股。','AMD updated to 1,656.317509 million shares on Nov 18, 2026 for the current observation only.'),
    credit:t('仅本次额外扣除博通其他流动资产中的 984 百万美元可交易股票。','Credit Broadcom’s $984m of disclosed marketable securities in the current period.'),
    equity:t('仅本次不抵扣英伟达 44,219 百万美元流动股权证券。','Remove $44,219m of NVIDIA liquid equities from current cash credit.'),
    flat:t('十年采用相同增速，替代两阶段假设。','One constant growth rate for ten years.'),
    rounding:t('按独立季度相加，收入和毛利可能与累计法略有差异。','Sum standalone quarters. Reported precision may produce small differences.')
  }
  return <>
    <p className="ru-print-only ru-paper-tag">Eugene Finance　·　{t('估值假设','Assumptions')}　{t(scenarios[scenario][0],scenarios[scenario][1])}</p>
    <section className="ru-card ru-summary" aria-label={t('三家估值比较','Three-company comparison')}>
      <div className="ru-title"><h3>{scenario==='flat'?t('隐含十年等速增长','Ten-year level growth'):t('前五年隐含收入复合增速','Implied five-year sales CAGR')}</h3>
        <small>{prior.data.date} {prior.data.time} → {current.data.date} {current.data.time} ET</small></div>
      <Table className="ru-main-table ru-mobile" head={[t('公司','Issuer'),t('收盘价 $','Close $'),t('隐含年增速','Implied CAGR'),t('变化 · 百分点','Δ pp'),
        t('已披露毛利份额','Reported share'),t('滚动第五年份额','Rolling year 5')]}
        rows={latest.runs.map((r,i)=>[<button key="name" className="ru-name" onClick={()=>{
          props.setFocus(r.id);document.getElementById('rolling-issuer')?.scrollIntoView({block:'start'})
        }}><Company t={t} id={r.id}/></button>,<Pair key="close" price a={before.runs[i].price} b={r.price}/>,
          <Pair key="growth" a={before.runs[i].growth} b={r.growth}/>,<Delta key="delta" v={r.growth-before.runs[i].growth}/>,
          <Pair key="actual" a={before.years[0].members[i].share} b={latest.years[0].members[i].share}/>,
          <Pair key="fifth" a={before.years[5].members[i].share} b={latest.years[5].members[i].share}/>])}/>
      <div className="ru-stamp">
        <b>{changed.length?t('财报期末有变化','New periods')+'　'+changed.map(x=>x.id.toUpperCase()).join(' · '):t('财报期末相同','Same period ends')}</b>
        <span>{t('合并毛利池','Gross profit pool')}　{bn(before.years[0].total)} → {bn(latest.years[0].total)} {t('十亿美元','USD bn')}</span>
      </div>
      {footnotes[scenario]&&<p className="ru-caption">{footnotes[scenario]} {scenario==='shares'&&<Link url="https://www.sec.gov/Archives/edgar/data/2488/000119312526472370/d171551ds3asr.htm">S-3ASR</Link>}</p>}
      <p className="ru-caption">{t('份额仅限三家公司合并毛利，含博通软件业务。变化以未取整数计算。点击公司查看对应收入与估值。','Consolidated gross profit of these three companies only, including Broadcom software. Deltas use unrounded values. Select a company to inspect the valuation.')}</p>
    </section>
    {valuation&&<IssuerDetail {...props}/>}
    <div className="ru-grid"><ShareComparison {...props}/><Path {...props}/></div>
    {!valuation&&<IssuerDetail {...props}/>}
    <PrintDetails {...props}/>
    {changes&&<section className="ru-card">
      <div className="ru-title"><h3>{t('变化来自哪里？','What drove the change?')}</h3>
        <div className="ru-choice" role="group" aria-label={t('分解指标','Attribution metric')}>
          <button aria-pressed={!attributeShares} onClick={()=>setAttributeShares(false)}>{t('隐含增速','Implied growth')}</button>
          <button aria-pressed={attributeShares} onClick={()=>setAttributeShares(true)}>{t('滚动第五年份额','Year 5 share')}</button>
        </div></div>
      <Table className="ru-mobile" head={[t('公司','Issuer'),t('股价','Price'),t('收入基数','Sales'),t('股数及净债务','Shares & debt'),t('折现时间','Time'),t('合计','Total')]}
        rows={changes.map(c=>{
          const metric=attributeShares?c.share:c.growth
          return [<Company key="name" id={c.id} t={t}/>,...[...metric.parts,metric.total].map((v,j)=><Delta key={j} v={v}/>)]
        })}/>
      <p className="ru-caption">{t('单位为百分点。按 24 种顺序替换四组输入，取平均贡献。份额分解同时包括三家公司的变化。','Contributions in percentage points, averaged over 24 update orders. Share changes reflect all three issuers.')}</p>
    </section>}
    <section className="ru-card ru-evidence">
      <div className="ru-title"><h3>{t('财报与收盘价来源','Financial reports and quotes')}</h3>
        <Link url={catalogURL}>{t('交易所日历','Market calendar')}</Link></div>
      <p className="ru-caption">{t('采用收盘前已公开的最近四季。年内用上一完整财年加本年累计、减上年同期。收盘价不含盘后交易，不做股息复权。','Four quarters available by the close. Annual plus current YTD less prior YTD. Unadjusted regular close.')}</p>
      {current.data.bases.map(base=><EvidenceRow base={base} t={t} key={base.id}/>)}
      <details className="ru-extra"><summary>{t('基准研究','Earlier study')} · {prior.data.date}</summary>
        {prior.data.bases.map(base=><EvidenceRow base={base} t={t} key={base.id}/>)}
      </details>
    </section>
  </>
}


type HistoryProps=Pick<ViewProps,'t'|'focus'|'setFocus'|'current'> & {
  rows:Entry[];select:(row:Entry)=>void;disabled:boolean;label:(row:Entry)=>string
}
function HistoryRows({rows,current,t,focus,setFocus,select,disabled,label}:HistoryProps) {
  const i=tickers.indexOf(focus)
  const data=useMemo(()=>historySeries(rows).reverse(),[rows])
  return <>
    <div className="ru-title">
      <p className="ru-caption">{t('按原始假设复算。星号标出这家公司较前一版滚入了新财季。','Original assumptions. Asterisks mark a new fiscal period versus the previous record.')}</p>
      <div className="ru-choice" role="group" aria-label={t('历史记录公司','History ticker')}>
        {tickers.map(id=><button type="button" key={id} aria-pressed={focus===id} onClick={()=>setFocus(id)}>{id.toUpperCase()}</button>)}
      </div>
    </div>
    <Table className="ru-small ru-mobile"
      head={[t('切换研究日','Choose study'),t('财报期末','Fiscal end'),t('收盘价 $','Close $'),t('收入 · 十亿美元','Sales bn'),
        t('毛利 · 十亿美元','GP bn'),t('隐含增速','Implied CAGR'),t('已披露份额','Reported share'),t('第五年份额','Year 5 share')]}
      rows={data.map(({row,members})=>{
        const m=members[i]
        const name=label(row)
        return [row.id==='original'?name:<button key="date" disabled={disabled} aria-pressed={row.id===current.id}
          onClick={()=>{
            select(row)
            document.querySelector('.ru-controls')?.scrollIntoView({block:'center'})
          }}>{name}</button>,
          m.period+(m.changed?' *':''),number(m.price),bn(m.sales),bn(m.gross),pct(m.growth),pct(m.actual),pct(m.projected)]
      })}/>
  </>
}

export function HistoryPanel(props:HistoryProps) {
  const [open,setOpen]=useState(false)
  return <details className="ru-card ru-history" onToggle={e=>setOpen(e.currentTarget.open)}>
    <summary>{props.t('逐次研究记录','Study history')} · {props.rows.length}</summary>
    {open&&<HistoryRows {...props}/>}
  </details>
}

// Print a complete source table regardless of the disclosure panels open in the browser.
function PrintDetails({current,prior,result,t}:ViewProps) {
  const {latest,scenario}=result
  return <section className="ru-print-only ru-print-data">
    <div className="ru-kicker">Eugene Finance　·　US3　·　{prior.data.date} → {current.data.date}</div>
    <h2>{t('财报、价格与估值依据','Financial inputs and valuation checks')}</h2>
    <section className="ru-card">
      <div className="ru-title"><h3>{t('合并财报与收盘价','Consolidated results and closing prices')}</h3>
        <small>{t('百万美元、百万股、美元 / 股','USD m, shares m, USD per share')}</small></div>
      <Table head={[t('研究日','As of'),t('公司','Issuer'),t('财报期末','Period end'),t('公开日','Filed'),t('收入','Sales'),
        t('毛利','GP'),t('期末股数','Shares'),t('净债务','Net debt'),t('收盘价','Close')]}
        rows={[prior,current].flatMap(study=>study.data.bases.map(b=>[study.data.date,b.id.toUpperCase(),b.end,
          <Link key="filing" url={b.sourceUrl}>{b.available}</Link>,number(b.revenue,0),number(b.grossProfit,0),number(b.shares,0),
          number(b.netDebt,0),<Link key="quote" url={b.quote.sourceUrl}>{number(b.quote.price)}</Link>]))}/>
      <p className="ru-caption">{t('公开日和收盘价可点击查看来源。表中为原始财务基数，情景调整只应用于估值。','Filing dates and prices link to original sources. These are reported inputs, before scenario adjustments.')}</p>
    </section>
    <section className="ru-card">
      <div className="ru-title"><h3>{t('本次四季核对','Latest four quarters')}</h3>
        <small>{t('各季收入 / 毛利，百万美元','Quarterly sales / GP, USD m')}</small></div>
      <Table head={[t('时序','Order'),...current.data.bases.map(b=>b.id.toUpperCase())]}
        rows={[0,1,2,3].map(i=>[t('第 ','#')+(i+1)+t(' 季',''),...current.data.bases.map(b=>{
          const q=b.quarters[i],report=b.reports[i+1]
          return <span key={b.id}><Link url={report.url+(report.incomePage?'#page='+report.incomePage:'')}>{q.end}</Link>{q.derived?'* ': '　'}{number(q.revenue,0)} / {number(q.gross,0)}</span>
        })])}/>
      <p className="ru-caption">{t('星号表示年报减前三季累计。年内用最近年报加本年累计、减上年同期累计。累计法减四季毛利之和（百万美元）','* Annual minus nine months. Annual plus YTD less prior YTD. GP difference against the quarterly sum (USD m)')}
       　{current.data.bases.map(b=>b.id.toUpperCase()+' '+number(b.difference,0)).join('　')}</p>
    </section>
    <section className="ru-card">
      <div className="ru-title"><h3>{t('本次估值复核','Current valuation checks')}</h3><small>{t(scenarios[scenario][0],scenarios[scenario][1])}</small></div>
      <Table head={[t('公司','Issuer'),'WACC',t('目标毛利率','Target GM'),t('第 6–10 年','Years 6–10'),t('永续增长','Terminal g'),
        t('终值占比','TV / EV'),t('代回价格 $','Repriced $'),t('误差 $','Error $')]}
        rows={latest.runs.map(r=>[r.id.toUpperCase(),pct(r.input.wacc),pct(r.input.targetGrossMargin),
          pct(r.input.volumeGrowthYears6to10),pct(r.input.terminalGrowthRate),pct(r.pvTerminalFraction),number(r.repriced,4),number(r.residual,4)])}/>
    </section>
  </section>
}
