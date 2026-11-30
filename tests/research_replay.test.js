import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { PeerDuelModal } from '../src/components/PeerDuelModal.tsx';
import { COMPANIES } from '../src/data/companies.ts';
import { HISTORICAL_DATA } from '../src/data/historicalData.ts';
import { DEFAULT_FORECASTS } from '../src/data/defaultForecasts.ts';
import { createValuationContext, explainPrice } from '../src/utils/valuationContext.ts';
import { calculateBaseDCF, calculateForwardDCF } from '../src/utils/dcfSolver.ts';
import { dateInNewYork, convertSharePrice, parseHistoricalQuoteCsv } from '../src/utils/researchPrices.ts';
import { alignReportedDrivers, latestQuarterWindow, reportedSegments, selectReportedAnnual, selectTrailingBaseline } from '../src/utils/researchData.ts';
import { compareResearch, freezeResearch, readResearchSnapshot } from '../src/utils/researchSnapshots.ts';
import { exportWorkspace, previewWorkspaceRestore, restoreWorkspace } from '../src/utils/workspaceBackup.ts';
import { readRecord, writeRecord } from '../src/utils/workspaceStorage.ts';

const price = { price: 100, currency: 'USD', source: 'custom', observedAt: null, fetchedAt: '' };

test('Peer comparison labels the selected fiscal year and never compares it to itself', () => {
  for (const year of [2024, 2025]) {
    const company = COMPANIES[0];
    const quarter = HISTORICAL_DATA[company.id].find(row => row.period === `${year}-FY`);
    const context = createValuationContext(company, quarter, DEFAULT_FORECASTS[company.id], year, price);
    const html = renderToStaticMarkup(React.createElement(PeerDuelModal, {
      activeContext: context, isOpen: true, initialCompanyA: company, defaultInputsMap: DEFAULT_FORECASTS,
      liveQuotes: {}, onClose() {}, onSelectCompanyInLab() {},
    }));
    assert.match(html, new RegExp(`FY${year} 营收同比`));
    assert.doesNotMatch(html, /2025 真实营收同比/);
    const comparison = html.match(/>FY\d+ 营收同比<\/th><td>([^<]*)<\/td><td>([^<]*)<\/td>/);
    assert.ok(comparison);
    const expected = year === 2024 ? ['0.9%', '125.9%'] : ['-2.9%', '114.2%'];
    assert.deepEqual(comparison.slice(1), expected);
  }
});

test('Upside and discount use their respective price and valuation denominators', () => {
  const inputs = DEFAULT_FORECASTS.nvda;
  const first = calculateForwardDCF(1, 1, 60922, inputs, 0, 24643, 100);
  const outcome = calculateForwardDCF(1, 1, 60922, inputs, 0, 24643, first.valuePerShare * 0.8);
  assert.ok(Math.abs(outcome.upsideToBase - .25) < 1e-12);
  assert.ok(Math.abs(outcome.discountToBase - .20) < 1e-12);
  assert.equal(outcome.valuePerShare, first.valuePerShare);
});

test('NVDA FY2024 switches from the original to the comparative only when each version is public', () => {
  assert.equal(selectReportedAnnual('nvda', 2024, { date: '2024-02-21', time: '16:00' }).baseline, null);
  assert.equal(selectReportedAnnual('nvda', 2024, { date: '2024-02-21' }).status, 'same-day-unverified');
  const original = selectReportedAnnual('nvda', 2024, { date: '2024-02-21', time: '16:37' }).baseline;
  assert.equal(original.fields.sharesOutstanding.value, 2464);
  const afterSplit = selectReportedAnnual('nvda', 2024, { date: '2025-02-26', time: '16:50' }).baseline;
  assert.equal(afterSplit.fields.sharesOutstanding.value, 24643);
  const converted = convertSharePrice(785.38, original.shareBasis, afterSplit.shareBasis);
  assert.ok(Math.abs(785.38 * 2464 - converted * 24640) < 1e-8);
});

