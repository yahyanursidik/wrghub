import { createHash } from 'node:crypto';
import QRCode from 'qrcode';
import { readSnapshot, type Query } from '../db/operational-query';
import { BILLING_COMMUNITY_ID, billingMonthKey, billingMonthLabel } from '../lib/billing-data';
import { currentFinanceMonth, financeMonthPattern, ledgerSources, monthBounds } from '../lib/cash-data';
import { classifyExpense, expenseNatures, expensePurposes } from '../lib/expense-classification';
import { roundCash } from '../lib/planning-data';
import { PUBLIC_CSV_LIMIT, PUBLIC_JOURNAL_PAGE_SIZE, publicJournalParams, publicReportPath,
  type PublicCashCategory, type PublicExpenseReport, type PublicJournalEntry, type PublicReportFilters,
  type PublicReportPeriod, type PublicTransparencyData } from '../lib/transparency-data';
import { areOperatingAccountsReconciled, getCashMonthlySummaries, outgoingSql } from './cash-ledger.service';
import { getPublicDues } from './public-dues.service';
import { getCommunityProfile } from './settings.service';

// Titles and category names are only used to classify legacy expenses on the server.
const safeJournal =
  "SELECT l.id,l.entry_date,l.direction,l.amount,l.source_type,l.created_at,"+
  "e.id AS expense_id,e.title AS expense_title,c.code AS expense_code,c.name AS expense_category_name,CASE "+
  "WHEN l.source_type IN ('PAYMENT','PAYMENT_REVERSAL') THEN 'DUES' "+
  "WHEN l.source_type IN ('STAFF_LOAN_DISBURSEMENT','STAFF_LOAN_INSTALLMENT','STAFF_LOAN_DISBURSEMENT_REVERSAL','STAFF_LOAN_INSTALLMENT_REVERSAL') THEN 'STAFF_LOAN' "+
  "WHEN l.source_type IN ('INTERNAL_TRANSFER','MUTASI_KAS_INTERNAL','RESERVE_TRANSFER') THEN 'TRANSFER' "+
  "WHEN l.source_type='OPENING_BALANCE' THEN 'OPENING' "+
  "WHEN l.source_type IN ('EXPENSE','EXPENSE_REVERSAL') THEN CASE "+
  "WHEN UPPER(c.code) IN ('KEAMANAN','SECURITY') THEN 'SECURITY' "+
  "WHEN UPPER(c.code) IN ('KEBERSIHAN','CLEANING','SAMPAH') THEN 'CLEANING' "+
  "WHEN UPPER(c.code) IN ('UTILITAS','UTILITIES','LISTRIK','AIR','PJU') THEN 'UTILITIES' "+
  "WHEN UPPER(c.code) IN ('FASUM','FASILITAS','PEMELIHARAAN','INFRASTRUKTUR') THEN 'FACILITIES' "+
  "WHEN UPPER(c.code) IN ('SOSIAL','BANSOS','BANTUAN_SOSIAL','DANA_SOSIAL') THEN 'AID' ELSE 'EXPENSE' END "+
  "ELSE 'OTHER' END AS category "+
  "FROM ledger_entries l LEFT JOIN expenses e ON e.id=l.source_id AND l.source_type IN ('EXPENSE','EXPENSE_REVERSAL') "+
  "LEFT JOIN expense_categories c ON c.id=e.category_id WHERE l.entry_date>=? AND l.entry_date<?";
const safeSources = new Map(Object.entries(ledgerSources));
const stableOrder='entry_date,CASE WHEN created_at IS NULL THEN 0 ELSE 1 END,created_at,id';
const newestFirst='entry_date DESC,CASE WHEN created_at IS NULL THEN 0 ELSE 1 END DESC,created_at DESC,id DESC';
const expenseSources="source_type IN ('EXPENSE','EXPENSE_REVERSAL')";
const expenseMetadata = " LEFT JOIN settings expense_metadata ON expense_metadata.key=('cash-expense:' || expense_id)";
const publicReference=(id:string)=>'JRN-'+createHash('sha256').update('public-report:'+id).digest('hex').slice(0,12).toUpperCase();

