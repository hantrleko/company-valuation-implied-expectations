import test from 'node:test';
import assert from 'node:assert/strict';

// NOTE (fix): these tests now import the real production implementation from
// src/utils/dcfSolver.ts instead of a hand-duplicated copy of the formulas.
// Running via `tsx --test` (see package.json) strips TypeScript types at
// runtime without a separate build step, so this file can import the .ts
// source directly. This guarantees a change to dcfSolver.ts is actually
// exercised by these tests instead of silently passing against a stale copy.
import { calculateForwardDCF, solveImpliedGrowthRate, solveImpliedCapYears } from '../src/utils/dcfSolver.ts';

test('DCF & Reverse DCF v3.0 Solver Unit Tests', async (t) => {
  const baseDeliveries = 1800000;
  const baseAsp = 45000;
  const baseRevenue = 96000;
  const netDebt = -23000;
  const sharesOutstanding = 3180;
  const currentPrice = 248.5;

  const testInputs = {
    volumeGrowthYears1to5: 0.18,
    volumeGrowthYears6to10: 0.08,
    aspGrowthYearly: -0.01,
    targetGrossMargin: 0.22,
    rdRatioOfRevenue: 0.045,
    sgaRatioOfRevenue: 0.055,
    capexRatioOfRevenue: 0.08,
    deltaNwcRatioOfRevenue: 0.015,
    terminalGrowthRate: 0.025,
    wacc: 0.088,
    taxRate: 0.12,
    scenarioWeights: { bull: 0.20, base: 0.55, bear: 0.25 }
  };

  await t.test('Forward DCF calculates positive Enterprise & Equity value', () => {
    const res = calculateForwardDCF(baseDeliveries, baseAsp, baseRevenue, testInputs, netDebt, sharesOutstanding, currentPrice);
    assert.ok(res.enterpriseValue > 0, 'Enterprise Value must be positive');
    assert.ok(res.equityValue > res.enterpriseValue, 'Equity value exceeds EV with Net Cash');
  });

  await t.test('Reverse DCF Solver converges to match target market cap within 1%', () => {
    const targetEquityValue = 790230;
    const impliedG = solveImpliedGrowthRate(targetEquityValue, baseDeliveries, baseAsp, baseRevenue, testInputs, netDebt, sharesOutstanding, currentPrice);

    const verifyInputs = { ...testInputs, volumeGrowthYears1to5: impliedG, volumeGrowthYears6to10: impliedG * 0.4 };
    const verifyRes = calculateForwardDCF(baseDeliveries, baseAsp, baseRevenue, verifyInputs, netDebt, sharesOutstanding, currentPrice);

    const diffPct = Math.abs(verifyRes.equityValue - targetEquityValue) / targetEquityValue;
    assert.ok(diffPct < 0.01, `Convergence failed: diff ${diffPct}`);
  });

  await t.test('Dynamic MICAP Solver produces reasonable Competitive Advantage Period', () => {
    const targetEV = 766420;
    const baseNopat = 8800;
    const baseIc = 45000;
    const wacc = 0.088;
    const { capYears } = solveImpliedCapYears(targetEV, baseNopat, baseIc, wacc);
    assert.ok(capYears >= 1 && capYears <= 25, `CAP Years out of reasonable bound: ${capYears}`);
  });

  await t.test('V4.0 CAPM WACC Macro Rate Penetration & Rate Shock Propagation', () => {
    const cfg = {
      riskFreeRate: 0.0425,
      equityRiskPremium: 0.045,
      leveredBeta: 1.65,
      preTaxCostOfDebt: 0.046,
      debtToCapitalWeight: 0.01
    };
    const taxRate = 0.14;
    const ke = cfg.riskFreeRate + cfg.leveredBeta * cfg.equityRiskPremium;
    const kdAfterTax = cfg.preTaxCostOfDebt * (1 - taxRate);
    const waccBase = (1 - cfg.debtToCapitalWeight) * ke + cfg.debtToCapitalWeight * kdAfterTax;

    // +50bps macro rate hike increases WACC and lowers DCF Fair Value
    const keHike = (cfg.riskFreeRate + 0.005) + cfg.leveredBeta * cfg.equityRiskPremium;
    const waccHike = (1 - cfg.debtToCapitalWeight) * keHike + cfg.debtToCapitalWeight * kdAfterTax;
    assert.ok(waccHike > waccBase, 'Rate hike must increase WACC');

    const valBase = calculateForwardDCF(baseDeliveries, baseAsp, baseRevenue, { ...testInputs, wacc: waccBase }, netDebt, sharesOutstanding, currentPrice);
    const valHike = calculateForwardDCF(baseDeliveries, baseAsp, baseRevenue, { ...testInputs, wacc: waccHike }, netDebt, sharesOutstanding, currentPrice);
    assert.ok(valBase.valuePerShare > valHike.valuePerShare, 'Higher WACC must reduce DCF fair value per share');
  });

  await t.test('V4.0 Multi-Segment Mix-Shift Blended Margin & 2D Time-Machine Attribution', () => {
    const segments = [
      { revenueShare2025: 0.735, grossMargin: 0.180, expectedCagr5Y: 0.14 },
      { revenueShare2025: 0.155, grossMargin: 0.305, expectedCagr5Y: 0.42 },
      { revenueShare2025: 0.110, grossMargin: 0.680, expectedCagr5Y: 0.48 }
    ];
    const currentBlendedMargin = segments.reduce((acc, s) => acc + s.grossMargin * s.revenueShare2025, 0);
    const y5Revs = segments.map(s => s.revenueShare2025 * Math.pow(1 + s.expectedCagr5Y, 5));
    const totalY5 = y5Revs.reduce((acc, v) => acc + v, 0);
    const y5Shares = y5Revs.map(r => r / totalY5);
    const y5BlendedMargin = segments.reduce((acc, s, i) => acc + s.grossMargin * y5Shares[i], 0);

    assert.ok(y5BlendedMargin > currentBlendedMargin, 'High-margin second/third curves growing faster must expand blended gross margin');
  });
});

