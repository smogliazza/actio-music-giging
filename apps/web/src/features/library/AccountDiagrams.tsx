// SPDX-License-Identifier: Apache-2.0
import { Button } from '@musical-sketch/ui';
import { useInfiniteQuery } from '@tanstack/react-query';
import { CloudDownload } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { api, queryClient, request } from '../../api/client';
import { downloadFromAccount } from '../../store/cloud';
import type { LocalDiagram } from '../../store/db';
import { useAccount } from '../account/session';

const KEY = ['my-diagrams'];

export async function deleteFromAccount(id: string) {
  await request(api.DELETE('/diagrams/{id}', { params: { path: { id } } }));
  await queryClient.invalidateQueries({ queryKey: KEY });
}

/** Work saved from another device, or removed from this one. */
export function AccountDiagrams({
  local,
  onError,
}: {
  local: LocalDiagram[];
  onError: (error: unknown) => void;
}) {
  const { t } = useTranslation();
  const account = useAccount();
  const navigate = useNavigate();
  const mine = useInfiniteQuery({
    queryKey: KEY,
    enabled: account !== null,
    initialPageParam: 0,
    queryFn: ({ pageParam }) =>
      request(api.GET('/diagrams', { params: { query: { page: pageParam } } })),
    getNextPageParam: (last, _, page) => (last.has_more ? page + 1 : undefined),
  });
  if (!account || !mine.data) return null;
  const here = new Set(local.map((d) => d.id));
  const elsewhere = mine.data.pages.flatMap((p) => p.items).filter((d) => !here.has(d.id));
  if (elsewhere.length === 0 && !mine.hasNextPage) return null;
  const open = async (id: string) => {
    await downloadFromAccount(id, account.id);
    await navigate(`/d/${id}`);
  };
  return (
    <section className="mt-8">
      <h2 className="mb-2 font-display text-xl font-semibold">{t('library.inAccount')}</h2>
      <ul className="divide-y divide-line rounded-lg border border-line bg-panel">
        {elsewhere.map((d) => (
          <li key={d.id} className="flex items-center gap-3 px-4 py-2">
            <span className="min-w-0 flex-1 truncate">{d.title}</span>
            <Button
              aria-label={t('library.downloadNamed', { title: d.title })}
              onClick={() => void open(d.id).catch(onError)}
            >
              <CloudDownload aria-hidden size={16} /> {t('library.download')}
            </Button>
          </li>
        ))}
      </ul>
      {mine.hasNextPage && (
        <Button className="mt-2" onClick={() => void mine.fetchNextPage()}>
          {t('library.more')}
        </Button>
      )}
    </section>
  );
}
