import { defineConfig } from '@playwright/test'
export default defineConfig({
  testDir: 'tests',
  timeout: 60000,
  workers: 1,
  use: {
    baseURL: process.env.TEST_URL ?? 'http://127.0.0.1:5178',
    channel: process.env.CHROME_CHANNEL ?? 'chrome',
    viewport: { width: 1440, height: 900 },
  },
  webServer: {
    command: 'npm run dev -- --host 127.0.0.1 --port 5178 --strictPort',
    url: 'http://127.0.0.1:5178',
    reuseExistingServer: true,
  },
})
