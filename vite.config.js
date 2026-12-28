import { compressedAssets } from './scripts/web-assets.mjs'
import { defineConfig } from 'vite'
import { labDevServer } from './runtime/compute.mjs'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
export default defineConfig({
  plugins: [react(), tailwindcss(), compressedAssets(), labDevServer()],
  server: { host: '127.0.0.1', port: 5243 },
  build: {
    target: 'es2022',
    reportCompressedSize: false,
    rollupOptions: {
      output: {
        // Keep icon imports shared across lazy workspaces in one cacheable file.
        manualChunks(id) {
          if (id.includes('/node_modules/lucide-react/')) return 'icons'
        },
      },
    },
  },
  logLevel: 'info',
})
