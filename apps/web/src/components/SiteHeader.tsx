// SPDX-License-Identifier: Apache-2.0
import { cx } from '@musical-sketch/ui';
import { CircleUser } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link, NavLink } from 'react-router';
import { useSession } from '../features/account/session';
import { LanguageSelect, ThemeToggle, useOnline } from './chrome';

export function SiteHeader() {
  const { t } = useTranslation();
  const online = useOnline();
  const session = useSession();
  const account = session.data?.account;
  return (
    <header className="flex flex-wrap items-center gap-x-5 gap-y-1 border-b border-line bg-panel px-4 py-2">
      <Link to="/" className="flex items-center gap-2 font-display text-lg font-bold">
        <img src="/icon.svg" alt="" className="size-7" />{' '}
        <span className="max-sm:sr-only">Musical Sketch</span>
      </Link>
      <nav
        aria-label={t('nav.label')}
        className="flex gap-1 text-sm max-sm:order-last max-sm:w-full"
      >
        {(['/', '/explore', '/jam'] as const).map((to) => (
          <NavLink
            key={to}
            to={to}
            className={({ isActive }) =>
              cx(
                'inline-flex min-h-9 items-center rounded-md px-2.5 hover:bg-sunken pointer-coarse:min-h-11',
                isActive &&
                  'font-semibold underline decoration-playhead decoration-2 underline-offset-8',
              )
            }
          >
            {t(to === '/' ? 'nav.library' : to === '/explore' ? 'nav.explore' : 'nav.jam')}
          </NavLink>
        ))}
      </nav>
      <div className="ml-auto flex items-center gap-1">
        {!online && <span className="mr-2 text-sm text-muted">{t('save.offline')}</span>}
        <LanguageSelect />
        <ThemeToggle />
        {/* Without a reachable server there is nothing to sign in to. */}
        {session.data && (
          <Link
            to={account ? '/account' : '/sign-in'}
            className="inline-flex min-h-9 items-center gap-1.5 rounded-md px-2.5 text-sm font-medium hover:bg-sunken pointer-coarse:min-h-11"
          >
            <CircleUser aria-hidden size={18} />
            <span className="max-w-32 truncate">{account?.display_name ?? t('auth.signIn')}</span>
          </Link>
        )}
      </div>
    </header>
  );
}
