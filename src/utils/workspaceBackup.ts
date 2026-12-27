import { comparisonKey, linkedSnapshots, readComparisons } from '../industry/batchStorage';
import { equalRecord } from '../industry/contract';
import { COMPANIES } from '../data/companies';
import { previewLedgerImport, readLedgerEntries } from './forecastLedger';
import { HistoricalQuote, isHistoricalQuote } from './researchPrices';
import { companyWorkspaceKey, readCompanyWorkspace } from './workbenchState';
import { readRecord, readWorkspaceRecords, writeWorkspaceRecords } from './workspaceStorage';

export const quotesKey = 'workbench-historical-quotes-v1';
export const ledgerKey = (companyId: string) => `structured-ledger-v2-${companyId}`;
export const ledgerDraftKey = (companyId: string) => `${ledgerKey(companyId)}-draft`;
export const segmentDraftKey = (companyId: string) => `workbench-segment-draft-${companyId}`;
export const reportedDriverDraftKey = (companyId: string) => `workbench-reported-draft-${companyId}`;
const companyKeys = (companyId: string) => [companyWorkspaceKey(companyId), ledgerKey(companyId), ledgerDraftKey(companyId),
  segmentDraftKey(companyId), reportedDriverDraftKey(companyId)];
const knownKeys = [...COMPANIES.flatMap(company => companyKeys(company.id)), quotesKey, comparisonKey];

export type DriverDrafts = Record<string, { fields: Record<string, string>; price: string }>;

export function readDriverDrafts(raw: string | null): DriverDrafts {
  const stored = JSON.parse(raw || '{}') as DriverDrafts;
  if (!stored || typeof stored !== 'object' || Array.isArray(stored)
    || Object.entries(stored).some(([id, draft]) => id.length > 200 || !draft || typeof draft.price !== 'string'
      || draft.price.length > 50 || !draft.fields || typeof draft.fields !== 'object' || Array.isArray(draft.fields)
      || Object.values(draft.fields).some(value => typeof value !== 'string' || value.length > 50))) {
    throw new Error('披露分部草稿含无效字段。');
  }
  return stored;
}

function readQuotes(value: unknown): HistoricalQuote[] {
  if (!Array.isArray(value) || !value.every(isHistoricalQuote)) throw new Error('历史价格记录格式无效。');
  const keys = value.map(quote => `${quote.companyId}:${quote.sessionDate}`);
  if (new Set(keys).size !== keys.length) throw new Error('历史价格含重复交易日。');
  return value;
}

export function loadHistoryQuotes() {
  try { return readQuotes(JSON.parse(readRecord(quotesKey) || '[]')); }
  catch { return []; }
}

function validateAuxiliary(key: string, data: unknown) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('草稿格式无效。');
  const stored = data as Record<string, unknown>;
  if (key.startsWith('workbench-segment')) {
    if (Object.values(stored).some(value => {
      const item = value as { growth: number; margin: number } | null;
      return !item || ![item.growth, item.margin].every(Number.isFinite);
    })) throw new Error('分部草稿含无效参数。');
  } else if (Object.values(stored).some(value => typeof value !== 'string' || value.length > 3000)) {
    throw new Error('预测草稿含无效字段。');
  }
}

export function exportWorkspace() {
  const { records } = readWorkspaceRecords(knownKeys);
  return JSON.stringify({ schema: 1, exportedAt: new Date().toISOString(), records: Object.fromEntries(
    Object.entries(records).filter((entry): entry is [string, string] => entry[1] !== null)
  ) }, null, 2);
}

