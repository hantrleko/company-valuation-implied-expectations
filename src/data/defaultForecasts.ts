import { ForecastInputs } from '../types/financial';

export const DEFAULT_FORECASTS: Record<string, ForecastInputs> = {
    tsla: {
      revenueModel: 'consolidated',
      volumeGrowthYears1to5: 0.18,
      volumeGrowthYears6to10: 0.08,
      aspGrowthYearly: -0.01,
      targetGrossMargin: 0.185,
      rdRatioOfRevenue: 0.045,
      sgaRatioOfRevenue: 0.055,
      capexRatioOfRevenue: 0.08,
      deltaNwcRatioOfRevenue: 0.015,
      terminalGrowthRate: 0.025,
      wacc: 0.088,
      taxRate: 0.12,
      scenarioWeights: { bull: 0.20, base: 0.55, bear: 0.25 }
    },
    nvda: {
      revenueModel: 'consolidated',
      volumeGrowthYears1to5: 0.24,
      volumeGrowthYears6to10: 0.10,
      aspGrowthYearly: 0.02,
      targetGrossMargin: 0.745,
      rdRatioOfRevenue: 0.09,
      sgaRatioOfRevenue: 0.025,
      capexRatioOfRevenue: 0.02,
      deltaNwcRatioOfRevenue: 0.02,
      terminalGrowthRate: 0.028,
      wacc: 0.092,
      taxRate: 0.14,
      scenarioWeights: { bull: 0.30, base: 0.55, bear: 0.15 }
    },
    amd: {
      revenueModel: 'consolidated',
      volumeGrowthYears1to5: 0.19,
      volumeGrowthYears6to10: 0.08,
      aspGrowthYearly: 0,
      targetGrossMargin: 0.55,
      rdRatioOfRevenue: 0.19,
      sgaRatioOfRevenue: 0.09,
      capexRatioOfRevenue: 0.045,
      deltaNwcRatioOfRevenue: 0.02,
      terminalGrowthRate: 0.025,
      wacc: 0.095,
      taxRate: 0.16,
      scenarioWeights: { bull: 0.25, base: 0.50, bear: 0.25 }
    },
    avgo: {
      revenueModel: 'consolidated',
      volumeGrowthYears1to5: 0.16,
      volumeGrowthYears6to10: 0.07,
      aspGrowthYearly: 0,
      targetGrossMargin: 0.68,
      rdRatioOfRevenue: 0.12,
      sgaRatioOfRevenue: 0.08,
      capexRatioOfRevenue: 0.018,
      deltaNwcRatioOfRevenue: 0.015,
      terminalGrowthRate: 0.025,
      wacc: 0.09,
      taxRate: 0.16,
      scenarioWeights: { bull: 0.25, base: 0.50, bear: 0.25 }
    },
};