test('Eight published quarters are continuous and TTM sums flows while retaining period-end stocks', () => {
  const asOf = { date: '2026-11-30' };
  for (const cid of ['tsla', 'nvda']) {
    const quarters = latestQuarterWindow(cid, asOf);
    assert.equal(quarters.length, 8);
    const end = cid === 'tsla' ? '2026-09-30' : '2026-07-26';
    const ttm = selectTrailingBaseline(cid, end, asOf).baseline;
    assert.ok(ttm);
    const lastFour = quarters.filter(quarter => quarter.end <= end).slice(-4);
    assert.equal(ttm.fields.totalRevenue.value, lastFour.reduce((sum, quarter) => sum + quarter.fields.totalRevenue.value, 0));
    assert.equal(ttm.fields.sharesOutstanding.value, lastFour.at(-1).fields.sharesOutstanding.value);
    assert.equal(selectTrailingBaseline(cid, end, { date: '2024-02-21' }).baseline, null);
  }
});

test('A history CSV requires a matching Eastern market date and security basis', () => {
  const header = 'ticker,session_date,observed_at,price,share_basis,source_url\n';
  const row = 'NVDA,2024-02-22,2024-02-22T21:00:00Z,785.38,pre-June-2024-split,https://example.org/close';
  assert.equal(parseHistoricalQuoteCsv(header + row)[0].price, 785.38);
  assert.throws(() => parseHistoricalQuoteCsv(header + row.replace('2024-02-22T21:00', '2024-02-23T21:00')), /交易日/);
  assert.equal(dateInNewYork('2024-06-10T03:00:00Z'), '2024-06-09');
});

test('A dated DCF excludes elapsed cash flows and prorates the remaining first period', () => {
  const inputs = { ...DEFAULT_FORECASTS.tsla, elapsedYears: 1.5 };
  const projected = calculateBaseDCF(1, 1, 100, inputs, 0, 1, 30);
  assert.equal(projected.forecastYears[0].pvFcff, 0);
  const firstRemaining = projected.forecastYears[1];
  assert.equal(firstRemaining.remainingFraction, .5);
  assert.ok(Math.abs(firstRemaining.pvFcff - firstRemaining.fcff * .5 / Math.sqrt(1 + inputs.wacc)) < 1e-10);
  assert.ok(Math.abs(projected.pvTerminalValue - projected.terminalValue / (1 + inputs.wacc) ** 8.5) < 1e-10);
});

test('In the reported segment model, price growth only affects automotive sales', () => {
  const options = { ...DEFAULT_FORECASTS.tsla, aspGrowthYearly: 0,
    segmentAnchors: { growth: DEFAULT_FORECASTS.tsla.volumeGrowthYears1to5, laterGrowth: DEFAULT_FORECASTS.tsla.volumeGrowthYears6to10, margin: DEFAULT_FORECASTS.tsla.targetGrossMargin },
    segments: [
      { id: 'vehicle-sale', share: .7, growth: .1, laterGrowth: .05, margin: .2, driver: 'volume-price' },
      { id: 'energy', share: .3, growth: .2, laterGrowth: .1, margin: .3, driver: 'revenue' },
    ] };
  const first = calculateBaseDCF(1, 1, 100, options, 0, 1, 30).forecastYears[0];
  const second = calculateBaseDCF(1, 1, 100, { ...options, aspGrowthYearly: .1 }, 0, 1, 30).forecastYears[0];
  assert.equal(first.segments[1].revenue, second.segments[1].revenue);
  assert.ok(Math.abs(second.segments[0].revenue - first.segments[0].revenue * 1.1) < 1e-10);
  assert.equal(second.revenue, second.segments.reduce((sum, item) => sum + item.revenue, 0));
});

