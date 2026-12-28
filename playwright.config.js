import { defineConfig } from '@playwright/test'

const baseURL = 'http://127.0.0.1:5243'
export default defineConfig({
  testDir: './e2e',
  workers: 1,
  use: {
    baseURL,
    viewport: { width: 1440, height: 900 },
    launchOptions: { executablePath: process.env.CHROMIUM_EXECUTABLE_PATH || undefined },
  },
  webServer: { command: 'vite --host 127.0.0.1 --strictPort', url: baseURL },
})
