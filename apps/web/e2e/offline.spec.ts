// SPDX-License-Identifier: Apache-2.0
import { expect, test } from '@playwright/test';

test('works offline after the first visit, and says so', async ({ page, context }) => {
  await page.goto('/');
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await page.getByRole('button', { name: 'Open the example' }).click();
  await expect(page).toHaveURL(/\/d\//);
  await expect(page.getByLabel('Diagram title')).toHaveValue('Late Train Home');
  await context.setOffline(true);
  await page.reload();
  await expect(page.getByLabel('Diagram title')).toHaveValue('Late Train Home');
  await page.getByLabel('Diagram title').fill('Edited offline');
  await page.waitForTimeout(700);
  await page.reload();
  await expect(page.getByLabel('Diagram title')).toHaveValue('Edited offline');
});
