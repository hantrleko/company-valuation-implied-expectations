import { writeFileSync } from 'node:fs';
import baselines from '../src/data/pilotBaselines.json';
import { HISTORICAL_DATA } from '../src/data/historicalData';
import { TSLA_DATA } from '../src/data/raw/tslaData';
import { NVDA_DATA } from '../src/data/raw/nvdaData';
import { FY2025_EXPANSION } from '../src/data/raw/fy2025Expansion';
const out=['company,fiscal_year,field,old_value,source_value,difference,status'];
for(const b of baselines){
 const raw=[...(b.companyId==='tsla'?TSLA_DATA:NVDA_DATA),...FY2025_EXPANSION[b.companyId]];
 const old=raw.find(q=>q.period===`${b.fiscalYear}-FY`)!;
 const row=HISTORICAL_DATA[b.companyId].find(q=>q.period===`${b.fiscalYear}-FY`)!;
 for(const [key,f] of Object.entries(b.fields)){
  const prev=key === 'cashAndEquivalents' ? undefined : (old as any)[key]?.value;
  out.push([b.companyId,b.fiscalYear,key,prev??'',f.value??'',prev!==undefined&&f.value!==null?f.value-prev:'',f.status].join(','));
 }
 const cashWithShortTermInvestments = b.fields.cashAndEquivalents.value! + b.fields.shortTermInvestments.value!;
 out.push([b.companyId,b.fiscalYear,'cashAndShortTermInvestments',old.cashAndEquivalents.value,
  cashWithShortTermInvestments,cashWithShortTermInvestments-old.cashAndEquivalents.value,'derived'].join(','));
 if(Math.abs(row.totalRevenue.value-row.costOfGoodsSold.value-row.totalGrossProfit.value)>1e-6) throw new Error('Gross profit identity failed');
 if(Math.abs(row.operatingCashFlow.value-row.capex.value-row.freeCashFlow.value)>1e-6) throw new Error('FCF identity failed');
 if(b.companyId === 'tsla') {
  const statedBalanceSheetAmount = b.fiscalYear === 2024 ? 8213 : 8376;
  if(row.totalDebt.value !== statedBalanceSheetAmount) throw new Error('TSLA debt plus finance lease bridge does not match the filing');
  if(b.fields.depreciationAmortization.value !== null || b.fields.depreciationAmortizationImpairment?.value == null) {
   throw new Error('TSLA combined noncash line must remain separate from pure D&A');
  }
 }
}
writeFileSync('docs/annual-baseline-differences.csv',out.join('\n'));
console.log('4 annual baselines: gross profit, FCF and TSLA lease bridge checked. Difference ledger written.');
