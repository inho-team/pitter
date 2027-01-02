import { readFileSync } from 'node:fs'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { pwaPlugin } from './src/pwa/vite-plugin.js'
import { hoverPlugin } from './src/theme/hover-plugin.js'

const demo = process.env.VITE_PITTER_DEMO === '1'

export default defineConfig({
  ...(demo && {
    base: '/pitter/',
    publicDir: false,
    envDir: false,
    envPrefix: [],
    define: {
      'import.meta.env.VITE_PITTER_DEMO': JSON.stringify('1'),
      'import.meta.env.VITE_DEMO_SHA': JSON.stringify(process.env.VITE_DEMO_SHA),
      'import.meta.env.VITE_DEMO_BUILT_AT': JSON.stringify(process.env.VITE_DEMO_BUILT_AT),
    },
  }),
  plugins: [
    react(),
    hoverPlugin(),
    {
      name: 'pitter-demo-dev-frame',
      apply: 'serve',
      transformIndexHtml(html, ctx) {
        const url = new URL(ctx.originalUrl ?? ctx.path, 'http://localhost')
        return url.searchParams.get('demo') === '1' ? html.replace("frame-src 'none'", "frame-src 'self'") : html
      },
    },
    demo
      ? {
          name: 'pitter-demo',
          apply: 'build',
          transformIndexHtml: {
            order: 'pre',
            handler: () => readFileSync(new URL('./scripts/demo.html', import.meta.url), 'utf8'),
          },
        }
      : pwaPlugin(),
    {
      name: 'pitter-notices',
      apply: 'build',
      generateBundle() {
        const source = [
          './NOTICE.md',
          '../../packages/core-runtime/NOTICE.md',
          '../../packages/protocol/TERMINAL-PALETTES.md',
        ]
          .map((path) => readFileSync(new URL(path, import.meta.url), 'utf8'))
          .join('\n')
        this.emitFile({ type: 'asset', fileName: 'NOTICE.txt', source })
      },
    },
  ],
  server: { host: '127.0.0.1', port: 5174, strictPort: true },
  preview: { host: '127.0.0.1', port: 5175, strictPort: true },
  build: {
    outDir: demo ? 'dist-demo' : 'dist',
    ...(demo && { modulePreload: { polyfill: false } }),
    emptyOutDir: true,
  },
})
