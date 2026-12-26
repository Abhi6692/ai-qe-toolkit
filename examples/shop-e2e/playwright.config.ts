import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: 'tests',
  reporter: 'list',
  expect: { timeout: 2000 },
  use: {
    baseURL: 'http://localhost:4310',
    trace: 'retain-on-failure',
    launchOptions: { executablePath: process.env.CHROMIUM_PATH || undefined },
  },
  webServer: { command: 'npm start', url: 'http://localhost:4310', reuseExistingServer: !process.env.CI },
});
