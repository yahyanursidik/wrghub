import { createClient } from '@libsql/client';
import { drizzle } from 'drizzle-orm/libsql';
import * as schema from './schema';
import path from 'node:path';
import fs from 'node:fs';
import { tmpdir } from 'node:os';

const defaultDataDir = process.env.VERCEL ? path.join(tmpdir(), 'wargahub-data') : path.join(process.cwd(), 'data');
const dbDir = path.resolve(process.env.WARGAHUB_DATA_DIR || defaultDataDir);
if (!fs.existsSync(dbDir)) {
  fs.mkdirSync(dbDir, { recursive: true });
}

const dbPath = path.join(dbDir, 'wargahub.db');
const client = createClient({
  url: `file:${dbPath.replace(/\\/g, '/')}`
});

export const db = drizzle(client, { schema });
export { client, schema };
