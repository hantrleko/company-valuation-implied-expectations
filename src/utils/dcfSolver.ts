import { ForecastInputs, ValuationOutput, MonteCarloResult, MonteCarloBucket, FadePoint } from '../types/financial';

import { calculateBaseDCF as project, solveBracketed } from '../rolling/projection';
export { calculateBaseDCF, solveBracketed, validateForecastInputs } from '../rolling/projection';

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
