import { quoteSource } from './quoteSource';
import { lazy, Suspense, useMemo, useRef, useState, type ChangeEvent } from 'react'
import { Activity, ArrowLeft, ArrowRight, Check, Download, ExternalLink, FileUp, Save } from 'lucide-react'
import { isHistoricalQuote, parseHistoricalQuoteCsv, type HistoricalQuote } from '../utils/researchPrices'
import { loadHistoryQuotes } from '../utils/workspaceBackup'
import { ensure, facts, newYork, type Language } from './contract'
import { batchSummary, readBatchLink, requested, type BatchRequest, type Comparison, type Ticker } from './comparison'
import { assemble, availableQuotes, controls, evaluate, initialForm, type Evaluation, type Form } from './batchModel'
import { canSend, comparisonAddress, downloadBatch, previousValuation, sendBatch } from './batchTransfer'
import { saveComparison } from './batchStorage'
import { readTrack } from './tracking'
import '../workbench.css'
import './preview.css'
import './batch.css'

const TrackPanel = lazy(()=>import('./TrackPanel'))
type T = (cn:string,en:string)=>string
const pct = (v:number) => (100*v).toFixed(2)+'%'
const money = (n:number) => n.toLocaleString('en-US',{maximumFractionDigits:0})
const problem = (x:unknown) => x instanceof Error ? x.message : '无法访问 / Unavailable'
const fieldLabels = (t:T)=>({
  wacc:'WACC',targetGrossMargin:t('目标毛利率','Gross margin'),
  volumeGrowthYears6to10:t('第 6–10 年增速','Growth · Y6–10'),terminalGrowthRate:t('永续增长率','Terminal growth'),
})
const reasons = (t:T)=>({
  annual:t('缺截至当时的完整年报','No eligible annual'),
  quote:t('待补同日报价','Quote required'),
  unsolved:t('搜索范围内无解','No supported solution'),
  invalid:t('核对输入','Check inputs'),
})
function readEntry() {
  try {
    return new URLSearchParams(location.hash.slice(1)).get('ipp')==='track'
      ? {track:readTrack(location.href)} : {batch:readBatchLink(location.href)}
  } catch (err) { return {error:problem(err)} }
}

export default function BatchPreview() {
  const [entry] = useState(readEntry)
  const req = entry.batch ?? entry.track
  const [lang,setLang] = useState<Language>(req?.lang ?? 'zh')
  const t:T = (zh,en)=>lang==='en' ? en : zh
  const back = comparisonAddress(new URL(location.href),undefined,req?.id).href
  return <div className="workbench bridge-preview bp" lang={lang}>
    <header className="wb-header"><div className="ip-frame wb-toolbar">
      <div className="wb-brand"><span className="wb-mark"><Activity size={19}/></span>
        <div><b className="wb-brand-name">{t('公司估值工作台','Company valuation')}</b><span className="wb-brand-caption">Eugene Finance</span></div></div>
      <div className="bp-nav">
        <a className="wb-button" href={"?page=rolling&lang="+lang}>{t("滚动四季","Rolling study")}</a>
        <button className="wb-button wb-button-quiet" onClick={()=>setLang(lang==='en'?'zh':'en')}>{t('EN','中文')}</button>
        <a href={back} className="wb-button"><ArrowLeft size={15}/>{t('回利润池','Back to pool')}</a>
      </div>
    </div></header>
    <main className="ip-frame">
      {entry.error && <section className="ip-intro"><h1>{t('无法打开研究','Invalid research link')}</h1><p role="alert">{entry.error}</p></section>}
      {entry.batch && <PriceForm req={entry.batch} t={t} back={back}/>}
      {entry.track && <Suspense fallback={<p>{t('读取关联快照…','Reading linked snapshots…')}</p>}>
        <TrackPanel req={entry.track} t={t} back={back}/>
      </Suspense>}
    </main>
  </div>
}

