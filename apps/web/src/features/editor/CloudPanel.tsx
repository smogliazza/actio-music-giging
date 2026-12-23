// SPDX-License-Identifier: Apache-2.0
import type { DiagramDocument } from '@musical-sketch/shared-types';
import { Button, Dialog, Input, Segmented, cx } from '@musical-sketch/ui';
import { useInfiniteQuery } from '@tanstack/react-query';
import { Cloud, CloudAlert, CloudCheck, CloudOff, CloudUpload } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate } from 'react-router';
import { api, readDocument, request } from '../../api/client';
import {
  resolveConflict,
  saveToAccount,
  setVisibility,
  syncStatus,
  useLocalRecord,
  useSyncFailures,
  type Resolution,
  type SyncStatus,
} from '../../store/cloud';
import type { CloudLink } from '../../store/db';
import { edit } from '../../store/editor';
import { CollectionMenu } from '../catalog/CollectionMenu';
import { useAccount, useFailureText, useSession } from '../account/session';

const ICONS = {
  none: Cloud,
  'other-account': CloudOff,
  conflict: CloudAlert,
  pending: CloudUpload,
  failed: CloudAlert,
  synced: CloudCheck,
} satisfies Record<SyncStatus, unknown>;

function useStatus(id: string) {
  const account = useAccount();
  const record = useLocalRecord(id);
  const failures = useSyncFailures();
  const status = record ? syncStatus(record, account?.id ?? null, failures) : 'none';
  return { account, status, link: record?.cloud ?? null };
}

/** Runs one action at a time and reports its failure. */
function useAction() {
  const failureText = useFailureText();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const run = (action: () => Promise<unknown>) => () => {
    setBusy(true);
    setProblem(null);
    action()
      .catch((error: unknown) => setProblem(failureText(error)))
      .finally(() => setBusy(false));
  };
  return { busy, problem, run };
}

export function ConflictBanner({ id }: { id: string }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { account, status } = useStatus(id);
  const [open, setOpen] = useState(false);
  const { busy, problem, run } = useAction();
  if (status !== 'conflict' || !account) return null;
  const choose = (choice: Resolution) =>
    run(async () => {
      const kept = await resolveConflict(id, account.id, choice);
      setOpen(false);
      if (kept) await navigate(`/d/${kept}`);
    });
  return (
    <div
      role="alert"
      className="flex flex-wrap items-center gap-3 border-b border-line bg-panel px-4 py-2 text-sm"
    >
      <CloudAlert aria-hidden size={18} className="text-danger" />
      <span className="flex-1">{t('cloud.conflict')}</span>
      <Button variant="primary" onClick={() => setOpen(true)}>
        {t('cloud.resolve')}
      </Button>
      <Dialog
        open={open}
        onOpenChange={setOpen}
        title={t('cloud.resolveTitle')}
        description={t('cloud.resolveHelp')}
        closeLabel={t('common.close')}
      >
        {(['both', 'mine', 'cloud'] as const).map((choice) => (
          <div key={choice} className="flex flex-col items-start gap-1">
            <Button disabled={busy} onClick={choose(choice)}>
              {t(`cloud.keep.${choice}`)}
            </Button>
            <p className="text-sm text-muted">{t(`cloud.keepHelp.${choice}`)}</p>
          </div>
        ))}
        {problem && <p role="alert">{problem}</p>}
      </Dialog>
    </div>
  );
}

function History({ doc, revision }: { doc: DiagramDocument; revision: number }) {
  const { t, i18n } = useTranslation();
  const { busy, problem, run } = useAction();
  const versions = useInfiniteQuery({
    queryKey: ['versions', doc.id, revision],
    initialPageParam: 0,
    queryFn: ({ pageParam: page }) =>
      request(
        api.GET('/diagrams/{id}/versions', { params: { path: { id: doc.id }, query: { page } } }),
      ),
    getNextPageParam: (last, _, page) => (last.has_more ? page + 1 : undefined),
  });
  const restore = (old: number) =>
    run(async () => {
      const path = { id: doc.id, revision: old };
      const version = await request(
        api.GET('/diagrams/{id}/versions/{revision}', { params: { path } }),
      );
      const restored = readDocument(version.document);
      // An ordinary edit: it can be undone, and it becomes the next revision.
      edit((current) => ({ ...restored, provenance: current.provenance }));
    });
  return (
    <details>
      <summary className="cursor-pointer font-semibold">{t('cloud.history')}</summary>
      {problem && <p role="alert">{problem}</p>}
      <ul className="mt-2 max-h-52 overflow-y-auto">
        {versions.data?.pages
          .flatMap((p) => p.items)
          .map((v) => (
            <li
              key={v.revision}
              className="flex items-center gap-3 border-t border-line py-1 text-sm"
            >
              <span className="tabular-nums">{t('cloud.revision', { number: v.revision })}</span>
              <time dateTime={v.created_at} className="flex-1 text-muted">
                {new Date(v.created_at).toLocaleString(i18n.resolvedLanguage)}
              </time>
              {v.revision !== revision && (
                <Button variant="quiet" disabled={busy} onClick={restore(v.revision)}>
                  {t('cloud.restore')}
                </Button>
              )}
            </li>
          ))}
        {versions.hasNextPage && (
          <li className="border-t border-line py-1">
            <Button variant="quiet" onClick={() => void versions.fetchNextPage()}>
              {t('library.more')}
            </Button>
          </li>
        )}
      </ul>
    </details>
  );
}

