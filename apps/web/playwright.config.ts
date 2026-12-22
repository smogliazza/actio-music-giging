// SPDX-License-Identifier: Apache-2.0
import { defineConfig, devices } from '@playwright/test';

const port = 4173;
export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  workers: 4,
  timeout: 20_000,
  reporter: [['list']],
  use: { actionTimeout: 5_000, baseURL: `http://127.0.0.1:${port}`, trace: 'retain-on-failure' },
  projects: [
    {
      name: 'desktop',
      testIgnore: /phone/,
      use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } },
    },
    { name: 'phone', use: devices['Pixel 7'], testMatch: /phone|offline/ },
  ],
  // Tests run against the production build, including its service worker.
  webServer: {
    command: `pnpm exec vite preview --host 127.0.0.1 --port ${port} --strictPort`,
    port,
    reuseExistingServer: !process.env.CI,
  },
});
