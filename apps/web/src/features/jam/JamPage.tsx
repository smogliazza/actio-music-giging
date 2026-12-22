// SPDX-License-Identifier: Apache-2.0
import type { DiagramDocument, JamParticipant } from '@musical-sketch/shared-types';
import { Button, Dialog, Input, Popover, Select, cx } from '@musical-sketch/ui';
import { useQuery } from '@tanstack/react-query';
import { Users } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router';
import { api, failureCode, readDocument, request, type Schemas } from '../../api/client';
import { applyPending, setDocument, stop, useGlance, usePlayer } from '../../playback/player';
import { useFailureText } from '../account/session';
import { NotationSelect } from '../editor/ContextBar';
import { TransportBar } from '../editor/TransportBar';
import { FullscreenButton, useWakeLock } from '../perform/PerformPage';
import { Stage } from '../perform/Stage';
import type { JamConnection, JamPhase, JamSnapshot } from './connection';
import { JamDirector, onPath } from './director';
import { useFollow, useJamConnection, useJamDocument, useJamSnapshot } from './useJam';

/** Always shows whether the display can be trusted, in words and not only colour. */
function PhaseBadge({ phase }: { phase: JamPhase }) {
  const { t } = useTranslation();
  const live = phase === 'live';
  return (
    <span
      role="status"
      data-phase={phase}
      className={cx(
        'inline-flex items-center gap-2 rounded-full px-3 py-1 text-sm font-semibold',
        live ? 'bg-sunken' : 'bg-playhead text-canvas',
      )}
    >
      <span aria-hidden className={cx('size-2 rounded-full', live ? 'bg-ok' : 'bg-canvas')} />
      {t(`jam.phase.${phase}`)}
    </span>
  );
}

function People({ people }: { people: JamParticipant[] }) {
  const { t } = useTranslation();
  const connected = people.filter((p) => p.connected);
  return (
    <Popover
      label={t('jam.people')}
      trigger={
        <Button variant="quiet" aria-label={t('jam.peopleCount', { count: connected.length })}>
          <Users aria-hidden size={16} /> {connected.length}
        </Button>
      }
    >
      <ul className="flex max-h-64 flex-col gap-1 overflow-y-auto">
        {people.map((p) => (
          <li key={p.id} className={cx(!p.connected && 'text-muted')}>
            {p.name}
            {p.role === 'director' && ` · ${t('jam.director')}`}
            {!p.connected && ` · ${t('jam.away')}`}
          </li>
        ))}
      </ul>
    </Popover>
  );
}

function Ended() {
  const { t } = useTranslation();
  return (
    <main className="flex flex-col items-start gap-3 p-6">
      <h1 className="font-display text-2xl font-bold">{t('jam.ended')}</h1>
      <p>{t('jam.endedHelp')}</p>
      <Link to="/jam" className="underline">
        {t('jam.join')}
      </Link>
    </main>
  );
}

function Performer({
  view,
  connection,
  live,
}: {
  view: Schemas['JamView'];
  connection: JamConnection;
  live: JamSnapshot;
}) {
  const { t } = useTranslation();
  const active = useJamDocument(view.id, live.revision);
  const doc = active.data?.doc ?? null;
  const glance = useFollow(connection, doc, live.state);
  const directorHere = live.participants.find((p) => p.role === 'director')?.connected ?? true;
  const trusted = live.phase === 'live' && directorHere;
  return (
    <main data-theme="dark" className="flex h-dvh flex-col bg-canvas text-ink">
      <header className="flex flex-wrap items-center gap-2 px-3 pt-2">
        <PhaseBadge phase={live.phase} />
        <strong className="min-w-0 flex-1 truncate">{doc?.title ?? view.title}</strong>
        <People people={live.participants} />
        <NotationSelect />
        <FullscreenButton />
      </header>
      {!trusted && (
        <p role="alert" className="px-4 pt-2 text-sm">
          {t(live.phase === 'live' ? 'jam.directorAway' : `jam.phaseHelp.${live.phase}`)}
        </p>
      )}
      {doc ? (
        <Stage doc={doc} glance={glance} dimmed={!trusted} />
      ) : (
        <p className="grid flex-1 place-items-center text-xl">{t('jam.loadingRevision')}</p>
      )}
    </main>
  );
}

/** Offers a newer saved revision. The band moves only when the director says so. */
function RevisionSwitch({ view, director, live }: DirectorProps & { director: JamDirector }) {
  const { t } = useTranslation();
  const failureText = useFailureText();
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const latest = useQuery({
    queryKey: ['jam-latest', view.diagram_id],
    refetchInterval: 15_000,
    queryFn: () =>
      request(api.GET('/diagrams/{id}', { params: { path: { id: view.diagram_id } } })),
  });
  const newer = latest.data && live.revision !== null && latest.data.revision > live.revision;
  if (!newer) return null;
  const { revision, document } = latest.data;
  const activate = async () => {
    if (!(await director.activate(readDocument(document), revision))) throw new Error('refused');
  };
  return (
    <>
      <Button
        disabled={busy || live.phase !== 'live'}
        onClick={() => {
          setBusy(true);
          setProblem(null);
          activate()
            .catch((error: unknown) => setProblem(failureText(error)))
            .finally(() => setBusy(false));
        }}
      >
        {t('jam.activate', { number: revision })}
      </Button>
      {problem && <span role="alert">{problem}</span>}
    </>
  );
}