export function previewWorkspaceRestore(raw: string) {
  if (raw.length > 8 * 1024 * 1024) throw new Error('请导入不超过 8 MB 的工作区备份。');
  const incoming = JSON.parse(raw) as { schema: number; records: Record<string, string> };
  if (!incoming || incoming.schema !== 1 || !incoming.records || typeof incoming.records !== 'object'
    || Array.isArray(incoming.records)
    || Object.entries(incoming.records).some(([key, value]) => !knownKeys.includes(key) || typeof value !== 'string')) {
    throw new Error('工作区备份格式不符。');
  }
  const baseline = readWorkspaceRecords(knownKeys);
  const changes: Record<string, string> = {};
  const conflicts: string[] = [];
  let additions = 0;
  let duplicates = 0;
  for (const [key, rawValue] of Object.entries(incoming.records)) {
    const prior = baseline.records[key];
    const company = COMPANIES.find(company => companyKeys(company.id).includes(key));
    if (key === comparisonKey) {
      const existing = readComparisons(prior);
      const incomingBatches = readComparisons(rawValue);
      const add = incomingBatches.filter(batch => {
        const known = existing.find(x=>x.resultId === batch.resultId);
        if (!known) return true;
        if (equalRecord(known,batch)) duplicates++;
        else conflicts.push('同日研究 ' + batch.resultId);
        return false;
      });
      if (add.length) changes[key] = JSON.stringify([...existing,...add]);
      additions += add.length;
    } else if (key === quotesKey) {
      const existing = readQuotes(JSON.parse(prior || '[]'));
      const newQuotes = readQuotes(JSON.parse(rawValue));
      const already = new Map(existing.map(quote => [`${quote.companyId}:${quote.sessionDate}`, quote]));
      const add = newQuotes.filter(quote => {
        const id = `${quote.companyId}:${quote.sessionDate}`;
        const previous = already.get(id);
        if (!previous) return true;
        if (JSON.stringify(previous) === JSON.stringify(quote)) duplicates++;
        else conflicts.push(`价格 ${id}`);
        return false;
      });
      additions += add.length;
      if (add.length) changes[key] = JSON.stringify([...existing, ...add]);
    } else if (company && key === companyWorkspaceKey(company.id)) {
      const next = readCompanyWorkspace(rawValue, company.id, company.currentStockPrice);
      if (prior === null) {
        changes[key] = rawValue;
        additions += next.saved.length + 1;
      } else {
        const current = readCompanyWorkspace(prior, company.id, company.currentStockPrice);
        const byId = new Map(current.saved.map(item => [item.id, item]));
        const add = next.saved.filter(item => {
          const previous = byId.get(item.id);
          if (!previous) return true;
          if (JSON.stringify(previous) === JSON.stringify(item)) duplicates++;
          else conflicts.push(`${company.ticker} 场景 ${item.name}`);
          return false;
        });
        if (JSON.stringify(next.draft) === JSON.stringify(current.draft)) duplicates++;
        else conflicts.push(`${company.ticker} 当前场景草稿`);
        if (add.length) changes[key] = JSON.stringify({ ...current, saved: [...current.saved, ...add] });
        additions += add.length;
      }
    } else if (company && key === ledgerKey(company.id)) {
      const next = readLedgerEntries(JSON.parse(rawValue), company.id);
      const current = readLedgerEntries(JSON.parse(prior || '[]'), company.id);
      const result = previewLedgerImport(current, next);
      if (result.additions.length) changes[key] = JSON.stringify([...result.additions, ...current]);
      additions += result.additions.length;
      duplicates += result.duplicates;
      conflicts.push(...result.conflicts.map(item => `${company.ticker} 预测 ${item.metric}`));
    } else {
      if (key.startsWith('workbench-reported-draft')) readDriverDrafts(rawValue);
      else validateAuxiliary(key, JSON.parse(rawValue));
      if (prior === null) { changes[key] = rawValue; additions++; }
      else if (prior === rawValue) duplicates++;
      else conflicts.push(`${company?.ticker ?? ''} ${key.startsWith('structured-ledger') ? '预测草稿' : '分部草稿'}`);
    }
  }
  if (changes[comparisonKey]) {
    const existing = readComparisons(baseline.records[comparisonKey]);
    const linked = readComparisons(changes[comparisonKey]).slice(existing.length).filter(batch => {
      try { linkedSnapshots(batch,key=>changes[key] ?? baseline.records[key]); return true; }
      catch { additions--; conflicts.push('同日研究缺少配套快照 ' + batch.resultId); return false; }
    });
    if (linked.length) changes[comparisonKey] = JSON.stringify([...existing,...linked]);
    else delete changes[comparisonKey];
  }
  return { baseline, changes, additions, duplicates, conflicts };
}

export function restoreWorkspace(preview: ReturnType<typeof previewWorkspaceRestore>) {
  if (preview.additions) writeWorkspaceRecords(preview.changes, preview.baseline);
}
