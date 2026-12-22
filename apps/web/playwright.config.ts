// SPDX-License-Identifier: Apache-2.0
import { fileURLToPath } from 'node:url';
import { defineConfig, devices } from '@playwright/test';

const port = 4173;
const apiPort = 8088;
const origin = `http://127.0.0.1:${port}`;
/** Where the API leaves its mail during tests. */
export const OUTBOX = fileURLToPath(new URL('../../.outbox/', import.meta.url));

export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  workers: 4,
  timeout: 20_000,
  reporter: [['list']],
  use: { actionTimeout: 5_000, baseURL: origin, trace: 'retain-on-failure' },
  projects: [
    {
      name: 'desktop',
      testIgnore: /phone/,
      use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } },
    },
    { name: 'phone', use: devices['Pixel 7'], testMatch: /phone|offline/ },
  ],
  // Tests run against the production build, including its service worker.
  webServer: [
    {
      command: 'cargo run -q -- migrate && cargo run -q -- serve',
      cwd: '../api',
      url: `http://127.0.0.1:${apiPort}/readyz`,
      timeout: 600_000,
      reuseExistingServer: !process.env.CI,
      env: {
        DATABASE_URL: process.env.DATABASE_URL ?? 'postgres://sketch:sketch@127.0.0.1/sketch_dev',
        LISTEN: `127.0.0.1:${apiPort}`,
        PUBLIC_URL: origin,
        MAIL_DIRECTORY: OUTBOX,
        // All tests come from one address.
        RATE_LIMIT_SCALE: '100',
      },
    },
    {
      command: `pnpm exec vite preview --host 127.0.0.1 --port ${port} --strictPort`,
      port,
      reuseExistingServer: !process.env.CI,
      env: { API_PROXY: `http://127.0.0.1:${apiPort}` },
    },
  ],
});
