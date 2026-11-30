import React, { FormEvent, useEffect, useRef, useState } from 'react';
import {
  appendThesisReview, ForecastEvidence, freezeForecast, getEvidenceHistory, getFirstPublishedAt, getRangeOutcome, LedgerEntry,
  PredictionFields, previewLedgerImport, readLedgerBackup, readLedgerEntries, reconcileForecast,
  ThesisConclusion, validatePrediction
} from '../utils/forecastLedger';
import { ledgerDraftKey, ledgerKey } from '../utils/workspaceBackup';
import { readRecord, writeRecord } from '../utils/workspaceStorage';

const card = 'min-w-0 rounded-xl border border-slate-700/80 bg-slate-900/60 p-4 sm:p-5';
const button = 'rounded-lg border border-slate-600 px-3 py-2 text-sm text-slate-100 hover:bg-slate-800 disabled:opacity-50 disabled:cursor-not-allowed';
const primary = 'rounded-lg bg-cyan-300 px-3 py-2 text-sm font-semibold text-slate-950 hover:bg-cyan-200 disabled:opacity-50 disabled:cursor-not-allowed';
const field = 'w-full min-w-0 mt-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 focus:border-cyan-300';
const label = 'block min-w-0 text-xs font-medium text-slate-300';
const outcomes = { pending: '待披露', below: '低于区间', within: '落在区间', above: '高于区间', ineligible: '首次披露早于截止 · 不纳入裁决', unverified: '首次公开时间待核' };
const conclusions: Record<ThesisConclusion, string> = { supported: '支持原假说', falsified: '假说被证伪', inconclusive: '证据不足' };
const timeFormat = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short' });

