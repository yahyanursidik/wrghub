import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createClient } from '@libsql/client';
import type { Query } from '../src/db/operational-query';
import { getPublicDues } from '../src/services/public-dues.service';

const directory = await mkdtemp(path.join(tmpdir(), 'wargahub-public-dues-'));
process.env.DATABASE_URL='';
process.env.WARGAHUB_DATA_DIR=directory;
const client = createClient({ url:`file:${path.join(directory,'wargahub.db')}` });
const { client: reportClient } = await import('../src/db/index');
try {
  await client.executeMultiple(`
    CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    INSERT INTO settings VALUES ('community_profile','{"communityName":"Lingkungan uji"}');
    CREATE TABLE properties (id TEXT PRIMARY KEY, community_id TEXT, code TEXT, is_active INTEGER);
    CREATE TABLE billing_periods (id TEXT PRIMARY KEY, year INTEGER, month INTEGER);
    CREATE TABLE invoices (id TEXT PRIMARY KEY, property_id TEXT, billing_period_id TEXT, status TEXT, total REAL, paid_amount REAL, issued_at TEXT, paid_at TEXT);
    CREATE TABLE payments (id TEXT PRIMARY KEY, invoice_id TEXT, status TEXT, amount REAL, paid_at TEXT, updated_at TEXT);
    CREATE TABLE payment_allocations (invoice_id TEXT, payment_id TEXT, amount REAL);
    CREATE TABLE ledger_entries (source_type TEXT, source_id TEXT, entry_date TEXT);
    INSERT INTO properties VALUES
      ('private-home-a','comm-01','A-01',1),('private-home-b','comm-01','B-01',1),
      ('private-home-c','comm-01','C-01',1),('waived-home','comm-01','D-01',1),
      ('test-home','comm-01','A-99',1),('inactive-home','comm-01','E-01',0),
      ('dummy-home','comm-01','Dummy-01',1),('other-community-home','comm-02','X-01',1);
    INSERT INTO billing_periods VALUES ('dec',2024,12),('jan',2025,1),('feb',2025,2);
    INSERT INTO invoices VALUES
      ('a-dec','private-home-a','dec','UNPAID',100,0,'2024-12-01',NULL),
      ('a-jan-1','private-home-a','jan','PAID',100,100,'2025-01-01','2025-02-10'),
      ('a-jan-2','private-home-a','jan','PARTIAL',50,20,'2025-01-01','2025-02-30'),
      ('b-jan','private-home-b','jan','UNPAID',100,0,'2025-01-01',NULL),
      ('c-jan','private-home-c','jan','UNPAID',100,0,' ',NULL),
      ('d-jan','waived-home','jan','WAIVED',800,0,'2025-01-01',NULL),
      ('d-late','waived-home','jan','UNPAID',800,0,'2025-03-01',NULL),
      ('dummy','test-home','jan','UNPAID',800,0,'2025-01-01',NULL),
      ('inactive','inactive-home','jan','UNPAID',800,0,'2025-01-01',NULL);
    INSERT INTO payments VALUES
      ('payment-a','a-jan-1','VERIFIED',100,'2025-02-10',NULL),
      ('payment-b','b-jan','REVERSED',100,'2024-12-31T17:30:00Z','2025-04-10'),
      ('payment-c','c-jan','PENDING',100,'2025-01-15',NULL);
    INSERT INTO payment_allocations VALUES ('b-jan','payment-b',100);
    INSERT INTO ledger_entries VALUES ('PAYMENT_REVERSAL','payment-b','2025-02-11');
  `);
  const run: Query = async <T extends object>(sql: string, args: Parameters<Query>[1] = []) =>
    (await client.execute({ sql, args })).rows as unknown as T[];
  const january = await getPublicDues(run,{year:2025,month:1},{asOf:'2025-01-31',includeHouseStatuses:true});
  assert.deepEqual(january.dues,[{
    month:1,billed:3,paid:1,partial:1,unpaid:1,billedAmount:350,received:120,remaining:230,
  }]);
  assert.deepEqual(january.duesArrears,{
    asOf:'2025-01-31',homes:2,remaining:330,hasUndatedPayments:true,
    byMonths:[{months:1,homes:1,remaining:100},{months:2,homes:1,remaining:230}],
  });
  assert.deepEqual(january.duesHouses,[
    {code:'A-01',status:'partial',arrearsMonths:2},
    {code:'B-01',status:'paid',arrearsMonths:0},
    {code:'C-01',status:'unpaid',arrearsMonths:1},
    {code:'D-01',status:'unbilled',arrearsMonths:0},
  ]);
  const february = await getPublicDues(run,{year:2025,month:2},{asOf:'2025-02-28',includeHouseStatuses:true});
  assert.deepEqual(february.dues[0],{
    month:1,billed:3,paid:0,partial:1,unpaid:2,billedAmount:350,received:120,remaining:230,
  });
  assert.equal(february.dues[1].billed,0);
  assert.deepEqual(february.duesArrears.byMonths,[{months:1,homes:2,remaining:200},{months:2,homes:1,remaining:130}]);
  assert.deepEqual(february.duesHouses,[
    {code:'A-01',status:'unbilled',arrearsMonths:2},
    {code:'B-01',status:'unbilled',arrearsMonths:1},
    {code:'C-01',status:'unbilled',arrearsMonths:1},
    {code:'D-01',status:'unbilled',arrearsMonths:0},
  ]);
  assert.doesNotMatch(JSON.stringify(january),/private-home|waived-home|payment-[abc]/);
  const currentStatusOfJanuary = await getPublicDues(run,{year:2025,month:1});
  assert.deepEqual(currentStatusOfJanuary.duesHouses,[]);
  assert.equal(currentStatusOfJanuary.dues[0].received,120);
  assert.equal(currentStatusOfJanuary.dues[0].billedAmount,1150);
  assert.deepEqual(currentStatusOfJanuary.duesArrears.byMonths,[{months:1,homes:3,remaining:1000},{months:2,homes:1,remaining:130}]);
  const { getPublicMonthlyReport } = await import('../src/services/transparency.service');
  const { publicReportFilters } = await import('../src/lib/transparency-data');
  const report = (tab:string) => getPublicMonthlyReport({year:2025,month:1},
    publicReportFilters(new URLSearchParams({tab})),'http://localhost:4321');
  const duesTab = await report('dues_breakdown');
  assert.deepEqual(duesTab.dues, currentStatusOfJanuary.dues);
  assert.deepEqual(duesTab.duesHouses.map(house=>house.code),['A-01','B-01','C-01','D-01']);
  assert.equal(duesTab.cash,null);
  const helpTab = await report('audit_faq');
  assert.equal(helpTab.communityName,'Lingkungan uji');
  assert.deepEqual(helpTab.dues,[]);
  assert.deepEqual(helpTab.duesHouses,[]);
  assert.equal(helpTab.cash,null);
  console.log('PASS public dues counts and house codes, Jakarta cutoff, cross-year arrears, late payment, reversal and pending payment');
  console.log('PASS public dues and help tabs with no cash accounts, journal metadata or tariff tables');
} finally {
  reportClient.close();
  client.close();
  await rm(directory,{recursive:true,force:true});
}
