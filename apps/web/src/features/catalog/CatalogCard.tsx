// SPDX-License-Identifier: Apache-2.0
import { KEY_MODES, type Pitch } from '@musical-sketch/shared-types';
import { Button } from '@musical-sketch/ui';
import { Bookmark } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { api, queryClient, request, type Schemas } from '../../api/client';
import { useKeyName } from '../../components/chord';
import { CollectionMenu } from './CollectionMenu';

/** `Bb` as the catalog stores it, back to a pitch. */
function parseTonic(text: string): Pitch {
  const marks = text.slice(1);
  return {
    letter: text[0] as Pitch['letter'],
    accidental: (marks.startsWith('b') ? -marks.length : marks.length) as Pitch['accidental'],
  };
}

/** One result, in Explore or in a collection. */
export function CatalogCard({
  item,
  canBookmark,
}: {
  item: Schemas['DiagramSummary'];
  canBookmark: boolean;
}) {
  const { t } = useTranslation();
  const keyName = useKeyName();
  const toggle = async () => {
    const params = { params: { path: { id: item.id } } };
    await request(
      item.bookmarked
        ? api.DELETE('/diagrams/{id}/bookmark', params)
        : api.PUT('/diagrams/{id}/bookmark', params),
    ).catch(() => undefined);
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['catalog'] }),
      queryClient.invalidateQueries({ queryKey: ['collections'] }),
    ]);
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
      <div className="absolute right-1.5 bottom-1.5 flex">
        {canBookmark && <CollectionMenu diagramId={item.id} title={item.title} />}
        <Button
          variant="quiet"
          disabled={!canBookmark || item.visibility !== 'public'}
          aria-pressed={item.bookmarked}
          aria-label={t(item.bookmarked ? 'explore.unbookmark' : 'explore.bookmark', {
            title: item.title,
          })}
          onClick={() => void toggle()}
        >
          <Bookmark aria-hidden size={16} fill={item.bookmarked ? 'currentColor' : 'none'} />
          {item.bookmark_count}
        </Button>
      </div>
    </li>
  );
}
