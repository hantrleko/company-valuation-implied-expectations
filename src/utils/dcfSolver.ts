import { ForecastInputs, ForecastYear, ValuationOutput, MonteCarloResult, MonteCarloBucket, FadePoint } from '../types/financial';

export function validateForecastInputs(inputs: ForecastInputs) {
  if (!inputs || typeof inputs !== 'object') throw new Error('Forecast assumptions are required');
  if (!Number.isFinite(inputs.wacc)) throw new Error('WACC must be a finite number');
  const required = [
    inputs.volumeGrowthYears1to5, inputs.volumeGrowthYears6to10, inputs.aspGrowthYearly,
    inputs.targetGrossMargin, inputs.rdRatioOfRevenue, inputs.sgaRatioOfRevenue,
    inputs.capexRatioOfRevenue, inputs.deltaNwcRatioOfRevenue,
    inputs.terminalGrowthRate, inputs.taxRate
  ];
  const optional = [inputs.depreciationRatioOfRevenue, inputs.terminalRoic, inputs.baseYear, inputs.elapsedYears];
  if (!required.every(Number.isFinite) || !optional.every(value => value === undefined || Number.isFinite(value))) {
    throw new Error('Forecast assumptions must be finite numbers');
  }
  const elapsed = inputs.elapsedYears ?? 0;
  if (inputs.wacc <= 0 || inputs.wacc <= inputs.terminalGrowthRate || elapsed < 0 || elapsed >= 10
    || inputs.terminalGrowthRate < 0 || (inputs.terminalRoic ?? .15) <= inputs.terminalGrowthRate
    || inputs.volumeGrowthYears1to5 <= -1 || inputs.volumeGrowthYears6to10 <= -1 || inputs.aspGrowthYearly <= -1
    || inputs.targetGrossMargin < 0 || inputs.targetGrossMargin > 1
    || inputs.taxRate < 0 || inputs.taxRate > 1
    || [inputs.capexRatioOfRevenue, inputs.rdRatioOfRevenue, inputs.sgaRatioOfRevenue, inputs.depreciationRatioOfRevenue ?? 0].some(value => value < 0)) {
    throw new Error('Invalid inputs: WACC, growth, margin, expenses or terminal ROIC');
  }
  const weights = inputs.scenarioWeights;
  if (!weights || ![weights.bull, weights.base, weights.bear].every(value => Number.isFinite(value) && value >= 0)
    || Math.abs(weights.bull + weights.base + weights.bear - 1) > 1e-6) {
    throw new Error('Scenario weights must sum to one');
  }
  if (inputs.segments !== undefined) {
    const segments = inputs.segments;
    if (!Array.isArray(segments) || !segments.length || segments.some(segment =>
      !segment || typeof segment.id !== 'string' || !segment.id.trim()
      || ![segment.share, segment.growth, segment.margin].every(Number.isFinite)
      || (segment.laterGrowth !== undefined && (!Number.isFinite(segment.laterGrowth) || segment.laterGrowth <= -1))
      || (segment.driver !== undefined && !['volume-price', 'revenue'].includes(segment.driver))
      || segment.share < 0 || segment.growth <= -1 || segment.margin < 0 || segment.margin > 1)
      || new Set(segments.map(segment => segment.id)).size !== segments.length
      || Math.abs(segments.reduce((total, segment) => total + segment.share, 0) - 1) > 1e-6) {
      throw new Error('Invalid segment assumptions');
    }
  }
  const anchors = inputs.segmentAnchors;
  if (anchors !== undefined && (!anchors || !inputs.segments?.length
    || ![anchors.growth, anchors.laterGrowth, anchors.margin].every(Number.isFinite)
    || anchors.growth <= -1 || anchors.laterGrowth <= -1 || anchors.margin < 0 || anchors.margin > 1
    || inputs.segments.some(segment => segment.laterGrowth === undefined || segment.driver === undefined))) {
    throw new Error('Reported segment drivers require their original anchors');
  }
  if (inputs.revenueModel !== undefined && inputs.revenueModel !== 'consolidated') throw new Error('Unknown revenue model');
}