test('The equal-price combinations and archived attribution reconcile', () => {
  const company = COMPANIES[0];
  const year24 = HISTORICAL_DATA.tsla.find(row => row.period === '2024-FY');
  const year25 = HISTORICAL_DATA.tsla.find(row => row.period === '2025-FY');
  const first = createValuationContext(company, year24, DEFAULT_FORECASTS.tsla, 2024, { ...price, price: 60 });
  const second = createValuationContext(company, year25, { ...DEFAULT_FORECASTS.tsla, targetGrossMargin: .24 }, 2025, { ...price, price: 60 });
  const solved = explainPrice(first).filter(row => row.residual !== null);
  assert.ok(solved.length > 1);
  assert.ok(solved.every(row => Math.abs(row.residual) < .01));
  const compare = compareResearch(freezeResearch(first), freezeResearch(second));
  assert.equal(compare.total, second.valuation.valuePerShare - first.valuation.valuePerShare);
  assert.ok(Math.abs(compare.effects.reduce((sum,row) => sum + row.amount, 0) - compare.total) < 1e-10);
  assert.notEqual(compare.effects.find(item => item.label === '共同作用及其余模型变动').amount, 0);
});

test('An archive can only be restored with usable source and annual cash flow records', () => {
  const company = COMPANIES[0];
  const quarter = HISTORICAL_DATA.tsla.find(row => row.period === '2025-FY');
  const context = createValuationContext(company, quarter, DEFAULT_FORECASTS.tsla, 2025, price);
  const archive = freezeResearch(context);
  assert.ok(readResearchSnapshot(archive, 'tsla'));
  assert.equal(readResearchSnapshot({ ...archive, baseline: { ...archive.baseline, fields: {} } }, 'tsla'), undefined);
  assert.equal(readResearchSnapshot({ ...archive, valuation: { ...archive.valuation, forecastYears: Array(10).fill(null) } }, 'tsla'), undefined);
});

test('Reported segment weights follow the chosen filing and do not leak into an unsupported earlier period', () => {
  const newer = selectReportedAnnual('nvda', 2026).baseline;
  const older = selectReportedAnnual('nvda', 2024, { date: '2024-02-22' }).baseline;
  const segments = reportedSegments(newer).items.map(item => ({ id: item.id, driver: 'revenue', share: item.revenue / 215938, growth: .1, laterGrowth: .06, margin: .6 }));
  const assumptions = { ...DEFAULT_FORECASTS.nvda, segments, segmentAnchors: { growth: .24, laterGrowth: .1, margin: .745 } };
  assert.equal(alignReportedDrivers(assumptions, older).segments[0].share, 47405 / 60922);
  const earlier = selectReportedAnnual('nvda', 2023).baseline;
  assert.equal(alignReportedDrivers(assumptions, earlier).segments, undefined);
  const ttm = selectTrailingBaseline('nvda', '2026-07-26').baseline;
  assert.equal(alignReportedDrivers(assumptions, ttm).segments, undefined);
});

test('An expired preview and an invalid backup cannot overwrite workspace records', () => {
  const storage = new Map();
  const nativeStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value),
  } });
  try {
    writeRecord('structured-ledger-v2-tsla-draft', JSON.stringify({ metric: 'existing' }));
    const backup = exportWorkspace();
    storage.clear();
    const preview = previewWorkspaceRestore(backup);
    assert.equal(preview.additions, 1);
    assert.throws(() => previewWorkspaceRestore(backup.replace('existing', 'x".missing')), /JSON|无效/);
    assert.equal(storage.size, 0);
    writeRecord('structured-ledger-v2-nvda-draft', JSON.stringify({ metric: 'other-tab' }));
    assert.throws(() => restoreWorkspace(preview), /另一页面/);
    assert.equal(readRecord('structured-ledger-v2-tsla-draft'), null);
    restoreWorkspace(previewWorkspaceRestore(backup));
    assert.equal(JSON.parse(readRecord('structured-ledger-v2-tsla-draft')).metric, 'existing');
    assert.equal(JSON.parse(readRecord('structured-ledger-v2-nvda-draft')).metric, 'other-tab');
    assert.throws(() => writeRecord('structured-ledger-v2-nvda-draft', '{}', null), /另一个页面/);
  } finally {
    if (nativeStorage) Object.defineProperty(globalThis, 'localStorage', nativeStorage);
    else delete globalThis.localStorage;
  }
});
