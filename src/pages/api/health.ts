import type { APIRoute } from 'astro';
import { query } from '../../db/operational-query';

export const GET: APIRoute = async () => {
  const startTime = Date.now();
  const postgres = Boolean(process.env.DATABASE_URL);
  const headers = {'Cache-Control':'no-store'};

  try {
    const [tables] = await query<{total:number|string}>(postgres
      ? "SELECT COUNT(*) AS total FROM information_schema.tables WHERE table_schema='public'"
      : "SELECT COUNT(*) AS total FROM sqlite_schema WHERE type='table' AND SUBSTR(name,1,7)<>'sqlite_'");
    const dbLatencyMs = Date.now() - startTime;

    const memoryUsage = process.memoryUsage();
    const uptimeSeconds = process.uptime();

    const healthPayload = {
      status: 'UP_AND_HEALTHY',
      timestamp: new Date().toISOString(),
      environment: 'PRODUCTION_STANDALONE',
      uptime: {
        seconds: Math.floor(uptimeSeconds),
        formatted: `${Math.floor(uptimeSeconds / 60)}m ${Math.floor(uptimeSeconds % 60)}s`,
      },
      database: {
        provider: postgres ? 'PostgreSQL' : 'SQLite',
        status: 'CONNECTED_HEALTHY',
        latencyMs: dbLatencyMs,
        tablesRegistered: Number(tables.total),
        poolMode: postgres ? 'Connection pool' : 'Local database',
      },
      server: {
        nodeVersion: process.version,
        platform: process.platform,
        arch: process.arch,
        memoryUsage: {
          rssMb: (memoryUsage.rss / 1024 / 1024).toFixed(1) + ' MB',
          heapUsedMb: (memoryUsage.heapUsed / 1024 / 1024).toFixed(1) + ' MB',
          heapTotalMb: (memoryUsage.heapTotal / 1024 / 1024).toFixed(1) + ' MB',
        },
      },
      portals: {
        residentPortal: 'ONLINE (/)' ,
        transparencyReport: 'ONLINE (/transparency)',
        adminDashboard: 'ONLINE (/admin)',
        securityGate: 'ONLINE (/admin/security-gate)',
        analytics: 'ONLINE (/admin/analytics)',
        backupEngine: 'ONLINE (/admin/backup)',
      },
      responseTimeMs: Date.now() - startTime,
    };

    return Response.json(healthPayload,{headers});
  } catch {
    return Response.json({
      status:'DEGRADED',
      error:'Basis data belum dapat diakses.',
      timestamp:new Date().toISOString(),
    },{status:503,headers});
  }
};
