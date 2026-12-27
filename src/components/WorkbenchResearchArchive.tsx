import { useMemo, useState } from 'react';
import { FileDown, FileText } from 'lucide-react';
import { downloadDynamicIcBrief } from '../utils/icReportExporter';
import { formatCurrency, formatNumber } from '../utils/formatters';
import { baselineLabel } from '../utils/researchData';
import { compareResearch, ResearchSnapshot } from '../utils/researchSnapshots';
import { exportWorkspace, previewWorkspaceRestore, restoreWorkspace } from '../utils/workspaceBackup';
import { SavedScenario } from '../utils/workbenchState';

const money = (value: number) => formatCurrency(value, '$', 2);

export function SavedResearch({ saved, onOpen, onPrediction }: { saved: SavedScenario[];
  onOpen: (item: SavedScenario) => void; onPrediction: (item: SavedScenario) => void }) {
  const [older, setOlder] = useState('');
  const [newer, setNewer] = useState('');
  const items = saved.filter(item => item.archive).slice().reverse();
  const first = items.find(item => item.id === older);
  const last = items.find(item => item.id === newer);
  const comparison = useMemo(() => {
    if (!first?.archive || !last?.archive || first.id === last.id) return null;
    try { return compareResearch(first.archive, last.archive); } catch { return null; }
  }, [first, last]);
  const picker = (label: string, value: string, onChange: (id: string) => void) => <label className="wb-control"><span>{label}</span>
    <select aria-label={label} value={value} onChange={event => onChange(event.target.value)}>
      <option value="">选择一个已保存场景</option>{items.map(item => <option value={item.id} key={item.id}>{item.name}</option>)}
    </select>
  </label>;
  return <section className="wb-surface wb-saved-research" aria-label="冻结估值报告">
    <h2>冻结估值报告</h2>
    {items.length === 0 ? <p className="wb-muted">保存场景后，这里保留当时的模型、财报和输出。</p> :
      <div className="wb-filing-list">{items.map(item => <article key={item.id}>
        <div><strong>{item.name}</strong><p className="wb-muted">{baselineLabel(item.archive!.baseline)} · {money(item.archive!.summary.valuePerShare)} / 股</p></div>
        <div className="wb-actions">
          <button className="wb-button wb-button-quiet" onClick={() => onOpen(item)}>查看原版</button>
          <button className="wb-button" onClick={() => onPrediction(item)}>创建预测</button>
        </div>
      </article>)}</div>}
    {items.length > 1 && <div className="wb-archive-compare" id="research-comparison">
      <h3>解释两次估值的变动</h3>
      <div className="wb-actions">{picker('原估值报告', older, setOlder)}{picker('新估值报告', newer, setNewer)}</div>
      {comparison ? <>
        <div className="wb-archive-pair">{[first!, last!].map(item => <article key={item.id}>
          <h4>{item.name}</h4><p>{baselineLabel(item.archive!.baseline)} · {item.archive!.modelVersion}</p>
          <strong>{money(item.archive!.summary.valuePerShare)} / 股</strong>
          <p className="wb-wrap">{item.archive!.summary.shareBasis}</p>
          {item.archive!.note && <p className="wb-wrap">{item.archive!.note}</p>}
          <button className="wb-button wb-button-quiet" onClick={() => onOpen(item)}>查看报告原版</button>
        </article>)}</div>
        <details className="wb-data-details">
          <summary>并排展开原报告</summary>
          <div className="wb-archive-pair mt-3">{[first!, last!].map(item => <article key={item.id}>
            <h4>{item.name}</h4><ReportFigures data={item.archive!} />
          </article>)}</div>
        </details>
        <p className="wb-muted">按新版每股口径 {comparison.unit} 比较。各单项基于原假设测算，剩余差额列在共同作用。</p>
        <dl className="wb-attribution">
          {comparison.effects.map(effect => <div key={effect.label}><dt>{effect.label}</dt><dd>{money(effect.amount)}</dd></div>)}
          <div><dt>每股估值总变动</dt><dd>{money(comparison.total)}</dd></div>
        </dl>
      </> : first && last && first.id !== last.id ? <p className="wb-muted">这两个版本的输入无法用当前引擎归因。可各自查看原版。</p> : null}
    </div>}
  </section>;
}

export function ArchivedReport({ item, onRecompute, onPrediction }: { item: SavedScenario;
  onRecompute: () => void; onPrediction: () => void }) {
  if (!item.archive) return <p className="wb-muted">此早期场景只保存了假设和价格。</p>;
  const { archive } = item;
  return <div className="wb-archived-report">
    <h3 className="wb-wrap">{item.name}</h3>
    <p className="wb-muted">原计算 {archive.modelVersion} · 冻结 {item.savedAt} · {archive.baseline.id}</p>
    <ReportFigures data={archive} />
    {archive.note && <p className="wb-wrap">{archive.note}</p>}
    {archive.revisionOf && <p className="wb-muted wb-wrap">上一个场景 {archive.revisionOf}</p>}
    <div className="wb-actions wb-no-print">
      <button className="wb-button wb-primary" onClick={onRecompute}>按当前财报重算</button>
      <button className="wb-button" onClick={onPrediction}>从原版创建预测</button>
      <button className="wb-button" onClick={() => downloadDynamicIcBrief(`${archive.baseline.companyId}-frozen-${item.savedAt.slice(0, 10)}.md`, archive.markdown)}><FileDown size={15} /> 原版 Markdown</button>
      <button className="wb-button" onClick={() => window.print()}><FileText size={15} /> 打印报告</button>
    </div>
  </div>;
}

