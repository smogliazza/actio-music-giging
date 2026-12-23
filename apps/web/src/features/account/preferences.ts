// SPDX-License-Identifier: Apache-2.0
/** Language and chord notation follow the account. Sound settings stay on the device. */
import { useEffect } from 'react';
import { api, queryClient, request, type Schemas } from '../../api/client';
import i18n, { LANGUAGES } from '../../i18n';
import { updateSettings, useSettings } from '../../store/settings';
import { SESSION_KEY, useAccount } from './session';

type Preferences = Schemas['Preferences'];
const SEND_DELAY_MS = 500;

export function localPreferences(): Preferences {
  const { notation, seventhSyllable } = useSettings.getState();
  const language = i18n.resolvedLanguage === 'es' ? 'es' : 'en';
  return { language, notation, seventh_syllable: seventhSyllable };
}

const same = (a: Preferences, b: Preferences) =>
  a.language === b.language &&
  a.notation === b.notation &&
  a.seventh_syllable === b.seventh_syllable;

export function applyPreferences(next: Preferences) {
  if (same(next, localPreferences())) return;
  updateSettings({ notation: next.notation, seventhSyllable: next.seventh_syllable });
  if (next.language in LANGUAGES) void i18n.changeLanguage(next.language);
}

/** The latest choice that the server has not confirmed yet. */
let unsent: Preferences | null = null;

async function send(body: Preferences) {
  try {
    await request(api.PUT('/account/preferences', { body }));
    if (unsent === body) unsent = null;
  } catch {
    // Kept in `unsent`; goes out when the session is next refreshed.
  }
}

/** Sends changes made here; a choice not yet sent wins over what the server holds. */
export function usePreferenceSync() {
  const account = useAccount();
  const userId = account?.id;
  const stored = account?.preferences;
  const { language, notation, seventh_syllable } = stored ?? {};
  useEffect(() => {
    if (unsent) void send(unsent);
    else if (language && notation && seventh_syllable)
      applyPreferences({ language, notation, seventh_syllable });
  }, [userId, language, notation, seventh_syllable]);

  useEffect(() => {
    if (!userId) return;
    let last = localPreferences();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const changed = () => {
      const now = localPreferences();
      if (same(now, last)) return;
      last = now;
      const session = queryClient.getQueryData<Schemas['SessionInfo']>(SESSION_KEY);
      if (session?.account?.preferences && same(session.account.preferences, now)) return;
      if (session?.account)
        queryClient.setQueryData(SESSION_KEY, {
          ...session,
          account: { ...session.account, preferences: now },
        });
      unsent = now;
      clearTimeout(timer);
      timer = setTimeout(() => void send(now), SEND_DELAY_MS);
    };
    const unsubscribe = useSettings.subscribe(changed);
    i18n.on('languageChanged', changed);
    return () => {
      clearTimeout(timer);
      unsent = null;
      unsubscribe();
      i18n.off('languageChanged', changed);
    };
  }, [userId]);
}