// One cash-flow projection shared by the forward model, scenarios and reverse solvers.
function project(baseDeliveries: number, baseAsp: number, baseRevenue: number, inputs: ForecastInputs,
  netDebt: number, sharesOutstanding: number, currentPrice: number) {
  validateForecastInputs(inputs);
  if (![baseDeliveries,baseAsp,baseRevenue,sharesOutstanding,currentPrice].every(v=>Number.isFinite(v)&&v>0) || !Number.isFinite(netDebt)) throw new Error('Positive baseline and security units required');
  const forecastYears: ForecastYear[]=[];
  let revenue=baseRevenue, deliveries=baseDeliveries, asp=baseAsp;
  const segs=inputs.segments;
  const anchors = inputs.segmentAnchors;
  const elapsed = inputs.elapsedYears ?? 0;
  const referenceGrowth=segs ? Math.pow(segs.reduce((a,s)=>a+s.share*Math.pow(1+s.growth,5),0),.2)-1 : 0;
  const referenceMargin=segs ? segs.reduce((a,s)=>a+s.share*Math.pow(1+s.growth,5)*s.margin,0)/segs.reduce((a,s)=>a+s.share*Math.pow(1+s.growth,5),0) : 0;
  let segRevenue=segs?.map(s=>baseRevenue*s.share);
  for(let t=1;t<=10;t++) {
    const previousRevenue=revenue;
    const growth=t<=5?inputs.volumeGrowthYears1to5:inputs.volumeGrowthYears6to10;
    deliveries*=1+growth; asp*=1+inputs.aspGrowthYearly;
    let segments: ForecastYear['segments'];
    if(segs && segRevenue) {
      segRevenue = segRevenue.map((amount, index) => {
        const segment = segs[index];
        if (anchors) {
          const ownGrowth = t <= 5 ? segment.growth : segment.laterGrowth!;
          const growthAnchor = t <= 5 ? anchors.growth : anchors.laterGrowth;
          const priceFactor = segment.driver === 'volume-price' ? (1 + inputs.aspGrowthYearly) : 1;
          return amount * (1 + ownGrowth) * (1 + growth) / (1 + growthAnchor) * priceFactor;
        }
        return amount * (t <= 5 ? (1 + segment.growth) * (1 + growth) / (1 + referenceGrowth) : 1 + growth)
          * (1 + inputs.aspGrowthYearly);
      });
      const marginAnchor = anchors?.margin ?? referenceMargin;
      segments = segs.map((segment, index) => {
        const margin = Math.max(0, Math.min(1, segment.margin + inputs.targetGrossMargin - marginAnchor));
        return { id: segment.id, revenue: segRevenue![index], grossProfit: segRevenue![index] * margin };
      });
      revenue=segments.reduce((a,s)=>a+s.revenue,0);
    } else if (inputs.revenueModel === 'consolidated') revenue *= 1 + growth;
    else revenue=baseRevenue*(deliveries/baseDeliveries)*(asp/baseAsp);
    const grossProfit=segments?segments.reduce((a,s)=>a+s.grossProfit,0):revenue*inputs.targetGrossMargin;
    const operatingExpenses=revenue*(inputs.rdRatioOfRevenue+inputs.sgaRatioOfRevenue);
    const ebit=grossProfit-operatingExpenses, nopat=ebit>0?ebit*(1-inputs.taxRate):ebit;
    const capex=revenue*inputs.capexRatioOfRevenue;
    const depreciation=revenue*(inputs.depreciationRatioOfRevenue ?? .03);
    const deltaNwc=(revenue-previousRevenue)*inputs.deltaNwcRatioOfRevenue;
    const fcff=nopat+depreciation-capex-deltaNwc;
    const forwardYears = Math.max(0, t - elapsed);
    const remainingFraction = Math.min(1, forwardYears);
    const discountFactor = 1 / Math.pow(1 + inputs.wacc, forwardYears);
    forecastYears.push({year:t,calendarYear:(inputs.baseYear??2025)+t,deliveries,asp,revenue,grossProfit,
      operatingExpenses,ebit,nopat,capex,depreciation,deltaNwc,fcff,remainingFraction,discountFactor,
      pvFcff:fcff*remainingFraction*discountFactor,segments});
  }
  const last=forecastYears[9];
  // Perpetual growth must be funded by reinvestment: g / terminal ROIC.
  const terminalYearFcff=last.nopat*(1+inputs.terminalGrowthRate)*(1-inputs.terminalGrowthRate/(inputs.terminalRoic??.15));
  const terminalValue=terminalYearFcff/(inputs.wacc-inputs.terminalGrowthRate);
  const pvTerminalValue=terminalValue/Math.pow(1+inputs.wacc,10-elapsed);
  const pvExplicitFcff=forecastYears.reduce((a,y)=>a+y.pvFcff,0);
  const enterpriseValue=pvExplicitFcff+pvTerminalValue, equityValue=enterpriseValue-netDebt;
  const valuePerShare=equityValue/sharesOutstanding;
  const upsideToBase = (valuePerShare - currentPrice) / currentPrice;
  const discountToBase = valuePerShare > 0 ? (valuePerShare - currentPrice) / valuePerShare : null;
  if (!Number.isFinite(valuePerShare)) throw new Error('Forecast assumptions exceed the numerical range of the model');
  const steadyStateValue=forecastYears[0].nopat/inputs.wacc-netDebt;
  return {forecastYears,terminalYearFcff,terminalValue,pvTerminalValue,pvExplicitFcff,enterpriseValue,equityValue,
    valuePerShare,currentPrice,netDebt,marginOfSafety:upsideToBase,upsideToBase,discountToBase,
    steadyStateValue,growthValuePvgo:equityValue-steadyStateValue,terminalValueShare:enterpriseValue>0?pvTerminalValue/enterpriseValue:0};
}
// Use the deterministic projection for charts and sensitivity previews.
export { project as calculateBaseDCF };

