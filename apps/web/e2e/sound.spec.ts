// SPDX-License-Identifier: Apache-2.0
import { expect, test } from '@playwright/test';

/** Two seconds of a sine wave as a 16-bit mono WAV file. */
function tone(): Buffer {
  const rate = 8000;
  const samples = 2 * rate;
  const wav = Buffer.alloc(44 + samples * 2);
  wav.write('RIFF', 0);
  wav.writeUInt32LE(36 + samples * 2, 4);
  wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(rate, 24);
  wav.writeUInt32LE(rate * 2, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write('data', 36);
  wav.writeUInt32LE(samples * 2, 40);
  for (let i = 0; i < samples; i++) {
    wav.writeInt16LE(Math.round(8000 * Math.sin((2 * Math.PI * 220 * i) / rate)), 44 + i * 2);
  }
  return wav;
}

test('import a pad sound, play it, keep it across a reload and delete it', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Open the example' }).click();
  const pad = page.getByRole('button', { name: 'Pad', exact: true });
  await pad.click();
  const upload = page.getByTestId('import-sound');
  await upload.setInputFiles({
    name: 'notes.txt',
    mimeType: 'audio/wav',
    buffer: Buffer.from('no audio'),
  });
  await expect(page.getByRole('alert')).toContainText('cannot read that audio file');
  await upload.setInputFiles({ name: 'Choir.wav', mimeType: 'audio/wav', buffer: tone() });
  const sound = page.getByLabel('Sound', { exact: true });
  await expect(sound.locator('option:checked')).toHaveText('Choir');
  await page.getByLabel('Note in the recording').selectOption('A3');
  await page.getByRole('button', { name: 'Hold current chord' }).click();
  await expect(page.getByRole('button', { name: 'Release' })).toBeVisible();

  await page.reload();
  await pad.click();
  await expect(sound.locator('option:checked')).toHaveText('Choir');
  await expect(page.getByLabel('Note in the recording')).toHaveValue('57');
  await page.getByRole('button', { name: 'Delete sound Choir' }).click();
  await expect(sound).toHaveValue('warm');
});