function displayTime(value: string) { return timeFormat.format(new Date(value)); }
function localInputTime(value: string) {
  const date = new Date(value);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

interface Draft {
  metric: string;
  period: string;
  unit: string;
  lower: string;
  upper: string;
  deadline: string;
  revisionOf?: string;
  snapshotId?: string;
}
export type PredictionSeed = { snapshotId: string; period: string; name: string };
const emptyDraft: Draft = { metric: '', period: '', unit: '', lower: '', upper: '', deadline: '' };

function draftForRevision(entry: LedgerEntry): Draft {
  return { metric: entry.metric, period: entry.period || '', unit: entry.unit, lower: String(entry.lower),
    upper: String(entry.upper), deadline: localInputTime(entry.deadline), revisionOf: entry.id, snapshotId: entry.snapshotId };
}

function readDraft(raw: string | null): Draft {
  try {
    const stored = JSON.parse(raw || 'null');
    if (!stored) return emptyDraft;
    return {
      metric: String(stored.metric ?? ''), period: String(stored.period ?? ''), unit: String(stored.unit ?? ''),
      lower: String(stored.lower ?? ''), upper: String(stored.upper ?? ''), deadline: String(stored.deadline ?? ''),
      revisionOf: typeof stored.revisionOf === 'string' ? stored.revisionOf : undefined,
      snapshotId: typeof stored.snapshotId === 'string' ? stored.snapshotId : undefined,
    };
  } catch { return emptyDraft; }
}

function download(content: string, filename: string, type: string) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function describeError(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

function EvidenceHistory({ evidence, unit }: { evidence: ForecastEvidence[]; unit: string }) {
  return <ol className="space-y-2">
    {evidence.map((item, index) =>
      <li key={index} className="rounded-lg bg-slate-950/60 p-3 text-sm">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className="text-slate-400">{index === 0 ? '原录入证据' : `更正 ${index}`}</span>
          <span className="font-mono text-slate-100">{item.value} {unit}</span>
          <a href={item.sourceUrl} target="_blank" rel="noreferrer" className="text-cyan-300 underline underline-offset-2">打开披露来源</a>
        </div>
        <p className="mt-1 text-xs text-slate-400">披露 {displayTime(item.publishedAt)} · 录入 {displayTime(item.recordedAt)}</p>
        {item.correctionReason && <p className="mt-1 break-words text-slate-300">{item.correctionReason}</p>}
      </li>
    )}
  </ol>;
}

function LedgerRecord({ entry, onRevise, onChange, onSnapshot }: {
  entry: LedgerEntry;
  onRevise: (entry: LedgerEntry) => void;
  onChange: (id: string, update: (row: LedgerEntry) => LedgerEntry, notice: string) => boolean;
  onSnapshot?: (id: string) => void;
}) {
  const [activity, setActivity] = useState<'evidence' | 'thesis' | null>(null);
  const evidence = getEvidenceHistory(entry);
  const firstPublishedAt = getFirstPublishedAt(entry);
  const outcome = getRangeOutcome(entry);
  const latestReview = entry.thesisReviews?.[entry.thesisReviews.length - 1];
  const addEvidence = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const saved = onChange(entry.id, row => reconcileForecast(row, Number(form.get('value')), String(form.get('source')).trim(),
      new Date(String(form.get('published'))).toISOString(), undefined, String(form.get('reason') ?? '')),
    entry.actual ? '更正证据已追加。' : '实际值已记录并按冻结区间裁决。');
    if (saved) setActivity(null);
  };
  const addReview = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const saved = onChange(entry.id, row => appendThesisReview(row, String(form.get('conclusion')) as ThesisConclusion,
      String(form.get('note'))), '假说复盘已单独保存。');
    if (saved) setActivity(null);
  };

  return <article className={card}>
    <div className="flex flex-wrap items-start justify-between gap-2">
      <div className="min-w-0">
        <h3 className="break-words font-semibold">{entry.metric}</h3>
        <p className="mt-1 text-sm text-slate-300">{entry.period || '旧记录 · 未标注期间'} · [{entry.lower}, {entry.upper}] {entry.unit}</p>
      </div>
      <span className="rounded-md border border-slate-600 px-2 py-1 text-xs">{outcomes[outcome]}</span>
    </div>
    <p className="mt-2 text-xs text-slate-400">截止 {displayTime(entry.deadline)} · 冻结 {displayTime(entry.frozenAt)}</p>
    {entry.actual && <p className="mt-1 text-xs text-slate-400">首次公开 {firstPublishedAt ? displayTime(firstPublishedAt) : '待核'} · 当前证据披露 {displayTime(entry.actual.publishedAt)}</p>}
    <details className="mt-1 text-xs text-slate-400">
      <summary className="cursor-pointer">版本信息</summary>
      <p className="mt-1 break-all">版本 {entry.id}{entry.revisionOf && ` · 修订自 ${entry.revisionOf}`}</p>
      {entry.snapshotId && <button className="wb-button wb-button-quiet mt-2" type="button" onClick={() => onSnapshot?.(entry.snapshotId!)}>查看关联估值原版</button>}
    </details>
    <div className="mt-4 flex flex-wrap gap-2">
      <button type="button" className={button} onClick={() => onRevise(entry)}>修订预测</button>
      <button type="button" className={button} aria-expanded={activity === 'evidence'} onClick={() => setActivity(activity === 'evidence' ? null : 'evidence')}>{entry.actual ? '追加更正' : '录入披露证据'}</button>
      {entry.actual && <button type="button" className={button} aria-expanded={activity === 'thesis'} onClick={() => setActivity(activity === 'thesis' ? null : 'thesis')}>复盘核心假说</button>}
    </div>
    {activity === 'evidence' && <form onSubmit={addEvidence} className="mt-4 grid grid-cols-1 items-end gap-3 border-t border-slate-700 pt-4 sm:grid-cols-2 lg:grid-cols-3">
      <label className={label}>实际值（{entry.unit}）<input className={field} name="value" type="number" step="any" required /></label>
      <label className={label}>原始披露链接<input className={field} name="source" type="url" placeholder="https://" required /></label>
      <label className={label}>{entry.actual ? '更正披露时间' : '首次公开时间'}（本地时区）<input className={field} name="published" type="datetime-local" required /></label>
      {entry.actual && <label className={`${label} sm:col-span-2`}>更正原因<input className={field} name="reason" maxLength={500} required /></label>}
      <button className={`${primary} justify-self-start`} type="submit">{entry.actual ? '保存更正证据' : '保存证据并裁决'}</button>
    </form>}
    {activity === 'thesis' && <form onSubmit={addReview} className="mt-4 space-y-3 border-t border-slate-700 pt-4">
      <label className={label}>复盘结论<select className={field} name="conclusion" defaultValue="inconclusive">
        {Object.entries(conclusions).map(([value, text]) => <option value={value} key={value}>{text}</option>)}
      </select></label>
      <label className={label}>证据如何影响核心假说<textarea rows={3} className={field} name="note" maxLength={2000} required /></label>
      <button className={primary} type="submit">保存假说复盘</button>
    </form>}
    {evidence.length > 0 && <details className="mt-4">
      <summary className="mb-2 cursor-pointer text-sm text-slate-300">证据记录（{evidence.length}） · 当前值 {entry.actual?.value} {entry.unit}</summary>
      <EvidenceHistory evidence={evidence} unit={entry.unit} />
    </details>}
    {latestReview && <details className="mt-3">
      <summary className="mb-2 cursor-pointer text-sm text-slate-300">假说复盘 · {conclusions[latestReview.conclusion]}{latestReview.evidenceCount !== evidence.length && ' · 有更新证据'}</summary>
      <ol className="space-y-2 text-sm text-slate-300">
        {entry.thesisReviews?.map((review, index) => <li key={index} className="break-words rounded-lg bg-slate-950/60 p-3">
          <p>{conclusions[review.conclusion]} · 依据第 {review.evidenceCount} 条证据</p>
          <p className="mt-1 text-xs text-slate-400">{displayTime(review.recordedAt)}</p>
          <p className="mt-1">{review.note}</p>
        </li>)}
      </ol>
    </details>}
  </article>;
}

