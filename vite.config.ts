import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig} from 'vite';
import {VitePWA} from 'vite-plugin-pwa';

export default defineConfig(() => {
  const ensurePdfJsWorkerFile = () => {
    const src = path.resolve(
      __dirname,
      'node_modules/pdfjs-dist/build/pdf.worker.min.mjs',
    );
    const destDir = path.resolve(__dirname, 'public/pdfjs');
    const dest = path.resolve(destDir, 'pdf.worker.min.mjs');
    if (!fs.existsSync(src)) return;
    if (!fs.existsSync(destDir)) {
      fs.mkdirSync(destDir, {recursive: true});
    }
    const needsCopy =
      !fs.existsSync(dest) ||
      fs.statSync(dest).size !== fs.statSync(src).size;
    if (needsCopy) {
      fs.copyFileSync(src, dest);
    }
  };

  return {
    plugins: [
      {
        name: 'ensure-pdfjs-worker',
        buildStart() {
          ensurePdfJsWorkerFile();
        },
        configureServer(server) {
          ensurePdfJsWorkerFile();
          const workerFile = path.resolve(
            __dirname,
            'node_modules/pdfjs-dist/build/pdf.worker.min.mjs',
          );
          server.middlewares.use((req, res, next) => {
            const urlPath = (req.url ?? '').split('?')[0];
            if (urlPath === '/pdfjs/pdf.worker.min.mjs' && fs.existsSync(workerFile)) {
              const stat = fs.statSync(workerFile);
              res.setHeader('Content-Type', 'text/javascript; charset=utf-8');
              res.setHeader('Cache-Control', 'no-cache');
              res.setHeader('Content-Length', String(stat.size));
              if (req.method === 'HEAD') {
                res.statusCode = 200;
                res.end();
                return;
              }
              fs.createReadStream(workerFile).pipe(res);
              return;
            }
            next();
          });
        },
      },
      react(),
      tailwindcss(),
      VitePWA({
        registerType: 'prompt',
        includeAssets: [
          'icon.svg',
          'apple-touch-icon.png',
          'pwa-192x192.png',
          'pwa-512x512.png',
          'pwa-maskable-512x512.png',
        ],
        manifest: {
          id: '/',
          name: 'Ktava — Leitor de PDF para Estudo',
          short_name: 'Ktava',
          description:
            'Leitor de PDF minimalista e offline para estudo acadêmico, livros extensos e anotações.',
          theme_color: '#18181b',
          background_color: '#18181b',
          display: 'standalone',
          start_url: '/',
          scope: '/',
          lang: 'pt-BR',
          icons: [
            {
              src: '/pwa-192x192.png',
              sizes: '192x192',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: '/pwa-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: '/pwa-maskable-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'maskable',
            },
          ],
        },
        workbox: {
          globPatterns: [
            '**/*.{js,css,html,ico,png,svg,woff,woff2,mjs,bcmap,pfb,ttf}',
          ],
          maximumFileSizeToCacheInBytes: 10 * 1024 * 1024,
          navigateFallback: '/index.html',
          runtimeCaching: [
            {
              urlPattern: /^\/pdfjs\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'ktava-pdfjs-assets',
                expiration: {
                  maxEntries: 400,
                  maxAgeSeconds: 60 * 60 * 24 * 365,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
          ],
        },
        devOptions: {
          enabled: false,
          type: 'module',
        },
      }),
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(__dirname, 'dist');
          const srcAssets = path.resolve(__dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
        },
      },
    ],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    worker: {
      format: 'es' as const,
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
