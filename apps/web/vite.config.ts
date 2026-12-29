import { readFileSync } from 'node:fs'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { pwaPlugin } from './src/pwa/vite-plugin.js'

export default defineConfig({
  plugins: [
    react(),
    pwaPlugin(),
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
    outDir: 'dist',
    emptyOutDir: true,
  },
})
