// SPDX-License-Identifier: Apache-2.0
import { DIFFICULTIES, KEY_MODES, type Pitch } from '@musical-sketch/shared-types';
import { Button, Field, Input, Segmented, Select } from '@musical-sketch/ui';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Bookmark } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useSearchParams } from 'react-router';
import { api, queryClient, request, type Schemas } from '../../api/client';
import { SiteHeader } from '../../components/SiteHeader';
import { useKeyName } from '../../components/chord';
import { useAccount, useFailureText } from '../account/session';

const TONICS = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
const FILTERS = ['q', 'key', 'mode', 'meter', 'difficulty', 'genre', 'instrument'] as const;

/** `Bb` as the catalog stores it, back to a pitch. */
function parseTonic(text: string): Pitch {
  const marks = text.slice(1);
  return {
    letter: text[0] as Pitch['letter'],
    accidental: (marks.startsWith('b') ? -marks.length : marks.length) as Pitch['accidental'],
  };
}

function Card({ item, canBookmark }: { item: Schemas['DiagramSummary']; canBookmark: boolean }) {
  const { t } = useTranslation();
  const keyName = useKeyName();
  const toggle = async () => {
    const params = { params: { path: { id: item.id } } };
    await request(
      item.bookmarked
        ? api.DELETE('/diagrams/{id}/bookmark', params)
        : api.PUT('/diagrams/{id}/bookmark', params),
    ).catch(() => undefined);
    await queryClient.invalidateQueries({ queryKey: ['catalog'] });
  };
  const mode = KEY_MODES.find((m) => m === item.key_mode);
  return (
    <li className="relative rounded-lg border border-line bg-panel focus-within:ring-2 focus-within:ring-ink hover:border-ink">
      <Link to={`/p/${item.id}`} className="block p-4 pb-12 outline-none">
        <span className="block truncate font-display text-lg font-semibold">{item.title}</span>
        <span className="block truncate text-sm">{t('explore.by', { creator: item.creator })}</span>
        <span className="block text-sm text-muted">
          {mode && keyName({ tonic: parseTonic(item.key_tonic), mode })} · {item.bpm} BPM ·{' '}
          {item.meter}
        </span>
        <span className="block truncate text-sm text-muted">
          {[item.genre, item.style, ...item.tags].filter(Boolean).join(' · ')}
        </span>
      </Link>
      <Button
        variant="quiet"
        className="absolute right-1.5 bottom-1.5"
        disabled={!canBookmark}
        aria-pressed={item.bookmarked}
        aria-label={t(item.bookmarked ? 'explore.unbookmark' : 'explore.bookmark', {
          title: item.title,
        })}
        onClick={() => void toggle()}
      >
        <Bookmark aria-hidden size={16} fill={item.bookmarked ? 'currentColor' : 'none'} />
        {item.bookmark_count}
      </Button>
    </li>
  );
}

