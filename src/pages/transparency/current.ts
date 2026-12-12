import type { APIRoute } from 'astro';
import { publicReportLocation, publicReportPeriod } from '../../lib/transparency-data';

export const GET: APIRoute = async ({url}) => {
  return new Response(null, {
    status: 302,
    headers: {
      Location: publicReportLocation(url.searchParams,publicReportPeriod()),
      'Cache-Control':'no-store',
    },
  });
};