export function calculateForwardDCF(baseDeliveries:number,baseAsp:number,baseRevenue:number,inputs:ForecastInputs,
  netDebt:number,sharesOutstanding:number,currentPrice:number):ValuationOutput {
  const base=project(baseDeliveries,baseAsp,baseRevenue,inputs,netDebt,sharesOutstanding,currentPrice);
  const bullPrice=calculateSimpleValuePerShare(baseDeliveries,baseAsp,baseRevenue,{...inputs,volumeGrowthYears1to5:inputs.volumeGrowthYears1to5+.10,targetGrossMargin:Math.min(1,inputs.targetGrossMargin+.03)},netDebt,sharesOutstanding);
  const bearPrice=calculateSimpleValuePerShare(baseDeliveries,baseAsp,baseRevenue,{...inputs,volumeGrowthYears1to5:Math.max(-.99,inputs.volumeGrowthYears1to5-.10),targetGrossMargin:Math.max(0,inputs.targetGrossMargin-.03)},netDebt,sharesOutstanding);
  const w=inputs.scenarioWeights;
  return {...base,bullPrice,bearPrice,basePrice:base.valuePerShare,expectedValuePerShare:bullPrice*w.bull+base.valuePerShare*w.base+bearPrice*w.bear,
    monteCarlo:runMonteCarloSimulation(baseDeliveries,baseAsp,baseRevenue,inputs,netDebt,sharesOutstanding,currentPrice)};
}
function calculateSimpleValuePerShare(baseDeliveries:number,baseAsp:number,baseRevenue:number,inputs:ForecastInputs,netDebt:number,sharesOutstanding:number) {
  return project(baseDeliveries,baseAsp,baseRevenue,inputs,netDebt,sharesOutstanding,1).valuePerShare;
}

export const SIMULATION_CONFIG = {
  seed: 42, iterations: 1000, growthSigma: .06, marginSigma: .025, waccSigma: .008, growthFloor: -.99, waccSpread: .005,
};

