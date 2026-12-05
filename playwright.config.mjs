import { defineConfig } from '@playwright/test';

const baseURL = new URL(
  process.env.RL_LAB_TEST_URL ||
  'http://127.0.0.1:4173/reinforcement-learning-lab/',
);
if (!baseURL.pathname.endsWith('/')) baseURL.pathname += '/';
const chromiumPath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH;
const chromium = {
  browserName: 'chromium',
  ...(chromiumPath && { launchOptions: { executablePath: chromiumPath } }),
};

export default defineConfig({
  testDir: './tests/browser',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: 0,
  workers: 2,
  timeout: 45_000,
  expect: { timeout: 10_000 },
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL: baseURL.href,
    headless: true,
    acceptDownloads: true,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  ...(process.env.RL_LAB_TEST_URL ? {} : {
    webServer: {
      command: 'node tools/serve.mjs',
      url: baseURL.href,
      reuseExistingServer: false,
      timeout: 30_000,
    },
  }),
  projects: [
    { name: 'chromium-desktop', use: { ...chromium, viewport: { width: 1440, height: 900 } } },
    { name: 'chromium-tablet', use: {
      ...chromium, viewport: { width: 768, height: 1024 }, isMobile: true, hasTouch: true,
    } },
    { name: 'chromium-phone', use: {
      ...chromium, viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true,
    } },
    { name: 'chromium-narrow', use: {
      ...chromium, viewport: { width: 320, height: 720 }, isMobile: true, hasTouch: true,
    } },
    { name: 'firefox-desktop', use: { browserName: 'firefox', viewport: { width: 1440, height: 900 } } },
    { name: 'webkit-desktop', use: { browserName: 'webkit', viewport: { width: 1440, height: 900 } } },
  ],
});
