// SPDX-License-Identifier: Apache-2.0
import { expect, test } from '@playwright/test';

test('editor and perform view fit a phone', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Open the example' }).click();
  await page.getByRole('radio', { name: 'Timeline' }).check();
  await expect(page.getByRole('region', { name: 'Timeline' })).toBeVisible();
  await page.goto(`${page.url()}/perform`);
  await expect(page.getByRole('heading', { name: 'Intro' })).toBeVisible();
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
});
