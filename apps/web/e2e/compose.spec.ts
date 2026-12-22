// SPDX-License-Identifier: Apache-2.0
import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';

async function create(page: Page, title = 'Test song') {
  await page.goto('/');
  await page.getByRole('button', { name: 'New diagram' }).click();
  await page.getByLabel('Title').fill(title);
  await page.getByRole('button', { name: 'Create diagram' }).click();
  await expect(page).toHaveURL(/\/d\//);
}
const add = (page: Page, kind: string) =>
  page.getByLabel('Add section').selectOption({ label: kind });
const timeline = (page: Page) => page.getByRole('region', { name: 'Timeline' });

async function typeChords(page: Page, chords: string[]) {
  await page.getByRole('button', { name: 'Bar 1, beat 1' }).click();
  for (const chord of chords) {
    await page.keyboard.type(chord);
    await page.keyboard.press('Enter');
  }
  await page.keyboard.press('Escape');
}

test('create, arrange, transpose, change notation, save and reload', async ({ page }) => {
  await create(page);
  await add(page, 'Verse');
  await typeChords(page, ['Am7', 'Dm7', 'G7', 'Cmaj7']);
  await add(page, 'Chorus');
  await expect(timeline(page).getByRole('button', { name: 'Dm7 in Verse' })).toBeVisible();

  // Graph and timeline show the same arrangement.
  const graph = page.getByLabel('Arrangement graph');
  await expect(graph.getByText('plays 2')).toBeVisible();
  await page.getByRole('button', { name: 'Move earlier' }).click();
  await expect(graph.getByText('plays 2')).toBeVisible();
  await expect(graph.locator('.react-flow__node', { hasText: 'plays 1' })).toContainText('Chorus');

  await page.getByRole('button', { name: /^Key/ }).click();
  await page.getByRole('button', { name: 'Up a semitone' }).click();
  await page.getByRole('button', { name: 'Up a semitone' }).click();
  await page.keyboard.press('Escape');
  await expect(timeline(page).getByRole('button', { name: 'Bm7 in Verse' })).toBeAttached();
  await page.getByLabel('Chord notation').selectOption('nashville');
  await expect(timeline(page).getByRole('button', { name: '6-7 in Verse' })).toBeAttached();

  await expect(page.getByText('Saved on this device')).toBeVisible();
  await page.reload();
  await expect(timeline(page).getByRole('button', { name: '6-7 in Verse' })).toBeAttached();
});

test('scale guidance leaves the chord alone', async ({ page }) => {
  await create(page);
  await add(page, 'Verse');
  await typeChords(page, ['Dm7']);
  await page.getByRole('button', { name: 'Bar 1, beat 1: Dm7' }).click();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Use D Dorian as the main scale' }).click();
  await expect(
    page.getByRole('region', { name: 'Details' }).getByText('D – F – A – C'),
  ).toBeVisible();
  await expect(page.getByRole('button', { name: 'Clear' })).toBeVisible();
});

test('routes: a return link becomes playable in the path', async ({ page }) => {
  await create(page);
  await add(page, 'Verse');
  await add(page, 'Chorus');
  await page.getByLabel('Add a link to…').selectOption({ label: 'Verse' });
  await expect(page.getByLabel('Link type')).toHaveValue('return');
  await page.getByRole('button', { name: 'Edit path' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: /^Verse/ }).click();
  await dialog.getByRole('button', { name: /^Chorus/ }).click();
  await expect(dialog.getByRole('listitem')).toHaveText([
    '1. Verse',
    '2. Chorus',
    '3. Verse',
    '4. Chorus',
  ]);
  await expect(dialog.getByText('No links lead on from here.')).toBeVisible();
});

test('export and import round trip; bad files are refused', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Open the example' }).click();
  await expect(page).toHaveURL(/\/d\//);
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export file' }).click();
  const file = await download;
  expect(file.suggestedFilename()).toBe('Late Train Home.sketch.json');
  const path = await file.path();
  const original = JSON.parse(readFileSync(path, 'utf8'));

  await page.getByRole('link', { name: 'Back to your diagrams' }).click();
  await page.getByTestId('import-file').setInputFiles({
    name: 'x.json',
    mimeType: 'application/json',
    buffer: Buffer.from('{"format":"other"}'),
  });
  await expect(page.getByText('This is not a Musical Sketch file.')).toBeVisible();

  await page
    .getByTestId('import-file')
    .setInputFiles({ name: 'song.json', mimeType: 'application/json', buffer: readFileSync(path) });
  await expect(page).toHaveURL(/\/d\//);
  const again = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export file' }).click();
  const copy = JSON.parse(readFileSync(await (await again).path(), 'utf8'));
  expect(copy).toEqual({ ...original, id: copy.id });
  expect(copy.id).not.toBe(original.id);
});

test('plays locally, defers edits, and stops cleanly', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Open the example' }).click();
  const transport = page.getByRole('region', { name: 'Playback' });
  await transport.getByRole('button', { name: 'Play' }).click();
  await expect(transport.getByText(/Bar 1 of 4 · beat [2-4]/)).toBeVisible();
  await add(page, 'Bridge');
  await transport.getByRole('button', { name: 'Apply edits to playback' }).click();
  await expect(transport.getByRole('button', { name: 'Pause' })).toBeVisible();
  await expect(transport.getByRole('button', { name: 'Apply edits to playback' })).toBeHidden();
  await transport.getByRole('button', { name: 'Stop' }).click();
  await expect(transport.getByText('Pickup')).toBeVisible();
});

test('timeline and undo work from the keyboard', async ({ page }) => {
  await create(page);
  await add(page, 'Verse');
  await page.getByRole('group', { name: /^Timeline/ }).focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByText('Bar 1 of 4 · beat 2')).toBeVisible();
  await page.keyboard.press('Shift+ArrowRight');
  await expect(page.getByText('Bar 2 of 4 · beat 1')).toBeVisible();
  await page.keyboard.press('ArrowLeft');
  await expect(page.getByText('Bar 1 of 4 · beat 4')).toBeVisible();
  await page.keyboard.press('Control+z');
  await expect(page.getByText('Add a section to see it in time.')).toBeVisible();
});

test('Spanish interface keeps musical content as written', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('Language').selectOption('es');
  await page.getByRole('button', { name: 'Abrir el ejemplo' }).click();
  await expect(page.getByRole('region', { name: 'Secciones' }).getByText('Verse')).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('lang', 'es');
  await expect(page.getByRole('button', { name: 'Am7 en Verse' }).first()).toBeAttached();
});
