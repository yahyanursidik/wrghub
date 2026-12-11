import 'dotenv/config';
import { existsSync, lstatSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { defineConfig } from 'astro/config';
import react from '@astrojs/react';
import tailwindcss from '@tailwindcss/vite';
import node from '@astrojs/node';
import vercel from '@astrojs/vercel';
import { SESSION_MAX_AGE_SECONDS } from './src/lib/session-policy.ts';

const isVercel = Boolean(process.env.VERCEL) || Boolean(process.env.VERCEL_ENV) || Boolean(process.env.NOW_BUILDER);

function libsqlNativeFiles() {
  const require = createRequire(import.meta.url);
  const requireFromClient = createRequire(require.resolve('@libsql/client'));
  const requireFromLibsql = createRequire(requireFromClient.resolve('libsql'));
  const { optionalDependencies } = requireFromLibsql('./package.json');

  // libsql loads its platform binary by a computed name that Vercel's tracer misses.
  return Object.keys(optionalDependencies).flatMap((name) => {
    const directory = requireFromLibsql.resolve.paths(name)
      ?.map((path) => join(path, name))
      .find(existsSync);
    if (!directory) return [];

    const files = [requireFromLibsql.resolve(name), requireFromLibsql.resolve(`${name}/package.json`)];
    if (lstatSync(directory).isSymbolicLink()) files.push(directory);
    return files.map((file) => pathToFileURL(file).href);
  });
}

const allowedDomains = [
  { protocol: 'http', hostname: 'localhost' },
  { protocol: 'http', hostname: '127.0.0.1' },
];
const publicUrl = process.env.WARGAHUB_PUBLIC_URL;
if (!isVercel && publicUrl) {
  const url = new URL(publicUrl);
  allowedDomains.push({
    protocol: url.protocol.slice(0, -1),
    hostname: url.hostname,
    port: url.port,
  });
}

export default defineConfig({
  output: 'server',
  security: isVercel ? undefined : { allowedDomains },
  session: isVercel
    ? { ttl: SESSION_MAX_AGE_SECONDS, driver: { entrypoint: new URL('./src/db/postgres-session-driver.ts', import.meta.url) } }
    : { ttl: SESSION_MAX_AGE_SECONDS },
  prefetch: {
    prefetchAll: true,
    defaultStrategy: 'hover'
  },
  adapter: isVercel
    ? vercel({
        includeFiles: libsqlNativeFiles(),
        webAnalytics: { enabled: true }
      })
    : node({
        mode: 'standalone'
      }),
  integrations: [react()],
  vite: {
    plugins: [tailwindcss()],
    ssr: {
      noExternal: ['lucide-react']
    }
  }
});
