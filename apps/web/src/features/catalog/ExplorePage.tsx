// SPDX-License-Identifier: Apache-2.0
import { DIFFICULTIES, KEY_MODES } from '@musical-sketch/shared-types';
import { Button, Field, Input, Segmented, Select } from '@musical-sketch/ui';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useSearchParams } from 'react-router';
import { api, request } from '../../api/client';
import { SiteHeader } from '../../components/SiteHeader';
import { useAccount, useFailureText } from '../account/session';
import { CatalogCard } from './CatalogCard';

const TONICS = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
const METERS = ['2/4', '3/4', '4/4', '5/4', '6/4', '6/8', '7/8', '9/8', '12/8'];
const FILTERS = [
  'q',
  'key',
  'mode',
  'meter',
  'difficulty',
  'genre',
  'instrument',
  'creator',
] as const;
const EXTRA = ['meter', 'genre', 'instrument', 'bpm_min', 'bpm_max'];

/** Applies when the field is left or Enter is pressed, not on every key. */
function TextFilter({
  label,
  value,
  onCommit,
  ...input
}: {
  label: string;
  value: string;
  onCommit: (value: string) => void;
  type?: 'number';
}) {
  return (
    <Field label={label}>
      {(p) => (
        <Input
          {...p}
          {...input}
          key={value}
          {...(input.type ? { min: 1, max: 999 } : { maxLength: 100 })}
          defaultValue={value}
          onBlur={(e) => e.target.value.trim() !== value && onCommit(e.target.value.trim())}
          onKeyDown={(e) => {
            if (e.key !== 'Enter') return;
            e.preventDefault();
            e.currentTarget.blur();
          }}
        />
      )}
    </Field>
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
  const bpm = (name: 'bpm_min' | 'bpm_max') => {
    const value = Number(params.get(name));
    return value > 0 ? { [name]: value } : {};
  };
  const results = useQuery({
    queryKey: ['catalog', bookmarks, params.toString()],
    queryFn: () =>
      bookmarks
        ? request(api.GET('/bookmarks', { params: { query: { page } } }))
        : request(
            api.GET('/catalog', {
              params: { query: { ...filters, ...bpm('bpm_min'), ...bpm('bpm_max'), sort, page } },
            }),
          ),
    placeholderData: keepPreviousData,
  });
  return (
    <div className="min-h-dvh">
      <SiteHeader />
      <main className="mx-auto w-full max-w-5xl px-4 py-6">
        {filters.creator ? (
          <>
            <h1 className="mb-1 font-display text-3xl font-bold break-words">
              {results.data?.items[0]?.creator ?? t('explore.creator')}
            </h1>
            <p className="mb-5">
              <button type="button" className="underline" onClick={() => set('creator', '')}>
                {t('explore.everyone')}
              </button>
            </p>
          </>
        ) : (
          <>
            <h1 className="mb-1 font-display text-3xl font-bold">{t('explore.title')}</h1>
            <p className="mb-5 text-muted">{t('explore.intro')}</p>
          </>
        )}
        {account && (
          <div className="flex flex-wrap items-center gap-4">
            <Segmented
              label={t('explore.show')}
              value={bookmarks ? 'bookmarks' : 'all'}
              onChange={(v) => set('show', v === 'all' ? '' : v)}
              options={[
                { value: 'all', label: t('explore.all') },
                { value: 'bookmarks', label: t('explore.bookmarks') },
              ]}
            />
            <Link to="/collections" className="text-sm underline">
              {t('collections.title')}
            </Link>
          </div>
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
            <details
              className="col-span-2 sm:col-span-4"
              open={EXTRA.some((name) => params.has(name)) || undefined}
            >
              <summary className="cursor-pointer text-sm font-medium">{t('explore.more')}</summary>
              <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-5">
                <Field label={t('music.meter')}>
                  {(p) => (
                    <Select
                      {...p}
                      value={filters.meter ?? ''}
                      onChange={(e) => set('meter', e.target.value)}
                    >
                      <option value="">{t('explore.any')}</option>
                      {METERS.map((m) => (
                        <option key={m}>{m}</option>
                      ))}
                    </Select>
                  )}
                </Field>
                <TextFilter
                  type="number"
                  label={t('explore.bpmMin')}
                  value={params.get('bpm_min') ?? ''}
                  onCommit={(v) => set('bpm_min', v)}
                />
                <TextFilter
                  type="number"
                  label={t('explore.bpmMax')}
                  value={params.get('bpm_max') ?? ''}
                  onCommit={(v) => set('bpm_max', v)}
                />
                <TextFilter
                  label={t('explore.genre')}
                  value={filters.genre ?? ''}
                  onCommit={(v) => set('genre', v)}
                />
                <TextFilter
                  label={t('explore.instrument')}
                  value={filters.instrument ?? ''}
                  onCommit={(v) => set('instrument', v)}
                />
              </div>
            </details>
          </form>
        )}
        {results.isError && <p role="alert">{failureText(results.error)}</p>}
        {results.data?.items.length === 0 && (
          <p className="py-6">{t(bookmarks ? 'explore.noBookmarks' : 'explore.none')}</p>
        )}
        <ul className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {results.data?.items.map((item) => (
            <CatalogCard key={item.id} item={item} canBookmark={account !== null} />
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