function PriceForm({req,t,back}:{req:BatchRequest;t:T;back:string}) {
  const ids = requested(req)
  const [active,pick] = useState<Ticker>(ids[0])
  const [seed] = useState(()=>previousValuation(req))
  const [extra,setExtra] = useState<HistoricalQuote[]>(()=>[
    ...loadHistoryQuotes(),...(seed?.runs.map(run=>run.quote).filter(isHistoricalQuote)??[]),
  ])
  const [choice,select] = useState<Partial<Record<Ticker,number>>>(()=>Object.fromEntries((seed?.runs??[]).map(run=>[
    run.id,availableQuotes(req,run.id,extra).findIndex(q=>q.price===run.quote.price && q.sourceUrl===run.quote.sourceUrl &&
      q.shareBasis===run.quote.shareBasis && Date.parse(q.observedAt)===Date.parse(run.quote.observedAt)),
  ])))
  const [note,setNote] = useState('')
  const [forms,setForms] = useState(()=>{
    const values = {nvda:initialForm('nvda'),amd:initialForm('amd'),avgo:initialForm('avgo')}
    for (const run of seed?.runs??[]) for (const k of controls) values[run.id][k]=String(Number((100*run.input[k]).toFixed(10)))
    return values
  })
  const offers = useMemo(()=>ids.map(id=>availableQuotes(req,id,extra)),[ids,req,extra])
  const evaluations = useMemo(()=>ids.map((id,i)=>{
    const matches = offers[i]
    return evaluate(req,id,forms[id],matches[choice[id] ?? (matches.length===1 ? 0 : -1)])
  }),[req,forms,choice,offers,ids])
  const quotes = offers[ids.indexOf(active)]
  const index = choice[active] ?? (quotes.length===1 ? 0 : -1)
  const quote = quotes[index]
  const chosen = evaluations[ids.indexOf(active)]
  const {row} = chosen
  const run = chosen.status==='priced' ? chosen.run : null
  const multiple = ids.length>1
  const errors = reasons(t)
  const form = forms[active]
  function replaceForm(next:Form) { setForms({...forms,[active]:next}) }
  function unify() {
    setForms({...forms,...Object.fromEntries(ids.map(id=>[id,{...forms[id],wacc:form.wacc}]))})
  }
  async function csv(event:ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    event.target.value=''
    if (!file) return
    try {
      ensure(file.size<=2_000_000,t('文件过大','File too large'))
      const incoming = parseHistoricalQuoteCsv(await file.text())
      ensure(incoming.every(q=>ids.some(id=>id===q.companyId && availableQuotes(req,id,[q])
        .some(x=>x.price===q.price && Date.parse(x.observedAt)===Date.parse(q.observedAt) && x.shareBasis===q.shareBasis && x.sourceUrl===q.sourceUrl))),
        t('含其他公司、错误日期或截止之后的报价。','Issuer, date or cutoff does not match.'))
      setExtra(prev=>[...prev,...incoming])
      select({})
      setNote(t('已临时载入。多份报价请逐家选择。','Loaded for this preview. Select a quote if several match.'))
    } catch(e) { setNote(t('无法导入。'+problem(e),'Import failed. Check the header, duplicate tickers, time, share basis and source.')) }
  }

  return <>
    <div className="ip-intro">
      <div className="ip-kicker">{req.date}　{req.time} ET　 /　{t('历史回放','Historical replay')}　 /　USD</div>
      <h1>{multiple?t('三家公司的股价隐含多快的增长？','What growth do all three prices require?'):
        active.toUpperCase()+' · '+t('股价隐含增长','Implied growth')}</h1>
      {seed && <p className="ip-kicker">{t('已载入上次报价与估值参数','Loaded prior quotes and inputs')} · {seed.resultId.slice(0,8)}</p>}
      <p>{t('锁定同一时点，分别反解前五年收入年增速。选择公司即可调整其假设，原有草稿保持不变。','Each quote implies a five-year revenue CAGR. Select a company to edit its assumptions. Existing drafts stay intact.')}</p>
    </div>
    <div className={'bp-members'+(multiple?'':' bp-one')} aria-label={t('估值标的','Companies')}>
      {evaluations.map(ev=><button type="button" data-testid={'select-'+ev.id} key={ev.id} aria-pressed={active===ev.id} onClick={()=>pick(ev.id)}>
        <span className="bp-top"><b>{ev.id.toUpperCase()}</b>
          <span>{ev.status==='priced'?'$'+ev.run.price.toFixed(2):'—'}</span></span>
        {ev.status==='priced'?<>
          <strong>{pct(ev.run.growth)}</strong>
          <span className="bp-rate">WACC {pct(ev.run.input.wacc)} <i>·</i> {t('毛利率','GM')} {pct(ev.run.input.targetGrossMargin)}</span>
        </>:<span className="bp-gap">{errors[ev.reason]}</span>}
      </button>)}
    </div>
    <Actions key={JSON.stringify([forms,choice,extra])} req={req} rows={evaluations} t={t} back={back}/>
    <section className="ip-grid" aria-label={active.toUpperCase()}>
      <div className="ip-evidence">
        <h2>{active.toUpperCase()}　{t('报价与财报','Price & filing')}</h2>
        {quotes.length>1 && <label className="ip-choices">{t('多份报价，需选择','Choose one quote')}
          <select value={index} onChange={e=>select({...choice,[active]:Number(e.target.value)})}>
            <option value={-1}>—</option>{quotes.map((q,i)=><option key={i} value={i}>{i+1} · ${q.price} · {newYork(Date.parse(q.observedAt)).slice(11)} ET · {new URL(q.sourceUrl).hostname}</option>)}
          </select></label>}
        {quote?<><div className="ip-pair"><span>{t('原报价','Raw price')}</span><strong>${quote.price.toFixed(2)}</strong></div>
          <p>{newYork(Date.parse(quote.observedAt)).replace('T',' ')} ET<br/>{quote.shareBasis}</p>
          <a className="ip-source" href={quoteSource(quote.sourceUrl)} target="_blank" rel="noreferrer">
            {run?.quoteOrigin==='filing' ? t('SEC 收盘价依据','SEC close evidence') : t('报价来源','Quote source')}<ExternalLink size={12}/></a>
          {run && run.price!==quote.price && <p>{t('换算后','Converted')} ${run.price.toFixed(4)} · {run.shareBasis}</p>}</>:
          <p className="ip-warning">{quotes.length?t('请确认报价','Select a quote'):t('没有可用的当日报价。可导入 CSV。','No matching quote. Import CSV.')}</p>}
        {row && <>
          <div className="ip-rule"/>
          <div className="ip-pair"><b>FY{row.fy}</b><span>{row.end}</span></div>
          <div className="ip-pair"><span>{t('收入','Revenue')}</span><b>{money(row.revenue)}</b></div>
          <div className="ip-pair"><span>{t('毛利','Gross profit')}</span><b>{money(row.grossProfit)}</b></div>
          <div className="ip-pair"><span>{t('净债务','Net debt')}</span><b>{row.netDebt===null?'—':money(row.netDebt)}</b></div>
          <div className="ip-pair"><span>{t('股数（百万）','Shares (m)')}</span><b>{row.shares===null?'—':money(row.shares)}</b></div>
          <small>{t('百万美元','USD million')} · {row.shareBasis}</small>
          {row.sources.map(src=><div key={src.accession}><a className="ip-source" href={src.url} target="_blank" rel="noreferrer">10-K · {src.filed}<ExternalLink size={12}/></a></div>)}
          {active==='avgo' && <p>{t('并购 VMware 后，合并范围含基础设施软件。','Results include infrastructure software after VMware.')}</p>}
        </>}
        <details className="ip-method ip-csv" open={!quotes.length}>
          <summary>{t('补充历史报价 CSV','Supply historical CSV')}</summary>
          <p>{t('每家公司一行。使用未复权美元报价、带时区时刻和 HTTPS 来源。','One unadjusted USD quote per company, with timezone and HTTPS source.')}</p>
          <code>ticker,session_date,observed_at,price,share_basis,source_url</code>
          <div className="ip-actions"><label className="wb-button"><FileUp size={14}/>{t('导入报价','Import CSV')}
            <input type="file" className="sr-only" accept=".csv,text/csv" onChange={csv}/></label></div>
        </details>
        {note && <p className="ip-warning" role="status">{note}</p>}
      </div>
      <div className="ip-solver">
        <h2>{active.toUpperCase()}　{t('前五年收入年增速','Revenue CAGR · years 1–5')}</h2>
        {run?<div className="ip-rate"><strong data-testid="active-growth">{pct(run.growth)}</strong>
          <div><span>{t('代回每股价值','Repriced')} <b>${run.repriced.toFixed(4)}</b></span>
          <span>{t('误差','Residual')} <b>{run.residualPerShare.toFixed(5)} USD</b></span></div>
        </div>:chosen.status==='blocked' && <p className="ip-warning" role="alert">{chosen.error || errors[chosen.reason]}</p>}
        <div className="ip-settings">{controls.map(k=><label key={k}>{fieldLabels(t)[k]}
          <span><input type="number" step="0.1" value={form[k]} onChange={e=>replaceForm({...form,[k]:e.target.value})}
            aria-label={fieldLabels(t)[k]} inputMode="decimal"/>%</span></label>)}</div>
        <div className="ip-presets">
          {multiple && <button className="wb-button" onClick={unify} disabled={!form.wacc}>
            {t('三家统一为','Set all to')} {form.wacc}% WACC</button>}
          <button className="ip-reset" onClick={()=>replaceForm(initialForm(active))}>{t('恢复本公司预设','Reset company')}</button>
          {multiple && <button className="ip-source" onClick={()=>setForms({nvda:initialForm('nvda'),amd:initialForm('amd'),avgo:initialForm('avgo')})}>{t('全部恢复','Reset all')}</button>}
        </div>
        {chosen.status==='priced' && <>
          <p>{t('若把前五年收入年增速改为 15%，所需毛利率为 ','At 15% revenue growth, the required margin is ')}
            <b>{chosen.margin===null?t('无解（0–100%）','outside 0–100%'):pct(chosen.margin)}</b></p>
          <details className="ip-method">
            <summary>{t('五年路径与其余假设','Five-year path & other inputs')}</summary>
            <div className="ip-years"><table><thead><tr><th>{t('期','Year')}</th><th>{t('收入','Revenue')}</th><th>{t('毛利','GP')}</th></tr></thead>
              <tbody>{[{year:0,...chosen.run.basis},...chosen.run.path].map(p=><tr key={p.year}><th>{p.year||'FY'+chosen.row.fy}</th><td>{money(p.revenue)}</td><td>{money(p.grossProfit)}</td></tr>)}</tbody>
            </table></div>
            <code className="bp-code">{JSON.stringify(chosen.run.input,null,2)}</code>
          </details>
        </>}
        <p className="ip-method">{t('合并收入模型，求解区间 −30% 至 100%。价格来自历史交易时点，佐证文件可能稍后提交。预设用于情景测算。','Consolidated model, solving from −30% to 100%. Filings may cite an earlier close. Presets are scenario assumptions.')}</p>
      </div>
    </section>
    <footer>{facts.model}　/　{req.version}　/　{req.tape}</footer>
  </>
}

