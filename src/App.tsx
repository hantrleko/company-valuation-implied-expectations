import { verifiedCloses } from './industry/verifiedCloses';
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowUpRight, ChartNoAxesCombined, CircleAlert, Download, FileText, GitCompareArrows, Link, Plus, RotateCcw, Search, SlidersHorizontal, Undo2 } from 'lucide-react';
import { COMPANIES } from './data/companies';
import { DEFAULT_FORECASTS } from './data/defaultForecasts';
import { HISTORICAL_DATA } from './data/historicalData';
import { BasePeriodMode, Company, DisclosureSource, ForecastInputs, QuarterData } from './types/financial';
import { validateForecastInputs } from './utils/dcfSolver';
import { calculateWithBasis, createValuationContext, estimateWithBasis, PriceAnchor, ValuationContext } from './utils/valuationContext';
import { FILING_BENCHMARK_PRICES, fetchLiveQuotes, LiveQuoteItem } from './utils/liveQuoteService';
import { formatCurrency, formatPercent } from './utils/formatters';
import { parseScenario, ScenarioState, scenarioUrl } from './utils/scenarioState';
import { changeDraft, companyWorkspaceKey, CompanyWorkspace, defaultDraft, Draft, draftFromSnapshot, loadWorkspace, persistWorkspace,
  PriceMode, sameDraft, SavedScenario, snapshotDraft } from './utils/workbenchState';
import { downloadDynamicIcBrief } from './utils/icReportExporter';
import { workbenchReport } from './utils/workbenchReport';
import { WorkbenchAssumptions } from './components/WorkbenchAssumptions';
import { WorkbenchComparison, WorkbenchOverview } from './components/WorkbenchOverview';
import { WorkbenchDialog, WorkbenchOverlay } from './components/WorkbenchDialog';
import { ScenarioDifferenceChart, WorkbenchCharts } from './components/WorkbenchCharts';
import { EvidenceFilter, getEvidenceGaps, WorkbenchEvidence } from './components/WorkbenchEvidence';
import { StageId } from './components/StageNavigator';
import { CommandPaletteModal } from './components/CommandPaletteModal';
import { DisclosureDrawer } from './components/DisclosureDrawer';
import { PeerDuelModal } from './components/PeerDuelModal';
import { PredictionSeed, StructuredLedger } from './components/StructuredLedger';
import { alignReportedDrivers, applyResearchBaseline, baselineLabel, chooseBaseline, fiscalYears, latestQuarterWindow, trailingDataStatus } from './utils/researchData';
import { clockInNewYork, convertSharePrice, HistoricalQuote, marketInstant, ResearchTime } from './utils/researchPrices';
import { compareResearch, freezeResearch, summarizeResearch } from './utils/researchSnapshots';
import { loadHistoryQuotes, quotesKey } from './utils/workspaceBackup';
import { readRecord, writeRecord } from './utils/workspaceStorage';
import { BaselineNotice, ResearchPeriodEvidence, ResearchPriceImport, ResearchTimeControl, TrailingDataNotice } from './components/WorkbenchResearchData';
import { PriceExplanation, ReportedOperatingModel, ReportedScenarioProjection } from './components/WorkbenchResearchModel';
import './workbench.css';

const ResearchMemoModal = lazy(() => import('./components/memos/ResearchMemoModal').then(module => ({ default: module.ResearchMemoModal })));
const RawDisclosuresStage = lazy(() => import('./components/stages/RawDisclosuresStage').then(module => ({ default: module.RawDisclosuresStage })));
const FinancialReconstructionStage = lazy(() => import('./components/stages/FinancialReconstructionStage').then(module => ({ default: module.FinancialReconstructionStage })));
const ScenarioForecastingStage = lazy(() => import('./components/stages/ScenarioForecastingStage').then(module => ({ default: module.ScenarioForecastingStage })));
const ArchivedReport = lazy(() => import('./components/WorkbenchResearchArchive').then(module => ({ default: module.ArchivedReport })));
const SavedResearch = lazy(() => import('./components/WorkbenchResearchArchive').then(module => ({ default: module.SavedResearch })));
const WorkspaceBackup = lazy(() => import('./components/WorkbenchResearchArchive').then(module => ({ default: module.WorkspaceBackup })));
const panelLoading = <p className="wb-muted" role="status">正在加载页面…</p>;

const pages = [
  ['overview', '概览'], ['forecast', '经营与预测'], ['valuation', '估值与预期'],
  ['evidence', '数据与证据'], ['research', '研究记录'],
] as const;
type Page = typeof pages[number][0];
type Panel = 'drivers' | 'scenarios' | 'sources' | 'disclosures' | 'reconstruction';
type Overlay = 'assumptions' | 'save' | 'share' | 'command' | 'memo' | 'peer' | 'disclosure' | 'archive';
const money = (value: number) => formatCurrency(value, '$', 2);
const stageRoutes: Record<StageId, { page: Page; panel?: Panel }> = {
  disclosures: { page: 'evidence', panel: 'disclosures' },
  reconstruction: { page: 'evidence', panel: 'reconstruction' },
  drivers: { page: 'forecast', panel: 'drivers' },
  scenarios: { page: 'forecast', panel: 'scenarios' },
  valuation: { page: 'valuation' },
  'market-implied': { page: 'valuation' },
};

function readRoute(params: URLSearchParams) {
  const page = pages.find(([id]) => id === params.get('page'))?.[0];
  const panel = (['drivers', 'scenarios', 'sources', 'disclosures', 'reconstruction'] as const).find(id => id === params.get('panel'));
  return page ? { page, panel } : stageRoutes[params.get('stage') as StageId];
}

function readWorkspaceRevisions() {
  return Object.fromEntries(COMPANIES.map(company => {
    try { return [company.id, readRecord(companyWorkspaceKey(company.id))]; }
    catch { return [company.id, null]; }
  }));
}

