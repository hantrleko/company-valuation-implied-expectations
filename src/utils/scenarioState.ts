import { ForecastInputs, AccountingOptions, BasePeriodMode } from '../types/financial';
import { validateForecastInputs } from './dcfSolver';
import { isSupportedBasePeriod, validBasePeriod } from './researchData';
import { HistoricalQuote, isHistoricalQuote, isResearchCompany, ResearchTime, validAnnualSpan, validResearchTime } from './researchPrices';
import { readSnapshotSummary, SnapshotSummary } from './researchSnapshots';
import type { ImpliedSettings } from './valuationContext';
export interface ScenarioState {
  version: 2; companyId: string; basePeriod: BasePeriodMode; price: number;
  inputs: ForecastInputs; accounting: AccountingOptions;
  baselineId?: string; modelVersion?: string; name?: string;
  researchTime?: ResearchTime; historicalQuote?: HistoricalQuote;
  archive?: SnapshotSummary; note?: string; implied?: ImpliedSettings; revisionOf?: string;
  override?: { periodLabel: string; deliveries: number; asp: number; totalRevenue: number; grossMargin: number;
    periodKind?: 'annual' | 'ttm'; start?: string; end?: string } | null;
}
export function parseScenario(raw: string | null): ScenarioState | null {
  if (!raw || raw.length > 30000) return null;
  try {
    const s = JSON.parse(raw) as ScenarioState;
    if (s.version !== 2 || !isResearchCompany(s.companyId) || !validBasePeriod(s.basePeriod) || !isSupportedBasePeriod(s.companyId, s.basePeriod)
      || !Number.isFinite(s.price) || s.price <= 0 || !s.accounting
      || typeof s.accounting.capitalizeRD !== 'boolean' || typeof s.accounting.excludeCreditsAndSubsidies !== 'boolean'
      || !Number.isInteger(s.accounting.rdAmortizationYears) || s.accounting.rdAmortizationYears < 1 || s.accounting.rdAmortizationYears > 10
      || [s.baselineId, s.modelVersion, s.name, s.revisionOf].some(value => value !== undefined && (typeof value !== 'string' || value.length > 200))
      || (s.researchTime !== undefined && !validResearchTime(s.researchTime))
      || (s.historicalQuote !== undefined && (!isHistoricalQuote(s.historicalQuote) || s.historicalQuote.companyId !== s.companyId
        || s.historicalQuote.sessionDate !== s.researchTime?.date))
      || (s.archive !== undefined && !readSnapshotSummary(s.archive))
      || (s.note !== undefined && (typeof s.note !== 'string' || s.note.length > 3000))
      || (s.implied !== undefined && (!s.implied || ![s.implied.fixedGrowth, s.implied.laterGrowth]
        .every(value => Number.isFinite(value) && value >= -.3 && value <= 1)))) return null;
    validateForecastInputs(s.inputs);
    if (s.override && (![s.override.deliveries,s.override.asp,s.override.totalRevenue].every(v=>Number.isFinite(v)&&v>0)
      || !Number.isFinite(s.override.grossMargin) || s.override.grossMargin<0 || s.override.grossMargin>100 || typeof s.override.periodLabel!=='string'
      || (s.override.periodKind !== undefined && (!['annual', 'ttm'].includes(s.override.periodKind)
        || !validAnnualSpan(s.override.start, s.override.end))))) return null;
    return s;
  } catch { return null; }
}
export function scenarioUrl(state: ScenarioState, location: string) {
  if (!parseScenario(JSON.stringify(state))) throw new Error('Invalid scenario');
  const url = new URL(location);
  url.search = '';
  url.searchParams.set('scenario', JSON.stringify(state));
  return url.toString();
}
