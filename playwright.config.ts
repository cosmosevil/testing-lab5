import { defineConfig, devices } from '@playwright/test';

const model = process.env.STORE_MODEL === '1';
export default defineConfig({
  webServer: model ? { command: 'node model/server.cjs', url: 'http://127.0.0.1:4179' } : undefined,
  testDir: './tests',
  forbidOnly: !!process.env.CI,
  workers: 1, fullyParallel: false, retries: 0,
  reporter: [['list'], ['html', { open: 'never', outputFolder: 'playwright-report' }],
    ['junit', { outputFile: 'junit.xml' }]],
  use: {
    baseURL: model ? 'http://127.0.0.1:4179' : 'https://testing.mtuci.tech',
    trace: 'retain-on-failure', screenshot: 'only-on-failure', video: 'retain-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
});
