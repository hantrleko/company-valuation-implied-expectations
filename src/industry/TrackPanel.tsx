import { useRef, useState, type FormEvent } from 'react'
import { ArrowRight, Download, Lock } from 'lucide-react'
import { getEvidenceHistory, getFirstPublishedAt, getRangeOutcome, type LedgerEntry } from '../utils/forecastLedger'
import { newYork } from './contract'
import type { Comparison, Ticker } from './comparison'
import { findBatch } from './batchStorage'
import { canSend, downloadBatch, sendBatch } from './batchTransfer'
import { ledgerAt, linkedUpdate, linkForecast, logEvidence, reviewThesis, type Ledger } from './ledgerLink'
import { type Conclusion, type TrackRequest, type Update } from './tracking'

type T = (zh:string,en:string)=>string
const msg = (e:unknown)=>e instanceof Error?e.message:'保存失败 / Cannot save'
const displayET = (s:string)=>newYork(Date.parse(s)).replace('T',' ')+' ET'
const values = (e:FormEvent<HTMLFormElement>)=>{
  e.preventDefault()
  const data = new FormData(e.currentTarget)
  return (key:string)=>String(data.get(key)??'').trim()
}
function start(req:TrackRequest) {
  try {
    const batch = findBatch(req.resultId)
    const ledgers = batch.runs.map(run=>ledgerAt(batch,run.id))
    return {batch,ledgers}
  } catch (e) { return {error:msg(e)} }
}
export default function TrackPanel({req,t,back}:{req:TrackRequest;t:T;back:string}) {
  const [state] = useState(()=>start(req))
  if (!state.batch || !state.ledgers) return <div className="ip-intro"><h1>{t("恢复关联快照","Restore linked snapshots")}</h1>
    <p role="alert" className="ip-warning">{state.error}</p>
    <a className="ip-source" href="./?page=research&ticker=NVDA" target="_blank" rel="noreferrer">{t("在新标签页导入估值工作区备份","Restore the valuation workspace in a new tab")} ↗</a>
    <div className="ip-actions"><button className="wb-button" onClick={()=>location.reload()}>{t("恢复后重新读取","Reload after restore")}</button></div></div>
  return <Tracking batch={state.batch} initial={state.ledgers} req={req} t={t} back={back}/>
}