interface DirectorProps {
  view: Schemas['JamView'];
  live: JamSnapshot;
}

function Director({ view, live, connection }: DirectorProps & { connection: JamConnection }) {
  const { t } = useTranslation();
  // Only the revision that was active on arrival is loaded here; later ones come from RevisionSwitch.
  const [arrival] = useState(live.revision);
  const active = useJamDocument(view.id, arrival);
  const [director, setDirector] = useState<JamDirector | null>(null);
  const [inviting, setInviting] = useState(false);
  const [ending, setEnding] = useState(false);
  const glance = useGlance();
  const doc = usePlayer((s) => s.pending ?? s.doc);
  const first = active.data?.doc;
  useEffect(() => {
    if (!first) return;
    const next = new JamDirector(connection);
    next.begin(first);

    setDirector(next);
    return () => {
      next.end();
      stop();
    };
  }, [connection, first]);
  const link = `${location.origin}/jam?code=${view.code}`;
  if (!director || !doc || !glance) return <p className="p-6">{t('jam.loadingRevision')}</p>;
  const choosePath = (id: string, current: DiagramDocument) => {
    const chosen = onPath(current, id);
    if (!chosen) return;
    setDocument(chosen);
    void applyPending();
  };
  return (
    <main data-theme="dark" className="flex h-dvh flex-col bg-canvas text-ink">
      <header className="flex flex-wrap items-center gap-2 px-3 pt-2">
        <PhaseBadge phase={live.phase} />
        <strong className="min-w-0 flex-1 truncate">{doc.title}</strong>
        <RevisionSwitch view={view} live={live} director={director} />
        <Select
          aria-label={t('path.active')}
          className="w-auto max-w-44"
          value={doc.activePathId}
          onChange={(e) => choosePath(e.target.value, doc)}
        >
          {doc.paths.map((p) => (
            <option key={p.id} value={p.id} disabled={p.steps.length === 0}>
              {p.name}
            </option>
          ))}
        </Select>
        <NotationSelect />
        <People people={live.participants} />
        <Button onClick={() => setInviting(true)}>
          {t('jam.code')} <span className="font-bold tracking-widest">{view.code}</span>
        </Button>
        <Button onClick={() => setEnding(true)}>{t('jam.end')}</Button>
        <FullscreenButton />
      </header>
      {live.phase !== 'live' && (
        <p role="alert" className="px-4 pt-2 text-sm">
          {t('jam.directorOffline')}
        </p>
      )}
      <Stage doc={doc} glance={glance} />
      <TransportBar compact />
      <Dialog
        open={inviting}
        onOpenChange={setInviting}
        title={t('jam.invite')}
        description={t('jam.inviteHelp')}
        closeLabel={t('common.close')}
      >
        <p className="text-center font-display text-5xl font-bold tracking-[0.2em]">{view.code}</p>
        <Input
          readOnly
          aria-label={t('cloud.link')}
          value={link}
          onFocus={(e) => e.target.select()}
        />
      </Dialog>
      <Dialog
        open={ending}
        onOpenChange={setEnding}
        title={t('jam.endTitle')}
        description={t('jam.endHelp')}
        closeLabel={t('common.close')}
      >
        <Button
          variant="danger"
          onClick={() => {
            // The server's "closed" message then moves everyone, this page included.
            void request(api.POST('/jams/{id}/close', { params: { path: { id: view.id } } }))
              .catch(() => undefined)
              .finally(() => setEnding(false));
          }}
        >
          {t('jam.end')}
        </Button>
      </Dialog>
    </main>
  );
}

function Session({ view }: { view: Schemas['JamView'] }) {
  const { t } = useTranslation();
  const connection = useJamConnection(view.id);
  const live = useJamSnapshot(connection);
  useWakeLock();
  if (live?.phase === 'ended') return <Ended />;
  if (live?.phase === 'incompatible')
    return (
      <main className="flex flex-col items-start gap-3 p-6">
        <p role="alert">{t('jam.phaseHelp.incompatible')}</p>
        <Button onClick={() => location.reload()}>{t('common.update')}</Button>
      </main>
    );
  if (!connection || !live?.role)
    return (
      <main className="p-6">
        <PhaseBadge phase={live?.phase ?? 'connecting'} />
      </main>
    );
  return live.role === 'director' ? (
    <Director view={view} live={live} connection={connection} />
  ) : (
    <Performer view={view} live={live} connection={connection} />
  );
}

export function JamPage() {
  const { t } = useTranslation();
  const failureText = useFailureText();
  const { id = '' } = useParams();
  const view = useQuery({
    queryKey: ['jam', id],
    staleTime: Infinity,
    queryFn: () => request(api.GET('/jams/{id}', { params: { path: { id } } })),
  });
  if (view.data) return <Session key={id} view={view.data} />;
  if (view.isError && failureCode(view.error) === 'not_found') return <Ended />;
  return (
    <main className="flex flex-col items-start gap-3 p-6">
      {view.isError ? (
        <>
          <p role="alert">{failureText(view.error)}</p>
          <Button onClick={() => void view.refetch()}>{t('save.retry')}</Button>
        </>
      ) : (
        <p>{t('jam.phase.connecting')}</p>
      )}
    </main>
  );
}
