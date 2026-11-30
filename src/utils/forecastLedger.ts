export interface PredictionFields {
  companyId: string;
  metric: string;
  unit: string;
  period?: string;
  lower: number;
  upper: number;
  deadline: string;
  revisionOf?: string;
  snapshotId?: string;
}

export interface ForecastEvidence {
  value: number;
  sourceUrl: string;
  publishedAt: string;
  recordedAt: string;
  correctionReason?: string;
}

export type ThesisConclusion = 'supported' | 'falsified' | 'inconclusive';

export interface ThesisReview {
  conclusion: ThesisConclusion;
  note: string;
  recordedAt: string;
  evidenceCount: number;
}

export interface LedgerEntry extends PredictionFields {
  id: string;
  createdAt: string;
  frozenAt: string;
  actual?: ForecastEvidence;
  firstPublishedAt?: string | null;
  assessment: 'pending' | 'hit' | 'miss' | 'ineligible' | 'unverified';
  evidenceHistory?: ForecastEvidence[];
  thesisReviews?: ThesisReview[];
  archived?: boolean;
}

export type RangeOutcome = 'pending' | 'below' | 'within' | 'above' | 'ineligible' | 'unverified';

export function validatePrediction(draft: PredictionFields, now = new Date().toISOString()) {
  if (!draft.metric.trim() || !draft.unit.trim() || !Number.isFinite(draft.lower) || !Number.isFinite(draft.upper)
    || draft.lower > draft.upper || !validDate(draft.deadline) || Date.parse(draft.deadline) <= Date.parse(now)) {
    throw new Error('请填写指标、单位、有效区间和未来截止时间。');
  }
}

export function freezeForecast(draft: PredictionFields, now = new Date().toISOString()): LedgerEntry {
  validatePrediction(draft, now);
  return {
    id: crypto.randomUUID(), companyId: draft.companyId, metric: draft.metric.trim(), unit: draft.unit.trim(),
    period: draft.period?.trim(), lower: draft.lower, upper: draft.upper, deadline: draft.deadline,
    revisionOf: draft.revisionOf, snapshotId: draft.snapshotId, createdAt: now, frozenAt: now, assessment: 'pending'
  };
}

export function getRangeOutcome(entry: LedgerEntry): RangeOutcome {
  if (!entry.actual) return 'pending';
  const firstPublishedAt = getFirstPublishedAt(entry);
  if (!firstPublishedAt) return 'unverified';
  if (!(Date.parse(entry.frozenAt) < Date.parse(entry.deadline) && Date.parse(entry.deadline) <= Date.parse(firstPublishedAt))) {
    return 'ineligible';
  }
  if (entry.actual.value < entry.lower) return 'below';
  if (entry.actual.value > entry.upper) return 'above';
  return 'within';
}

export function getEvidenceHistory(entry: LedgerEntry): ForecastEvidence[] {
  return entry.evidenceHistory ?? (entry.actual ? [entry.actual] : []);
}

export function getFirstPublishedAt(entry: LedgerEntry): string | null {
  if (entry.firstPublishedAt !== undefined) return entry.firstPublishedAt;
  const first = entry.evidenceHistory?.[0];
  return first && !first.correctionReason ? first.publishedAt : null;
}

function assessmentFor(outcome: RangeOutcome): LedgerEntry['assessment'] {
  if (outcome === 'within') return 'hit';
  if (outcome === 'below' || outcome === 'above') return 'miss';
  return outcome;
}