function Tracking({req,t,batch,initial,back}:{req:TrackRequest;t:T;batch:Comparison;initial:Ledger[];back:string}) {
  const [ledgers,setLedgers] = useState(initial)
  const [active,pick] = useState<Ticker>(initial[0].id)
  const [status,notify] = useState('')
  const [error,fail] = useState('')
  const [packet,setPacket] = useState<Update>()
  const modal = useRef<HTMLDialogElement>(null)
  const [enabled,setEnabled] = useState(false)
  const ledger = ledgers.find(l=>l.id===active)!
  const records = ledgers.reduce((n,l)=>n+l.linked.length,0)
  const commit = (fn:()=>Ledger, success:string, form:HTMLFormElement) => {
    fail(''); notify('')
    try {
      const next = fn()
      setLedgers(ledgers.map(row=>row.id===active?next:row))
      notify(success)
      setPacket(undefined)
      form.reset()
    } catch (e) { fail(msg(e)) }
  }
  function freeze(e:FormEvent<HTMLFormElement>) {
    const get = values(e)
    commit(()=>linkForecast(ledger,get('period'),Number(get('lower')),Number(get('upper')),get('deadline')),
      t('已按当前时间封存。','Frozen at the current time.'),e.currentTarget)
  }
  function send(action:'open'|'file'|'confirm') {
    fail('')
    try {
      if (action==='open') {
        const next = linkedUpdate(batch,req)
        setPacket(next)
        setEnabled(canSend(req))
        modal.current?.showModal()
      } else if (packet && action==='file') downloadBatch(packet)
      else if (packet) location.assign(sendBatch(packet,batch))
    } catch (e) { setEnabled(false); fail(msg(e)) }
  }
  return <>
    <div className="ip-intro">
      <div className="ip-kicker">{t('原研究','Original case')}　{batch.request.date} {batch.request.time} ET　/　{batch.resultId.slice(0,8)}</div>
      <h1>{t('预测与披露复核','Forecasts & disclosures')}</h1>
      <p>{t('预测按当前时间封存，原估值保持不变。只有封存早于截止，且截止不晚于首次公开，才计入命中。','New forecasts use the current clock. Scoring requires a freeze before the deadline and publication at or after it. The original valuation stays fixed.')}</p>
    </div>
    <div className="bp-members">{ledgers.map(l=><button key={l.id} aria-pressed={l.id===active} onClick={()=>{pick(l.id);fail('');notify('')}}>
      <span className="bp-top"><b>{l.id.toUpperCase()}</b><span>{l.linked.length} {t('条','linked')}</span></span>
      <span className="bp-rate">{t('快照','Snapshot')} · {l.snapshotId.slice(0,8)}</span>
    </button>)}</div>
    <div className="ip-actions">
      <button className="wb-button wb-primary" disabled={!records} onClick={()=>send('open')}>
        {t('预览并带回复核','Review and return')} · {records} <ArrowRight size={16}/></button>
      {status && <p role="status">{status}</p>}
    </div>
    {error && <p className="ip-warning" role="alert">{error}</p>}
    <div className="ip-grid bp-track" key={active}>
      <form className="ip-evidence" onSubmit={freeze}>
        <h2>{active.toUpperCase()} · {t('新建未来预测','New forecast')}</h2>
        <p>{t('下一目标季度合并 GAAP 毛利率，单位为百分比。请填写实际判断，系统不会预填模型值。','Set an independent range for consolidated quarterly GAAP gross margin in percent.')}</p>
        <label>{t('目标季度末','Target quarter end')}<input type="date" name="period" required/></label>
        <div className="bp-fields">
          <label>{t('下限 %','Lower %')}<input type="number" name="lower" required step="any" min="-100" max="100"/></label>
          <label>{t('上限 %','Upper %')}<input type="number" name="upper" required step="any" min="-100" max="100"/></label>
        </div>
        <label>{t('封存截止时间（美东）','Deadline (ET)')}<input name="deadline" type="datetime-local" required/></label>
        <div className="ip-actions"><button className="wb-button"><Lock size={14}/>{t('封存新预测','Freeze new forecast')}</button></div>
        <small>{t('每次封存新增一条。原区间、证据和复核保留在估值台账本中。','Every freeze adds a new record to the original company ledger.')}</small>
      </form>
      <section className="ip-solver">
        <h2>{t('已关联的预测','Linked forecasts')}</h2>
        {!ledger.linked.length && <p>{t('此快照暂无预测。历史季度复核可回到利润池查看。','No forecasts linked yet. Historical checks are available in the pool.')}</p>}
        {ledger.linked.map(e=><Forecast key={e.id} entry={e} t={t} commit={commit} ledger={ledger}/>)}
      </section>
    </div>
    <footer>{batch.resultId} · {ledger.snapshotId}</footer>
    <dialog className="ip-confirm" aria-labelledby="track-title" ref={modal}>
      <h2 id="track-title">{t('确认发送关联记录','Review linked records')}</h2>
      <p>{t('仅含这组快照的预测区间、封存时间、来源、实际值、更正及复核文字。','Includes linked ranges, dates, sources, actuals, corrections and review text for this case only.')}</p>
      <details><summary>{t('完整记录','All fields')} · {packet?.entries.length}</summary><pre>{JSON.stringify(packet,null,2)}</pre></details>
      {error && <p role="alert">{error}</p>}
      <div className="ip-actions">
        {enabled?<button className="wb-button wb-primary" onClick={()=>send('confirm')}>{t('确认带回复核','Confirm update')}</button>:
          <a className="wb-button" href={back}>{t('回利润池导入','Go to import')}</a>}
        <button className="wb-button" onClick={()=>send('file')}><Download size={14}/>{t('下载复核 JSON','Download review')}</button>
        <button className="wb-button" onClick={()=>modal.current?.close()}>{t('取消','Cancel')}</button>
      </div>
    </dialog>
  </>
}

