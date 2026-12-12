import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { readResidentNavigation } from '../src/lib/resident-navigation';
import { publicReportLocation } from '../src/lib/transparency-data';

assert.equal(publicReportLocation(new URLSearchParams('year=2026&month=3&tab=dues_breakdown')),
  '/transparency/2026/03?tab=dues_breakdown');
assert.equal(publicReportLocation(new URLSearchParams('period=2026-03&tab=public_ledger&scope=expenses&direction=OUT&page=3&download=csv')),
  '/transparency/2026/03?tab=public_ledger&scope=expenses&direction=OUT&page=3&download=csv');
assert.equal(publicReportLocation(new URLSearchParams('period=2026-03&tab=unknown&page=3&download=csv')),
  '/transparency/2026/03');
assert.equal(readResidentNavigation('?tab=iuran&month=2026-03&invoice=inv-test').invoice,'inv-test');
assert.equal(readResidentNavigation('?tab=iuran&month=invalid').month,'');

process.env.DATABASE_URL = '';
const directory = await mkdtemp(path.join(tmpdir(),'wargahub-public-navigation-'));
process.env.WARGAHUB_DATA_DIR = directory;
const {client} = await import('../src/db');
const {getResidentDocuments} = await import('../src/services/document.service');
try {
  await client.executeMultiple(`
    CREATE TABLE properties (id TEXT PRIMARY KEY, community_id TEXT, is_active INTEGER);
    CREATE TABLE documents (id TEXT PRIMARY KEY, community_id TEXT, title TEXT, category TEXT, file_url TEXT, file_size TEXT, visibility TEXT, created_at TEXT);
    INSERT INTO properties VALUES ('house-local','community-local',1),('inactive-local','community-local',0);
    INSERT INTO documents VALUES
      ('doc-1','community-local','Public','FORMULIR','https://assets.example.org/public.pdf',NULL,'PUBLIC','2026-02-01'),
      ('doc-2','community-local','Resident','SURAT_EDARAN','https://assets.example.org/resident.pdf',NULL,'RESIDENT','2026-03-01'),
      ('doc-3','community-local','Committee','SK_PENGURUS','https://assets.example.org/committee.pdf',NULL,'COMMITTEE','2026-03-01'),
      ('doc-4','community-local','Admin','SK_PENGURUS','https://assets.example.org/admin.pdf',NULL,'ADMIN','2026-03-01'),
      ('doc-5','community-other','Foreign','FORMULIR','https://assets.example.org/foreign.pdf',NULL,'PUBLIC','2026-03-01'),
      ('doc-6','community-local','Insecure','FORMULIR','http://assets.example.org/insecure.pdf',NULL,'PUBLIC','2026-03-01');
  `);
  assert.deepEqual((await getResidentDocuments('house-local',true)).map(doc=>[doc.id,doc.fileUrl]),[
    ['doc-2','https://assets.example.org/resident.pdf'],
    ['doc-1','https://assets.example.org/public.pdf'],
  ]);
  assert.deepEqual((await getResidentDocuments('house-local',false)).map(doc=>doc.id),['doc-1']);
  assert.deepEqual(await getResidentDocuments('inactive-local',true),[]);
  console.log('PASS public report URL options, resident deep links, and authenticated document visibility');
} finally {
  client.close();
  await rm(directory,{recursive:true,force:true});
}