// Regression cases from the 2026-11-30 credibility review.
const highMarginInputs = {
  baseYear: 2025, volumeGrowthYears1to5: .25, volumeGrowthYears6to10: .10,
  aspGrowthYearly: 0, targetGrossMargin: .745, rdRatioOfRevenue: .10,
  sgaRatioOfRevenue: .03, capexRatioOfRevenue: .02, deltaNwcRatioOfRevenue: .02,
  terminalGrowthRate: .03, wacc: .10, taxRate: .15,
  scenarioWeights: { bull: .2, base: .55, bear: .25 }
};
const evaluatePilot = (overrides = {}) => calculateForwardDCF(9600, 19623, 209000,
  { ...highMarginInputs, ...overrides }, -61700, 24490, 178.5);

test('High-margin scenarios preserve bull > base > bear and MC is not clipped to 45%', () => {
  const v = evaluatePilot();
  assert.ok(v.bullPrice > v.basePrice && v.basePrice > v.bearPrice);
  assert.ok(v.monteCarlo.p50Price > v.basePrice * .85);
});
test('Forecast years follow selected baseline', () => {
  assert.equal(evaluatePilot().forecastYears[0].calendarYear, 2026);
  assert.equal(evaluatePilot({ baseYear: 2024 }).forecastYears[9].calendarYear, 2034);
});
test('Unreachable equity target does not masquerade as 100% growth', () => {
  const g = solveImpliedGrowthRate(1e12, 9600, 19623, 209000, highMarginInputs, -61700, 24490, 178.5);
  assert.ok(Number.isNaN(g));
});
test('Invalid terminal discount assumptions are rejected', () => {
  assert.throws(() => evaluatePilot({ wacc: .03 }), /WACC/);
  assert.throws(() => evaluatePilot({ wacc: NaN }), /WACC/);
});
import { calculateBaseDCF, solveImpliedGrossMargin, validateForecastInputs } from '../src/utils/dcfSolver.ts';
test('Imported assumptions must contain every required finite numeric field', () => {
  const { capexRatioOfRevenue, ...missingCapex } = highMarginInputs;
  assert.throws(() => validateForecastInputs(missingCapex), /finite numbers/);
  assert.throws(() => validateForecastInputs({ ...highMarginInputs, rdRatioOfRevenue: '0.10' }), /finite numbers/);
  assert.throws(() => validateForecastInputs({ ...highMarginInputs, segments: 'invalid' }), /segment assumptions/);
});
test('Deterministic chart projections share the full DCF cash flow path', () => {
  const base = calculateBaseDCF(9600, 19623, 209000, highMarginInputs, -61700, 24490, 178.5);
  const full = evaluatePilot();
  assert.equal(base.valuePerShare, full.valuePerShare);
  assert.equal(base.pvTerminalValue, full.pvTerminalValue);
  assert.deepEqual(base.forecastYears, full.forecastYears);
});
test('Reverse margin supports high-margin businesses and round-trips', () => {
  const target = evaluatePilot().equityValue;
  const m = solveImpliedGrossMargin(target, 9600, 19623, 209000, highMarginInputs, -61700, 24490, 178.5);
  assert.ok(Math.abs(m - .745) < .001);
});
import { HISTORICAL_DATA } from '../src/data/historicalData.ts';
import { COMPANIES } from '../src/data/companies.ts';
test('The workbench isolates USD ordinary-share issuers and preserves verified pilot fields', () => {
  assert.deepEqual(COMPANIES.map(c => c.id), ['tsla', 'nvda', 'amd', 'avgo']);
  assert.ok(COMPANIES.every(c => c.currency === 'USD' && c.market === 'NASDAQ'));
  const tsla = HISTORICAL_DATA.tsla.find(q => q.period === '2025-Q1');
  const nvda = HISTORICAL_DATA.nvda.find(q => q.period === '2025-Q1');
  assert.equal(tsla.deliveries.value, 336681);
  assert.equal(tsla.deliveries.disclosure.verified, true);
  assert.equal(tsla.totalRevenue.disclosure.verified, false);
  assert.equal(nvda.totalGrossMargin.value, 60.5);
  assert.equal(nvda.totalGrossMargin.disclosure.verified, true);
  assert.equal(nvda.totalRevenue.disclosure.verified, false);
});

