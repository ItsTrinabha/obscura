import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { build } from 'esbuild';
import { createHash } from 'node:crypto';
import { readdirSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, relative, sep } from 'node:path';

const here = fileURLToPath(new URL('.', import.meta.url));

/** Every file in public/, as served paths. */
function publicFiles(dir = join(here, 'public')): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    return statSync(full).isDirectory() ? publicFiles(full) : ['/' + relative(join(here, 'public'), full).split(sep).join('/')];
  });
}

/**
 * Builds sw/sw.ts into /sw.js with the list of files that make up this build of the app.
 * The version is a hash of that list, so every new build replaces the cached app.
 */
function serviceWorker(): Plugin {
  return {
    name: 'obscura-service-worker',
    apply: 'build',
    async generateBundle(_options, bundle) {
      // index.html may be added after this hook runs; the page itself is always cached as "/".
      const built = Object.keys(bundle).filter((f) => f !== 'index.html' && f !== 'sw.js').map((f) => '/' + f);
      const precache = [...new Set(['/', ...built, ...publicFiles()])].sort();
      const version = createHash('sha256').update(precache.join('\n')).digest('hex').slice(0, 16);
      const out = await build({
        entryPoints: [join(here, 'sw/sw.ts')],
        bundle: true,
        write: false,
        format: 'iife',
        target: 'es2022',
        minify: true,
        define: { PRECACHE: JSON.stringify(precache), VERSION: JSON.stringify(version) },
      });
      this.emitFile({ type: 'asset', fileName: 'sw.js', source: out.outputFiles[0].text });
    },
  };
}

export default defineConfig({
  plugins: [react(), serviceWorker()],
  build: { outDir: 'dist', sourcemap: false, target: 'es2022', assetsInlineLimit: 0 },
  server: {
    port: 5173,
    proxy: { '/v1': { target: 'http://localhost:8080', ws: true } },
  },
});
