import issuers from '../../data/sources/research-issuers.json';

export type ResearchCompanyId = keyof typeof issuers;
export type ShareBasis = 'as-filed' | 'pre-June-2024-split' | 'post-June-2024-split' | 'pre-July-2024-split' | 'post-July-2024-split';
const securitySpecs: Record<ResearchCompanyId, { ticker: string; shareSplit?: {
  before: string; after: string; ratio: number; effectiveDate: string; sourceUrl: string;
} }> = issuers;

export function isResearchCompany(value: unknown): value is ResearchCompanyId {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(issuers, value);
}

export function securitySplit(companyId: string) {
  return isResearchCompany(companyId) ? securitySpecs[companyId].shareSplit : undefined;
}

export function isShareBasis(value: unknown): value is ShareBasis {
  return value === 'as-filed' || Object.values(securitySpecs).some(({ shareSplit }) =>
    !!shareSplit && (value === shareSplit.before || value === shareSplit.after));
}

export interface ResearchTime {
  date: string;
  time?: string;
}

export interface HistoricalQuote {
  companyId: ResearchCompanyId;
  sessionDate: string;
  observedAt: string;
  price: number;
  shareBasis: ShareBasis;
  sourceUrl: string;
}

const marketClock = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
});

function marketParts(value: string | number) {
  return Object.fromEntries(marketClock.formatToParts(new Date(value)).map(part => [part.type, part.value]));
}

export function dateInNewYork(value: string | number) {
  const { year, month, day } = marketParts(value);
  return `${year}-${month}-${day}`;
}

export function clockInNewYork(value: string | number) {
  const { hour, minute, second } = marketParts(value);
  return `${hour}:${minute}:${second}`;
}

export function validDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function validAnnualSpan(start: unknown, end: unknown) {
  if (!validDate(start) || !validDate(end)) return false;
  const days = 1 + (Date.parse(end) - Date.parse(start)) / 86_400_000;
  return [364, 365, 366, 371].includes(days);
}

export function validResearchTime(value: unknown): value is ResearchTime {
  if (!value || typeof value !== 'object') return false;
  const time = value as ResearchTime;
  return validDate(time.date) && (time.time === undefined
    || (/^(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/.test(time.time) && marketInstant(time) !== null));
}

export function marketInstant({ date, time }: ResearchTime) {
  if (!time) return null;
  const seconds = time.length === 5 ? `${time}:00` : time;
  const civil = `${date}T${seconds}`;
  const utc = Date.parse(`${civil}Z`);
  if (!Number.isFinite(utc)) return null;
  // Validate both offsets. A repeated hour is ambiguous and a skipped hour does not exist.
  const matches = [4, 5].map(offset => utc + offset * 3_600_000).filter(stamp => {
    const { year, month, day, hour, minute, second } = marketParts(stamp);
    return `${year}-${month}-${day}T${hour}:${minute}:${second}` === civil;
  });
  return matches.length === 1 ? new Date(matches[0]).toISOString() : null;
}

export function convertSharePrice(price: number, from: ShareBasis, to: ShareBasis): number {
  if (from === to) return price;
  const split = Object.values(securitySpecs).map(issuer => issuer.shareSplit).find(item => item
    && (item.before === from && item.after === to || item.after === from && item.before === to));
  if (!split) throw new Error('报价和股数拆股口径不匹配。');
  return from === split.before ? price / split.ratio : price * split.ratio;
}

export function isHistoricalQuote(value: unknown): value is HistoricalQuote {
  if (!value || typeof value !== 'object') return false;
  const row = value as HistoricalQuote;
  if (!validDate(row.sessionDate) || typeof row.observedAt !== 'string'
    || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(row.observedAt)
    || !Number.isFinite(Date.parse(row.observedAt)) || dateInNewYork(row.observedAt) !== row.sessionDate
    || typeof row.price !== 'number' || !Number.isFinite(row.price) || row.price <= 0 || row.price > 1e7
    || typeof row.sourceUrl !== 'string' || row.sourceUrl.length > 2000) return false;
  try {
    const url = new URL(row.sourceUrl);
    if (url.protocol !== 'https:' || url.username || url.password) return false;
  } catch { return false; }
  if (!isResearchCompany(row.companyId)) return false;
  const split = securitySplit(row.companyId);
  return split ? row.shareBasis === split.before || row.shareBasis === split.after : row.shareBasis === 'as-filed';
}

export function parseHistoricalQuoteCsv(text: string): HistoricalQuote[] {
  if (text.length > 2_000_000) throw new Error('请导入不超过 2 MB 的价格 CSV。');
  const [header, ...lines] = text.replace(/^\uFEFF/, '').trim().split(/\r?\n/);
  if (header.trim() !== 'ticker,session_date,observed_at,price,share_basis,source_url' || !lines.length) {
    throw new Error('CSV 表头或价格记录缺失。');
  }
  const keys = new Set<string>();
  return lines.map((line, index) => {
    const columns = line.split(',').map(part => part.trim());
    const [ticker, sessionDate, observedAt, amount, shareBasis, sourceUrl] = columns;
    const row = { companyId: ticker.toLowerCase(), sessionDate, observedAt, price: Number(amount), shareBasis, sourceUrl };
    if (columns.length !== 6 || !isHistoricalQuote(row)) throw new Error(`第 ${index + 2} 行的交易日、时点、价格、拆股口径或来源无效。`);
    const key = `${row.companyId}:${row.sessionDate}`;
    if (keys.has(key)) throw new Error(`第 ${index + 2} 行重复填报同一交易日。`);
    keys.add(key);
    return { ...row, observedAt: new Date(row.observedAt).toISOString() };
  });
}