function Actions({req,rows,t,back}:{req:BatchRequest;rows:Evaluation[];t:T;back:string}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [record,setRecord] = useState<Comparison>()
  const [error,setError] = useState('')
  const [enabled,setEnabled] = useState(()=>canSend(req))
  const saved = !!record?.runs[0]?.snapshotId
  const count = rows.filter(x=>x.status==='priced').length
  const mixed = new Set(rows.flatMap(x=>x.status==='priced'?[Date.parse(x.run.quote.observedAt)]:[])).size>1
  const invalid = !count || mixed
  function act(action:'save'|'review'|'send'|'download') {
    setError('')
    try {
      const data = record ?? assemble(req,rows)
      if (action==='save') { setRecord(saveComparison(assemble(req,rows),rows)); return }
      if (!record) setRecord(data)
      if (action==='review') {
        setEnabled(canSend(req))
        dialog.current?.showModal()
      } else if (action==='download') downloadBatch(data)
      else location.assign(sendBatch(data))
    } catch(e) {
      if (action==='send') setEnabled(false)
      setError(problem(e))
    }
  }
  const download = <button className="wb-button" disabled={invalid} onClick={()=>act('download')}><Download size={15}/>{t('下载结果 JSON','Download JSON')}</button>
  return <div className="bp-transfer">
    <div className="ip-actions">
      <button className="wb-button wb-primary" disabled={invalid} onClick={()=>act('review')}>
        {t('带回利润池','Return to pool')}<ArrowRight size={16}/></button>
      <button className="wb-button" onClick={()=>act('save')} disabled={invalid||saved}>
        {saved?<Check size={15}/>:<Save size={15}/>}
        {saved?t('已保存快照','Snapshots saved'):t('保存估值快照','Save snapshots')}{' · '+count}</button>
      {download}
    </div>
    {saved && record ? <p role="status">{t('已关联研究，可在利润池继续跟踪','Saved and ready for follow-up')} · {record.resultId.slice(0,8)}</p>:
      <p>{t('保存快照后可关联新预测。更改假设后可另存一组。','Save snapshots to link new forecasts. Editing creates a separate run.')}</p>}
    {mixed && <p className="ip-warning">{t('报价时刻不同，请选择同一时刻的报价。','Choose observations at the same time.')}</p>}
    {count<rows.length && <p className="ip-warning">{t('结果不全，只能带回有解的公司。三家份额暂停。','Only solved companies can return. Joint shares are unavailable.')}</p>}
    {!enabled && <p className="ip-warning">{t('快捷返回不可用。请下载 JSON，在利润池导入。','Download JSON and import it into the pool. Direct return unavailable.')}</p>}
    {error && <p role="alert" className="ip-warning">{error}</p>}
    <dialog ref={dialog} aria-labelledby="bp-confirm" className="ip-confirm">
      <h2 id="bp-confirm">{t('核对同日估值','Review valuations')}</h2>
      {record && <>
        <p>{batchSummary(record)} · {req.time} ET</p>
        {record.runs.map(r=><div className="ip-pair" key={r.id}><b>{r.id.toUpperCase()}</b><span>${r.price.toFixed(2)}　·　{pct(r.growth)}</span></div>)}
        <p>{t('传送报价与来源、年报编号、假设、误差和五年路径。','Includes quotes, filing IDs, assumptions, residuals and five-year paths.')}</p>
        {!saved && <p>{t('本次未保存估值快照。若要关联预测，请先返回保存。','No saved snapshots. To link forecasts, go back and save first.')}</p>}
        <details><summary>{t('查看传输字段','Inspect data')}</summary><pre>{JSON.stringify(record,null,2)}</pre></details>
        {error && <p role="alert">{error}</p>}
        <div className="ip-actions">
          {enabled?<button className="wb-button wb-primary" onClick={()=>act('send')}>{t('确认带回','Confirm return')}</button>:
            <>{download}<a className="wb-button" href={back}>{t('回利润池导入','Go to import')}</a></>}
          <button className="wb-button" onClick={()=>dialog.current?.close()}>{t('继续调整','Keep editing')}</button>
        </div></>}
    </dialog>
  </div>
}
