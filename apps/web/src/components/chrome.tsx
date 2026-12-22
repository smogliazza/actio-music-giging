// SPDX-License-Identifier: Apache-2.0
import { Button, Select } from '@musical-sketch/ui';
import { Moon, Sun } from 'lucide-react';
import { IconButton } from '@musical-sketch/ui';
import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useRegisterSW } from 'virtual:pwa-register/react';
import { LANGUAGES } from '../i18n';
import { updateSettings, useSettings } from '../store/settings';

const subscribe = (listener: () => void) => {
  window.addEventListener('online', listener);
  window.addEventListener('offline', listener);
  return () => {
    window.removeEventListener('online', listener);
    window.removeEventListener('offline', listener);
  };
};
export const useOnline = () => useSyncExternalStore(subscribe, () => navigator.onLine);

const darkQuery = () => window.matchMedia('(prefers-color-scheme: dark)');
export function useTheme(): 'light' | 'dark' {
  const theme = useSettings((s) => s.theme);
  const [system, setSystem] = useState<'light' | 'dark'>(() =>
    darkQuery().matches ? 'dark' : 'light',
  );
  useEffect(() => {
    const query = darkQuery();
    const update = () => setSystem(query.matches ? 'dark' : 'light');
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);
  return theme === 'system' ? system : theme;
}

export function LanguageSelect() {
  const { t, i18n } = useTranslation();
  return (
    <Select
      aria-label={t('common.language')}
      className="w-auto"
      value={i18n.resolvedLanguage}
      onChange={(e) => void i18n.changeLanguage(e.target.value)}
    >
      {Object.entries(LANGUAGES).map(([code, name]) => (
        <option key={code} value={code}>
          {name}
        </option>
      ))}
    </Select>
  );
}

export function ThemeToggle() {
  const { t } = useTranslation();
  const theme = useTheme();
  return (
    <IconButton
      icon={theme === 'dark' ? Sun : Moon}
      label={theme === 'dark' ? t('common.lightTheme') : t('common.darkTheme')}
      onClick={() => updateSettings({ theme: theme === 'dark' ? 'light' : 'dark' })}
    />
  );
}

/** Messages float above the page and are announced politely. */
export function Notice({ children, onDismiss }: { children: ReactNode; onDismiss?: () => void }) {
  const { t } = useTranslation();
  return (
    <div
      role="status"
      className="fixed bottom-24 left-1/2 z-50 flex w-max max-w-[calc(100vw-2rem)] -translate-x-1/2 items-center gap-3 rounded-lg bg-ink py-2 pr-2 pl-4 text-sm text-canvas shadow-xl"
    >
      {children}
      {onDismiss && (
        <Button variant="quiet" className="text-canvas hover:bg-white/15" onClick={onDismiss}>
          {t('common.dismiss')}
        </Button>
      )}
    </div>
  );
}

/** A new version is applied only when the user agrees: never in the middle of a song. */
export function UpdatePrompt() {
  const { t } = useTranslation();
  const {
    needRefresh: [needRefresh, setNeedRefresh],
    updateServiceWorker,
  } = useRegisterSW();
  if (!needRefresh) return null;
  return (
    <Notice onDismiss={() => setNeedRefresh(false)}>
      {t('common.updateReady')}
      <Button onClick={() => void updateServiceWorker(true)}>{t('common.update')}</Button>
    </Notice>
  );
}