type ExpenseClassificationRow = {
  expense_id:string|null;expense_title:string|null;expense_code:string|null;expense_category_name:string|null;details_json:string|null;
};

function classifyJournalExpense(row:ExpenseClassificationRow) {
  return classifyExpense({expenseId:row.expense_id,title:row.expense_title,categoryCode:row.expense_code,
    categoryName:row.expense_category_name,detailsJson:row.details_json});
}

type CashRow={id:string|null;entry_date:string;direction:'IN'|'OUT';amount:number|string;source_type:string;category:PublicCashCategory;
  running_balance:number|string;total_count:number|string;page:number|string} & ExpenseClassificationRow;
async function readPublicJournal(run:Query,month:string,filters:PublicReportFilters,download=false) {
  const [cash] = await getCashMonthlySummaries(month,1,run);
  const where=(filters.direction?' AND direction=?':'')+(filters.category?' AND category=?':'')+(filters.scope==='expenses'?' AND '+expenseSources:'');
  const flags=[filters.direction,filters.category].filter(Boolean);
  const limit=download?PUBLIC_CSV_LIMIT:PUBLIC_JOURNAL_PAGE_SIZE;
  const rows=await run<CashRow>("WITH journal AS ("+safeJournal+"), with_balances AS ("+
    "SELECT journal.*,?+SUM(CASE WHEN direction='IN' THEN amount ELSE -amount END) OVER (ORDER BY "+stableOrder+" ROWS UNBOUNDED PRECEDING) AS running_balance FROM journal), "+
    "filtered AS (SELECT * FROM with_balances WHERE 1=1"+where+"), counted AS (SELECT COUNT(*) AS total_count FROM filtered), "+
    "numbered AS (SELECT filtered.*,ROW_NUMBER() OVER (ORDER BY "+newestFirst+") AS row_no FROM filtered), "+
    "bounds AS (SELECT counted.*,CASE WHEN total_count=0 THEN 1 WHEN total_count<=? THEN CAST((total_count+? - 1) / ? AS INTEGER) ELSE ? END AS page FROM counted) "+
    "SELECT n.id,n.entry_date,n.direction,n.amount,n.source_type,n.category,n.running_balance,b.total_count,b.page,"+
    "n.expense_id,n.expense_title,n.expense_code,n.expense_category_name,expense_metadata.value AS details_json "+
    "FROM bounds b LEFT JOIN numbered n ON n.row_no>(b.page-1)*? AND n.row_no<=b.page*?"+
    expenseMetadata+" ORDER BY n.row_no",
    [...monthBounds(month),cash.opening,...flags,(download?1:filters.page)*limit,limit,limit,download?1:filters.page,limit,limit]);
  const entries:PublicJournalEntry[]=rows.flatMap(row=>row.id?[{
    reference:publicReference(row.id),
    date:row.entry_date,direction:row.direction,amount:Number(row.amount),balance:roundCash(Number(row.running_balance)),category:row.category,
    label:safeSources.get(row.source_type) || (row.direction==='IN'?'Penerimaan kas':'Pengeluaran kas'),
    expense:row.source_type==='EXPENSE'||row.source_type==='EXPENSE_REVERSAL'?classifyJournalExpense(row):null,
  }]:[]);
  return {rows:entries,total:Number(rows[0].total_count),page:Number(rows[0].page)};
}

export async function getPublicJournalExport(period:PublicReportPeriod,filters:PublicReportFilters) {
  const month=billingMonthKey(period.year,period.month);
  return readSnapshot(run=>readPublicJournal(run,month,filters,true));
}