export function reconcileForecast(entry: LedgerEntry, value: number, sourceUrl: string, publishedAt: string,
  now = new Date().toISOString(), correctionReason?: string): LedgerEntry {
  if (!Number.isFinite(value) || !validSource(sourceUrl) || !validDate(publishedAt)
    || Date.parse(publishedAt) > Date.parse(now)) {
    throw new Error('请填写有效实际值、HTTPS 来源和已发生的披露时间。');
  }
  const prior = getEvidenceHistory(entry);
  if (prior.length && !correctionReason?.trim()) throw new Error('请填写更正原因，原始证据会保留。');
  const firstPublishedAt = prior.length ? getFirstPublishedAt(entry) : publishedAt;
  if (firstPublishedAt && Date.parse(publishedAt) < Date.parse(firstPublishedAt)) {
    throw new Error('更正的披露时间须在首次公开时间之后。');
  }
  if (entry.actual && Date.parse(publishedAt) < Date.parse(entry.actual.publishedAt)) {
    throw new Error('更正的披露时间须在上一份公开证据之后。');
  }
  if (prior.length && Date.parse(now) < Date.parse(prior[prior.length - 1].recordedAt)) {
    throw new Error('更正的录入时间早于已存证据。');
  }
  const actual = { value, sourceUrl, publishedAt, recordedAt: now, correctionReason: prior.length ? correctionReason?.trim() : undefined };
  const next: LedgerEntry = { ...entry, actual, firstPublishedAt, evidenceHistory: [...prior, actual] };
  return { ...next, assessment: assessmentFor(getRangeOutcome(next)) };
}

export function appendThesisReview(entry: LedgerEntry, conclusion: ThesisConclusion, note: string,
  now = new Date().toISOString()): LedgerEntry {
  if (!entry.actual || !note.trim() || !isThesisConclusion(conclusion)) {
    throw new Error('请先录入证据，再选择假说复盘结论并填写理由。');
  }
  const review = { conclusion, note: note.trim(), recordedAt: now, evidenceCount: getEvidenceHistory(entry).length };
  return { ...entry, thesisReviews: [...(entry.thesisReviews || []), review] };
}

function validDate(value: unknown): value is string {
  return typeof value === 'string' && Number.isFinite(Date.parse(value));
}

function validSource(source: unknown): source is string {
  if (typeof source !== 'string') return false;
  try {
    const url = new URL(source);
    return url.protocol === 'https:' && Boolean(url.hostname) && !url.username && !url.password;
  } catch { return false; }
}

function isThesisConclusion(value: unknown): value is ThesisConclusion {
  return value === 'supported' || value === 'falsified' || value === 'inconclusive';
}

