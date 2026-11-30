import test from 'node:test';
import assert from 'node:assert/strict';
import { quarterVersions, reportSources, selectTrailingBaseline, trailingDataStatus } from '../src/utils/researchData.ts';

const company = 'nvda';
const q2End = '2026-07-26';
const q3End = '2026-10-25';
const filingDate = '2026-11-17';
const atPublication = { date: filingDate, time: '16:20:51' };
const beforePublication = { date: filingDate, time: '16:20:50' };

test('NVIDIA Q3 8-K becomes available at the verified Eastern filing second', () => {
  assert.equal(quarterVersions(company, q3End, { date: q3End }).length, 0);
  assert.equal(selectTrailingBaseline(company, q3End, { date: filingDate }).status, 'same-day-unverified');
  assert.equal(selectTrailingBaseline(company, q3End, beforePublication).status, 'unavailable');
  assert.equal(trailingDataStatus(company, beforePublication).latest.end, q2End);

  const versions = quarterVersions(company, q3End, atPublication);
  assert.equal(versions.length, 1);
  const [release] = versions;
  assert.equal(release.accession, '0001045810-26-000088');
  assert.equal(release.acceptedAt, '2026-11-17T21:20:51Z');
  assert.match(release.form, /^8-K/);
  assert.equal(trailingDataStatus(company, atPublication).latest.end, q3End);
});

test('NVIDIA Q3 TTM shows observed operations without adopting an unconfirmed quarter-end share count', () => {
  const latest = trailingDataStatus(company, atPublication);
  assert.equal(latest.selection.status, 'incomplete');
  assert.deepEqual(latest.selection.gaps, ['sharesOutstanding']);
  assert.equal(latest.selection.baseline, null);

  const preview = latest.selection.disclosed;
  assert.equal(preview.periodStart, '2025-10-27');
  assert.equal(preview.periodEnd, q3End);
  assert.equal(preview.fields.sharesOutstanding?.value ?? null, null);
  assert.equal(preview.fields.totalRevenue.value, 361807);
  assert.equal(preview.fields.costOfGoodsSold.value, 90739);
  assert.equal(preview.fields.operatingProfit.value, 239089);
  assert.equal(preview.fields.operatingCashFlow.value, 158862);
  assert.equal(preview.fields.capex.value, 10140);
  assert.equal(preview.fields.cashAndEquivalents.value, 29089);
  assert.equal(preview.fields.debtCurrent.value, 0);
  assert.equal(preview.fields.debtNoncurrent.value, 32371);
  assert.ok(preview.fields.totalRevenue.sourceIds.some(id => reportSources[id].form.startsWith('8-K')));

  assert.equal(latest.complete.periodEnd, q2End);
  const actualShares = latest.complete.fields.sharesOutstanding;
  assert.equal(actualShares.value, 24147);
  assert.equal(actualShares.unit, 'million shares');
  assert.equal(actualShares.end, q2End);
  assert.equal(actualShares.accession, '0001045810-26-000075');
  assert.match(actualShares.tag, /Statements of Shareholders’ Equity/);
});

test('NVIDIA Q3 reports the published 9M differences instead of overwriting individual quarters', () => {
  assert.deepEqual(trailingDataStatus(company, beforePublication).reconciliation, []);
  const { reconciliation } = trailingDataStatus(company, atPublication);
  const byField = Object.fromEntries(reconciliation.map(({ key, ...row }) => [key, row]));
  assert.deepEqual(byField, {
    totalRevenue: { summed: 293680, reported: 293681, delta: -1 },
    operatingProfit: { summed: 194790, reported: 194791, delta: -1 },
    operatingCashFlow: { summed: 122674, reported: 122675, delta: -1 },
    costOfGoodsSold: { summed: 73705, reported: 73705, delta: 0 },
    capex: { summed: 8856, reported: 8856, delta: 0 },
  });
});

test('A pinned complete NVIDIA TTM keeps its sources and rejects mismatched or unpublished versions', () => {
  const { baseline } = selectTrailingBaseline(company, q2End, atPublication);
  assert.equal(selectTrailingBaseline(company, q2End, beforePublication, baseline.id).baseline.id, baseline.id);
  assert.equal(selectTrailingBaseline(company, q2End, { date: '2026-08-25' }, baseline.id).baseline, null);
  const wrongPeriodPin = baseline.id.replace(q2End, q3End);
  assert.equal(selectTrailingBaseline(company, q2End, atPublication, wrongPeriodPin).baseline, null);
  const wrongAccessionPin = baseline.id.replace('0001045810-26-000075', '0001045810-26-000088');
  assert.equal(selectTrailingBaseline(company, q2End, atPublication, wrongAccessionPin).baseline, null);
});