// Keep the existing per-company storage key. Backups identify the extended record format separately.
export function StructuredLedger(props: { companyId: string; seed?: PredictionSeed; onSnapshot?: (id: string) => void }) {
  return <CompanyLedger key={props.companyId} {...props} />;
}

function CompanyLedger({ companyId, seed, onSnapshot }: { companyId: string; seed?: PredictionSeed; onSnapshot?: (id: string) => void }) {
  const key = ledgerKey(companyId);
  const draftKey = ledgerDraftKey(companyId);
  const load = (raw: string | null = readRecord(key) ?? null) => readLedgerEntries(JSON.parse(raw || '[]'), companyId);
  const [initial] = useState(() => {
    try {
      const raw = readRecord(key);
      return { entries: load(raw), raw, error: '' };
    } catch { return { entries: [], raw: null, error: '账本暂时无法读取，原记录已保留。可导出原始备份检查。' }; }
  });
  const previous = useRef(initial.raw);
  const [initialDraft] = useState(() => {
    try { return readRecord(draftKey) ?? null; } catch { return null; }
  });
  const previousDraft = useRef(initialDraft);
  const [entries, setEntries] = useState<LedgerEntry[]>(initial.entries);
  const [draft, setDraft] = useState<Draft>(() => readDraft(initialDraft));
  const [filter, setFilter] = useState<'all' | 'due' | 'corrected' | 'unverified'>('all');
  const [pendingSeed, setPendingSeed] = useState<PredictionSeed>();
  const [preview, setPreview] = useState<PredictionFields | null>(null);
  const [importDraft, setImportDraft] = useState<{ incoming: LedgerEntry[]; preview: ReturnType<typeof previewLedgerImport> } | null>(null);
  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState(initial.error);
  const formRef = useRef<HTMLFormElement>(null);
  const metricRef = useRef<HTMLInputElement>(null);
  const freezeRef = useRef<HTMLButtonElement>(null);
  const importVersion = useRef(0);

  const updateDraft = (next: Draft) => {
    setDraft(next);
    setPreview(null);
    try {
      const raw = JSON.stringify(next);
      writeRecord(draftKey, raw, previousDraft.current);
      previousDraft.current = raw;
    } catch (failure) { setError(describeError(failure)); }
  };
  const save = (update: (current: LedgerEntry[]) => LedgerEntry[], notice: string) => {
    setError('');
    setFeedback('');
    try {
      const next = update(load(previous.current));
      const raw = JSON.stringify(next);
      writeRecord(key, raw, previous.current);
      previous.current = raw;
      setEntries(next);
      setFeedback(notice);
      return true;
    } catch (err) {
      setError(`保存失败。${describeError(err)}`);
      return false;
    }
  };
  const amend = (id: string, update: (row: LedgerEntry) => LedgerEntry, notice: string) => save(current => {
    if (!current.some(row => row.id === id)) throw new Error('该记录已不存在，请刷新账本。');
    return current.map(row => row.id === id ? update(row) : row);
  }, notice);
  const prior = entries.find(entry => entry.id === draft.revisionOf);
  const textFields = [
    { key: 'metric', label: '预测指标', hint: '例如：季度收入' },
    { key: 'period', label: '预测期间', hint: '例如：FY2027 Q1' },
    { key: 'unit', label: '预测单位', hint: '例如：USD million' },
    { key: 'lower', label: '预测下限' },
    { key: 'upper', label: '预测上限' },
    { key: 'deadline', label: '预测截止时间', hint: '本地时区' }
  ] as const;
  const priorDraft = prior ? draftForRevision(prior) : null;
  const differences = priorDraft ? textFields.filter(item => draft[item.key] !== priorDraft[item.key]) : [];
  const hasDraft = textFields.some(item => draft[item.key].trim() !== '');

  const buildPreview = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError('');
    try {
      const next: PredictionFields = { companyId, metric: draft.metric.trim(), period: draft.period.trim(), unit: draft.unit.trim(),
        lower: Number(draft.lower), upper: Number(draft.upper), deadline: new Date(draft.deadline).toISOString(),
        revisionOf: draft.revisionOf, snapshotId: draft.snapshotId };
      if (!next.period) throw new Error('请填写预测期间。');
      validatePrediction(next);
      setPreview(next);
      requestAnimationFrame(() => freezeRef.current?.focus());
    } catch (err) { setError(describeError(err)); }
  };
  const freeze = () => {
    if (!preview) return;
    const saved = save(current => {
      if (preview.revisionOf && !current.some(row => row.id === preview.revisionOf)) throw new Error('修订的前版不存在。');
      return [freezeForecast(preview), ...current];
    }, '预测已冻结，可在下方查阅。');
    if (saved) { updateDraft(emptyDraft); metricRef.current?.focus(); }
  };
  const revise = (entry: LedgerEntry) => {
    if (draft.revisionOf === entry.id) {
      metricRef.current?.focus();
      return;
    }
    if (hasDraft) {
      setFeedback('');
      setError('请先冻结或清空当前草稿，再打开另一条修订。');
      formRef.current?.scrollIntoView({ block: 'nearest' });
      return;
    }
    updateDraft(draftForRevision(entry));
    setError('');
    metricRef.current?.focus();
    formRef.current?.scrollIntoView({ block: 'nearest' });
  };
  const exportData = (markdown: boolean) => {
    try {
      const current = load();
      const sections = current.map(entry => {
        const evidence = getEvidenceHistory(entry).map(row => `- ${row.value} ${entry.unit} · ${row.publishedAt} · ${row.sourceUrl}${row.correctionReason ? ` · ${row.correctionReason}` : ''}`);
        const reviews = (entry.thesisReviews || []).map(row => `- ${conclusions[row.conclusion]} · 证据 ${row.evidenceCount} · ${row.recordedAt} · ${row.note}`);
        return [`## ${entry.metric}`, `${entry.period || '期间待补'} · [${entry.lower}, ${entry.upper}] ${entry.unit} · ${outcomes[getRangeOutcome(entry)]}`,
          `截止 ${entry.deadline} · 冻结 ${entry.frozenAt} · 首次公开 ${getFirstPublishedAt(entry) || '待核'} · 版本 ${entry.id}${entry.revisionOf ? ` · 修订自 ${entry.revisionOf}` : ''}`,
          ...(entry.snapshotId ? [`关联冻结估值 ${entry.snapshotId}`] : []),
          ...(evidence.length ? ['\n证据历史', ...evidence] : []), ...(reviews.length ? ['\n假说复盘', ...reviews] : [])].join('\n');
      });
      const data = markdown ? `# ${companyId.toUpperCase()} 冻结预测账本\n\n本地时间戳仅用于个人复盘。\n\n${sections.join('\n\n')}`
        : JSON.stringify({ schema: 3, companyId, entries: current }, null, 2);
      download(data, `${companyId}-ledger.${markdown ? 'md' : 'json'}`, markdown ? 'text/markdown' : 'application/json');
      setError('');
      setFeedback('已生成下载文件。');
    } catch (err) { setError(`导出失败。${describeError(err)}`); }
  };
  const prepareImport = async (file: File) => {
    const version = ++importVersion.current;
    setError('');
    setFeedback('');
    setImportDraft(null);
    try {
      if (file.size > 4 * 1024 * 1024) throw new Error('文件超过 4 MB。');
      const incoming = readLedgerBackup(await file.text(), companyId);
      if (version !== importVersion.current) return;
      setImportDraft({ incoming, preview: previewLedgerImport(load(), incoming) });
    } catch (err) {
      if (version === importVersion.current) setError(`导入预览失败。${describeError(err)}`);
    }
  };
  const applyImport = () => {
    if (!importDraft) return;
    const saved = save(current => {
      const refreshed = previewLedgerImport(current, importDraft.incoming);
      const ids = (rows: LedgerEntry[]) => rows.map(row => row.id).join('\n');
      if (ids(refreshed.additions) !== ids(importDraft.preview.additions)
        || ids(refreshed.conflicts) !== ids(importDraft.preview.conflicts)) {
        setImportDraft({ ...importDraft, preview: refreshed });
        throw new Error('账本在预览后发生变化，请核对更新后的预览。');
      }
      return [...current, ...refreshed.additions];
    }, `已导入 ${importDraft.preview.additions.length} 条新记录。`);
    if (saved) setImportDraft(null);
  };

  const seeded = useRef<PredictionSeed>();
  const useSeed = (item: PredictionSeed) => {
    updateDraft({ ...emptyDraft, metric: '营业收入', period: item.period, unit: '百万美元', snapshotId: item.snapshotId });
    setPendingSeed(undefined);
    requestAnimationFrame(() => {
      formRef.current?.scrollIntoView({ block: 'nearest' });
      metricRef.current?.focus({ preventScroll: true });
    });
  };
  useEffect(() => {
    if (!seed || seeded.current === seed) return;
    seeded.current = seed;
    if (hasDraft && draft.snapshotId !== seed.snapshotId) setPendingSeed(seed);
    else if (!hasDraft) useSeed(seed);
    else metricRef.current?.focus();
  }, [seed]);
  const now = Date.now();
  const eligible = entries.filter(entry => ['within', 'below', 'above'].includes(getRangeOutcome(entry))).length;
  const early = entries.filter(entry => getRangeOutcome(entry) === 'ineligible').length;
  const unverified = entries.filter(entry => getRangeOutcome(entry) === 'unverified').length;
  const visible = entries.filter(entry => filter === 'all'
    || (filter === 'due' && !entry.actual && Date.parse(entry.deadline) <= now)
    || (filter === 'corrected' && getEvidenceHistory(entry).length > 1)
    || (filter === 'unverified' && getRangeOutcome(entry) === 'unverified'));
  return <section className="min-w-0 space-y-4" aria-label={`${companyId.toUpperCase()} 预测账本`}>
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div>
        <h2 className="text-lg font-semibold">冻结预测 · {companyId.toUpperCase()}</h2>
        <p className="mt-1 text-sm text-slate-400">按冻结区间复盘预测。证据和修订保留历史版本。</p>
      </div>
      <div className="flex flex-wrap gap-2">
        <button className={button} onClick={() => exportData(false)}>导出 JSON</button>
        <button className={button} onClick={() => exportData(true)}>导出 Markdown</button>
        <label className={`${button} cursor-pointer focus-within:ring-2 focus-within:ring-cyan-300`}>导入备份
          <input className="sr-only" type="file" aria-label="导入账本备份" accept=".json,application/json" onChange={event => {
            const file = event.target.files?.[0];
            if (file) void prepareImport(file);
            event.target.value = '';
          }} />
        </label>
        {initial.error && <button className={button} onClick={() => {
          try { download(readRecord(key) || '[]', `${companyId}-ledger-recovery.json`, 'application/json'); }
          catch { setError('浏览器已阻止访问本地账本。'); }
        }}>下载原始记录</button>}
      </div>
    </div>
    {error && <p role="alert" className="break-words rounded-lg border border-amber-700/60 bg-amber-950/40 p-3 text-sm text-amber-200">{error}</p>}
    {feedback && <p role="status" className="text-sm text-cyan-300">{feedback}</p>}
    {pendingSeed && <div className={card}><p>现有预测草稿仍在。可用「{pendingSeed.name}」的基准预填新草稿。</p>
      <div className="wb-actions mt-2"><button className={button} onClick={() => useSeed(pendingSeed)}>用场景预填</button>
        <button className={button} onClick={() => setPendingSeed(undefined)}>继续当前草稿</button></div></div>}
    {importDraft && <section className={card} aria-label="导入预览">
      <h3 className="font-semibold">导入预览</h3>
      <p className="mt-2 text-sm text-slate-300">新增 {importDraft.preview.additions.length} 条 · 重复 {importDraft.preview.duplicates} 条 · 冲突 {importDraft.preview.conflicts.length} 条</p>
      {importDraft.preview.conflicts.length > 0 && <details className="mt-2 text-sm text-amber-200" open>
        <summary className="cursor-pointer">同编号内容不同，将保留当前记录</summary>
        <ul className="mt-1 max-h-40 space-y-1 overflow-y-auto">
          {importDraft.preview.conflicts.map(row => <li className="break-all" key={row.id}>{row.metric} · {row.id}</li>)}
        </ul>
      </details>}
      <div className="mt-3 flex flex-wrap gap-2">
        <button className={primary} disabled={!importDraft.preview.additions.length} onClick={applyImport}>仅导入新记录</button>
        <button className={button} onClick={() => setImportDraft(null)}>关闭预览</button>
      </div>
    </section>}
    <form className={card} onSubmit={buildPreview} ref={formRef}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">{prior ? `修订 · ${prior.metric}` : '新预测草稿'}</h3>
        {draft.snapshotId && <button type="button" className={button} onClick={() => onSnapshot?.(draft.snapshotId!)}>查看草稿关联估值</button>}
        {(prior || hasDraft) && <button type="button" className={button} onClick={() => {
          updateDraft(emptyDraft);
          setError('');
          metricRef.current?.focus();
        }}>{prior ? '取消修订' : '清空草稿'}</button>}
      </div>
      <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {textFields.map(item => <label className={label} key={item.key}>{item.label}{item.key === 'deadline' && '（本地时区）'}
          <input className={field} ref={item.key === 'metric' ? metricRef : undefined} name={item.key} aria-label={item.label} required
            type={item.key === 'deadline' ? 'datetime-local' : item.key === 'lower' || item.key === 'upper' ? 'number' : 'text'}
            step={item.key === 'lower' || item.key === 'upper' ? 'any' : undefined}
            placeholder={'hint' in item ? item.hint : undefined} maxLength={300} value={draft[item.key]}
            onChange={event => updateDraft({ ...draft, [item.key]: event.target.value })} />
        </label>)}
      </div>
      {priorDraft && <div className="mt-3 rounded-lg bg-slate-950/60 p-3 text-sm text-slate-300">
        <p className="font-medium">相对前版的修改</p>
        {differences.length ? <ul className="mt-1 space-y-1">{differences.map(item => <li className="break-words" key={item.key}>
          {item.label} · {priorDraft[item.key] || '空'} → {draft[item.key] || '空'}
        </li>)}</ul> : <p className="mt-1 text-slate-400">当前与前版相同。</p>}
      </div>}
      {!preview && <button className={`${primary} mt-4`} type="submit">预览并冻结</button>}
      {preview && <section className="mt-4 rounded-lg border border-cyan-800 bg-cyan-950/30 p-3 text-sm" aria-label="冻结预览">
        <p className="font-medium">冻结预览</p>
        <p className="mt-1 break-words">{preview.metric} · {preview.period} · [{preview.lower}, {preview.upper}] {preview.unit}</p>
        <p className="mt-1 text-slate-300">截止 {displayTime(preview.deadline)}。此后披露的实际值按含上下限的区间裁决。</p>
        <p className="mt-1 text-slate-400">冻结后通过新版本修订。浏览器时间戳用于个人复盘。</p>
        <div className="mt-3 flex flex-wrap gap-2">
          <button className={primary} type="button" ref={freezeRef} onClick={freeze}>确认冻结</button>
          <button className={button} type="button" onClick={() => { setPreview(null); metricRef.current?.focus(); }}>返回草稿</button>
        </div>
      </section>}
    </form>
    {entries.length === 0 && !initial.error && <p className="text-sm text-slate-400">本公司还没有冻结预测。</p>}
    {entries.length > 0 && <div className="wb-actions">
      <p className="wb-muted">共 {entries.length} · 有资格 {eligible} · 待对账 {entries.length - eligible - early - unverified}
        {' '}· 过早披露 {early} · 首次公开待核 {unverified}</p>
      <label className="wb-control"><span>查看预测</span><select aria-label="筛选预测" value={filter}
        onChange={event => setFilter(event.target.value as typeof filter)}>
        <option value="all">全部</option><option value="due">已到期未对账</option>
        <option value="corrected">已更正</option><option value="unverified">公开时间待核</option>
      </select></label>
    </div>}
    <div className="space-y-3">{visible.map(entry => <LedgerRecord key={entry.id} entry={entry} onRevise={revise} onChange={amend} onSnapshot={onSnapshot} />)}</div>
  </section>;
}