function Sharing({ id, link }: { id: string; link: CloudLink }) {
  const { t } = useTranslation();
  const { problem, run } = useAction();
  const [copied, setCopied] = useState(false);
  const url =
    link.visibility === 'public'
      ? `${location.origin}/p/${id}`
      : link.shareToken && `${location.origin}/s/${link.shareToken}`;
  return (
    <div className="flex flex-col items-start gap-2">
      <Segmented
        label={t('cloud.whoCanSee')}
        value={link.visibility}
        onChange={(next) => run(() => setVisibility(id, next))()}
        options={(['private', 'unlisted', 'public'] as const).map((value) => ({
          value,
          label: t(`cloud.visibility.${value}`),
        }))}
      />
      <p className="text-sm text-muted">{t(`cloud.visibilityHelp.${link.visibility}`)}</p>
      {url && (
        <div className="flex w-full gap-2">
          <Input
            readOnly
            aria-label={t('cloud.link')}
            value={url}
            onFocus={(e) => e.target.select()}
          />
          <Button
            onClick={run(async () => {
              await navigator.clipboard.writeText(url);
              setCopied(true);
            })}
          >
            {t(copied ? 'cloud.copied' : 'cloud.copyLink')}
          </Button>
        </div>
      )}
      {problem && <p role="alert">{problem}</p>}
    </div>
  );
}

export function CloudButton({ doc }: { doc: DiagramDocument }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const session = useSession();
  const { account, status, link } = useStatus(doc.id);
  const [open, setOpen] = useState(false);
  const { busy, problem, run } = useAction();
  // Hidden where no server is set up. Kept when a known copy exists but we are offline.
  if (!session.data && !link) return null;
  const Icon = ICONS[status];
  const startJam = run(async () => {
    const jam = await request(api.POST('/jams', { body: { diagram_id: doc.id } }));
    await navigate(`/jam/${jam.id}`);
  });
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        title={t(`cloud.status.${status}`)}
        className={cx(
          'inline-flex min-h-9 items-center gap-1.5 rounded-md px-2 text-sm hover:bg-sunken pointer-coarse:min-h-11 pointer-coarse:min-w-11',
          (status === 'conflict' || status === 'failed') && 'text-danger',
        )}
      >
        <Icon aria-hidden size={18} />
        <span className="sr-only lg:not-sr-only">{t('cloud.share')}</span>
        <span className="sr-only">{t(`cloud.status.${status}`)}</span>
      </button>
      <Dialog
        open={open}
        onOpenChange={setOpen}
        title={t('cloud.title')}
        description={t(account ? `cloud.status.${status}` : 'cloud.signedOut')}
        closeLabel={t('common.close')}
      >
        {!account && (
          <Link to={`/sign-in?next=/d/${doc.id}`} className="underline">
            {t('auth.signIn')}
          </Link>
        )}
        {account && status === 'none' && (
          <Button
            variant="primary"
            disabled={busy}
            onClick={run(() => saveToAccount(doc.id, account.id))}
          >
            <CloudUpload aria-hidden size={16} /> {t('cloud.save')}
          </Button>
        )}
        {account && link && status !== 'none' && status !== 'other-account' && (
          <>
            <Sharing id={doc.id} link={link} />
            <div className="flex items-center gap-2 text-sm">
              <CollectionMenu diagramId={doc.id} title={doc.title} />
              <span aria-hidden>{t('collections.title')}</span>
            </div>
            <div className="flex flex-col items-start gap-1 border-t border-line pt-4">
              <Button disabled={busy || status !== 'synced'} onClick={startJam}>
                {t('cloud.startJam')}
              </Button>
              <p className="text-sm text-muted">{t('cloud.startJamHelp')}</p>
            </div>
            <History doc={doc} revision={link.revision} />
          </>
        )}
        {problem && <p role="alert">{problem}</p>}
      </Dialog>
    </>
  );
}
