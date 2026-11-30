"""Rebuild selected annual facts from retained SEC Company Facts snapshots.
No latest-fact selection: accession, start and end are pinned explicitly.
"""
import json, hashlib
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
CONFIG = [
 ('tsla',2024,'2024-01-01','2024-12-31','0001628280-25-003063','tsla-20241231.htm'),
 ('tsla',2025,'2025-01-01','2025-12-31','0001628280-26-003952','tsla-20251231.htm'),
 # FY24 uses the FY25 comparative column, restated for the June 2024 split.
 ('nvda',2024,'2023-01-30','2024-01-28','0001045810-25-000023','nvda-20250126.htm'),
 ('nvda',2025,'2024-01-29','2025-01-26','0001045810-25-000023','nvda-20250126.htm'),
]
TAGS = {
 'totalRevenue':['Revenues','RevenueFromContractWithCustomerExcludingAssessedTax'],
 'costOfGoodsSold':['CostOfRevenue'], 'operatingProfit':['OperatingIncomeLoss'],
 'netIncome':['NetIncomeLoss'], 'operatingCashFlow':['NetCashProvidedByUsedInOperatingActivities'],
 'capex':['PaymentsToAcquirePropertyPlantAndEquipment','PaymentsToAcquireProductiveAssets'],
 'cashAndEquivalents':['CashAndCashEquivalentsAtCarryingValue'],
 'shortTermInvestments':['ShortTermInvestments','MarketableSecuritiesCurrent'],
 'debtCurrent':['DebtCurrent'], 'debtNoncurrent':['LongTermDebtNoncurrent','LongTermDebt'],
 'sharesOutstanding':['CommonStockSharesOutstanding'],
 'basicWeightedShares':['WeightedAverageNumberOfSharesOutstandingBasic'],
 'dilutedWeightedShares':['WeightedAverageNumberOfDilutedSharesOutstanding'],
 'rdExpense':['ResearchAndDevelopmentExpense'], 'sgaExpense':['SellingGeneralAndAdministrativeExpense'],
 'depreciationAmortization':['DepreciationDepletionAndAmortization','DepreciationDepletionAndAmortizationPropertyPlantAndEquipment'],
 'depreciationExpense':['Depreciation'],
 'financeLeaseLiabilities':['FinanceLeaseLiability'],
 'financeLeaseCurrent':['FinanceLeaseLiabilityCurrent'],
 'financeLeaseNoncurrent':['FinanceLeaseLiabilityNoncurrent'],
 'operatingLeaseCurrent':['OperatingLeaseLiabilityCurrent'],
 'operatingLeaseNoncurrent':['OperatingLeaseLiabilityNoncurrent'],
 'accountsReceivable':['AccountsReceivableNetCurrent'], 'inventory':['InventoryNet'],
 'accountsPayable':['AccountsPayableCurrent'],
}
# Tesla's combined cash-flow row is a custom filing disclosure. Preserve its
# definition instead of substituting it for pure depreciation and amortization.
TESLA_COMBINED_NONCASH = {2024: 5368, 2025: 6148}
TESLA_BALANCE_SHEET_DEBT_PLUS_FINANCE_LEASES = {2024: (2456, 5757), 2025: (1640, 6736)}
results=[]; manifest=[]
for company,fy,start,end,acc,doc in CONFIG:
 path=ROOT/'data/sources'/f'{company}-companyfacts.json'
 raw=path.read_bytes(); data=json.loads(raw)
 fields={}
 url=f'https://www.sec.gov/Archives/edgar/data/{data["cik"]}/{acc.replace("-", "")}/{doc}'
 for key,tags in TAGS.items():
  for tag in tags:
   fact=data['facts']['us-gaap'].get(tag,{})
   source_unit = 'shares' if 'Shares' in tag else 'USD'
   rows=[r for r in fact.get('units',{}).get(source_unit, [])
         if r['accn']==acc and r['end']==end
         and ('start' not in r or r['start']==start)]
   if rows:
    assert len({r['val'] for r in rows})==1, (key,rows)
    r=rows[0]
    fields[key]={'value':r['val']/1e6,'unit':'million shares' if 'Shares' in tag else 'USD million',
     'tag':'us-gaap:'+tag,'start':r.get('start'),'end':end,'filed':r['filed'],
     'accession':acc,'url':url,'status':'source-matched'}
    break
  if key not in fields: fields[key]={'value':None,'status':'unresolved','candidateTags':tags}
 filed=fields['totalRevenue']['filed']
 if company == 'tsla':
  fields['depreciationAmortizationImpairment']={
   'value':TESLA_COMBINED_NONCASH[fy], 'unit':'USD million',
   'tag':'Consolidated Statements of Cash Flows · Depreciation, amortization and impairment',
   'start':start, 'end':end, 'filed':filed, 'accession':acc, 'url':url,
   'status':'filing-matched'}
  current = fields['debtCurrent']['value'] + fields['financeLeaseCurrent']['value']
  noncurrent = fields['debtNoncurrent']['value'] + fields['financeLeaseNoncurrent']['value']
  assert (current, noncurrent) == TESLA_BALANCE_SHEET_DEBT_PLUS_FINANCE_LEASES[fy], (company, fy, current, noncurrent)
  assert fields['financeLeaseLiabilities']['value'] == fields['financeLeaseCurrent']['value'] + fields['financeLeaseNoncurrent']['value']
 else:
  # Note 17 gives operating lease liabilities. The finance lease liability is
  # not separately quantified by the mapped facts, so do not infer zero.
  assert all(fields[k]['value'] is None for k in ('financeLeaseLiabilities','financeLeaseCurrent','financeLeaseNoncurrent'))
 results.append({'id':f'{company}-FY{fy}-{acc}','companyId':company,'fiscalYear':fy,
  'periodStart':start,'periodEnd':end,'availableFrom':filed,'currency':'USD',
  'securityUnit':'ordinary share','shareBasis':'post-June-2024-split' if company=='nvda' else 'as-filed',
  'fields':fields,'sourceHash':hashlib.sha256(raw).hexdigest(),
  'limitations':['Company Facts source matching is not a completed accounting review.',
   'Net debt excludes operating leases. TSLA includes disclosed finance leases; NVDA finance lease liability is unresolved.',
   'Period-end shares are a dated proxy, not current diluted shares.']})
 manifest.append({'company':company,'fiscalYear':fy,'accession':acc,'document':url,
  'snapshot':str(path.relative_to(ROOT)),'sha256':hashlib.sha256(raw).hexdigest(),
  'retrievedOn':'2026-11-30','api':f'https://data.sec.gov/api/xbrl/companyfacts/CIK{data["cik"]:010d}.json'})
(ROOT/'src/data/pilotBaselines.json').write_text(json.dumps(results,indent=2),encoding='utf8')
(ROOT/'data/sources/manifest.json').write_text(json.dumps(manifest,indent=2),encoding='utf8')
for row in results:
 print(row['id'], 'unresolved:', [k for k,v in row['fields'].items() if v['value'] is None])
