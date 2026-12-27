import { useMemo, useRef, useState, type ChangeEvent } from 'react'
import { Activity, ArrowLeft, ArrowRight, Check, Download, ExternalLink, FileUp, Save } from 'lucide-react'
import { clockInNewYork, parseHistoricalQuoteCsv, type HistoricalQuote } from '../utils/researchPrices'
import { loadHistoryQuotes } from '../utils/workspaceBackup'
import { ensure, facts, newYork, readLink, type StudyRequest, type StudyResult } from './contract'
import { baselineFor, makeResult, preset, solveStudy, validQuotes, type Settings, type Solution } from './model'
import { canReturn, downloadResult, poolAddress, returnResult, saveSnapshot } from './transfer'
import '../workbench.css'
import './preview.css'

type Label = (cn:string, en:string) => string
const money = (n:number) => n.toLocaleString('en-US',{maximumFractionDigits:0})
const percent = (n:number) => (n * 100).toFixed(2) + '%'
const field = (n:number) => String(+(n * 100).toFixed(5))
// Parse the decimal scale directly. For example 2.8e-2 matches the model's 0.028 exactly.
function rate(v: string) {
  const [mantissa, exponent = '0'] = v.toLowerCase().split('e')
  return Number(mantissa + 'e' + (Number(exponent) - 2))
}
const initial = {
  wacc: field(preset.wacc), targetGrossMargin: field(preset.targetGrossMargin),
  volumeGrowthYears6to10: field(preset.volumeGrowthYears6to10), terminalGrowthRate: field(preset.terminalGrowthRate),
}
function message(e:unknown) { return e instanceof Error ? e.message : '无法继续 / Cannot proceed' }
function getLink() {
  try { return { data: baselineFor(readLink(location.href)) } }
  catch(e) { return { error:message(e) } }
}

export default function IndustryPreview() {
  const [entry] = useState(getLink)
  const info = entry.data
  const t:Label = (zh,en) => info?.request.lang === 'en' ? en : zh
  const back = poolAddress(new URL(location.href),undefined,info?.request.id).href
  return <div className="workbench bridge-preview" lang={info?.request.lang || 'zh'}>
    <header className="wb-header"><div className="ip-frame wb-toolbar">
      <div className="wb-brand">
        <span className="wb-mark"><Activity size={20}/></span>
        <div><b className="wb-brand-name">{t('公司估值工作台','Company valuation')}</b>
          <span className="wb-brand-caption">Eugene Finance</span></div>
      </div>
      <a className="wb-button" href={back}><ArrowLeft size={15}/>{t('退出预览','Exit preview')}</a>
    </div></header>
    {info ? <Preview info={info} t={t} back={back}/> :
      <main className="ip-frame ip-intro">
        <h1>研究链接无法解析 / Invalid research link</h1>
        <p role="alert">{entry.error}</p>
        <a className="wb-button" href={back}>返回利润池重新选择 / Return to the research desk</a>
      </main>}
  </div>
}

