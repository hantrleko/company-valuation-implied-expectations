import test from 'node:test';
import assert from 'node:assert/strict';
import { appendThesisReview, freezeForecast, getEvidenceHistory, getRangeOutcome, previewLedgerImport,
  readLedgerBackup, reconcileForecast } from '../src/utils/forecastLedger.ts';

const freezeTime = '2026-11-30T12:00:00Z';
const deadline = '2027-01-01T00:00:00Z';
const disclosure = '2027-01-02T00:00:00Z';
const recorded = '2027-01-03T00:00:00Z';
const source = 'https://example.com/report';
const entry = () => freezeForecast({ companyId: 'tsla', metric: 'Revenue', period: 'FY2026', unit: 'USD million',
  lower: 90, upper: 100, deadline }, freezeTime);
const backup = (entries, schema = 3, companyId = 'tsla') => JSON.stringify({ schema, companyId, entries });

test('Correction retains legacy evidence, recomputes the range outcome and retains independent thesis reviews', () => {
  const initial = entry();
  const first = reconcileForecast(initial, 89, source, disclosure, recorded, '');
  assert.equal(getRangeOutcome(first), 'below');
  assert.equal(first.actual.correctionReason, undefined);
  const legacy = { ...first, evidenceHistory: undefined, period: undefined };
  const restored = readLedgerBackup(backup([legacy], 2), 'tsla')[0];
  assert.equal(getEvidenceHistory(restored).length, 1);
  const reviewed = appendThesisReview(restored, 'inconclusive', 'Await higher quality evidence', recorded);
  assert.throws(() => reconcileForecast(reviewed, 101, source, disclosure, recorded), /更正原因/);
  const corrected = reconcileForecast(reviewed, 101, source, disclosure, recorded, 'Revised statement');
  assert.equal(getRangeOutcome(corrected), 'above');
  assert.deepEqual(getEvidenceHistory(corrected).map(evidence => evidence.value), [89, 101]);
  assert.equal(corrected.thesisReviews[0].evidenceCount, 1);
  assert.equal(reviewed.actual.value, 89);
  assert.equal(getRangeOutcome(reconcileForecast(initial, 90, source, disclosure, recorded)), 'within');
  assert.equal(getRangeOutcome(reconcileForecast(initial, 100, source, disclosure, recorded)), 'within');
  assert.equal(getRangeOutcome(reconcileForecast(initial, 95, source, freezeTime, recorded)), 'ineligible');
});

test('Import classifies additions, duplicates and conflicts without changing current records', () => {
  const original = entry();
  const sameId = { ...original, upper: 101 };
  const newRow = entry();
  const current = readLedgerBackup(backup([original]), 'tsla');
  const conflicts = previewLedgerImport(current, readLedgerBackup(backup([sameId, newRow]), 'tsla'));
  assert.deepEqual(conflicts.additions.map(row => row.id), [newRow.id]);
  assert.deepEqual(conflicts.conflicts.map(row => row.id), [original.id]);
  assert.equal(current[0].upper, 100);
  assert.equal(previewLedgerImport(current, readLedgerBackup(backup([original], 2), 'tsla')).duplicates, 1);
  assert.throws(() => readLedgerBackup(backup([original, original]), 'tsla'), /重复/);
  assert.throws(() => readLedgerBackup(backup([original], 3, 'nvda'), 'tsla'), /当前公司/);
  assert.throws(() => readLedgerBackup(backup([original, { ...newRow, lower: null }]), 'tsla'), /记录格式/);
  assert.throws(() => reconcileForecast(original, 95, 'javascript:alert(0)', disclosure, recorded), /HTTPS/);
});

test('A correction after the cutoff does not requalify a forecast whose first disclosure was early', () => {
  const initial = entry();
  const early = '2026-12-31T20:00:00Z';
  const first = reconcileForecast(initial, 89, source, early, recorded);
  const amended = reconcileForecast(first, 99, source, disclosure, recorded, 'Amended report');
  assert.equal(getRangeOutcome(amended), 'ineligible');
  assert.equal(amended.firstPublishedAt, early);
  assert.equal(amended.actual.publishedAt, disclosure);
  assert.equal(getRangeOutcome(readLedgerBackup(backup([amended]), 'tsla')[0]), 'ineligible');
  const legacyActualOnly = { ...amended, firstPublishedAt: undefined, evidenceHistory: undefined };
  assert.equal(getRangeOutcome(readLedgerBackup(backup([legacyActualOnly], 2), 'tsla')[0]), 'unverified');
});

test('An older correction cannot replace a newer public value, including after restoring a legacy history', () => {
  const first = reconcileForecast(entry(), 89, source, disclosure, recorded);
  const correctionDate = '2027-01-04T13:00:00Z';
  const corrected = reconcileForecast(first, 98, source, correctionDate, '2027-01-05T10:00:00Z', 'Revised report');
  assert.throws(() => reconcileForecast(corrected, 110, source, '2027-01-03T13:00:00Z',
    '2027-01-05T12:00:00Z', 'An older correction'), /上一份公开证据/);
  const stale = { value: 110, sourceUrl: source, publishedAt: '2027-01-03T13:00:00Z',
    recordedAt: '2027-01-05T12:00:00Z', correctionReason: 'An older correction' };
  const restored = readLedgerBackup(backup([{ ...corrected, actual: stale, evidenceHistory: [...corrected.evidenceHistory, stale] }]), 'tsla')[0];
  assert.equal(restored.actual.value, 98);
  assert.equal(restored.evidenceHistory.length, 3);
  assert.equal(getRangeOutcome(restored), 'within');
});
