// SPDX-License-Identifier: Apache-2.0
import { QueryClientProvider } from '@tanstack/react-query';
import { act, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { queryClient } from '../../api/client';
import i18n from '../../i18n';
import { updateSettings, useSettings } from '../../store/settings';
import { usePreferenceSync } from './preferences';

let stored: object | null;
let reachable: boolean;
const sent: unknown[] = [];

function Sync() {
  usePreferenceSync();
  return null;
}
const start = () =>
  render(
    <QueryClientProvider client={queryClient}>
      <Sync />
    </QueryClientProvider>,
  );

beforeEach(() => {
  stored = null;
  reachable = true;
  sent.length = 0;
  updateSettings({ notation: 'american', seventhSyllable: 'Si' });
  vi.stubGlobal('fetch', async (request: Request) => {
    if (request.method === 'PUT') {
      const body: unknown = await request.json();
      sent.push(body);
      if (!reachable) throw new TypeError('no network');
      stored = body as object;
      return new Response(null, { status: 204 });
    }
    return Response.json({
      google_enabled: false,
      account: {
        id: 'a',
        email: 'a@example.com',
        display_name: 'A',
        has_password: true,
        has_google: false,
        preferences: stored,
      },
    });
  });
});
afterEach(async () => {
  vi.unstubAllGlobals();
  queryClient.clear();
  await i18n.changeLanguage('en');
});

it('takes over what the account holds, without sending it back', async () => {
  stored = { language: 'es', notation: 'solfege', seventh_syllable: 'Ti' };
  start();
  await waitFor(() => expect(useSettings.getState().notation).toBe('solfege'));
  expect(useSettings.getState().seventhSyllable).toBe('Ti');
  await waitFor(() => expect(i18n.resolvedLanguage).toBe('es'));
  await new Promise((done) => setTimeout(done, 700));
  expect(sent).toEqual([]);
});

it('keeps a choice made offline and sends it later', async () => {
  stored = { language: 'en', notation: 'american', seventh_syllable: 'Si' };
  start();
  await waitFor(() => expect(queryClient.isFetching()).toBe(0));
  reachable = false;
  await act(async () => updateSettings({ notation: 'roman' }));
  await waitFor(() => expect(sent).toHaveLength(1), { timeout: 2000 });
  reachable = true;
  // The next look at the session still finds the old value on the server.
  await act(() => queryClient.invalidateQueries({ queryKey: ['session'] }));
  await waitFor(() => expect(stored).toMatchObject({ notation: 'roman' }));
  expect(useSettings.getState().notation).toBe('roman');
});
