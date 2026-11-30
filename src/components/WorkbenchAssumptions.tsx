import { useEffect, useId, useState } from 'react';
import { ForecastInputs } from '../types/financial';
import { validateForecastInputs } from '../utils/dcfSolver';
import { formatCurrency } from '../utils/formatters';

type NumericInput = Exclude<keyof ForecastInputs, 'baseYear' | 'elapsedYears' | 'scenarioWeights' | 'segments' | 'revenueModel' | 'segmentAnchors'>;
const fields: { key: NumericInput; label: string; min: number; max: number; fallback?: number; advanced?: boolean }[] = [
  { key: 'volumeGrowthYears1to5', label: '前五年出货增速', min: -30, max: 100 },
  { key: 'targetGrossMargin', label: '目标毛利率', min: 0, max: 100 },
  { key: 'wacc', label: '资本成本 WACC', min: 1, max: 40 },
  { key: 'terminalGrowthRate', label: '终值增长率', min: 0, max: 12 },
  { key: 'volumeGrowthYears6to10', label: '后五年出货增速', min: -30, max: 100, advanced: true },
  { key: 'aspGrowthYearly', label: '年均单价变化', min: -40, max: 40, advanced: true },
  { key: 'rdRatioOfRevenue', label: '研发 / 收入', min: 0, max: 60, advanced: true },
  { key: 'sgaRatioOfRevenue', label: '销售及管理费用 / 收入', min: 0, max: 60, advanced: true },
  { key: 'capexRatioOfRevenue', label: '资本开支 / 收入', min: 0, max: 60, advanced: true },
  { key: 'depreciationRatioOfRevenue', label: '折旧 / 收入', min: 0, max: 60, fallback: .03, advanced: true },
  { key: 'deltaNwcRatioOfRevenue', label: '营运资本 / 增量收入', min: -40, max: 60, advanced: true },
  { key: 'taxRate', label: '经营税率', min: 0, max: 65, advanced: true },
  { key: 'terminalRoic', label: '终值 ROIC', min: 1, max: 100, fallback: .15, advanced: true },
];

function PercentField({ field, inputs, defaults, onChange }: {
  field: typeof fields[number]; inputs: ForecastInputs; defaults: ForecastInputs; onChange: (inputs: ForecastInputs) => void;
}) {
  const id = useId();
  const value = Number(((inputs[field.key] ?? field.fallback ?? 0) * 100).toFixed(4));
  const defaultValue = Number(((defaults[field.key] ?? field.fallback ?? 0) * 100).toFixed(2));
  const [text, setText] = useState(String(value));
  const [error, setError] = useState('');
  useEffect(() => { setText(String(value)); setError(''); }, [value]);

  function commit(raw: string) {
    const percent = Number(raw);
    if (!raw.trim() || !Number.isFinite(percent) || percent < field.min || percent > field.max) {
      setError(`请输入 ${field.min}% 至 ${field.max}%`);
      return;
    }
    const next = { ...inputs, [field.key]: Number((percent / 100).toFixed(8)) };
    if (next.wacc <= next.terminalGrowthRate || (next.terminalRoic ?? .15) <= next.terminalGrowthRate) {
      setError('终值增长率须低于 WACC 和终值 ROIC');
      return;
    }
    try { validateForecastInputs(next); onChange(next); setError(''); }
    catch { setError('该值无法用于当前模型'); }
  }

  return <div className="wb-field">
    <div className="wb-field-top">
      <label htmlFor={id}>{field.label}</label>
      <div className="wb-number"><input id={id} inputMode="decimal" value={text}
        aria-invalid={!!error} aria-describedby={`${id}-info`}
        onChange={event => setText(event.target.value)} onBlur={() => commit(text)}
        onKeyDown={event => {
          if (event.key === 'Enter') { event.preventDefault(); commit(text); }
          if (event.key === 'Escape' && error) { event.stopPropagation(); setText(String(value)); setError(''); }
        }} /><span>%</span></div>
    </div>
    <input type="range" aria-label={`${field.label}滑块`} min={Math.min(field.min, value)} max={Math.max(field.max, value)} step="0.1"
      value={value} onChange={event => { setText(event.target.value); commit(event.target.value); }} />
    <p id={`${id}-info`} className={error ? 'wb-field-error' : 'wb-muted'}>{error || `默认 ${defaultValue}% · 范围 ${field.min}% 至 ${field.max}%`}</p>
  </div>;
}

export function WorkbenchAssumptions({ inputs, defaults, onChange, titleId, preview, currentValue, companyId }: {
  inputs: ForecastInputs; defaults: ForecastInputs; onChange: (inputs: ForecastInputs) => void; titleId?: string;
  preview: (inputs: ForecastInputs) => number; currentValue: number; companyId: string;
}) {
  const [advanced, setAdvanced] = useState(false);
  const [edit, setEdit] = useState<{ current: ForecastInputs; pending: ForecastInputs }>();
  const pending = edit?.current === inputs ? edit.pending : inputs;
  const dirty = pending !== inputs && JSON.stringify(pending) !== JSON.stringify(inputs);
  const text = (value: number) => formatCurrency(value, '$', 2);
  const previewValue = dirty ? preview(pending) : currentValue;
  const update = (next: ForecastInputs) => setEdit({ current: inputs, pending: next });
  const id = useId();
  const showPrice = companyId === 'tsla' && (!inputs.revenueModel || inputs.segments?.some(segment => segment.driver === 'volume-price'));
  const visibleFields = fields.filter(field => showPrice || field.key !== 'aspGrowthYearly').map(field => ({
    ...field, label: field.key === 'volumeGrowthYears1to5' || field.key === 'volumeGrowthYears6to10'
      ? field.label.replace('出货增速', inputs.segmentAnchors ? '分部增长调节' : inputs.revenueModel || companyId === 'nvda' ? '收入增长' : '出货增速')
      : field.label,
  }));
  return <section className="wb-assumptions" aria-label="估值假设">
    <header><h2 id={titleId}>估值假设</h2><p className="wb-muted">先预览变化，再应用到当前场景。</p></header>
    {visibleFields.filter(field => !field.advanced).map(field =>
      <PercentField key={field.key} field={field} inputs={pending} defaults={defaults} onChange={update} />)}
    <button className="wb-button wb-button-quiet" type="button" aria-expanded={advanced} aria-controls={id} onClick={() => setAdvanced(!advanced)}>
      {advanced ? '收起高级假设' : '更多假设'}
    </button>
    <div id={id} hidden={!advanced}>{advanced && visibleFields.filter(field => field.advanced).map(field =>
      <PercentField key={field.key} field={field} inputs={pending} defaults={defaults} onChange={update} />)}</div>
    <div className="wb-assumptions-preview">
      <dl><div><dt>当前</dt><dd>{text(currentValue)}</dd></div><div><dt>预览</dt><dd>{text(previewValue)}</dd></div>
        <div><dt>每股变化</dt><dd>{text(previewValue - currentValue)}</dd></div></dl>
      <div className="wb-actions"><button className="wb-button wb-primary" type="button" disabled={!dirty || !Number.isFinite(previewValue)}
        onClick={() => { onChange(pending); setEdit(undefined); }}>应用假设</button>
        {dirty && <button className="wb-button wb-button-quiet" type="button" onClick={() => setEdit(undefined)}>取消修改</button>}</div>
    </div>
  </section>;
}