function Forecast({entry:e,t,ledger,commit}:{entry:LedgerEntry;t:T;ledger:Ledger;commit:(fn:()=>Ledger,msg:string,form:HTMLFormElement)=>void}) {
  const outcome = getRangeOutcome(e)
  const labels = {pending:t('待披露','Pending'),within:t('区间内','Within'),below:t('低于区间','Below'),
    above:t('高于区间','Above'),ineligible:t('不计分','Ineligible'),unverified:t('首次时间待核','Unverified')}
  const thesis = {supported:t('支持','Supported'),falsified:t('反驳','Falsified'),inconclusive:t('证据不足','Inconclusive')}
  const first = getFirstPublishedAt(e)
  function evidence(event:FormEvent<HTMLFormElement>) {
    const get = values(event)
    commit(()=>logEvidence(ledger,e.id,Number(get('actual')),get('url'),get('published'),get('reason')),
      t('证据已追加。','Evidence added.'),event.currentTarget)
  }
  function review(event:FormEvent<HTMLFormElement>) {
    const get = values(event)
    commit(()=>reviewThesis(ledger,e.id,get('verdict') as Conclusion,get('note')),
      t('复核已追加。','Review added.'),event.currentTarget)
  }
  return <article className="bp-forecast">
    <div className="ip-pair"><b>{e.period} · {e.lower}–{e.upper}{e.unit}</b><strong>{labels[outcome]}</strong></div>
    <p>{e.metric} · {e.id.slice(0,8)}</p>
    <p>{t('封存','Frozen')} {displayET(e.frozenAt)}<br/>{t('截止','Deadline')} {displayET(e.deadline)}</p>
    {first && <p>{t('首次公开','First public')} {displayET(first)}</p>}
    {getEvidenceHistory(e).map((item,index)=><p key={index}>
      <a className="ip-source" href={item.sourceUrl} target="_blank" rel="noreferrer">#{index+1} · {displayET(item.publishedAt)} · {item.value}{e.unit}</a> {item.correctionReason}
    </p>)}
    {e.thesisReviews?.map((v,i)=><p key={i}>#{v.evidenceCount} · <b>{thesis[v.conclusion]}</b>　{v.note}</p>)}
    <details className="ip-method" open={!e.actual}>
      <summary>{e.actual?t('追加更正','Append correction'):t('录入首次披露','Record first disclosure')}</summary>
      <form onSubmit={evidence}>
        <div className="bp-fields">
          <label>{t('实际值','Actual')} {e.unit}<input type="number" step="any" name="actual" required/></label>
          <label>{t('披露时间（美东）','Published (ET)')}<input type="datetime-local" name="published" required/></label>
        </div>
        <label>{t('原文链接','Source URL')}<input type="url" name="url" placeholder="https://" required maxLength={2000}/></label>
        {e.actual && <label>{t('更正原因','Correction reason')}<input name="reason" maxLength={2000} required/></label>}
        <button className="wb-button">{t('追加披露证据','Add evidence')}</button>
      </form>
    </details>
    {e.actual && <form onSubmit={review} className="ip-method">
      <label>{t('对研究论点的影响','Thesis review')}<select name="verdict" defaultValue="inconclusive">
        {Object.entries(thesis).map(([id,label])=><option key={id} value={id}>{label}</option>)}
      </select></label>
      <label>{t('判断依据','Rationale')}<textarea name="note" required maxLength={3000}/></label>
      <button className="wb-button">{t('追加论点复核','Add review')}</button>
    </form>}
  </article>
}
