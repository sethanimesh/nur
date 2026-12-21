import { defineConfig } from '@playwright/test'
import { existsSync } from 'node:fs'
const mac = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
export default defineConfig({
  testDir: './e2e',
  workers: 1,
  timeout: 45000,
  use: {
    baseURL: 'http://127.0.0.1:18123',
    launchOptions: {
      executablePath: process.env.CHROME_BIN || (existsSync(mac) ? mac : undefined),
    },
    trace: 'off',
    video: 'off',
    screenshot: 'off',
  },
})