function Preview({info,t,back}:{info:ReturnType<typeof baselineFor>;t:Label;back:string}) {
  const { request, target, baseline } = info
  const [quotes,setQuotes] = useState(() => validQuotes(request,loadHistoryQuotes()))
  const [choice,setChoice] = useState(quotes.length === 1 ? 0 : -1)
  const [notice,setNotice] = useState('')
  const [form,setForm] = useState(initial)
  const chosen = quotes[choice]
  const result = useMemo(() => {
    if (!chosen) return null
    try {
      ensure(Object.values(form).every(x => x.trim() && Number.isFinite(Number(x))),t('请填完四项假设。','Complete all four inputs.'))
      const settings = Object.fromEntries(Object.entries(form).map(([key,v]) => [key,rate(v)])) as Settings
      return { run:solveStudy(request,chosen,settings) }
    } catch(e) { return {error:message(e)} }
  },[chosen,form,request,t])
  const run = result?.run
  const output = run?.solved?.output
  const source = target.sources[0]
  const basisLabel = (basis:string) => basis === facts.split.before
    ? t('2024 年拆股前','Pre-split') : t('2024 年拆股后','Post-split')
  const fields: [keyof Settings,string,number,number][] = [
    ['wacc',t('折现率 WACC','WACC'),0,100],
    ['targetGrossMargin',t('目标毛利率','Gross margin'),0,100],
    ['volumeGrowthYears6to10',t('第 6–10 年收入增速','Growth · Y6–10'),-30,100],
    ['terminalGrowthRate',t('永续增长率','Terminal growth'),0,15],
  ]

  async function importQuote(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    try {
      ensure(file.size <= 2_000_000,t('文件超过 2 MB。','File exceeds 2 MB.'))
      const rows = parseHistoricalQuoteCsv(await file.text())
      const merged = validQuotes(request,[...quotes,...rows])
      ensure(merged.length > quotes.length,t('没有新的同日报价。请核对时点、来源或是否已导入。','No new matching quote by the cutoff.'))
      setQuotes(merged)
      setChoice(merged.length === 1 ? 0 : -1)
      setNotice(t('CSV 仅用于本次预览，请自行核实价格来源。','CSV for this preview only. Check the price source.'))
    } catch(e) { setNotice(message(e)) }
  }

  return <main className="ip-frame">
    <div className="ip-intro">
      <div className="ip-kicker">{t('来自半导体利润池','Semiconductor profit pool')}　/　NVDA　·　{request.date} {request.time} ET</div>
      <h1>{t('英伟达股价隐含多高的收入增速？','What revenue growth does NVIDIA’s price imply?')}</h1>
      <p>{t('历史回放采用当前模型预设。调整只在预览中生效，退出或刷新会放弃临时修改。','Historical replay with current defaults. Edits stay in this preview until exit or refresh.')}</p>
    </div>
    <div className="ip-grid">
      <section className="ip-evidence">
        <h2>{t('年报与历史报价','Filing and historical price')}</h2>
        <div className="ip-pair"><span>{t('基期','Base')}</span><strong>FY{target.fy} · {target.end}</strong></div>
        <div className="ip-pair"><span>{t('收入','Revenue')}</span><b>{money(target.revenue)}</b></div>
        <div className="ip-pair"><span>{t('毛利','Gross profit')}</span><b>{money(target.grossProfit)}</b></div>
        <div className="ip-pair"><span>{t('净债务','Net debt')}</span><b>{money(target.netDebt!)}</b></div>
        <div className="ip-pair"><span>{t('期末股数','Period-end shares')}</span><b>{money(target.shares!)}</b></div>
        <p>{t('金额为百万美元，股数为百万股。','USD million and million shares.')}</p>
        <a className="ip-source" target="_blank" rel="noreferrer" href={source.url}>10-K · {source.accession}<ExternalLink size={13}/></a>
        <p>{t('接收于','Accepted')} {target.acceptedAt ? newYork(Date.parse(target.acceptedAt)).replace('T',' ')+' ET' : target.filed}</p>
        <div className="ip-rule"/>
        {quotes.length > 1 && <label className="ip-choices">{t('发现多条报价，请核对来源后选择','Choose one price after reviewing the sources')}
          <select value={choice} onChange={e => setChoice(Number(e.target.value))}>
            <option value={-1}>{t('请选择','Select…')}</option>
            {quotes.map((q,i) => <option key={i} value={i}>{i+1} · ${q.price} USD · {clockInNewYork(q.observedAt)} ET</option>)}
          </select>
          {quotes.map((q,i) => <a className="ip-source" key={i} href={q.sourceUrl} target="_blank" rel="noreferrer">{i+1}. {new URL(q.sourceUrl).hostname} · {basisLabel(q.shareBasis)}<ExternalLink size={12}/></a>)}
        </label>}
        {chosen && <QuoteEvidence quote={chosen} t={t} basisLabel={basisLabel} converted={run?.context.price.price} basis={baseline.shareBasis}/>}
        {!quotes.length && <p className="ip-warning" role="status">{t('研究截止时没有英伟达的同日报价。请导入历史价格 CSV 或返回修改研究日。','No same-day quote by the cutoff. Import a CSV or change the research date.')}</p>}
        <details open={!quotes.length} className="ip-csv">
          <summary>{t('导入历史价格 CSV','Import a historical price CSV')}</summary>
          <p>{t('带时区的观测时间，价格单位为美元。来源须为 HTTPS。','Timestamp with offset, USD price, HTTPS source.')}</p>
          <code>ticker,session_date,observed_at,price,share_basis,source_url</code>
          <p>share_basis = {facts.split.before} / {facts.split.after}</p>
          <label className="wb-button"><FileUp size={15}/>{t('选择 CSV','Choose CSV')}
            <input type="file" accept=".csv,text/csv" onChange={importQuote} className="sr-only"/>
          </label>
          {notice && <p role="status">{notice}</p>}
        </details>
      </section>
      <section className="ip-solver">
        <h2>{t('前五年合并收入年增速','Annual revenue growth · years 1–5')}</h2>
        {output && <p className="ip-mobile-price">FY{target.fy}　·　{t('模型价格','Model price')} ${output.price}　·　{basisLabel(output.shareBasis)}</p>}
        <div className="ip-rate" aria-live="polite">
          <strong data-testid="implied-growth">{output ? percent(output.growth) : '—'}</strong>
          {output && <div>
            <span>{t('代回','Repriced')} <b>${output.repriced.toFixed(4)} USD</b></span>
            <span>{t('每股误差','Residual / share')} <b>{output.residualPerShare.toFixed(4)} USD</b></span>
          </div>}
        </div>
        {result?.error && <p className="ip-warning" role="alert">{result.error}</p>}
        {run && !output && <p className="ip-warning" role="status">{t('−30% 至 100% 内无可用解。请检查价格、折现率和毛利率。','No solution between −30% and 100%. Review the price, WACC and margin.')}</p>}
        {!chosen && <p role="status">{t('等待选择有效报价。','Waiting for a valid quote.')}</p>}
        <div className="ip-settings">
          {fields.map(([key,label,min,max]) => <label key={key}>{label}
            <span><input type="number" min={min} max={max} step="0.1" inputMode="decimal" value={form[key]}
              onChange={e => setForm({...form,[key]:e.target.value})} aria-label={label}/>%</span>
          </label>)}
        </div>
        <div className="ip-presets">
          <span>WACC</span>
          {['8.2','9.2','10.2'].map(v => <button key={v} className="wb-button" aria-pressed={v === form.wacc}
            onClick={() => setForm({...form,wacc:v})}>{v}%</button>)}
          <button className="ip-reset" onClick={() => setForm(initial)}>{t('恢复预设','Reset')}</button>
        </div>
        {output && <p>{t('在这些假设下，第五年毛利为','Implied year-five gross profit is')} <b>{money(output.path[4].grossProfit)}</b> {t('百万美元。','USD million.')}</p>}
        {run?.solved && <Transfer key={JSON.stringify([form,choice,quotes.length])} solution={run.solved} t={t} back={back}/>}
        {run && <details className="ip-method">
          <summary>{t('查看模型口径与另一种反解','Model details and separate margin solution')}</summary>
          <p>{t('固定前五年收入增速 15%，单独反解毛利率','Solving separately for margin at 15% revenue growth')} · <b>{run.context.margin.value == null ? t('0–100% 内无解','No solution in 0–100%') : percent(run.context.margin.value)}</b></p>
          <p>{t('这项结果不参与回传。合并收入模型采用期末股数与净债务，首期现金流按研究日折算。','This separate solve is excluded from the return. Period-end shares and debt, stub-year cash flow.')}</p>
          <p>{t('税率','Tax')} {percent(run.context.inputs.taxRate)} · {t('终值 ROIC','Terminal ROIC')} {percent(run.context.inputs.terminalRoic!)} · {t('已过年数','Elapsed years')} {run.context.inputs.elapsedYears.toFixed(4)}</p>
          <p>{t('研发','R&D')} {percent(run.context.inputs.rdRatioOfRevenue)} · {t('销售管理','SG&A')} {percent(run.context.inputs.sgaRatioOfRevenue)} · {t('资本开支','Capex')} {percent(run.context.inputs.capexRatioOfRevenue)} · {t('折旧','D&A')} {percent(run.context.inputs.depreciationRatioOfRevenue!)} · ΔNWC {percent(run.context.inputs.deltaNwcRatioOfRevenue)}</p>
        </details>}
      </section>
    </div>
    {output && <section className="ip-years">
      <h2>{t('反解后的五年路径','Implied five-year path')} <small>{t('百万美元','USD million')}</small></h2>
      <table>
        <thead><tr><th>{t('模型期','Period')}</th><th>{t('合并收入','Revenue')}</th><th>{t('毛利','Gross profit')}</th><th>{t('毛利率','Margin')}</th></tr></thead>
        <tbody>{[{year:0,...output.basis},...output.path].map(p => <tr key={p.year}>
          <th scope="row">{p.year ? `Y${p.year}` : `FY${request.fy}`}</th>
          <td>{money(p.revenue)}</td><td>{money(p.grossProfit)}</td><td>{percent(p.grossProfit/p.revenue)}</td>
        </tr>)}</tbody>
      </table>
    </section>}
    <footer>{facts.model}　·　{facts.version}　·　{request.cohort}　·　{t('历史复算，不计入预测成绩','Historical replay, excluded from prediction scores')}</footer>
  </main>
}

