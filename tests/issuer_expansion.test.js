import test from 'node:test';
import assert from 'node:assert/strict';
import { COMPANIES } from '../src/data/companies.ts';
import { DEFAULT_FORECASTS } from '../src/data/defaultForecasts.ts';
import { HISTORICAL_DATA } from '../src/data/historicalData.ts';
import { applyResearchBaseline, borrowingBridge, latestQuarterWindow, quarterVersions, reportedSegments,
  selectReportedAnnual, selectTrailingBaseline } from '../src/utils/researchData.ts';
import { parseScenario, scenarioUrl } from '../src/utils/scenarioState.ts';
import { convertSharePrice, parseHistoricalQuoteCsv } from '../src/utils/researchPrices.ts';
import { createValuationContext } from '../src/utils/valuationContext.ts';
import { freezeResearch, readResearchSnapshot } from '../src/utils/researchSnapshots.ts';
import { defaultDraft } from '../src/utils/workbenchState.ts';

const asOf = { date: '2026-11-30' };
const cash = ['totalRevenue', 'costOfGoodsSold', 'operatingProfit', 'operatingCashFlow', 'capex'];
const facts = {
  amd: { end: '2026-09-26', shares: 1640, netDebt: -8697, flows: [45436, 21030, 8050, 8827, 2067], fy2024Debt: 1721 },
  avgo: { end: '2026-08-02', shares: 4774, netDebt: 35444, flows: [89104, 27827, 42814, 40653, 1250], fy2024Debt: 67566 },
};

for (const companyId of ['amd', 'avgo']) {
  test(`${companyId.toUpperCase()} source windows, segment revenue and debt reconcile`, () => {
    const expected = facts[companyId];
    const quarters = latestQuarterWindow(companyId, asOf);
    assert.equal(quarters.length, 8);
    assert.equal(quarters.at(-1).end, expected.end);
    assert.ok(quarters.slice(1).every((row, index) => Date.parse(row.start) - Date.parse(quarters[index].end) === 86400000));
    const { baseline, status } = selectTrailingBaseline(companyId, expected.end, asOf);
    assert.equal(status, 'available');
    assert.equal(baseline.fields.sharesOutstanding.value, expected.shares);
    assert.equal(borrowingBridge(baseline).netDebt, expected.netDebt);
    assert.deepEqual(cash.map(key => baseline.fields[key].value), expected.flows);
    const versions = quarterVersions(companyId, expected.end, asOf);
    assert.equal(versions[0].fields.sharesOutstanding, undefined);
    assert.match(versions[0].form, /^8-K/);
    assert.equal(versions[1].form, '10-Q');
    assert.equal(selectTrailingBaseline(companyId, expected.end, { date: versions[0].filed, time: '23:00' }).baseline, null);
    for (const year of [2024, 2025]) {
      const select = selectReportedAnnual(companyId, year, asOf);
      assert.equal(select.status, 'available');
      const groups = reportedSegments(select.baseline);
      assert.equal(groups.items.reduce((sum, group) => sum + group.revenue, 0), select.baseline.fields.totalRevenue.value);
      assert.ok(groups.items.every(group => group.historicalGrossMargin === undefined));
      if (year === 2024) assert.equal(borrowingBridge(select.baseline).totalDebt, expected.fy2024Debt);
    }
  });

  test(`${companyId.toUpperCase()} latest TTM works with ordinary-share valuation, sharing and freeze`, () => {
    const company = COMPANIES.find(option => option.id === companyId);
    const draft = defaultDraft(companyId, 200);
    assert.match(draft.basePeriod, /^TTM:/);
    const { baseline } = selectTrailingBaseline(companyId, facts[companyId].end, asOf);
    const template = HISTORICAL_DATA[companyId].find(quarter => quarter.period === '2025-FY');
    const price = { price: 200, source: 'custom', currency: 'USD', observedAt: null, fetchedAt: '' };
    const context = createValuationContext(company, applyResearchBaseline(template, baseline), DEFAULT_FORECASTS[companyId],
      baseline.fiscalYear, price, undefined, { baseline, researchTime: asOf });
    assert.ok(Number.isFinite(context.valuation.valuePerShare));
    assert.equal(context.company.sharesOutstanding, facts[companyId].shares);
    const snapshot = freezeResearch(context);
    assert.equal(readResearchSnapshot(snapshot, companyId).baseline.periodEnd, facts[companyId].end);
    const state = { version: 2, companyId, basePeriod: `TTM:${baseline.periodEnd}`, price: 200,
      inputs: draft.inputs, accounting: draft.accounting, baselineId: baseline.id };
    const url = new URL(scenarioUrl(state, 'https://example.org/workbench'));
    assert.deepEqual(parseScenario(url.searchParams.get('scenario')), state);
  });
}

test('AVGO quote conversion cannot mix NVIDIA split states', () => {
  const header = 'ticker,session_date,observed_at,price,share_basis,source_url\n';
  const row = 'AVGO,2024-07-12,2024-07-12T20:00:00Z,1700,pre-July-2024-split,https://example.org/close';
  const quote = parseHistoricalQuoteCsv(header + row)[0];
  assert.equal(convertSharePrice(quote.price, quote.shareBasis, 'post-July-2024-split'), 170);
  assert.throws(() => parseHistoricalQuoteCsv(header + row.replace('pre-July', 'pre-June')), /拆股口径/);
  assert.throws(() => convertSharePrice(100, 'post-June-2024-split', 'post-July-2024-split'), /拆股口径/);
});