function object(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

function nonempty(value: unknown): value is string {
  return typeof value === 'string' && Boolean(value.trim());
}

function number(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function readEvidence(value: unknown): ForecastEvidence {
  const item = object(value);
  if (!item || !number(item.value) || !validSource(item.sourceUrl) || !validDate(item.publishedAt)
    || !validDate(item.recordedAt) || Date.parse(item.publishedAt) > Date.parse(item.recordedAt)
    || (item.correctionReason !== undefined && typeof item.correctionReason !== 'string')) throw new Error('实际值证据格式不完整。');
  return { value: item.value, sourceUrl: item.sourceUrl, publishedAt: item.publishedAt, recordedAt: item.recordedAt,
    correctionReason: item.correctionReason?.trim() || undefined };
}

function readEntry(value: unknown, companyId: string): LedgerEntry {
  const row = object(value);
  if (!row || row.companyId !== companyId || !nonempty(row.id) || !nonempty(row.metric) || !nonempty(row.unit)
    || !number(row.lower) || !number(row.upper) || row.lower > row.upper || !validDate(row.deadline)
    || !validDate(row.createdAt) || !validDate(row.frozenAt) || Date.parse(row.createdAt) > Date.parse(row.frozenAt)
    || Date.parse(row.frozenAt) >= Date.parse(row.deadline)
    || (row.period !== undefined && typeof row.period !== 'string')
    || (row.revisionOf !== undefined && (!nonempty(row.revisionOf) || row.revisionOf === row.id))
    || (row.snapshotId !== undefined && (!nonempty(row.snapshotId) || row.snapshotId.length > 200))
    || (row.archived !== undefined && typeof row.archived !== 'boolean')) throw new Error('预测记录格式或所属公司不符。');

  const legacyActual = row.actual === undefined ? undefined : readEvidence(row.actual);
  const history = row.evidenceHistory === undefined ? undefined : row.evidenceHistory;
  if (history !== undefined && !Array.isArray(history)) throw new Error('证据历史必须为数组。');
  const evidence = history?.map(readEvidence) ?? (legacyActual ? [legacyActual] : []);
  const lastRecorded = evidence[evidence.length - 1];
  const actual = evidence.reduce<ForecastEvidence | undefined>((current, item) =>
    !current || Date.parse(item.publishedAt) >= Date.parse(current.publishedAt) ? item : current, undefined);
  if (evidence.some((item, index) => index > 0 && (!item.correctionReason
    || Date.parse(item.recordedAt) < Date.parse(evidence[index - 1].recordedAt)))
    || (legacyActual && JSON.stringify(legacyActual) !== JSON.stringify(actual)
      && JSON.stringify(legacyActual) !== JSON.stringify(lastRecorded))) throw new Error('证据历史与当前证据不一致。');
  const firstRecorded = evidence[0];
  const startsWithFirst = history?.length && !firstRecorded.correctionReason
    && evidence.every(item => Date.parse(item.publishedAt) >= Date.parse(firstRecorded.publishedAt));
  const firstPublishedAt = row.firstPublishedAt === undefined
    ? startsWithFirst ? firstRecorded.publishedAt : null
    : row.firstPublishedAt;
  if (firstPublishedAt !== null && (!validDate(firstPublishedAt) || !actual
    || evidence.some(item => Date.parse(item.publishedAt) < Date.parse(firstPublishedAt)))) {
    throw new Error('首次公开时间与证据不一致。');
  }

  if (row.thesisReviews !== undefined && !Array.isArray(row.thesisReviews)) throw new Error('假说复盘历史必须为数组。');
  const reviews = row.thesisReviews?.map(value => {
    const review = object(value);
    if (!review || !isThesisConclusion(review.conclusion) || !nonempty(review.note) || !validDate(review.recordedAt)
      || !number(review.evidenceCount) || !Number.isInteger(review.evidenceCount) || review.evidenceCount < 1
      || review.evidenceCount > evidence.length) throw new Error('假说复盘记录缺少关联证据。');
    return { conclusion: review.conclusion, note: review.note, recordedAt: review.recordedAt, evidenceCount: review.evidenceCount };
  });

  const entry: LedgerEntry = {
    id: row.id, companyId, metric: row.metric, unit: row.unit, period: row.period,
    lower: row.lower, upper: row.upper, deadline: row.deadline, createdAt: row.createdAt, frozenAt: row.frozenAt,
    revisionOf: row.revisionOf, snapshotId: row.snapshotId, archived: row.archived, actual,
    firstPublishedAt: actual ? firstPublishedAt : undefined, assessment: 'pending',
    evidenceHistory: evidence.length ? evidence : undefined, thesisReviews: reviews?.length ? reviews : undefined
  };
  entry.assessment = assessmentFor(getRangeOutcome(entry));
  return entry;
}

export function readLedgerEntries(value: unknown, companyId: string): LedgerEntry[] {
  if (!Array.isArray(value)) throw new Error('账本记录必须为数组。');
  const entries = value.map(row => readEntry(row, companyId));
  if (new Set(entries.map(row => row.id)).size !== entries.length) throw new Error('备份包含重复版本编号。');
  return entries;
}

export function readLedgerBackup(json: string, companyId: string): LedgerEntry[] {
  const backup = object(JSON.parse(json));
  if (!backup || (backup.schema !== 2 && backup.schema !== 3) || backup.companyId !== companyId) {
    throw new Error('请选择当前公司导出的账本 JSON 备份。');
  }
  return readLedgerEntries(backup.entries, companyId);
}

export function previewLedgerImport(current: LedgerEntry[], incoming: LedgerEntry[]) {
  const existing = new Map(current.map(row => [row.id, row]));
  const additions: LedgerEntry[] = [];
  const conflicts: LedgerEntry[] = [];
  let duplicates = 0;
  for (const row of incoming) {
    const match = existing.get(row.id);
    if (!match) additions.push(row);
    else if (JSON.stringify(match) === JSON.stringify(row)) duplicates++;
    else conflicts.push(row);
  }
  return { additions, conflicts, duplicates };
}
