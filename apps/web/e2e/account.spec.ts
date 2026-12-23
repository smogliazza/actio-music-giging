// SPDX-License-Identifier: Apache-2.0
import { expect, test, type Browser, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { OUTBOX } from '../playwright.config';

const PASSWORD = 'correct horse battery';

/** The link in the newest mail to an address. */
async function mailedLink(email: string): Promise<string> {
  let link = '';
  await expect(async () => {
    const files = (await readdir(OUTBOX)).sort().reverse();
    const texts = await Promise.all(files.map((f) => readFile(join(OUTBOX, f), 'utf8')));
    link = texts.find((t) => t.includes(`To: ${email}\n`))?.match(/http\S+/)?.[0] ?? '';
    expect(link).not.toBe('');
  }).toPass({ timeout: 5000 });
  return link;
}

async function signUp(page: Page, name: string): Promise<string> {
  const email = `${name.toLowerCase()}-${randomUUID().slice(0, 8)}@example.com`;
  await page.goto('/sign-in');
  await page.getByRole('radio', { name: 'Create account' }).check();
  await page.getByLabel('Display name').fill(name);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page.getByRole('heading', { name: 'Check your email' })).toBeVisible();
  await page.goto(await mailedLink(email));
  await expect(page.getByText('Your email address is confirmed')).toBeVisible();
  await signIn(page, email);
  return email;
}

async function signIn(page: Page, email: string) {
  await page.goto('/sign-in');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Your diagrams' })).toBeVisible();
}

/** Opens the example, renames it and saves it to the account. */
async function saveExample(page: Page, title: string) {
  await page.goto('/');
  await page.getByRole('button', { name: 'Open the example' }).click();
  await page.getByLabel('Diagram title').fill(title);
  await share(page);
  await page.getByRole('button', { name: 'Save to my account' }).click();
  await expect(page.getByRole('dialog').getByText('Saved in your account')).toBeVisible();
}
const share = (page: Page) => page.getByRole('button', { name: /^Share/ }).click();

async function newPage(browser: Browser) {
  const context = await browser.newContext();
  return context.newPage();
}

test('work follows the account to another device, and conflicts lose nothing', async ({
  page,
  browser,
}) => {
  const email = await signUp(page, 'Ana');
  const title = `Song ${randomUUID().slice(0, 8)}`;
  await saveExample(page, title);
  await page.keyboard.press('Escape');

  const tablet = await newPage(browser);
  await signIn(tablet, email);
  await tablet.getByRole('button', { name: `Open ${title} on this device` }).click();
  await expect(tablet.getByLabel('Diagram title')).toHaveValue(title);
  await tablet.getByLabel('Diagram title').fill(`${title} tablet`);
  await expect(tablet.getByRole('button', { name: /waiting to be sent/ })).toBeVisible();
  await expect(tablet.getByRole('button', { name: /Saved in your account/ })).toBeVisible({
    timeout: 8000,
  });

  // The first device was offline meanwhile and made its own change.
  await page.context().setOffline(true);
  await page.getByLabel('Diagram title').fill(`${title} laptop`);
  await expect(page.getByText('Saved on this device')).toBeVisible();
  await page.context().setOffline(false);
  await page.getByRole('button', { name: 'Choose' }).click();
  await page.getByRole('button', { name: 'Keep both' }).click();
  await expect(page.getByLabel('Diagram title')).toHaveValue(`${title} laptop (2)`);
  await page.getByRole('link', { name: 'Back to your diagrams' }).click();
  await expect(page.getByText(`${title} tablet`)).toBeVisible();
});

