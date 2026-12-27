import { resolve } from 'node:path'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

const cwd = process.cwd()

export default defineConfig({
  plugins: [react()],
  define: {
    global: 'globalThis',
  },
  resolve: {
    alias: {
      buffer: 'buffer',
      stream: resolve(cwd, 'src/react/shims/nodeStream.ts'),
      util: resolve(cwd, 'src/react/shims/nodeUtil.ts'),
    },
  },
  base: '',
  build: {
    outDir: 'out/webview',
    manifest: 'manifest.json',
    chunkSizeWarningLimit: 2048,
  }
})
