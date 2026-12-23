// SPDX-License-Identifier: Apache-2.0
/** Read-only view of somebody's arrangement, public or behind a share link. */
import { activePath, copyDiagram } from '@musical-sketch/arrangement-engine';
import type { DiagramDocument } from '@musical-sketch/shared-types';
import { buildTimeline, isTimedChord } from '@musical-sketch/timeline-engine';
import { Button } from '@musical-sketch/ui';
import { useQuery } from '@tanstack/react-query';
import { Copy } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams } from 'react-router';
import { api, readDocument, request } from '../../api/client';
import { ChordText, useKeyName, useNotation } from '../../components/chord';
import { ShapeStrip } from '../../components/DiagramCard';
import { SiteHeader } from '../../components/SiteHeader';
import { setDocument, stop } from '../../playback/player';
import { linkFrom } from '../../store/cloud';
import { insertDiagram } from '../../store/db';
import { useAccount, useFailureText } from '../account/session';
import { NotationSelect } from '../editor/ContextBar';
import { CollectionMenu } from './CollectionMenu';
import { TransportBar } from '../editor/TransportBar';

function Chart({ doc }: { doc: DiagramDocument }) {
  const { t } = useTranslation();
  const timeline = useMemo(() => buildTimeline(doc, activePath(doc)), [doc]);
  return (
    <ol className="flex flex-col gap-4">
      {timeline.items.map((item) => (
        <li key={item.stepIndex}>
          <h2
            className="mb-2 rounded px-3 py-1 font-display font-semibold"
            style={{ background: `var(--kind-${item.section.kind})` }}
          >
            {item.section.name}{' '}
            <span className="text-sm font-normal">
              {t('section.bars', { count: item.section.measures })}
            </span>
          </h2>
          <ItemBars item={item} />
          {item.section.notes && <p className="mt-1 text-sm">{item.section.notes}</p>}
        </li>
      ))}
    </ol>
  );
}

function ItemBars({ item }: { item: ReturnType<typeof buildTimeline>['items'][number] }) {
  const { t } = useTranslation();
  const options = useNotation(item.key);
  const chords = item.events.filter(isTimedChord);
  return (
    <ol className="grid grid-cols-2 overflow-hidden rounded border border-line bg-panel sm:grid-cols-4">
      {item.bars.map((bar) => {
        const inBar = chords.filter(
          (c) => c.start >= bar.start && c.start < bar.start + bar.length,
        );
        const pickup = bar.measure < 0;
        // An empty pickup would only push every later bar out of its column.
        if (pickup && inBar.length === 0) return null;
        return (
          <li
            key={bar.measure}
            className="-mb-px flex min-h-11 flex-wrap items-center gap-x-4 border-r border-b border-line px-3 text-lg"
          >
            {pickup && <span className="text-xs text-muted">{t('timeline.pickup')}</span>}
            {inBar.map((c) => (
              <ChordText key={c.event.id} chord={c.event.chord} options={options} />
            ))}
          </li>
        );
      })}
    </ol>
  );
}

export function SharedPage({ kind }: { kind: 'public' | 'link' }) {
  const { t } = useTranslation();
  const { key = '' } = useParams();
  const account = useAccount();
  const navigate = useNavigate();
  const keyName = useKeyName();
  const failureText = useFailureText();
  const [problem, setProblem] = useState<string | null>(null);
  const [copying, setCopying] = useState(false);
  const shared = useQuery({
    queryKey: ['shared', kind, key],
    queryFn: async () => {
      const detail = await request(
        kind === 'public'
          ? api.GET('/diagrams/{id}', { params: { path: { id: key } } })
          : api.GET('/shared/{token}', { params: { path: { token: key } } }),
      );
      return { detail, doc: readDocument(detail.document) };
    },
    staleTime: Infinity,
  });
  const doc = shared.data?.doc;
  useEffect(() => {
    if (!doc) return;
    stop();
    setDocument(doc);
    return stop;
  }, [doc]);

  const copy = async () => {
    if (!shared.data) return;
    const { detail, doc: source } = shared.data;
    if (!account) {
      // No account needed: the copy lives on this device and still names its source.
      const local = copyDiagram(source, detail.creator);
      await insertDiagram(local);
      return navigate(`/d/${local.id}`);
    }
    const body = { title: source.title };
    const saved = await request(
      kind === 'public'
        ? api.POST('/diagrams/{id}/copy', { params: { path: { id: key } }, body })
        : api.POST('/shared/{token}/copy', { params: { path: { token: key } }, body }),
    );
    await insertDiagram(readDocument(saved.document), linkFrom(saved, account.id));
    return navigate(`/d/${saved.id}`);
  };

  if (!shared.data || !doc)
    return (
      <div className="min-h-dvh">
        <SiteHeader />
        <main className="p-6">
          {shared.isError ? (
            <p role="alert">{failureText(shared.error)}</p>
          ) : (
            <p>{t('editor.loading')}</p>
          )}
        </main>
      </div>
    );
  const { detail } = shared.data;
  return (
    <div className="flex h-dvh flex-col">
      <SiteHeader />
      <main className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto w-full max-w-4xl px-4 py-6">
          <ShapeStrip doc={doc} />
          <div className="mb-5 flex flex-wrap items-end gap-3">
            <div className="mr-auto">
              <h1 className="font-display text-3xl font-bold">{doc.title}</h1>
              <p>
                {detail.visibility === 'public' ? (
                  <Link to={`/explore?creator=${detail.creator_id}`} className="underline">
                    {t('explore.by', { creator: detail.creator })}
                  </Link>
                ) : (
                  t('explore.by', { creator: detail.creator })
                )}
              </p>
              <p className="text-sm text-muted">
                {keyName(doc.key)} · {doc.tempo.bpm} BPM · {doc.meter.numerator}/
                {doc.meter.denominator}
              </p>
              {doc.provenance && (
                <p className="text-sm text-muted">
                  {t('details.copiedFrom', {
                    title: doc.provenance.sourceTitle,
                    creator: doc.provenance.sourceCreator,
                  })}
                </p>
              )}
            </div>
            {account && detail.visibility === 'public' && (
              <CollectionMenu diagramId={detail.id} title={doc.title} />
            )}
            <NotationSelect />
            {detail.is_owner ? (
              <Link to="/" className="underline">
                {t('explore.yours')}
              </Link>
            ) : (
              <Button
                variant="primary"
                disabled={copying}
                onClick={() => {
                  setCopying(true);
                  copy()
                    .catch((error: unknown) => setProblem(failureText(error)))
                    .finally(() => setCopying(false));
                }}
              >
                <Copy aria-hidden size={16} /> {t('explore.copy')}
              </Button>
            )}
          </div>
          {problem && <p role="alert">{problem}</p>}
          {doc.notes && <p className="mb-5 max-w-prose whitespace-pre-wrap">{doc.notes}</p>}
          <Chart doc={doc} />
        </div>
      </main>
      <TransportBar />
    </div>
  );
}
