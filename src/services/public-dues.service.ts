import type { Query } from '../db/operational-query';
import { BILLING_COMMUNITY_ID, billingMonthKey, invoiceCollected, jakartaDate } from '../lib/billing-data';
import { roundCash } from '../lib/planning-data';
import type { PublicDuesArrears, PublicDuesMonth, PublicReportPeriod } from '../lib/transparency-data';

type DuesRow = {
  id: string; property_id: string; year: number; month: number; status: string;
  total: number | string; paid_amount: number | string; issued_at: string | Date | null; paid_at: string | null;
  payment_status: 'VERIFIED' | 'REVERSED' | null; payment_amount: number | string | null;
  payment_date: string | null; reversal_date: string | null; payment_updated_at: string | Date | null;
};
type InvoiceAmounts = {
  property: string; year: number; month: number; total: number;
  posted: number; paidBy: number; legacy: number; legacyDate: string;
};

function recordedDate(value: string | Date | null) {
  if (!value) return '';
  const date = jakartaDate(typeof value === 'string' ? value.trim() : value);
  const parsed = Date.parse(date + 'T00:00:00Z');
  return Number.isFinite(parsed) && new Date(parsed).toISOString().slice(0,10) === date ? date : '';
}

export async function getPublicDues(run: Query, period: PublicReportPeriod, asOf = jakartaDate()) {
  const rows = await run<DuesRow>(`
    WITH report_invoices AS (
      SELECT i.id,i.property_id,b.year,b.month,i.status,i.total,i.paid_amount,i.issued_at,i.paid_at
      FROM invoices i JOIN billing_periods b ON b.id=i.billing_period_id
      JOIN properties h ON h.id=i.property_id
      WHERE (b.year<? OR (b.year=? AND b.month<=?))
        AND b.month BETWEEN 1 AND 12
        AND h.community_id=? AND h.is_active=true AND LOWER(h.code) NOT LIKE '%dummy%' AND h.code<>'A-99'
        AND i.status NOT IN ('VOID','WAIVED','CANCELLED')
    ), applied AS (
      SELECT a.invoice_id,a.payment_id,SUM(a.amount) AS amount
      FROM payment_allocations a JOIN report_invoices i ON i.id=a.invoice_id
      GROUP BY a.invoice_id,a.payment_id
      UNION ALL
      SELECT p.invoice_id,p.id,p.amount FROM payments p JOIN report_invoices i ON i.id=p.invoice_id
      WHERE p.status IN ('VERIFIED','REVERSED')
        AND NOT EXISTS (SELECT 1 FROM payment_allocations a WHERE a.payment_id=p.id)
    ), reversals AS (
      SELECT source_id,MIN(entry_date) AS reversed_at FROM ledger_entries
      WHERE source_type='PAYMENT_REVERSAL' GROUP BY source_id
    )
    SELECT i.*,p.status AS payment_status,p.paid_at AS payment_date,
      a.amount AS payment_amount,r.reversed_at AS reversal_date,p.updated_at AS payment_updated_at
    FROM report_invoices i LEFT JOIN applied a ON a.invoice_id=i.id
    LEFT JOIN payments p ON p.id=a.payment_id AND p.status IN ('VERIFIED','REVERSED')
    LEFT JOIN reversals r ON r.source_id=p.id
  `, [period.year, period.year, period.month, BILLING_COMMUNITY_ID]);

  const invoices = new Map<string, InvoiceAmounts>();
  for (const row of rows) {
    if (recordedDate(row.issued_at) > asOf) continue;
    let invoice = invoices.get(row.id);
    if (!invoice) {
      const total = Number(row.total);
      const recorded = invoiceCollected({ status: row.status, total, paidAmount: Number(row.paid_amount) });
      const legacyDate = recordedDate(row.paid_at);
      invoice = { property: row.property_id, year: Number(row.year), month: Number(row.month),
        total, posted: 0, paidBy: 0, legacy: !legacyDate || legacyDate <= asOf ? recorded : 0, legacyDate };
      invoices.set(row.id, invoice);
    }
    if (!row.payment_status) continue;
    const amount = Math.max(0, Number(row.payment_amount));
    const paidOn = recordedDate(row.payment_date);
    if (!paidOn) continue;
    if (row.payment_status === 'VERIFIED') invoice.posted += amount;
    const reversedOn = recordedDate(row.reversal_date) || recordedDate(row.payment_updated_at);
    if (paidOn <= asOf && (row.payment_status === 'VERIFIED' || (reversedOn && reversedOn > asOf))) invoice.paidBy += amount;
  }

  const houseMonths = new Map<string, Map<string, { total:number; received:number; year:number; month:number }>>();
  let hasUndatedPayments = false;
  for (const invoice of invoices.values()) {
    const months = houseMonths.get(invoice.property) ?? new Map();
    const key = billingMonthKey(invoice.year, invoice.month);
    const billed = months.get(key) ?? { total:0, received:0, year:invoice.year, month:invoice.month };
    // An imported invoice can carry a balance from payments without transaction records.
    const legacy = Math.max(0, invoice.legacy - invoice.posted);
    billed.total += invoice.total;
    billed.received += Math.min(invoice.total, invoice.paidBy + legacy);
    if (legacy > 0 && !invoice.legacyDate) hasUndatedPayments = true;
    months.set(key, billed);
    houseMonths.set(invoice.property, months);
  }
  const dues: PublicDuesMonth[] = Array.from({length:period.month}, (_, index) =>
    ({month:index+1,billed:0,paid:0,partial:0,unpaid:0,billedAmount:0,received:0,remaining:0}));
  const buckets = new Map<number, PublicDuesArrears['byMonths'][number]>();
  for (const months of houseMonths.values()) {
    let count = 0;
    let remaining = 0;
    for (const billed of months.values()) {
      const balance = roundCash(billed.total - billed.received);
      if (billed.year === period.year) {
        const month = dues[billed.month - 1];
        month.billed++;
        month.billedAmount += billed.total;
        month.received += billed.received;
        month.remaining += balance;
        if (balance === 0) month.paid++;
        else if (billed.received > 0) month.partial++;
        else month.unpaid++;
      }
      if (balance <= 0) continue;
      count++;
      remaining += balance;
    }
    if (!count) continue;
    const bucket = buckets.get(count) ?? { months:count, homes:0, remaining:0 };
    bucket.homes++;
    bucket.remaining += remaining;
    buckets.set(count, bucket);
  }
  for (const month of dues) {
    month.billedAmount = roundCash(month.billedAmount);
    month.received = roundCash(month.received);
    month.remaining = roundCash(month.remaining);
  }
  const byMonths = [...buckets.values()].sort((a, b) => a.months - b.months)
    .map(bucket => ({ ...bucket, remaining:roundCash(bucket.remaining) }));
  const duesArrears: PublicDuesArrears = {
    asOf, byMonths, hasUndatedPayments, homes:byMonths.reduce((sum, bucket) => sum + bucket.homes, 0),
    remaining:roundCash(byMonths.reduce((sum, bucket) => sum + bucket.remaining, 0)),
  };
  return { dues, duesArrears };
}
