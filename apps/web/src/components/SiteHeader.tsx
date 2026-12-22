// SPDX-License-Identifier: Apache-2.0
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { LanguageSelect, ThemeToggle, useOnline } from './chrome';

export function SiteHeader() {
  const { t } = useTranslation();
  const online = useOnline();
  return (
    <header className="flex flex-wrap items-center gap-x-5 gap-y-1 border-b border-line bg-panel px-4 py-2">
      <Link to="/" className="flex items-center gap-2 font-display text-lg font-bold">
        <img src="/icon.svg" alt="" className="size-7" /> Musical Sketch
      </Link>
      <div className="ml-auto flex items-center gap-1">
        {!online && <span className="mr-2 text-sm text-muted">{t('save.offline')}</span>}
        <LanguageSelect />
        <ThemeToggle />
      </div>
    </header>
  );
}