function initialSession() {
  const params = new URLSearchParams(location.search);
  const rawShare = params.get('scenario');
  const shared = parseScenario(rawShare);
  const ticker = shared?.companyId || params.get('ticker')?.toLowerCase();
  const company = COMPANIES.find(item => item.id === ticker || item.ticker.toLowerCase() === ticker)
    || COMPANIES.find(item => item.industryId === params.get('industry')) || COMPANIES[0];
  const workspaces = Object.fromEntries(COMPANIES.map(item => [item.id, loadWorkspace(item.id, item.currentStockPrice)]));
  const route = readRoute(params);
  const workspace = workspaces[company.id];
  if (shared) {
    const draft = draftFromSnapshot(shared);
    workspaces[company.id] = { ...workspace, draft, reference: draft, selectedId: undefined };
  } else if (params.has('base') || params.has('priceMode') || ['g1', 'g2', 'gm', 'wacc', 'rdCap'].some(key => params.has(key))) {
    const { revenueModel: _revenueModel, ...legacyInputs } = DEFAULT_FORECASTS[company.id];
    const draft = { ...defaultDraft(company.id, company.currentStockPrice), inputs: { ...legacyInputs } };
    const base = params.get('base');
    if (base === '2024-FY' || base === '2025-FY') draft.basePeriod = base;
    const price = Number(params.get('price'));
    if (params.get('priceMode') === 'custom' && Number.isFinite(price) && price > 0) {
      draft.priceMode = 'custom';
      draft.customPrice = price;
    } else if (params.get('priceMode') === 'filing') draft.priceMode = 'filing';
    const scalarKeys = { g1: 'volumeGrowthYears1to5', g2: 'volumeGrowthYears6to10', gm: 'targetGrossMargin', wacc: 'wacc' } as const;
    for (const [query, key] of Object.entries(scalarKeys)) {
      if (params.has(query)) draft.inputs[key] = Number(params.get(query));
    }
    try { validateForecastInputs(draft.inputs); } catch { draft.inputs = DEFAULT_FORECASTS[company.id]; }
    if (params.get('rdCap') === '1') draft.accounting = { ...draft.accounting, capitalizeRD: true };
    workspaces[company.id] = { ...workspace, draft, reference: draft, selectedId: undefined };
  }
  return { company, workspaces, route, shared, revisions: readWorkspaceRevisions(), invalidShare: rawShare !== null && !shared };
}

function applyOverride(quarter: QuarterData, override: Draft['override']): QuarterData {
  if (!override) return quarter;
  const metric = (field: 'deliveries' | 'asp' | 'totalRevenue' | 'totalGrossMargin', value: number) => ({
    ...quarter[field], value,
    disclosure: { ...quarter[field].disclosure, verified: false, evidenceKind: 'assumption' as const, quote: '用户输入的年度或 TTM 假设。' },
  });
  return {
    ...quarter, periodLabel: override.periodLabel, deliveries: metric('deliveries', override.deliveries),
    asp: metric('asp', override.asp), totalRevenue: metric('totalRevenue', override.totalRevenue),
    totalGrossMargin: metric('totalGrossMargin', override.grossMargin),
  };
}

