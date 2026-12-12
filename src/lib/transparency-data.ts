import { billingMonthKey } from './billing-data';
import { currentFinanceMonth, financeMonthPattern, type CashPeriodSummary } from './cash-data';
import { expenseNatureLabel, expenseNatures, type classifyExpense } from './expense-classification';

export const transparencyTabs = ['cashflow_summary','public_ledger','dues_breakdown','citizen_confirm','audit_faq'] as const;
export type TransparencySubTab = typeof transparencyTabs[number];
export const publicCashCategories = {
  DUES:'Iuran warga', SECURITY:'Keamanan', CLEANING:'Kebersihan', UTILITIES:'Utilitas', FACILITIES:'Fasilitas umum',
  AID:'Bantuan sosial', EXPENSE:'Pengeluaran operasional lain', STAFF_LOAN:'Kasbon petugas',
  TRANSFER:'Mutasi internal', OPENING:'Saldo awal rekening', OTHER:'Kas lainnya',
} as const;
export type PublicCashCategory = keyof typeof publicCashCategories;
export const PUBLIC_JOURNAL_PAGE_SIZE = 20;
export const PUBLIC_CSV_LIMIT = 10_000;
export interface PublicReportPeriod {year:number;month:number}
export interface PublicReportFilters {tab:TransparencySubTab;direction:''|'IN'|'OUT';category:PublicCashCategory|'';scope:''|'expenses';page:number}
export type PublicExpenseClassification = ReturnType<typeof classifyExpense>;
export const publicExpenseNatureLabels = { ...expenseNatures, UNCLASSIFIED:expenseNatureLabel('UNCLASSIFIED') };
export interface PublicJournalEntry {reference:string;date:string;direction:'IN'|'OUT';category:PublicCashCategory;label:string;amount:number;balance:number;expense:PublicExpenseClassification|null}
export interface PublicDuesMonth {
  month:number;billed:number;paid:number;partial:number;unpaid:number;billedAmount:number;received:number;remaining:number;
}
export interface PublicDuesHouse {
  code:string;
  status:'paid'|'partial'|'unpaid'|'unbilled';
  arrearsMonths:number;
}
export interface PublicDuesArrears {
  asOf:string;homes:number;remaining:number;hasUndatedPayments:boolean;
  byMonths:{months:number;homes:number;remaining:number}[];
}
export interface PublicExpenseReport {
  month:string;total:number;net:number;
  byNature:Partial<Record<PublicExpenseClassification['expenseNature'],number>>;
  byPurpose:Partial<Record<PublicExpenseClassification['expensePurpose'],number>>;
  recent:{reference:string;date:string;category:PublicCashCategory;amount:number;reversal:boolean;expense:PublicExpenseClassification}[];
}
export interface PublicTransparencyData {
  period:PublicReportPeriod;periodLabel:string;currentMonth:string;previousMonth:string|null;nextMonth:string|null;
  communityName:string;bank:{name:string;number:string;holder:string}|null;
  cash:CashPeriodSummary|null;cashReconciled:boolean;duesCash:number;loanCashIn:number;loanCashOut:number;dues:PublicDuesMonth[];
  duesArrears:PublicDuesArrears|null;duesHouses:PublicDuesHouse[];
  outgoing:{category:PublicCashCategory;amount:number}[];journal:{rows:PublicJournalEntry[];total:number;page:number};expenses:PublicExpenseReport|null;
  shareUrl:string;qrCode:string;
  duty:{handover:string;current:number;upcoming:{date:string;turn:number}[]}|null;
}
export function publicReportPeriod(year?:string|null,month?:string|null,period?:string|null):PublicReportPeriod {
  const now=currentFinanceMonth();
  const [currentYear,currentMonth]=now.split('-').map(Number);
  const y=Number(year),m=Number(month);
  let key = period && financeMonthPattern.test(period) ? period :
    billingMonthKey(Number.isInteger(y)&&y>=1900&&y<=2199?y:currentYear,Number.isInteger(m)&&m>=1&&m<=12?m:currentMonth);
  if(key<'1900-01' || key>now) key=now;
  const [validYear,validMonth]=key.split('-').map(Number);
  return {year:validYear,month:validMonth};
}
export function publicReportFilters(params:URLSearchParams):PublicReportFilters {
  const tab=params.get('tab') as TransparencySubTab;
  const dir=params.get('direction');
  const category=params.get('category') || '';
  const page=params.get('page') || '';
  return {tab:transparencyTabs.includes(tab)?tab:'cashflow_summary',direction:dir==='IN'||dir==='OUT'?dir:'',
    category:Object.hasOwn(publicCashCategories,category)?category as PublicCashCategory:'',
    scope:params.get('scope')==='expenses'?'expenses':'',
    page:/^\d{1,5}$/.test(page)?Math.max(1,Number(page)):1};
}
export function publicJournalParams({scope,direction,category}:PublicReportFilters) {
  return {scope,direction,category};
}
export function publicReportPath(period:PublicReportPeriod|string,tab:TransparencySubTab='cashflow_summary',params:Record<string,string|number|null|undefined>={}) {
  const month=typeof period==='string'?period:billingMonthKey(period.year,period.month);
  const search=new URLSearchParams(tab==='cashflow_summary'?undefined:{tab});
  for(const [key,value] of Object.entries(params)) if(value!==undefined && value!==null && value!=='') search.set(key,String(value));
  return '/transparency/'+month.replace('-','/')+(search.size?'?'+search:'');
}

export function publicReportLocation(params:URLSearchParams,period=publicReportPeriod(params.get('year'),params.get('month'),params.get('period'))) {
  const filters=publicReportFilters(params);
  return publicReportPath(period,filters.tab,filters.tab==='public_ledger'?{
    ...publicJournalParams(filters),page:filters.page>1?filters.page:undefined,download:params.get('download')==='csv'?'csv':undefined,
  }:{});
}
