// Deterministic projection and inverse solver shared by both workbenches.
export interface ForecastInputs {
  baseYear?: number;
  elapsedYears?: number;
  depreciationRatioOfRevenue?: number;
  terminalRoic?: number;
  revenueModel?: 'consolidated';
  segmentAnchors?: { growth: number; laterGrowth: number; margin: number };
  segments?: { id: string; share: number; growth: number; margin: number; laterGrowth?: number; driver?: 'volume-price' | 'revenue' }[];
  volumeGrowthYears1to5: number; // e.g. 0.20 (20% CAGR)
  volumeGrowthYears6to10: number; // e.g. 0.08 (8% CAGR)
  aspGrowthYearly: number; // e.g. -0.02 (-2% annual ASP decline)
  targetGrossMargin: number; // e.g. 0.22 (22%)
  rdRatioOfRevenue: number; // e.g. 0.07 (7%)
  sgaRatioOfRevenue: number; // e.g. 0.08 (8%)
  capexRatioOfRevenue: number; // e.g. 0.08 (8%)
  deltaNwcRatioOfRevenue: number; // e.g. 0.02 (2% of incremental revenue)
  terminalGrowthRate: number; // e.g. 0.025 (2.5%)
  wacc: number; // e.g. 0.085 (8.5%)
  taxRate: number; // e.g. 0.15 (15%)

  // Scenario Probability Weights
  scenarioWeights: {
    bull: number; // e.g. 0.20 (20%)
    base: number; // e.g. 0.55 (55%)
    bear: number; // e.g. 0.25 (25%)
  };
}

export interface ForecastYear {
  segments?: { id: string; revenue: number; grossProfit: number }[];
  year: number; // 1 to 10
  calendarYear: number; // e.g. 2025, 2026...
  deliveries: number;
  asp: number;
  revenue: number;
  grossProfit: number;
  operatingExpenses: number;
  ebit: number;
  nopat: number;
  depreciation: number;
  capex: number;
  deltaNwc: number;
  fcff: number;
  remainingFraction: number;
  discountFactor: number;
  pvFcff: number;
  fadedRoic?: number;
}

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

export function yearsFromPeriodEnd(periodEnd: string, valuationDate: string) {
  const base = new Date(periodEnd);
  const target = Date.parse(valuationDate);
  if (!Number.isFinite(target) || target < base.getTime()) throw new Error('研究日应晚于财报期末。');
  const anniversary = (year: number) => {
    const boundary = new Date(base);
    boundary.setUTCFullYear(base.getUTCFullYear() + year);
    if (boundary.getUTCMonth() !== base.getUTCMonth()) boundary.setUTCDate(0);
    return boundary.getTime();
  };
  for (let year = 1; year <= 10; year++) {
    const end = anniversary(year);
    if (target < end) {
      const start = anniversary(year - 1);
      return year - 1 + (target - start) / (end - start);
    }
  }
  throw new Error('研究日超出这份财报的十年预测期。');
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