export function runMonteCarloSimulation(
  baseDeliveries: number,
  baseAsp: number,
  baseRevenue: number,
  inputs: ForecastInputs,
  netDebt: number,
  sharesOutstanding: number,
  currentPrice: number,
  iterations = SIMULATION_CONFIG.iterations
): MonteCarloResult {
  const simulatedPrices: number[] = [];

  // Seeded deterministic pseudo-random generator
  let seed = SIMULATION_CONFIG.seed;
  const random = () => {
    seed = (seed * 9301 + 49297) % 233280;
    return seed / 233280;
  };
  const randomGaussian = (mean: number, stdDev: number) => {
    const u = 1 - random();
    const v = random();
    const z = Math.sqrt(-2.0 * Math.log(u)) * Math.cos(2.0 * Math.PI * v);
    return mean + z * stdDev;
  };

  for (let i = 0; i < iterations; i++) {
    const simGrowth = Math.max(randomGaussian(inputs.volumeGrowthYears1to5, SIMULATION_CONFIG.growthSigma), SIMULATION_CONFIG.growthFloor);
    const simMargin = Math.min(Math.max(randomGaussian(inputs.targetGrossMargin, SIMULATION_CONFIG.marginSigma), 0), 1);
    const simWacc = Math.max(randomGaussian(inputs.wacc, SIMULATION_CONFIG.waccSigma), inputs.terminalGrowthRate + SIMULATION_CONFIG.waccSpread);

    const simInputs: ForecastInputs = {
      ...inputs,
      volumeGrowthYears1to5: simGrowth,
      volumeGrowthYears6to10: inputs.volumeGrowthYears6to10,
      targetGrossMargin: simMargin,
      wacc: simWacc
    };

    const price = calculateSimpleValuePerShare(baseDeliveries, baseAsp, baseRevenue, simInputs, netDebt, sharesOutstanding);
    simulatedPrices.push(price);
  }

  simulatedPrices.sort((a, b) => a - b);
  const p10 = simulatedPrices[Math.floor(iterations * 0.10)];
  const p50 = simulatedPrices[Math.floor(iterations * 0.50)];
  const p90 = simulatedPrices[Math.floor(iterations * 0.90)];
  const mean = simulatedPrices.reduce((a, b) => a + b, 0) / iterations;

  // Percentile of current price
  let rank = 0;
  while (rank < iterations && simulatedPrices[rank] < currentPrice) {
    rank++;
  }
  const percentileCurrentPrice = Number(((rank / iterations) * 100).toFixed(1));

  // Build 10 histogram buckets
  const minP = simulatedPrices[0];
  const maxP = simulatedPrices[iterations - 1];
  const bucketWidth = Math.max((maxP - minP) / 10, 1);
  const buckets: MonteCarloBucket[] = [];

  for (let b = 0; b < 10; b++) {
    const bMin = minP + b * bucketWidth;
    const bMax = bMin + bucketWidth;
    const count = simulatedPrices.filter((p) => (b === 9 ? p >= bMin && p <= bMax : p >= bMin && p < bMax)).length;
    buckets.push({
      priceMin: Math.round(bMin),
      priceMax: Math.round(bMax),
      count,
      percentage: Number(((count / iterations) * 100).toFixed(1))
    });
  }

  return {
    iterations,
    meanPrice: Number(mean.toFixed(2)),
    p10Price: Number(p10.toFixed(2)),
    p50Price: Number(p50.toFixed(2)),
    p90Price: Number(p90.toFixed(2)),
    percentileCurrentPrice,
    buckets
  };
}

// Reverse DCF Root Solver: find implied 5-year volume CAGR that matches target market cap
export function solveImpliedGrowthRate(
  targetEquityValue: number,
  baseDeliveries: number,
  baseAsp: number,
  baseRevenue: number,
  inputs: ForecastInputs,
  netDebt: number,
  sharesOutstanding: number,
  currentPrice: number
): number {
  return solveBracketed(targetEquityValue, -0.30, 1.00, g =>
    calculateSimpleValuePerShare(baseDeliveries, baseAsp, baseRevenue,
      { ...inputs, volumeGrowthYears1to5: g, volumeGrowthYears6to10: g * 0.4 }, netDebt, sharesOutstanding) * sharesOutstanding);

}

// Reverse DCF Margin Solver: find implied gross margin given consensus growth
export function solveImpliedGrossMargin(
  targetEquityValue: number,
  baseDeliveries: number,
  baseAsp: number,
  baseRevenue: number,
  inputs: ForecastInputs,
  netDebt: number,
  sharesOutstanding: number,
  currentPrice: number
): number {
  return solveBracketed(targetEquityValue, 0, 1, margin =>
    calculateSimpleValuePerShare(baseDeliveries, baseAsp, baseRevenue,
      { ...inputs, targetGrossMargin: margin }, netDebt, sharesOutstanding) * sharesOutstanding);

}