function QuoteEvidence({quote,t,basisLabel,converted,basis}:{
  quote:HistoricalQuote;t:Label;basisLabel:(b:string)=>string;converted?:number;basis:string
}) {
  return <>
    <div className="ip-pair"><span>{t('历史价格','Historical price')}</span><strong data-testid="historical-price">${quote.price.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:6})}</strong></div>
    <p>{clockInNewYork(quote.observedAt)} ET · {basisLabel(quote.shareBasis)}</p>
    {basis !== quote.shareBasis && converted && <p>{t('换算为','Converted to')} {basisLabel(basis)} · ${converted.toFixed(4)}</p>}
    <a className="ip-source" href={quote.sourceUrl} rel="noreferrer" target="_blank">{t('查看价格出处','Quote evidence')}<ExternalLink size={13}/></a>
    <p>{t('观测时点和证明文件的发布日期可能不同。','The supporting document may postdate the observation.')}</p>
  </>
}

function Transfer({solution,t,back}:{solution:Solution;t:Label;back:string}) {
  const modal = useRef<HTMLDialogElement>(null)
  const [record,setRecord] = useState<StudyResult | null>(null)
  const [error,setError] = useState('')
  const [enabled,setEnabled] = useState(() => canReturn(solution.output.request))
  const request:StudyRequest = solution.output.request
  const act = (action:'review'|'send'|'save'|'download') => {
    setError('')
    try {
      const next = record ?? makeResult(solution)
      setRecord(next)
      if (action === 'review') {
        setEnabled(canReturn(request))
        modal.current?.showModal()
      }
      if (action === 'send') location.assign(returnResult(next))
      if (action === 'save') setRecord(saveSnapshot(solution,makeResult(solution)))
      if (action === 'download') downloadResult(next)
    } catch(e) {
      if (action === 'send') setEnabled(false)
      setError(message(e))
    }
  }
  const errorText = error && <p role="alert" className="ip-warning">{error}</p>
  return <>
    <div className="ip-actions">
      <button className="wb-button wb-primary" onClick={() => act('review')}>{t('带回利润池','Return result')}<ArrowRight size={16}/></button>
      <button className="wb-button" onClick={() => act('download')}><Download size={15}/>{t('下载结果 JSON','Download JSON')}</button>
      <button className="wb-button" disabled={!!record?.snapshotId} onClick={() => act('save')}>
        {record?.snapshotId ? <Check size={15}/> : <Save size={15}/>}
        {record?.snapshotId ? t('快照已保存','Snapshot saved') : t('另存估值快照','Save new snapshot')}
      </button>
    </div>
    {record?.snapshotId && <p role="status">{t('已添加到英伟达的已存情景，原草稿保持不变。','Added to saved NVDA scenarios. Draft preserved.')} · {record.snapshotId.slice(0,8)}</p>}
    {!enabled && <p className="ip-warning">{t('没有同标签页的有效请求。可下载结果 JSON 后在利润池导入。','No active same-tab request. Download JSON and import it into the pool.')}</p>}
    {errorText}
    <dialog ref={modal} aria-labelledby="return-title" className="ip-confirm">
      <h2 id="return-title">{t('确认带回的研究结果','Review this result')}</h2>
      {record && <>
        <p>NVDA · {request.date} {request.time} ET · FY{request.fy}</p>
        <strong>{percent(record.growth)}　·　${record.price}　·　WACC {percent(record.input.wacc)}</strong>
        <p>{t('包含年报版本、报价与来源、有效假设、每股误差、五年路径及关联编号。不会传送其他草稿和笔记。','Includes filing ID, price and source, assumptions, residual, path and identifiers. Other drafts and notes stay private.')}</p>
        <details><summary>{t('查看完整字段','View all fields')}</summary><pre>{JSON.stringify(record,null,2)}</pre></details>
      </>}
      {errorText}
      {!enabled && <p>{t('请求已过期、跨端口或临时存储不可用。请先下载，再回到利润池导入。','Request expired, cross-origin or storage unavailable. Save the file first, then import it in the pool.')}</p>}
      <div className="ip-actions">
        {enabled ? <button className="wb-button wb-primary" onClick={() => act('send')}>{t('确认带回','Confirm return')}</button> :
          <><button className="wb-button wb-primary" onClick={() => act('download')}>{t('保存 JSON','Save JSON')}</button>
            <a className="wb-button" href={back}>{t('回利润池导入','Go to import')}</a></>}
        <button className="wb-button" onClick={() => modal.current?.close()}>{t('继续调整','Edit assumptions')}</button>
      </div>
    </dialog>
  </>
}