test('publish, find, play from the shared page and copy with attribution', async ({
  page,
  browser,
}) => {
  await signUp(page, 'Ana');
  const title = `Public ${randomUUID().slice(0, 8)}`;
  await saveExample(page, title);
  await page.getByRole('radio', { name: 'Anyone with the link' }).click();
  const link = page.getByLabel('Link', { exact: true });
  await expect(link).toHaveValue(/\/s\//);

  const visitor = await newPage(browser);
  await visitor.goto(await link.inputValue());
  await expect(visitor.getByRole('heading', { name: title })).toBeVisible();
  await page.getByRole('radio', { name: 'Everyone' }).click();
  await expect(link).toHaveValue(/\/p\//);

  await visitor.goto('/explore');
  await visitor.getByLabel('Title, creator, genre or tag').fill(title);
  await visitor.getByRole('button', { name: 'Search' }).click();
  await visitor.getByRole('link', { name: title }).click();
  await visitor.getByRole('button', { name: 'Copy to my diagrams' }).click();
  await expect(visitor).toHaveURL(/\/d\//);
  await visitor.getByRole('button', { name: 'Notes and tags' }).click();
  await expect(visitor.getByText(`Copied from “${title}” by Ana`)).toBeVisible();

  // Going private closes both doors at once.
  await page.getByRole('radio', { name: 'Only me' }).click();
  await expect(link).toBeHidden();
  await visitor.goto('/explore?q=' + encodeURIComponent(title));
  await expect(visitor.getByText('No public diagram matches')).toBeVisible();
});

test('collect, filter by details and browse one creator', async ({ page, browser }) => {
  await signUp(page, 'Ana');
  const title = `Set ${randomUUID().slice(0, 8)}`;
  await saveExample(page, title);
  await page.getByRole('radio', { name: 'Everyone' }).click();
  await expect(page.getByLabel('Link', { exact: true })).toHaveValue(/\/p\//);

  const ben = await newPage(browser);
  await signUp(ben, 'Ben');
  await ben.goto('/explore?q=' + encodeURIComponent(title));
  await ben.getByText('More filters').click();
  await ben.getByLabel('BPM from').fill('200');
  await ben.getByLabel('BPM from').press('Enter');
  await expect(ben.getByText('No public diagram matches')).toBeVisible();
  await ben.getByLabel('BPM from').fill('90');
  await ben.getByLabel('BPM from').press('Enter');
  await ben.getByLabel('Meter').selectOption('4/4');
  await expect(ben.getByRole('link', { name: title })).toBeVisible();

  await ben.getByRole('button', { name: `Add ${title} to a collection` }).click();
  await ben.getByLabel('New collection').fill('Friday gig');
  await ben.getByRole('button', { name: 'Create' }).click();
  await expect(ben.getByRole('switch', { name: 'Friday gig' })).toBeChecked();
  await ben.keyboard.press('Escape');
  await ben.getByRole('link', { name: 'My collections' }).click();
  await ben.getByRole('link', { name: /Friday gig\s*1 diagram/ }).click();
  await ben.getByRole('link', { name: title }).click();
  await ben.getByRole('link', { name: 'by Ana' }).click();
  await expect(ben.getByRole('heading', { name: 'Ana' })).toBeVisible();
  await expect(ben.getByRole('link', { name: title })).toBeVisible();
});

test('reset a forgotten password and delete the account', async ({ page }) => {
  const email = await signUp(page, 'Ana');
  await page.goto('/forgot-password');
  await page.getByLabel('Email').fill(email);
  await page.getByRole('button', { name: 'Send a reset link' }).click();
  await expect(page.getByRole('heading', { name: 'Check your email' })).toBeVisible();
  let link = '';
  await expect(async () => {
    link = await mailedLink(email);
    expect(link).toContain('/reset-password#');
  }).toPass({ timeout: 5000 });
  await page.goto(link);
  await page.getByLabel('New password').fill('another good password');
  await page.getByRole('button', { name: 'Save password' }).click();
  await expect(page.getByRole('heading', { name: 'Your diagrams' })).toBeVisible();
  await page.getByRole('link', { name: 'Ana' }).click();
  await page.getByRole('button', { name: 'Delete account' }).click();
  await page.getByLabel('Password').fill('another good password');
  await page.getByRole('button', { name: 'Delete my account for good' }).click();
  await expect(page.getByRole('link', { name: 'Sign in' })).toBeVisible();
});

test('a band follows the director through a Jam session', async ({ page, browser }) => {
  await signUp(page, 'Ana');
  await saveExample(page, 'Live set');
  await page.getByRole('button', { name: 'Start a Jam session' }).click();
  const code = await page.getByRole('button', { name: /^Code/ }).innerText();

  const drummer = await newPage(browser);
  await drummer.goto('/jam');
  await drummer.getByLabel('Code').fill(code.replace('Code', '').trim());
  await drummer.getByLabel('Your name').fill('Drums');
  await drummer.getByRole('button', { name: 'Join', exact: true }).click();
  await expect(drummer.getByText('Live', { exact: true })).toBeVisible();
  await expect(drummer.getByRole('heading', { name: 'Intro' })).toBeVisible();
  await expect(drummer.getByRole('button', { name: 'Play' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: '2 people connected' })).toBeVisible();

  // Jumps, playback and the end of the session all reach the performer.
  await page.getByRole('button', { name: 'Next section' }).click();
  await expect(drummer.getByRole('heading', { name: 'Verse' })).toBeVisible();
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  const bar = drummer.getByText(/^Bar \d+ \/ \d+$/);
  await expect(bar).toHaveText(/^Bar 2/, { timeout: 12_000 });
  await expect(page.getByText(/^Bar 2/)).toBeVisible();

  await drummer.context().setOffline(true);
  await expect(drummer.getByRole('alert')).toContainText('not a confirmed position', {
    timeout: 14_000,
  });
  await drummer.context().setOffline(false);
  await expect(drummer.getByText('Live', { exact: true })).toBeVisible({ timeout: 12_000 });

  await page.getByRole('button', { name: 'End session' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'End session' }).click();
  await expect(drummer.getByRole('heading', { name: 'This session is over' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'This session is over' })).toBeVisible();
});