export function ExplorePage() {
  const { t } = useTranslation();
  const account = useAccount();
  const failureText = useFailureText();
  // The search lives in the address, so it can be shared and survives going back.
  const [params, setParams] = useSearchParams();
  const [text, setText] = useState(params.get('q') ?? '');
  const bookmarks = params.get('show') === 'bookmarks' && account !== null;
  const page = Math.max(0, Number(params.get('page')) || 0);
  const sort = params.get('sort') === 'popular' ? 'popular' : 'recent';
  const set = (name: string, value: string) =>
    setParams((old) => {
      const next = new URLSearchParams(old);
      if (value) next.set(name, value);
      else next.delete(name);
      if (name !== 'page') next.delete('page');
      return next;
    });
  const filters = Object.fromEntries(
    FILTERS.map((name) => [name, params.get(name)]).filter(([, value]) => value),
  ) as Partial<Record<(typeof FILTERS)[number], string>>;
  const results = useQuery({
    queryKey: ['catalog', bookmarks, params.toString()],
    queryFn: () =>
      bookmarks
        ? request(api.GET('/bookmarks', { params: { query: { page } } }))
        : request(api.GET('/catalog', { params: { query: { ...filters, sort, page } } })),
    placeholderData: keepPreviousData,
  });
  return (
    <div className="min-h-dvh">
      <SiteHeader />
      <main className="mx-auto w-full max-w-5xl px-4 py-6">
        <h1 className="mb-1 font-display text-3xl font-bold">{t('explore.title')}</h1>
        <p className="mb-5 text-muted">{t('explore.intro')}</p>
        {account && (
          <Segmented
            label={t('explore.show')}
            value={bookmarks ? 'bookmarks' : 'all'}
            onChange={(v) => set('show', v === 'all' ? '' : v)}
            options={[
              { value: 'all', label: t('explore.all') },
              { value: 'bookmarks', label: t('explore.bookmarks') },
            ]}
          />
        )}
        {!bookmarks && (
          <form
            role="search"
            className="my-4 grid grid-cols-2 items-end gap-3 sm:grid-cols-4"
            onSubmit={(e) => {
              e.preventDefault();
              set('q', text.trim());
            }}
          >
            <div className="col-span-2 flex items-end gap-2 sm:col-span-4">
              <div className="flex-1">
                <Field label={t('explore.search')}>
                  {(p) => (
                    <Input
                      {...p}
                      type="search"
                      maxLength={100}
                      value={text}
                      onChange={(e) => setText(e.target.value)}
                    />
                  )}
                </Field>
              </div>
              <Button type="submit" variant="primary">
                {t('explore.go')}
              </Button>
            </div>
            <Field label={t('music.tonic')}>
              {(p) => (
                <Select
                  {...p}
                  value={filters.key ?? ''}
                  onChange={(e) => set('key', e.target.value)}
                >
                  <option value="">{t('explore.any')}</option>
                  {TONICS.map((k) => (
                    <option key={k} value={k}>
                      {k.replace('b', '♭').replace('#', '♯')}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            <Field label={t('music.mode')}>
              {(p) => (
                <Select
                  {...p}
                  value={filters.mode ?? ''}
                  onChange={(e) => set('mode', e.target.value)}
                >
                  <option value="">{t('explore.any')}</option>
                  {KEY_MODES.map((m) => (
                    <option key={m} value={m}>
                      {t(`mode.${m}`)}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            <Field label={t('details.difficulty')}>
              {(p) => (
                <Select
                  {...p}
                  value={filters.difficulty ?? ''}
                  onChange={(e) => set('difficulty', e.target.value)}
                >
                  <option value="">{t('explore.any')}</option>
                  {DIFFICULTIES.map((d) => (
                    <option key={d} value={d}>
                      {t(`difficulty.${d}`)}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            <Field label={t('explore.sort')}>
              {(p) => (
                <Select {...p} value={sort} onChange={(e) => set('sort', e.target.value)}>
                  <option value="recent">{t('explore.recent')}</option>
                  <option value="popular">{t('explore.popular')}</option>
                </Select>
              )}
            </Field>
          </form>
        )}
        {results.isError && <p role="alert">{failureText(results.error)}</p>}
        {results.data?.items.length === 0 && (
          <p className="py-6">{t(bookmarks ? 'explore.noBookmarks' : 'explore.none')}</p>
        )}
        <ul className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {results.data?.items.map((item) => (
            <Card key={item.id} item={item} canBookmark={account !== null} />
          ))}
        </ul>
        {(page > 0 || results.data?.has_more) && (
          <nav aria-label={t('explore.pages')} className="mt-5 flex justify-center gap-2">
            <Button disabled={page === 0} onClick={() => set('page', String(page - 1))}>
              {t('explore.previous')}
            </Button>
            <Button
              disabled={!results.data?.has_more}
              onClick={() => set('page', String(page + 1))}
            >
              {t('explore.next')}
            </Button>
          </nav>
        )}
      </main>
    </div>
  );
}
