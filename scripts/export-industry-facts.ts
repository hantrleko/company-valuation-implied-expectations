// Public annual evidence only. No browser state, private forecasts or current quotes.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import issuers from '../data/sources/research-issuers.json';
import { borrowingBridge, chooseBaseline, filedHistoryQuotes, listAnnualVersions, reportSources } from '../src/utils/researchData';
import newCloses from '../data/sources/industry-closes.json';
import { isHistoricalQuote, securitySplit } from '../src/utils/researchPrices';
import { MODEL_VERSION } from '../src/utils/valuationContext';

const companies = ['nvda', 'amd', 'avgo'] as const;
const pack = 'semiconductor-2026-11-30.v2';
const poolDigest = '6a6e11d05bf67e478e0999f2b6fe55f69a22bd452ac86821947be4b8d4518890';
const rows = companies.flatMap(id =>
  [2022, 2023, 2024, 2025].flatMap(axis =>
    listAnnualVersions(id, axis + (id === 'nvda' ? 1 : 0)).map(b => {
      const { fields: f, fiscalYear: fy, periodStart: start, periodEnd: end } = b;
      const details = chooseBaseline(id, `${fy}-FY`, undefined, b.id);
      const sources = [...new Set(Object.values(f).flatMap(field =>
        field.value == null ? [] : field.sourceIds ?? (field.accession ? [field.accession] : [])
      ))].sort().map(accession => {
        const source = reportSources[accession];
        if (!source || source.companyId !== id) throw new Error('Missing filing ' + accession);
        return { accession, filed: source.filed, acceptedAt: source.acceptedAt, url: source.url };
      });
      if (!sources.length || b.currency !== 'USD' || b.securityUnit !== 'ordinary share') throw new Error(b.id);
      const revenue = f.totalRevenue.value;
      const cost = f.costOfGoodsSold.value;
      if (revenue == null || cost == null) throw new Error('Missing reported revenue or cost ' + b.id);
      const tags = Object.fromEntries(['totalRevenue','costOfGoodsSold','capex','inventory'].map(k =>
        [k, f[k]?.value == null ? null : f[k].tag]));
      return {
        id, cik: issuers[id].cik, axis, fy, start, end, baselineId: b.id, shareBasis: b.shareBasis,
        filed: b.availableFrom, acceptedAt: b.acceptedAt ?? null, sources, tags,
        revenue, cost, grossProfit: revenue - cost, inventory: f.inventory.value,
        shares: f.sharesOutstanding?.value ?? null, netDebt: borrowingBridge(b)?.netDebt ?? null,
        capex: f.capex.value, gaps: details.gaps,
      };
    })
  )
);
const payload = {
  schema: 'industry-facts/v1', pack, poolDigest, model: MODEL_VERSION, unit: 'USD million', split: issuers.nvda.shareSplit,
  cohort: 'design-us3-v1', members: companies, rows,
  issuers: companies.map(id => ({id, ticker: id.toUpperCase(), cik: issuers[id].cik})),
  unitShares: 'million ordinary shares', grossProfitRule: 'totalRevenue - costOfGoodsSold',
  // Dates only. The valuation desk resolves actual quotes at the chosen instant.
  quoteDates: filedHistoryQuotes.filter(q => q.companyId === 'nvda').map(q => q.sessionDate).sort(),
};
const version = 'us3-' + createHash('sha256').update(JSON.stringify(payload)).digest('hex').slice(0, 16);
const content = JSON.stringify({ version, ...payload }, null, 2) + '\n';
const output = new URL('../src/industry/facts.json', import.meta.url);
if (process.argv.includes('--check')) {
  if (readFileSync(output, 'utf8').replace(/\r\n/g,'\n') !== content) throw new Error('Industry facts are stale. Run npm run generate:industry and review both desks.');
} else writeFileSync(output, content);
console.log(`${version} · ${rows.length} annual versions · ${rows.filter(r => r.gaps.length === 0).length} complete`);


// Price observations are independent of annual versions. A filing may cite an earlier market close.
const quotes = [...filedHistoryQuotes, ...newCloses].filter(q => companies.some(id => q.companyId === id));
const seen = new Set<string>();
for (const q of quotes) {
  const key = q.companyId + '/' + q.sessionDate;
  const split = securitySplit(q.companyId);
  if (!isHistoricalQuote(q) || seen.has(key) || !q.sourceUrl.startsWith('https://www.sec.gov/Archives/edgar/data/') ||
      split && q.shareBasis !== (q.sessionDate < split.effectiveDate ? split.before : split.after)) {
    throw new Error('Invalid or duplicate observation ' + key);
  }
  seen.add(key);
}
const tape = { currency:'USD', quotes, splits: companies.map(id => ({id, split:securitySplit(id) ?? null})) };
const tapeVersion = 'closes-' + createHash('sha256').update(JSON.stringify(tape)).digest('hex').slice(0,16);
const data = JSON.stringify({version:tapeVersion,...tape},null,2)+'\n';
const file = new URL('../src/industry/closes.json',import.meta.url);
if (process.argv.includes('--check')) {
  if (readFileSync(file,'utf8').replace(/\r\n/g,'\n') !== data) throw new Error('Historical close pack needs a new review.');
} else writeFileSync(file,data);
console.log(`${tapeVersion} · ${quotes.length} historical closes`);