export function App() {
  const [initial] = useState(initialSession);
  const [company, setCompany] = useState(initial.company);
  const [workspaces, setWorkspaces] = useState(initial.workspaces);
  const persisted = useRef(initial.workspaces);
  const savedRevisions = useRef(initial.revisions);
  const [page, setPage] = useState<Page>(initial.route?.page ?? 'overview');
  const [panel, setPanel] = useState<Panel | undefined>(initial.route?.panel);
  const [overlay, setOverlay] = useState<Overlay | null>(null);
  const [quoteMap, setQuoteMap] = useState<Record<string, LiveQuoteItem>>({});
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [name, setName] = useState('');
  const [note, setNote] = useState('');
  const [saveForPrediction, setSaveForPrediction] = useState(false);
  const [archiveItem, setArchiveItem] = useState<SavedScenario>();
  const [predictionSeed, setPredictionSeed] = useState<PredictionSeed>();
  const [restored, setRestored] = useState(0);
  const [evidenceFilters, setEvidenceFilters] = useState<Record<string, EvidenceFilter>>({});
  const [storedQuotes, setStoredQuotes] = useState(loadHistoryQuotes);
  const [includeNote, setIncludeNote] = useState(false);
  const [share, setShare] = useState<{ url: string; snapshot: ScenarioState; privateNote?: string; copyFailed?: boolean }>();
  const [sharedView, setSharedView] = useState(initial.shared);
  const [compare, setCompare] = useState<{ companyId: string; ids: string[]; price: number }>();
  const [inspection, setInspection] = useState<{ name: string; period: string; value: string; source: DisclosureSource }>();
  const [priceText, setPriceText] = useState('');
  const [priceError, setPriceError] = useState('');
  const assumptionsPanel = useRef<HTMLElement>(null);
  const exportMenu = useRef<HTMLDetailsElement>(null);
  const workspace = workspaces[company.id];
  const { draft, saved } = workspace;
  const { inputs, basePeriod, accounting, priceMode, researchTime } = draft;
  const override = researchTime ? null : draft.override;
  const tickerQuote = quoteMap[company.id];
  const selected = saved.find(item => item.id === workspace.selectedId);
  const dirty = !sameDraft(draft, workspace.reference);

  useEffect(() => {
    for (const [companyId, value] of Object.entries(workspaces)) {
      if (value === persisted.current[companyId]) continue;
      try { savedRevisions.current[companyId] = persistWorkspace(companyId, value, savedRevisions.current[companyId]); }
      catch (failure) { setError(failure instanceof Error ? failure.message : '浏览器无法保存工作区。'); }
    }
    persisted.current = workspaces;
  }, [workspaces]);

  useEffect(() => {
    if (priceMode !== 'live' || researchTime) return;
    let active = true;
    const poll = async () => {
      try {
        const quotes = await fetchLiveQuotes();
        if (active) setQuoteMap(current => Object.fromEntries(Object.entries(quotes).map(([id, quote]) =>
          [id, quote.source === 'snapshot' && current[id]?.source === 'live' ? current[id] : quote])));
      }
      catch { /* The last quote remains available with its original fetch date. */ }
    };
    void poll();
    const interval = window.setInterval(poll, 30000);
    return () => { active = false; window.clearInterval(interval); };
  }, [priceMode, researchTime]);

  useEffect(() => {
    function restorePage(event: PopStateEvent) {
      const route = readRoute(new URLSearchParams(location.search));
      setPage(route?.page ?? 'overview');
      setPanel(route?.panel);
      requestAnimationFrame(() => window.scrollTo({ top: Number(event.state?.workbenchScroll) || 0 }));
    }
    window.addEventListener('popstate', restorePage);
    return () => window.removeEventListener('popstate', restorePage);
  }, []);

  useEffect(() => {
    const handleShortcut = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setOverlay(current => current === 'command' ? null : current || 'command');
      }
    };
    window.addEventListener('keydown', handleShortcut);
    return () => window.removeEventListener('keydown', handleShortcut);
  }, []);
  useEffect(() => {
    if (!message) return;
    const timer = window.setTimeout(() => setMessage(''), 5000);
    return () => window.clearTimeout(timer);
  }, [message]);

  const matchingQuote = researchTime && (draft.historicalQuote ?? [...storedQuotes, ...verifiedCloses].find(quote =>
    quote.companyId === company.id && quote.sessionDate === researchTime.date));
  const cutoff = researchTime && marketInstant(researchTime);
  const historicalQuote = matchingQuote && (!cutoff || Date.parse(matchingQuote.observedAt) <= Date.parse(cutoff)) ? matchingQuote : undefined;
  const cutoffTime = useMemo(() => researchTime && ({
    ...researchTime, time: researchTime.time ?? (priceMode === 'historical' && historicalQuote ? clockInNewYork(historicalQuote.observedAt) : undefined),
  }), [researchTime, priceMode, historicalQuote]);
  const selection = useMemo(() => chooseBaseline(company.id, basePeriod, cutoffTime, draft.pinnedBaselineId),
    [company.id, basePeriod, cutoffTime, draft.pinnedBaselineId]);
  const baseline = selection.baseline;
  const trailing = useMemo(() => trailingDataStatus(company.id, cutoffTime), [company.id, cutoffTime]);
  const sessionAnchor = priceMode === 'historical' ? historicalQuote : undefined;
  const missingPrice = priceMode === 'historical' && !historicalQuote;
  const price = sessionAnchor && baseline ? convertSharePrice(sessionAnchor.price, sessionAnchor.shareBasis, baseline.shareBasis)
    : priceMode === 'custom' || priceMode === 'historical' ? draft.customPrice
      : priceMode === 'filing' ? company.filingBenchmarkPrice || FILING_BENCHMARK_PRICES[company.id]
        : tickerQuote?.price ?? company.currentStockPrice;
  useEffect(() => { setPriceText(String(price)); setPriceError(''); }, [company.id, price, priceMode]);
  const quarters = HISTORICAL_DATA[company.id];
  const supportsReconstruction = company.id === 'tsla' || company.id === 'nvda'
    || quarters.every(row => row.depreciationAmortization.disclosure.verified && row.accountsPayable.disclosure.verified);
  const template = quarters.find(quarter => quarter.period === basePeriod) ?? quarters.find(quarter => quarter.period === '2025-FY')!;
  const baseQuarter = useMemo(() => baseline ? applyOverride(applyResearchBaseline(template, baseline), override) : template,
    [template, baseline, override]);
  const modelInputs = useMemo(() => baseline ? alignReportedDrivers(inputs, baseline, !!override) : inputs, [baseline, inputs, override]);
  const result = useMemo<{ context: ValuationContext | null; error?: string }>(() => {
    if (!baseline || selection.status !== 'available' || missingPrice) return { context: null };
    const anchor: PriceAnchor = {
      price, currency: 'USD', source: priceMode === 'live' ? tickerQuote?.source ?? 'snapshot' : priceMode,
      observedAt: sessionAnchor?.observedAt ?? (priceMode === 'live' ? tickerQuote?.observedAt ?? null : null),
      rawObservedAt: priceMode === 'live' && tickerQuote?.source === 'live' ? tickerQuote.timestamp.replace(/^来源时间:\s*/, '') : undefined,
      fetchedAt: priceMode === 'live' ? tickerQuote?.fetchedAt ?? '' : '', historicalQuote: sessionAnchor,
    };
    try {
      return { context: createValuationContext(company, baseQuarter, modelInputs, baseline.fiscalYear, anchor,
        undefined, { baseline, researchTime: cutoffTime, implied: draft.implied }) };
    } catch (failure) {
      return { context: null, error: failure instanceof Error ? failure.message : '估值所需资料未齐。' };
    }
  }, [baseline, selection.status, missingPrice, price, priceMode, tickerQuote, sessionAnchor, company, baseQuarter, modelInputs, cutoffTime, draft.implied]);
  const context = result.context;
  const valuation = context?.valuation;
  const gaps = context ? getEvidenceGaps(context, baseQuarter) : [];
  const activeComparison = compare?.companyId === company.id ? compare : undefined;
  const compareIds = activeComparison?.ids ?? [];
  const fixedPrice = activeComparison?.price ?? price;
  const rows = useMemo(() => {
    if (!context) return [];
    const chosen = saved.filter(item => activeComparison?.ids.includes(item.id));
    if (!chosen.length) return [{ name: '当前假设', valuation: context.valuation }];
    const evaluate = (forecast: ForecastInputs) => estimateWithBasis({ ...context.basis, price: fixedPrice },
      { ...alignReportedDrivers(forecast, context.baseline, !!override),
        baseYear: context.baseline.fiscalYear, elapsedYears: context.inputs.elapsedYears });
    return [{ name: '当前假设', valuation: evaluate(context.inputs) },
      ...chosen.map(item => ({ name: item.name, valuation: evaluate(item.state.inputs) }))];
  }, [saved, activeComparison, context, fixedPrice, override]);

  function updateWorkspace(update: (current: CompanyWorkspace) => CompanyWorkspace) {
    const id = company.id;
    setWorkspaces(current => ({ ...current, [id]: update(current[id]) }));
  }
  function leaveSharedView() {
    if (!sharedView || sharedView.companyId !== company.id) return;
    const url = new URL(location.href);
    url.searchParams.delete('scenario');
    history.replaceState(history.state, '', url);
    setSharedView(null);
  }
  function updateDraft(next: Draft) {
    try {
      validateForecastInputs(next.inputs);
      if (sameDraft(draft, next)) return;
      setError('');
      leaveSharedView();
      updateWorkspace(current => changeDraft(current, next));
    } catch {
      setError('估值假设无效，已保留上次有效结果。请检查 WACC、终值增长与终值 ROIC 的关系。');
    }
  }

  function selectCompany(next: Company) {
    setCompany(next);
    setPredictionSeed(undefined);
    setMessage('');
    setError('');
  }
  function navigate(next: Page, sub?: Panel) {
    const targetPanel = sub ?? (next === 'forecast' ? 'drivers' : undefined);
    if (next !== page || targetPanel !== panel) {
      history.replaceState({ ...history.state, workbenchScroll: window.scrollY }, '', location.href);
      const url = new URL(location.href);
      url.searchParams.set('page', next);
      url.searchParams.delete('stage');
      if (targetPanel) url.searchParams.set('panel', targetPanel);
      else url.searchParams.delete('panel');
      history.pushState({ workbenchScroll: window.scrollY }, '', url);
    }
    setPage(next);
    setPanel(targetPanel);
  }
  function navigateStage(stage: StageId) {
    const route = stageRoutes[stage];
    navigate(route.page, route.panel);
  }
  function commitPrice() {
    const amount = Number(priceText);
    if (!priceText.trim() || !Number.isFinite(amount) || amount <= 0 || amount > 1000000) {
      setPriceError('请输入大于 0 且不超过 1,000,000 的美元价格。');
      return;
    }
    updateDraft({ ...draft, customPrice: amount });
    setPriceError('');
  }
  function setPriceMode(next: PriceMode) {
    updateDraft({ ...draft, priceMode: next, historicalQuote: next === 'historical' ? draft.historicalQuote : undefined,
      customPrice: next === 'custom' ? price : draft.customPrice });
  }
  function setResearchTime(next?: ResearchTime) {
    updateDraft({ ...draft, researchTime: next, pinnedBaselineId: undefined, historicalQuote: undefined,
      priceMode: next ? (researchTime && priceMode === 'custom' ? 'custom' : 'historical') : priceMode === 'historical' ? 'live' : priceMode });
  }
  function selectBasePeriod(period: BasePeriodMode) {
    updateDraft({ ...draft, basePeriod: period, pinnedBaselineId: undefined });
  }
  function importHistoryQuotes(quotes: HistoricalQuote[]) {
    const existing = loadHistoryQuotes();
    const index = new Map(existing.map(quote => [`${quote.companyId}:${quote.sessionDate}`, quote]));
    for (const quote of quotes) {
      const key = `${quote.companyId}:${quote.sessionDate}`;
      const prior = index.get(key);
      if (prior && JSON.stringify(prior) !== JSON.stringify(quote)) throw new Error(`历史价格已有不同版本 ${key}。当前价格已保留。`);
      index.set(key, quote);
    }
    const combined = [...index.values()];
    writeRecord(quotesKey, JSON.stringify(combined));
    setStoredQuotes(combined);
  }
  function reloadLocalWorkspace() {
    const current = Object.fromEntries(COMPANIES.map(company => [company.id, loadWorkspace(company.id, company.currentStockPrice)]));
    persisted.current = current;
    savedRevisions.current = readWorkspaceRevisions();
    setWorkspaces(current);
    setStoredQuotes(loadHistoryQuotes());
    setRestored(value => value + 1);
    setPredictionSeed(undefined);
    setError('');
  }
  function updateOverride(next: Draft['override']) {
    const targetGrossMargin = next ? next.grossMargin / 100
      : override && Math.abs(inputs.targetGrossMargin - override.grossMargin / 100) < .001
        ? DEFAULT_FORECASTS[company.id].targetGrossMargin : inputs.targetGrossMargin;
    updateDraft({ ...draft, override: next, inputs: { ...inputs, targetGrossMargin } });
    setMessage(next ? `已应用「${next.periodLabel}」收入与毛利假设。` : '已恢复所选财报基准。');
  }
  function applyPreset(preset: 'bull' | 'base' | 'bear' | 'consensus') {
    const defaults = DEFAULT_FORECASTS[company.id];
    const next = { ...defaults };
    if (preset === 'bull') {
      next.volumeGrowthYears1to5 += .08;
      next.targetGrossMargin = Math.min(next.targetGrossMargin + .03, .85);
    } else if (preset === 'bear') {
      next.volumeGrowthYears1to5 -= .08;
      next.targetGrossMargin -= .04;
      next.aspGrowthYearly = -.04;
    } else if (preset === 'consensus') {
      next.volumeGrowthYears1to5 = company.id === 'tsla' ? .15 : .20;
      next.targetGrossMargin = company.id === 'tsla' ? .175 : .735;
    }
    updateDraft({ ...draft, inputs: next });
  }

  function takeSnapshot(active: ValuationContext) {
    return { ...snapshotDraft(company.id, draft, active.price.price), name: selected?.name, baselineId: active.baselineId,
      modelVersion: active.modelVersion, historicalQuote: active.price.historicalQuote, inputs: active.inputs, archive: summarizeResearch(active) };
  }
  function openSave(forPrediction = false) {
    setName('');
    setNote('');
    setSaveForPrediction(forPrediction);
    setError('');
    setOverlay('save');
  }
  function saveScenario(event: React.FormEvent) {
    event.preventDefault();
    const cleanName = name.trim();
    if (!cleanName || !context) return;
    const item = { id: crypto.randomUUID(), name: cleanName, savedAt: new Date().toISOString(),
      state: { ...takeSnapshot(context), name: cleanName }, archive: freezeResearch(context, note.trim(), draft.revisionOf) };
    const next = { ...workspace, saved: [...saved, item], reference: draft, selectedId: item.id };
    try {
      savedRevisions.current[company.id] = persistWorkspace(company.id, next, savedRevisions.current[company.id]);
      persisted.current = { ...persisted.current, [company.id]: next };
      updateWorkspace(() => next);
      leaveSharedView();
      setOverlay(null);
      setMessage('场景和原始估值已保存。');
      if (saveForPrediction) createPrediction(item);
    } catch (failure) { setError(failure instanceof Error ? failure.message : '场景保存失败。'); }
  }
  function loadScenario(id: string) {
    const item = saved.find(entry => entry.id === id);
    if (!item) {
      updateWorkspace(current => ({ ...current, selectedId: undefined }));
      return;
    }
    const restoredDraft = draftFromSnapshot(item.state);
    updateWorkspace(current => ({ ...changeDraft(current, restoredDraft), reference: restoredDraft, selectedId: id }));
    leaveSharedView();
    if (item.archive) openArchive(item);
    else setMessage(`已载入「${item.name}」的假设及价格。早期场景未保存原始输出。`);
  }
  function openArchive(item: SavedScenario) {
    setArchiveItem(item);
    setOverlay('archive');
  }
  function openArchiveById(id: string) {
    const item = saved.find(row => row.id === id);
    if (item) openArchive(item);
    else setMessage('此工作区暂缺预测关联的原始估值。');
  }
  function createPrediction(item: SavedScenario) {
    if (!item.archive) return;
    setOverlay(null);
    setPredictionSeed({ snapshotId: item.id, period: item.archive.baseline.periodKind === 'ttm'
      ? `截至 ${item.archive.baseline.periodEnd} 后 12 个月` : `FY${item.archive.baseline.fiscalYear + 1}`, name: item.name });
    navigate('research');
  }
  function recomputeArchive(item: SavedScenario) {
    if (!item.archive) return;
    const next = draftFromSnapshot(item.state);
    updateDraft({ ...draft, pinnedBaselineId: undefined, inputs: next.inputs, accounting: next.accounting,
      implied: next.implied, revisionOf: item.id });
    setOverlay(null);
    navigate('valuation');
    setMessage(`已将「${item.name}」的假设应用于当前研究时点。保存可生成新版本。`);
  }
  function undo() {
    leaveSharedView();
    updateWorkspace(current => {
      const previous = current.past[current.past.length - 1];
      return previous ? { ...current, draft: previous, past: current.past.slice(0, -1) } : current;
    });
    setMessage('已撤销上一次调整。');
  }
  function resetDraft() {
    const next = defaultDraft(company.id, company.currentStockPrice);
    updateDraft(next);
    updateWorkspace(current => ({ ...current, reference: next, selectedId: undefined }));
    setMessage('已恢复该公司的默认假设和财报基准。');
  }
  function toggleScenario(id: string) {
    const ids = compareIds.includes(id) ? compareIds.filter(item => item !== id) : [...compareIds, id].slice(0, 2);
    setCompare(ids.length ? { companyId: company.id, ids, price: fixedPrice } : undefined);
  }
  function showAssumptions() {
    if (window.matchMedia('(min-width: 1024px)').matches && assumptionsPanel.current) {
      assumptionsPanel.current.querySelector('input')?.focus();
    } else setOverlay('assumptions');
  }
  function toExport() {
    if (exportMenu.current?.open) {
      exportMenu.current.open = false;
      exportMenu.current.querySelector('summary')?.focus();
    }
  }
  function openShare() {
    if (!context) return;
    const snapshot = takeSnapshot(context);
    setIncludeNote(false);
    setShare({ url: scenarioUrl(snapshot, location.href), snapshot, privateNote: dirty ? undefined : selected?.archive?.note });
    setOverlay('share');
  }
  async function copyShare() {
    if (!share) return;
    try {
      await navigator.clipboard.writeText(share.url);
      setMessage('已复制分享链接，接收方会看到同一固定价格。');
      setOverlay(null);
    } catch { setShare({ ...share, copyFailed: true }); }
  }
  function exportContext() {
    if (!context) return;
    toExport();
    const file = new Blob([JSON.stringify({ ...context, baseQuarter, scenario: takeSnapshot(context) }, null, 2)], { type: 'application/json' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(file);
    link.download = `${company.ticker}-valuation-context.json`;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    setMessage('估值上下文下载已发起。');
  }
  function exportReport() {
    if (!context) return;
    toExport();
    downloadDynamicIcBrief(`${company.ticker}-valuation-${basePeriod}.md`,
      workbenchReport(context, scenarioUrl(takeSnapshot(context), location.href)));
    setMessage('估值报告下载已发起。');
  }

  const sourceLabel = priceMode === 'historical' ? '历史收盘价' : priceMode === 'custom' ? '情景价格'
    : priceMode === 'filing' ? '旧价假设' : tickerQuote?.source === 'live' ? '接入报价' : '演示快照';
  const activeShare = sharedView?.companyId === company.id ? sharedView : null;
  const versionMismatch = activeShare && ((activeShare.baselineId && activeShare.baselineId !== context?.baselineId)
    || (activeShare.modelVersion && activeShare.modelVersion !== context?.modelVersion));
  const showSidePanel = Boolean(context && (page === 'overview' || page === 'forecast' || page === 'valuation'));
  const priorScenario = [...saved].reverse().find(item => item.archive && item.id !== workspace.selectedId)
    ?? saved.find(item => item.id === workspace.selectedId && item.archive);
  const comparisonToPrior = useMemo(() => {
    if (!priorScenario?.archive || !context || page !== 'overview') return null;
    try { return compareResearch(priorScenario.archive, freezeResearch(context)); } catch { return null; }
  }, [priorScenario, context, page]);
  const closeOverlay = () => setOverlay(null);
  const inspect = (label: string, period: string, value: string, source: DisclosureSource) => {
    setInspection({ name: label, period, value, source });
    setOverlay('disclosure');
  };
  const assumptions = context && <WorkbenchAssumptions key={company.id} inputs={modelInputs} defaults={DEFAULT_FORECASTS[company.id]}
    companyId={company.id} currentValue={context.valuation.valuePerShare}
    preview={next => {
      try { return calculateWithBasis(context.basis, { ...context.inputs, ...next, elapsedYears: context.inputs.elapsedYears }).valuePerShare; }
      catch { return NaN; }
    }} onChange={next => updateDraft({ ...draft, inputs: next })} />;
  const annualOptions = fiscalYears(company.id);
  const trailingOptions = latestQuarterWindow(company.id, cutoffTime).slice().reverse();

  return <div className="workbench">
    <div data-workbench-content>
      <header className="wb-header">
        <div className="wb-frame wb-toolbar">
          <div className="wb-brand"><span className="wb-mark"><ChartNoAxesCombined size={19} /></span>
            <div><span className="wb-brand-name">Eugene Finance</span><span className="wb-brand-caption">估值工作台</span></div>
          </div>
          <div className="wb-context-controls">
            <label className="wb-control"><span>公司</span><select aria-label="选择公司" value={company.id}
              onChange={event => selectCompany(COMPANIES.find(item => item.id === event.target.value)!)}>
              {COMPANIES.map(item => <option value={item.id} key={item.id}>{item.ticker} · {item.chineseName}</option>)}
            </select></label>
            <label className="wb-control"><span>财报基准</span><select aria-label="财报基准" value={basePeriod}
              onChange={event => selectBasePeriod(event.target.value as BasePeriodMode)}>
              <optgroup label="年度财报">{annualOptions.map(year => <option key={year} value={`${year}-FY`}>FY{year}</option>)}</optgroup>
              <optgroup label="滚动十二个月">
                {trailingOptions.map(row => <option key={row.end} value={`TTM:${row.end}`}>TTM · {row.end}
                  {row.end === trailing?.latest.end && trailing.selection.status === 'incomplete' ? ' · 估值待核验' : ''}</option>)}
                {basePeriod.startsWith('TTM:') && !trailingOptions.some(row => row.end === basePeriod.slice(4))
                  && <option value={basePeriod}>TTM · {basePeriod.slice(4)}</option>}
              </optgroup>
            </select></label>
            <label className="wb-control"><span>价格来源</span><select aria-label="价格来源" value={priceMode}
              onChange={event => setPriceMode(event.target.value as PriceMode)}>
              <option value="live" disabled={!!researchTime}>接入报价</option><option value="filing" disabled={!!researchTime}>旧价假设</option>
              <option value="custom">情景价格</option><option value="historical" disabled={!researchTime}>历史收盘价</option>
            </select></label>
          </div>
          <div className="wb-toolbar-actions">
            <button className="wb-icon-button" title="快速搜索（Ctrl / ⌘ + K）" aria-label="快速搜索" onClick={() => setOverlay('command')}><Search size={17} /></button>
            <button className="wb-button" aria-label="分享场景" onClick={openShare} disabled={!context}><Link size={15}/><span>分享</span></button>
            <details className="wb-export" ref={exportMenu} onKeyDown={event => { if (event.key === 'Escape') { toExport(); exportMenu.current?.querySelector('summary')?.focus(); } }}>
              <summary className="wb-button"><Download size={15}/> 导出</summary>
              <div className="wb-export-menu">
                <button onClick={exportContext} disabled={!context}>完整估值上下文 JSON</button><button onClick={exportReport} disabled={!context}>估值报告 Markdown</button>
              </div>
            </details>
            <button className="wb-button wb-primary" onClick={() => openSave()} disabled={!context}><Plus size={16}/> 保存场景</button>
          </div>
        </div>
      </header>

      <main className="wb-frame wb-main">
        <div className="wb-title-row">
          <div><p className="wb-eyebrow">{company.ticker} <span>·</span> {company.market} <span>·</span> USD</p>
            <h1>{company.chineseName}<span> / </span>估值工作台</h1></div>
          <div className="wb-scenario-tools">
            <label className="wb-control"><span>场景</span><select aria-label="已保存场景" value={workspace.selectedId || ''}
              onChange={event => loadScenario(event.target.value)}>
              <option value="">{activeShare?.name || (activeShare ? '分享快照' : '当前草稿')}</option>
              {saved.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select></label>
            <span className={dirty ? 'wb-dirty wb-amber' : 'wb-muted'}>{dirty ? '有未保存修改' : selected ? '已保存' : '本地工作区'}</span>
            <button className="wb-icon-button" title="撤销上一次调整" aria-label="撤销上一次调整" onClick={undo} disabled={!workspace.past.length}><Undo2 size={16}/></button>
            <button className="wb-icon-button" title="恢复默认基准" aria-label="恢复默认基准" onClick={resetDraft}><RotateCcw size={16}/></button>
          </div>
        </div>

        <div className="wb-research-strip" aria-label="研究基准">
          <ResearchTimeControl value={researchTime} onChange={setResearchTime} />
          <div className="wb-context-caption">
            {baseline && <span>{baselineLabel(baseline)} · 披露 {baseline.availableFrom}</span>}
            <span>{context?.price.observedAt ? `报价时点 ${context.price.observedAt}` : researchTime ? '价格时点未知或使用情景价格' : '财报期末折现'}</span>
          </div>
          <a className="wb-button wb-button-quiet" href={"?page=rolling&focus="+(company.id==='tsla'?'nvda':company.id)}>三家滚动四季对比</a>
          <button type="button" className="wb-button wb-button-quiet" onClick={() => navigate('evidence', 'sources')}>财报版本与价格</button>
        </div>
        <TrailingDataNotice key={company.id} companyId={company.id} current={baseline} asOf={cutoffTime}
          data={trailing} onSelect={selectBasePeriod} />
        {activeShare && <section className="wb-notice" aria-label="分享原版" role="status">
          <p>{versionMismatch ? '链接中的财报或模型版本与当前不同。下方计算区使用当前引擎。' : '已还原分享场景，价格已固定。'}</p>
          {activeShare.archive ? <p>分享时的原值 {money(activeShare.archive.valuePerShare)} / 股 · 模型 {activeShare.modelVersion}
            {' '}· 折现日 {activeShare.archive.date} · 输入价 {money(activeShare.price)}</p> : <p>早期分享只包含假设和价格。</p>}
          {activeShare.note && <p className="wb-wrap">{activeShare.note}</p>}
        </section>}
        {initial.invalidShare && !activeShare && <p className="wb-notice">分享链接无法还原，已加载本地工作区。</p>}

        {context && valuation && baseline && <div className="wb-metrics" aria-label="估值摘要">
          <div className="wb-metric"><span>模型区间 <small>P10–P90</small></span>
            <strong>{money(valuation.monteCarlo.p10Price)} <i>–</i> {money(valuation.monteCarlo.p90Price)}</strong>
            <p>基准 DCF {money(valuation.valuePerShare)} / 股 · 加权 {money(valuation.expectedValuePerShare)}</p></div>
          <div className="wb-metric">
            <span>输入价格 <small>USD / 股</small></span>
            {priceMode === 'custom' ? <label className="wb-price-entry"><b>$</b>
              <input value={priceText} inputMode="decimal" aria-label="固定输入价格" aria-invalid={!!priceError}
                aria-describedby={priceError ? 'wb-price-error' : undefined}
                onChange={event => setPriceText(event.target.value)} onBlur={commitPrice}
                onKeyDown={event => { if (event.key === 'Enter') commitPrice(); if (event.key === 'Escape') { setPriceText(String(price)); setPriceError(''); } }} />
            </label> : <strong>{money(price)}</strong>}
            <p id="wb-price-error" className={priceError ? 'wb-field-error' : ''}>{priceError || (priceMode === 'live' ? `${sourceLabel} · 交易时点待核验` : sourceLabel)}</p>
          </div>
          <button type="button" className="wb-metric wb-status-metric" onClick={() => navigate('valuation')}><span>隐含增长 <small>前五年</small></span>
            <strong>{context.growth.value === null ? '无有效解' : formatPercent(context.growth.value)}</strong>
            <p>毛利率固定 · 后五年 {formatPercent(context.implied.laterGrowth)}</p></button>
          <button className="wb-metric wb-status-metric" onClick={() => navigate('evidence', 'sources')}>
            <span>数据状态 <ArrowUpRight size={15}/></span>
            <strong className="wb-amber"><CircleAlert size={19}/> 待复核 {gaps.length} 项</strong>
            <p>{override ? '用户覆盖基准生效' : `财报截至 ${baseline.periodEnd}`}</p>
          </button>
        </div>}
        {!context && priceMode === 'custom' && <label className="wb-control wb-manual-price"><span>情景价格（美元 / 股）</span>
          <input value={priceText} inputMode="decimal" aria-label="固定输入价格" aria-invalid={!!priceError}
            onChange={event => setPriceText(event.target.value)} onBlur={commitPrice}
            onKeyDown={event => { if (event.key === 'Enter') commitPrice(); }} />
          {priceError && <small className="wb-field-error">{priceError}</small>}</label>}

        <nav className="wb-tabs" aria-label="工作台页面">
          {pages.map(([id, label]) => <button key={id} aria-current={page === id ? 'page' : undefined} onClick={() => navigate(id)}>{label}</button>)}
        </nav>
        {error && <div className="wb-notice" role="alert">{error} <button onClick={() => setError('')}>关闭</button></div>}

        <div className={showSidePanel ? 'wb-main-grid' : ''}>
          <div className="wb-page-content">
            {!context && page !== 'research' && <BaselineNotice selection={selection} missingPrice={missingPrice} calculationError={result.error}
              onEvidence={() => navigate('evidence', 'sources')} onCustom={() => setPriceMode('custom')} />}
            {page === 'overview' && context && <>
              <WorkbenchOverview context={context} onValuation={() => navigate('valuation')} onAssumptions={showAssumptions} />
              {comparisonToPrior && priorScenario && <section className="wb-surface wb-section-top wb-since-freeze">
                <div><h2>较上次冻结的每股变化 {money(comparisonToPrior.total)}</h2><p className="wb-muted">原场景 {priorScenario.name}</p></div>
                <button className="wb-button wb-button-quiet" onClick={() => navigate('research')}>查看冻结报告</button>
              </section>}
              <WorkbenchComparison context={context} overrideLabel={override?.periodLabel} saved={saved} selection={compareIds} rows={rows} fixedPrice={fixedPrice}
                onSelect={toggleScenario} onRefresh={() => setCompare({ companyId: company.id, ids: compareIds, price })}
                onSave={() => openSave()}>
                <ScenarioDifferenceChart scenarios={rows}/>
              </WorkbenchComparison>
            </>}
            {page === 'forecast' && context && valuation && <>
              {inputs.segmentAnchors && !modelInputs.segmentAnchors && <p className="wb-notice" role="status">
                当前基准缺同口径的披露分部，估值使用合并收入模型。已编辑的分部假设可回到原期间继续查看。
              </p>}
              <nav className="wb-subnav" aria-label="经营与预测内容">
                <button className="wb-button" aria-pressed={panel !== 'scenarios'} onClick={() => navigate('forecast', 'drivers')}>经营驱动</button>
                <button className="wb-button" aria-pressed={panel === 'scenarios'} onClick={() => navigate('forecast', 'scenarios')}>情景预测</button>
              </nav>
              {panel !== 'scenarios' ? <ReportedOperatingModel key={context.baselineId} context={context}
                onApply={next => updateDraft({ ...draft, inputs: next })} /> :
                context.inputs.segmentAnchors || (context.inputs.revenueModel === 'consolidated' && !context.inputs.segments)
                  ? <ReportedScenarioProjection key={context.baselineId} context={context} onChange={next => updateDraft({ ...draft, inputs: next })} />
                  : <Suspense fallback={panelLoading}><ScenarioForecastingStage key={company.id} company={context.company} inputs={modelInputs} valuation={valuation}
                    onChangeInputs={next => updateDraft({ ...draft, inputs: next })} onApplyPreset={applyPreset} /></Suspense>}
            </>}
            {page === 'valuation' && context && <>
              <div className="wb-section-top wb-page-title"><div><h2>估值推导</h2><p className="wb-muted">现金流、终值与输入价格的对应关系</p></div>
                <div className="wb-actions">
                  <button className="wb-button" onClick={() => setOverlay('peer')}><GitCompareArrows size={16}/> 双公司对比</button>
                  <button className="wb-button" onClick={() => selected?.archive && !dirty ? createPrediction(selected) : openSave(true)}>从估值创建预测</button>
                </div></div>
              <PriceExplanation context={context} onSettings={implied => updateDraft({ ...draft, implied })}
                onApply={(growth, margin, laterGrowth) => updateDraft({ ...draft, inputs: { ...inputs,
                  volumeGrowthYears1to5: growth, targetGrossMargin: margin, volumeGrowthYears6to10: laterGrowth } })} />
              <WorkbenchCharts context={context} baseQuarter={baseQuarter}
                onApplySensitivity={(growth, margin) => updateDraft({ ...draft, inputs: { ...inputs, volumeGrowthYears1to5: growth, targetGrossMargin: margin } })} />
            </>}
            {page === 'evidence' && <>
              <nav className="wb-subnav" aria-label="数据与证据内容">
                <button className="wb-button" aria-pressed={!panel || panel === 'sources'} onClick={() => navigate('evidence', 'sources')}>来源与缺口</button>
                <button className="wb-button" aria-pressed={panel === 'disclosures'} disabled={!!researchTime} onClick={() => navigate('evidence', 'disclosures')}>历史披露与录入</button>
                <button className="wb-button" aria-pressed={panel === 'reconstruction'} disabled={!!researchTime || !supportsReconstruction}
                  title={supportsReconstruction ? undefined : '完整的折旧和摊销口径待核验'} onClick={() => navigate('evidence', 'reconstruction')}>财务重构</button>
              </nav>
              {(!panel || panel === 'sources' || researchTime) && <>
                <ResearchPeriodEvidence companyId={company.id} period={basePeriod} asOf={cutoffTime} selection={selection}
                  quote={historicalQuote} trailing={trailing} onSelect={selectBasePeriod} />
                <ResearchPriceImport onImport={importHistoryQuotes} />
                {context && <WorkbenchEvidence context={context} baseQuarter={baseQuarter} filter={evidenceFilters[company.id] ?? 'all'}
                  onFilter={filter => setEvidenceFilters(current => ({ ...current, [company.id]: filter }))} />}
              </>}
              {panel === 'disclosures' && !researchTime && <Suspense fallback={panelLoading}><RawDisclosuresStage key={company.id} company={context?.company ?? company} quarters={quarters}
                onInspect={inspect} customBaseOverride={override} onApplyBaseOverride={updateOverride} /></Suspense>}
              {panel === 'reconstruction' && !researchTime && !supportsReconstruction && <p className="wb-notice">折旧和摊销口径待核验。请在来源与缺口查看已核对的经营与估值数据。</p>}
              {panel === 'reconstruction' && !researchTime && supportsReconstruction && <Suspense fallback={panelLoading}><FinancialReconstructionStage company={context?.company ?? company} quarters={quarters}
                accountingOptions={accounting} onChangeAccountingOptions={next => updateDraft({ ...draft, accounting: next })} /></Suspense>}
            </>}
            {page === 'research' && <>
              <Suspense fallback={panelLoading}><SavedResearch key={company.id} saved={saved} onOpen={openArchive} onPrediction={createPrediction} /></Suspense>
              <StructuredLedger key={`${company.id}:${restored}`} companyId={company.id} seed={predictionSeed} onSnapshot={openArchiveById} />
              <Suspense fallback={panelLoading}><WorkspaceBackup onRestored={reloadLocalWorkspace} /></Suspense>
              <div className="wb-surface wb-archive wb-section-top">
                <div><h2>历史研究模板</h2><p className="wb-muted">含既有研究笔记、旧预测与假说复盘</p></div>
                <button className="wb-button" onClick={() => setOverlay('memo')}><FileText size={15}/> 打开历史模板</button>
              </div>
            </>}
          </div>
          {showSidePanel && <aside className="wb-side" ref={assumptionsPanel}>{assumptions}</aside>}
        </div>
      </main>
      {showSidePanel && <div className="wb-mobile-bar"><button className="wb-button wb-primary" onClick={showAssumptions}><SlidersHorizontal size={17}/> 调整估值假设</button></div>}
    </div>

    <div className="wb-feedback" aria-live="polite" role="status">
      {message && <div key={message} className="wb-toast">{message}<button aria-label="关闭操作提示" onClick={() => setMessage('')}>×</button></div>}
    </div>

    <WorkbenchDialog open={overlay === 'assumptions'} onClose={closeOverlay} title="调整估值假设" sheet>{assumptions}</WorkbenchDialog>
    <WorkbenchDialog open={overlay === 'save'} onClose={closeOverlay} title="保存当前场景">
      <form className="wb-dialog-form" onSubmit={saveScenario}>
        <label>场景名称<input aria-label="场景名称" maxLength={60} required value={name} onChange={event => setName(event.target.value)} placeholder="例如：毛利率修复" /></label>
        <label>研究判断（选填）<textarea aria-label="研究判断（选填）" rows={3} maxLength={3000} value={note} onChange={event => setNote(event.target.value)} /></label>
        <p className="wb-muted">{company.ticker} · {baseline?.periodEnd} · 固定输入价格 {money(price)}</p>
        {error && <p role="alert" className="wb-field-error">{error}</p>}
        <button className="wb-button wb-primary" disabled={!name.trim() || !context} type="submit">{saveForPrediction ? '保存并创建预测' : '保存为新场景'}</button>
      </form>
    </WorkbenchDialog>
    <WorkbenchDialog open={overlay === 'share'} onClose={closeOverlay} title="分享场景快照">
      {share && <div className="wb-dialog-form">
        <p>链接包含 {company.ticker} 的财报版本、估值假设、模型摘要和固定输入价 {money(share.snapshot.price)}。</p>
        {share.privateNote && <label className="wb-share-note"><input type="checkbox" checked={includeNote} onChange={event => {
          const include = event.target.checked;
          setIncludeNote(include);
          setShare({ ...share, url: scenarioUrl({ ...share.snapshot, note: include ? share.privateNote : undefined }, location.href) });
        }} /> 在链接中包含研究判断</label>}
        <input aria-label="场景分享链接" readOnly value={share.url} onFocus={event => event.target.select()} />
        {share.copyFailed && <p role="alert" className="wb-field-error">无法访问剪贴板。请选中链接并手动复制。</p>}
        <button className="wb-button wb-primary" onClick={() => void copyShare()}><Link size={15}/> 复制链接</button>
      </div>}
    </WorkbenchDialog>
    <WorkbenchDialog open={overlay === 'archive'} onClose={closeOverlay} title="原版估值报告">
      {archiveItem && <Suspense fallback={panelLoading}><ArchivedReport item={archiveItem} onRecompute={() => recomputeArchive(archiveItem)}
        onPrediction={() => createPrediction(archiveItem)} /></Suspense>}
    </WorkbenchDialog>

    {overlay === 'command' && <WorkbenchOverlay label="快速搜索" onClose={closeOverlay}>
      <CommandPaletteModal isOpen onClose={closeOverlay} onSelectCompany={selectCompany} onSelectStage={navigateStage}
        onOpenMemos={id => {
          const next = COMPANIES.find(item => item.id === id);
          if (next) selectCompany(next);
          navigate('research');
        }} />
    </WorkbenchOverlay>}
    {overlay === 'disclosure' && inspection && <WorkbenchOverlay label="披露来源" onClose={closeOverlay}>
      <DisclosureDrawer isOpen onClose={closeOverlay} metricName={inspection.name} periodLabel={inspection.period}
        formattedValue={inspection.value} disclosure={inspection.source} />
    </WorkbenchOverlay>}
    {overlay === 'memo' && <WorkbenchOverlay label="历史研究模板" onClose={closeOverlay}>
      <Suspense fallback={panelLoading}><ResearchMemoModal isOpen onClose={closeOverlay} activeCompany={context?.company ?? company}
        onSwitchCompany={id => { const next = COMPANIES.find(item => item.id === id); if (next) selectCompany(next); }}
        onExportIcBrief={exportReport} /></Suspense>
    </WorkbenchOverlay>}
    {overlay === 'peer' && context && <WorkbenchOverlay label="双公司对比" onClose={closeOverlay}>
      <PeerDuelModal activeContext={context} isOpen onClose={closeOverlay} initialCompanyA={context.company}
        defaultInputsMap={DEFAULT_FORECASTS} liveQuotes={quoteMap} onSelectCompanyInLab={selectCompany} />
    </WorkbenchOverlay>}
  </div>;
}