async function expenseReport(run:Query,month:string):Promise<PublicExpenseReport|null> {
  const rows=await run<{id:string;entry_date:string;source_type:string;category:PublicCashCategory;amount:string|number} & ExpenseClassificationRow>(
    "WITH journal AS ("+safeJournal+") SELECT journal.*,expense_metadata.value AS details_json FROM journal"+
    expenseMetadata+" WHERE "+expenseSources+" ORDER BY journal.entry_date DESC, "+
    "CASE WHEN journal.created_at IS NULL THEN 0 ELSE 1 END DESC,journal.created_at DESC,journal.id DESC",monthBounds(month));
  if(!rows.length) return null;
  const byNature = { ...Object.fromEntries(Object.keys(expenseNatures).map(nature=>[nature,0])), UNCLASSIFIED:0 } as PublicExpenseReport['byNature'];
  const byPurpose = Object.fromEntries(Object.keys(expensePurposes).map(purpose=>[purpose,0])) as PublicExpenseReport['byPurpose'];
  const recent:PublicExpenseReport['recent'] = [];
  let net = 0;
  for (const row of rows) {
    const expense = classifyJournalExpense(row);
    const amount = Number(row.amount);
    const reversal = row.source_type==='EXPENSE_REVERSAL';
    const signedAmount = reversal ? -amount : amount;
    net += signedAmount;
    byNature[expense.expenseNature] = roundCash(byNature[expense.expenseNature] + signedAmount);
    byPurpose[expense.expensePurpose] = roundCash(byPurpose[expense.expensePurpose] + signedAmount);
    if (recent.length < 5) recent.push({reference:publicReference(row.id),date:row.entry_date,category:row.category,amount,reversal,expense});
  }
  return {month,total:rows.length,net:roundCash(net),byNature,byPurpose,recent};
}
async function publicExpenses(run:Query,month:string) {
  const selected=await expenseReport(run,month);
  if(selected) return selected;
  const [prior]=await run<{month:string|null}>("SELECT MAX(SUBSTR(entry_date,1,7)) AS month FROM ledger_entries WHERE source_type='EXPENSE' AND entry_date<?",[month+'-01']);
  return prior?.month && financeMonthPattern.test(prior.month) && prior.month>='1900-01' ? expenseReport(run,prior.month) : null;
}
async function publicDuty(run:Query):Promise<PublicTransparencyData['duty']> {
  const [row]=await run<{value:string}>("SELECT value FROM settings WHERE key='security_shift_roster'");
  if(!row) return null;
  try {
    const {shifts,handoverTime,rotationStartDate}=JSON.parse(row.value);
    if(!Array.isArray(shifts) || !shifts.length || typeof handoverTime!=='string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(handoverTime) ||
      typeof rotationStartDate!=='string' || !/^\d{4}-\d{2}-\d{2}$/.test(rotationStartDate)) return null;
    const start=Date.parse(rotationStartDate+'T00:00:00Z');
    if(!Number.isFinite(start)) return null;
    const now=new Date(Date.now()+7*60*60*1000);
    const today=now.toISOString().slice(0,10);
    const day=86_400_000;
    const delta=Math.floor((Date.parse(today)-start)/day);
    if(delta<0) return null;
    const nowClock=now.toISOString().slice(11,16);
    const turn=(offset:number)=>((offset%shifts.length)+shifts.length)%shifts.length+1;
    return {handover:handoverTime,current:turn(delta-(nowClock<handoverTime?1:0)),
      upcoming:Array.from({length:3},(_,i)=>({date:new Date(Date.parse(today)+day*(i+1)).toISOString().slice(0,10),turn:turn(delta+i+1)}))};
  } catch {return null;}
}
const monthShift = (period:PublicReportPeriod,delta:number) => {
  const shifted=new Date(Date.UTC(period.year,period.month-1+delta,1));
  return billingMonthKey(shifted.getUTCFullYear(),shifted.getUTCMonth()+1);
};

