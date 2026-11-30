import { DEFAULT_FORECASTS } from '../data/defaultForecasts';
import { AccountingOptions, BasePeriodMode, ForecastInputs } from '../types/financial';
import { validateForecastInputs } from './dcfSolver';
import { defaultResearchPeriod } from './researchData';
import { parseScenario, ScenarioState } from './scenarioState';
import { readResearchSnapshot, ResearchSnapshot } from './researchSnapshots';
import { readRecord, writeRecord } from './workspaceStorage';

export type PriceMode = 'live' | 'filing' | 'custom' | 'historical';
export type BaselineOverride = NonNullable<ScenarioState['override']>;
export interface Draft {
  inputs: ForecastInputs;
  basePeriod: BasePeriodMode;
  priceMode: PriceMode;
  customPrice: number;
  accounting: AccountingOptions;
  override: BaselineOverride | null;
  researchTime?: ScenarioState['researchTime'];
  historicalQuote?: ScenarioState['historicalQuote'];
  pinnedBaselineId?: string;
  implied?: ScenarioState['implied'];
  revisionOf?: string;
}
export interface SavedScenario { id: string; name: string; savedAt: string; state: ScenarioState; archive?: ResearchSnapshot }
export interface CompanyWorkspace { draft: Draft; saved: SavedScenario[]; reference: Draft; selectedId?: string; past: Draft[] }
const STORAGE = 'valuation-workbench-v1';
export const companyWorkspaceKey = (companyId: string) => `${STORAGE}-${companyId}`;
const accountingDefaults: AccountingOptions = { capitalizeRD: false, rdAmortizationYears: 3, excludeCreditsAndSubsidies: false };

export function defaultDraft(companyId: string, price: number): Draft {
  return {
    inputs: DEFAULT_FORECASTS[companyId], basePeriod: defaultResearchPeriod(companyId), priceMode: 'live', customPrice: price,
    accounting: accountingDefaults, override: null,
  };
}

export function snapshotDraft(companyId: string, draft: Draft, price: number): ScenarioState {
  return { version: 2, companyId, basePeriod: draft.basePeriod, price, inputs: draft.inputs,
    accounting: draft.accounting, override: draft.override, baselineId: draft.pinnedBaselineId,
    researchTime: draft.researchTime, historicalQuote: draft.historicalQuote, implied: draft.implied, revisionOf: draft.revisionOf };
}

export function draftFromSnapshot(snapshot: ScenarioState): Draft {
  return { inputs: snapshot.inputs, basePeriod: snapshot.basePeriod, priceMode: snapshot.historicalQuote ? 'historical' : 'custom',
    customPrice: snapshot.price, accounting: snapshot.accounting, override: snapshot.override ?? null, researchTime: snapshot.researchTime,
    historicalQuote: snapshot.historicalQuote, pinnedBaselineId: snapshot.baselineId, implied: snapshot.implied, revisionOf: snapshot.revisionOf };
}

export function sameDraft(a: Draft, b: Draft) {
  return JSON.stringify(a) === JSON.stringify(b);
}

function readDraft(value: unknown, companyId: string): Draft | null {
  if (!value || typeof value !== 'object') return null;
  const draft = value as Draft;
  if (!['live', 'filing', 'custom', 'historical'].includes(draft.priceMode)) return null;
  if (draft.researchTime && !['custom', 'historical'].includes(draft.priceMode)) return null;
  if (!draft.researchTime && draft.priceMode === 'historical') return null;
  const parsed = parseScenario(JSON.stringify(snapshotDraft(companyId, draft, draft.customPrice)));
  return parsed ? { ...draftFromSnapshot(parsed), priceMode: draft.priceMode } : null;
}

export function readCompanyWorkspace(raw: string, companyId: string, defaultPrice: number): CompanyWorkspace {
  const stored = JSON.parse(raw) as Partial<CompanyWorkspace>;
  const draft = readDraft(stored.draft, companyId);
  if (!draft || !Array.isArray(stored.saved)) throw new Error('场景工作区数据不完整。');
  const ids = new Set<string>();
  const saved = stored.saved.map(item => {
    const state = item && parseScenario(JSON.stringify(item.state));
    if (!item || typeof item.id !== 'string' || !item.id || ids.has(item.id)
      || typeof item.name !== 'string' || !Number.isFinite(Date.parse(item.savedAt)) || !state || state.companyId !== companyId) {
      throw new Error('已保存场景的标识、版本或归属无效。');
    }
    const archive = readResearchSnapshot(item.archive, companyId);
    if (item.archive !== undefined && (!archive || archive.baseline.id !== state.baselineId
      || archive.modelVersion !== state.modelVersion || archive.price.price !== state.price)) {
      throw new Error('场景原始结果与估值口径不匹配。');
    }
    ids.add(item.id);
    return { ...item, state, archive };
  });
  return { draft, saved, reference: readDraft(stored.reference, companyId) ?? defaultDraft(companyId, defaultPrice),
    selectedId: saved.some(item => item.id === stored.selectedId) ? stored.selectedId : undefined, past: [] };
}

export function loadWorkspace(companyId: string, price: number): CompanyWorkspace {
  const initial = defaultDraft(companyId, price);
  try {
    const raw = readRecord(companyWorkspaceKey(companyId));
    if (raw) return readCompanyWorkspace(raw, companyId, price);
    const legacy = localStorage.getItem(`user_filing_override_v45_${companyId}`);
    if (legacy) {
      const override = JSON.parse(legacy) as BaselineOverride;
      if (readDraft({ ...initial, override }, companyId)) initial.override = override;
    }
  } catch { /* A broken cache must not prevent the workbench from opening. */ }
  return { draft: initial, saved: [], reference: initial, past: [] };
}

export function persistWorkspace(companyId: string, workspace: CompanyWorkspace, lastRead?: string | null) {
  if (lastRead) {
    try { readCompanyWorkspace(lastRead, companyId, workspace.draft.customPrice); }
    catch { throw new Error('已有场景暂无法读取。可先导出工作区保留原始数据。'); }
  }
  const { past, ...persisted } = workspace;
  const key = companyWorkspaceKey(companyId);
  const value = JSON.stringify(persisted);
  writeRecord(key, value, lastRead);
  return value;
}

export function changeDraft(workspace: CompanyWorkspace, next: Draft): CompanyWorkspace {
  validateForecastInputs(next.inputs);
  if (sameDraft(workspace.draft, next)) return workspace;
  return { ...workspace, draft: next, past: [...workspace.past.slice(-39), workspace.draft] };
}