// Dynamic MICAP (Market-Implied Competitive Advantage Period) Fade Solver
export function solveImpliedCapYears(
  targetEnterpriseValue: number,
  baseNopat: number,
  baseIc: number,
  wacc: number
): { capYears: number; fadeCurve: FadePoint[] } {
  // Initial ROIC
  const roic0 = baseIc > 0 ? baseNopat / baseIc : wacc * 1.5;
  
  // Numerical bisection for CAP N in [1, 25] years
  let lowN = 1.0;
  let highN = 25.0;
  let bestN = 7.0;

  for (let iter = 0; iter < 30; iter++) {
    const midN = (lowN + highN) / 2;
    // Calculate EV with midN years of fade
    let evEstimate = 0;
    const maxT = 20;

    for (let t = 1; t <= maxT; t++) {
      let roicT = wacc;
      if (t <= midN) {
        // Linear fade from roic0 to wacc over midN years
        const fraction = t / midN;
        roicT = roic0 - fraction * (roic0 - wacc);
      }
      const nopatT = baseNopat * Math.pow(1.04, Math.min(t, midN));
      const reinvestmentT = roicT > 0 ? (nopatT * 0.04) / roicT : 0;
      const fcffT = nopatT - reinvestmentT;
      evEstimate += fcffT / Math.pow(1 + wacc, t);
    }
    // Terminal value at competitive equilibrium
    const terminalNopat = baseNopat * Math.pow(1.04, midN);
    const tv = terminalNopat / wacc;
    evEstimate += tv / Math.pow(1 + wacc, maxT);

    if (Math.abs(evEstimate - targetEnterpriseValue) < 100) {
      bestN = midN;
      break;
    }
    if (evEstimate < targetEnterpriseValue) {
      lowN = midN;
    } else {
      highN = midN;
    }
    bestN = midN;
  }

  // Generate 15-year fade curve
  const fadeCurve: FadePoint[] = [];
  for (let yr = 1; yr <= 15; yr++) {
    let r = wacc;
    if (yr <= bestN) {
      r = roic0 - (yr / bestN) * (roic0 - wacc);
    }
    fadeCurve.push({
      year: yr,
      roic: Number(r.toFixed(4)),
      wacc: Number(wacc.toFixed(4))
    });
  }

  return {
    capYears: Number(bestN.toFixed(1)),
    fadeCurve
  };
}

// Generate Reverse Valuation 2D Sensitivity Grid
export function generateReverseSensitivityGrid(
  baseDeliveries: number,
  baseAsp: number,
  baseRevenue: number,
  inputs: ForecastInputs,
  netDebt: number,
  sharesOutstanding: number,
  currentPrice: number
) {
  const growthRates = [0.05, 0.10, 0.15, 0.20, 0.25, 0.30, 0.40];
  const margins = [-0.15, -0.10, -0.05, 0, 0.05, 0.10, 0.15].map(d => Math.min(1, Math.max(0, inputs.targetGrossMargin + d)));

  const grid: { growth: number; margin: number; sharePrice: number }[][] = [];

  for (const margin of margins) {
    const row: { growth: number; margin: number; sharePrice: number }[] = [];
    for (const g of growthRates) {
      const testInputs = {
        ...inputs,
        volumeGrowthYears1to5: g,
        volumeGrowthYears6to10: g * 0.4,
        targetGrossMargin: margin
      };
      const val = project(baseDeliveries, baseAsp, baseRevenue, testInputs, netDebt, sharesOutstanding, currentPrice);
      row.push({
        growth: g,
        margin,
        sharePrice: val.valuePerShare
      });
    }
    grid.push(row);
  }

  return { growthRates, margins, grid };
}

// NaN explicitly means no supported solution, never a clipped boundary estimate.
export function solveBracketed(target: number, low: number, high: number, evaluate: (x: number) => number,
  tolerance = Math.max(1, Math.abs(target) * 0.0001)): number {
  const a = evaluate(low), b = evaluate(high);
  if (![target, a, b].every(Number.isFinite) || b <= a || target < a || target > b) return NaN;
  if (Math.abs(a - target) <= tolerance) return low;
  if (Math.abs(b - target) <= tolerance) return high;
  for (let i = 0; i < 60; i++) {
    const mid = (low + high) / 2;
    const value = evaluate(mid);
    if (!Number.isFinite(value)) return NaN;
    if (Math.abs(value - target) <= tolerance) return mid;
    if (value < target) low = mid; else high = mid;
  }
  return NaN;
}