function ReportFigures({ data }: { data: ResearchSnapshot }) {
  const { valuation, baseline, summary } = data;
  return <>
    <p className="wb-muted">{baselineLabel(baseline)} · 折现日 {summary.date} · {summary.shareBasis} · 输入价 {money(data.price.price)}</p>
    <p>{money(summary.valuePerShare)} 每股基准 DCF · {money(summary.weighted)} 概率加权 · P10–P90 {money(summary.p10)} 至 {money(summary.p90)}</p>
    <p className="wb-muted">净债务 {formatNumber(data.basis.netDebt)} 百万美元 · 期末普通股 {formatNumber(data.basis.shares)} 百万股</p>
    {baseline.fields.totalRevenue.url && <a href={baseline.fields.totalRevenue.url} className="wb-inline-link" target="_blank" rel="noreferrer">财报来源</a>}
    {data.price.historicalQuote && <a href={data.price.historicalQuote.sourceUrl} className="wb-inline-link" target="_blank" rel="noreferrer">价格来源</a>}
    <div className="wb-table-scroll" role="region" aria-label="冻结现金流表" tabIndex={0}><table className="wb-table">
      <thead><tr>{['预测年', '收入', 'FCFF', '折现后 FCFF'].map(label => <th key={label} scope="col">{label}</th>)}</tr></thead>
      <tbody>{valuation.forecastYears.map(year => <tr key={year.year}><th scope="row">Y{year.year}</th>
        <td>{formatNumber(year.revenue)}</td><td>{formatNumber(year.fcff)}</td><td>{formatNumber(year.pvFcff)}</td></tr>)}</tbody>
    </table></div>
    <p className="wb-muted">终值现值 {formatNumber(valuation.pvTerminalValue)} 百万美元。</p>
  </>;
}

export function WorkspaceBackup({ onRestored }: { onRestored: () => void }) {
  const [preview, setPreview] = useState<ReturnType<typeof previewWorkspaceRestore>>();
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const exportAll = () => {
    try {
      const url = URL.createObjectURL(new Blob([exportWorkspace()], { type: 'application/json' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = 'valuation-workspace.json';
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setError('');
      setNotice('已导出工作区及同日研究记录。');
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : '工作区导出失败。');
    }
  };
  async function load(file: File) {
    setError(''); setNotice(''); setPreview(undefined);
    try {
      if (file.size > 8 * 1024 * 1024) throw new Error('请导入不超过 8 MB 的工作区备份。');
      setPreview(previewWorkspaceRestore(await file.text()));
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : '工作区预览失败。');
    }
  }
  return <section className="wb-surface wb-workspace-backup" aria-label="公司估值工作区备份">
    <div className="wb-section-top"><div><h2>工作区备份</h2><p className="wb-muted">包含各公司场景、原报告、草稿、预测、历史价格及同日研究关联。利润池的研究笔记需在利润池另存。</p></div>
      <div className="wb-actions">
        <button className="wb-button" onClick={exportAll}>导出工作区</button>
        <label className="wb-button wb-file-button">导入工作区
          <input type="file" accept=".json,application/json" aria-label="导入完整工作区" onChange={event => {
            const file = event.target.files?.[0];
            if (file) void load(file);
            event.target.value = '';
          }} />
        </label>
      </div>
    </div>
    {preview && <div className="wb-import-preview">
      <p>新增 {preview.additions} · 重复 {preview.duplicates} · 冲突 {preview.conflicts.length}</p>
      {preview.conflicts.length > 0 && <ul>{preview.conflicts.map((label, index) => <li key={index}>{label}</li>)}</ul>}
      <div className="wb-actions"><button className="wb-button wb-primary" disabled={!preview.additions} onClick={() => {
        try {
          restoreWorkspace(preview);
          onRestored();
          setPreview(undefined);
          setError('');
          setNotice(`已恢复 ${preview.additions} 项，当前版本已保留。`);
        } catch (failure) {
          setError(failure instanceof Error ? failure.message : '工作区恢复失败。');
        }
      }}>确认合并备份</button><button className="wb-button" onClick={() => setPreview(undefined)}>关闭导入预览</button></div>
    </div>}
    {error && <p role="alert" className="wb-field-error">{error}</p>}
    {notice && <p role="status" className="wb-muted">{notice}</p>}
  </section>;
}