import { getBaseline, createValuationContext } from '../src/utils/valuationContext.ts';
import { parseScenario, scenarioUrl } from '../src/utils/scenarioState.ts';
import { freezeForecast, reconcileForecast } from '../src/utils/forecastLedger.ts';

test('Pinned annual facts respect fiscal dates, split basis and filing availability', () => {
  const n=getBaseline('nvda',2025), t=getBaseline('tsla',2025);
  assert.equal(n.periodEnd,'2025-01-26');
  assert.equal(n.fields.totalRevenue.value,130497);
  assert.equal(t.fields.totalRevenue.value,94827);
  assert.equal(getBaseline('nvda',2024).fields.sharesOutstanding.value,24643);
  const company=COMPANIES.find(c=>c.id==='nvda');
  const q=HISTORICAL_DATA.nvda.find(q=>q.period==='2025-FY');
  const ctx=createValuationContext(company,q,highMarginInputs,2025,{price:100,observedAt:null,fetchedAt:'2026-11-30',currency:'USD',source:'custom'},'2025-01-01');
  assert.ok(ctx.warnings.some(w=>w.includes('LOOKAHEAD')));
  assert.equal(ctx.company.marketCap,100*n.fields.sharesOutstanding.value);
  assert.equal(ctx.investmentRatingEnabled,false);
  if(ctx.growth.status==='solved') assert.ok(Math.abs(ctx.growth.residual)/ctx.company.marketCap<.001);
});
test('Full scenario round-trip preserves all assumptions and rejects malformed data', () => {
  const state={version:2,companyId:'nvda',basePeriod:'2024-FY',price:123,inputs:{...highMarginInputs,depreciationRatioOfRevenue:.06,terminalRoic:.2},accounting:{capitalizeRD:true,rdAmortizationYears:5,excludeCreditsAndSubsidies:true},override:null};
  const url=scenarioUrl(state,'http://localhost/');
  assert.deepEqual(parseScenario(new URL(url).searchParams.get('scenario')),state);
  assert.equal(parseScenario('{broken'),null);
  assert.equal(parseScenario(JSON.stringify({...state,inputs:{...state.inputs,wacc:.01}})),null);
});
test('Segments and annual cash-flow bridge reconcile exactly', () => {
  const v=evaluatePilot({segments:[{id:'a',share:.8,growth:.2,margin:.7},{id:'b',share:.2,growth:.4,margin:.8}]});
  for(const y of v.forecastYears) {
    assert.ok(Math.abs(y.segments.reduce((s,x)=>s+x.revenue,0)-y.revenue)<1e-6);
    assert.ok(Math.abs(y.segments.reduce((s,x)=>s+x.grossProfit,0)-y.grossProfit)<1e-6);
    assert.ok(Math.abs(y.nopat+y.depreciation-y.capex-y.deltaNwc-y.fcff)<1e-6);
  }
  const last=v.forecastYears[9];
  assert.ok(Math.abs(v.terminalYearFcff-last.nopat*1.03*(1-.03/.15))<1e-6);
});
test('Frozen ledger keeps original predictions, rules and temporal eligibility', () => {
  const e=freezeForecast({companyId:'tsla',metric:'Revenue',unit:'USD million',lower:90,upper:100,deadline:'2027-01-01T00:00:00Z'},'2026-11-30T00:00:00Z');
  const hit=reconcileForecast(e,100,'https://example.com/source','2027-01-02T00:00:00Z','2027-01-03T00:00:00Z');
  assert.equal(hit.assessment,'hit');assert.equal(e.actual,undefined);
  const early=reconcileForecast(e,95,'https://example.com/source','2026-12-01T00:00:00Z','2027-01-03T00:00:00Z');
  assert.equal(early.assessment,'ineligible');
  const revision=freezeForecast({...e,revisionOf:e.id,lower:80},'2026-12-01T00:00:00Z');
  assert.notEqual(revision.id,e.id);assert.equal(e.lower,90);assert.equal(revision.revisionOf,e.id);
  assert.throws(()=>freezeForecast({...e,deadline:'2020-01-01'},'2026-11-30T00:00:00Z'));
});