async function getPublicCashReport(run:Query,month:string) {
  const [[cash],categories,cashReconciled,expenses]=await Promise.all([
    getCashMonthlySummaries(month,1,run),
    run<{category:PublicCashCategory;outgoing:number|string;dues:number|string;loan_in:number|string;loan_out:number|string}>(
      "WITH journal AS ("+safeJournal+") SELECT category,COALESCE(SUM("+outgoingSql+"),0) AS outgoing,"+
      "COALESCE(SUM(CASE WHEN source_type='PAYMENT' THEN amount WHEN source_type='PAYMENT_REVERSAL' THEN -amount ELSE 0 END),0) AS dues,"+
      "COALESCE(SUM(CASE WHEN source_type='STAFF_LOAN_INSTALLMENT' THEN amount WHEN source_type='STAFF_LOAN_INSTALLMENT_REVERSAL' THEN -amount ELSE 0 END),0) AS loan_in,"+
      "COALESCE(SUM(CASE WHEN source_type='STAFF_LOAN_DISBURSEMENT' THEN amount WHEN source_type='STAFF_LOAN_DISBURSEMENT_REVERSAL' THEN -amount ELSE 0 END),0) AS loan_out "+
      "FROM journal GROUP BY category",monthBounds(month)),
    areOperatingAccountsReconciled(month,run),
    publicExpenses(run,month),
  ]);
  const total=(name:'dues'|'loan_in'|'loan_out')=>roundCash(categories.reduce((sum,row)=>sum+Number(row[name]),0));
  return {cash,cashReconciled,duesCash:total('dues'),loanCashIn:total('loan_in'),loanCashOut:total('loan_out'),expenses,
    outgoing:categories.filter(row=>Number(row.outgoing)!==0).map(row=>({category:row.category,amount:roundCash(Number(row.outgoing))})).sort((a,b)=>b.amount-a.amount)};
}

export async function getPublicMonthlyReport(period:PublicReportPeriod,filters:PublicReportFilters,origin:string):Promise<PublicTransparencyData> {
  const {year,month}=period;
  const key=billingMonthKey(year,month);
  const currentMonth=currentFinanceMonth();
  const {tab}=filters;
  const needsDues=tab==='cashflow_summary' || tab==='dues_breakdown';
  const shareUrl=new URL(publicReportPath(period,tab,tab==='public_ledger'?publicJournalParams(filters):{}),origin).toString();
  const [data,profile,qrCode]=await Promise.all([
    tab==='citizen_confirm'?null:readSnapshot(async run=>{
      const [cashReport,duesReport,housing,journal,duty]=await Promise.all([
        tab==='cashflow_summary'?getPublicCashReport(run,key):null,
        needsDues?getPublicDues(run,period):null,
        tab==='dues_breakdown'?run<{total:number|string}>("SELECT COUNT(*) AS total FROM properties WHERE community_id=? AND is_active=true AND lower(code) NOT LIKE '%dummy%' AND code<>'A-99'",[BILLING_COMMUNITY_ID]):null,
        tab==='public_ledger'?readPublicJournal(run,key,filters):null,
        tab==='audit_faq'?publicDuty(run):null,
      ]);
      return {...cashReport,...duesReport,homes:Number(housing?.[0]?.total ?? 0),journal:journal ?? {rows:[],total:0,page:1},duty};
    }),
    getCommunityProfile({includeTariff:false,includeAccounts:tab==='citizen_confirm'}),
    QRCode.toDataURL(shareUrl,{margin:2,width:180}).catch(()=>''),
  ]);
  const previous=monthShift(period,-1);
  const next=monthShift(period,1);
  return {cash:null,cashReconciled:false,duesCash:0,loanCashIn:0,loanCashOut:0,homes:0,dues:[],duesArrears:null,
    journal:{rows:[],total:0,page:1},duty:null,expenses:null,outgoing:[],...data,
    period,periodLabel:billingMonthLabel(year,month),currentMonth,previousMonth:previous>='1900-01'?previous:null,nextMonth:next<=currentMonth?next:null,
    communityName:profile.communityName,bank:tab==='citizen_confirm' && profile.bankAccount?{name:profile.bankName,number:profile.bankAccount,holder:profile.accountHolder}:null,shareUrl,qrCode};
}
