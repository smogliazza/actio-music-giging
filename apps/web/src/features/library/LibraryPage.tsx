// SPDX-License-Identifier: Apache-2.0
import { zodResolver } from '@hookform/resolvers/zod';
import { createDiagram, importDiagram, type ImportError } from '@musical-sketch/arrangement-engine';
import { newId, type DiagramDocument } from '@musical-sketch/shared-types';
import { formatMeter } from '@musical-sketch/timeline-engine';
import { Button, Dialog, Field, IconButton, Input } from '@musical-sketch/ui';
import { liveQuery } from 'dexie';
import { Download, FileUp, Plus, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate } from 'react-router';
import { z } from 'zod';
import example from '../../../../../fixtures/valid/full-song.json?raw';
import { Notice } from '../../components/chrome';
import { useKeyName } from '../../components/chord';
import { KeyFields, MeterFields, TempoFields } from '../../components/music-fields';
import { ShapeStrip } from '../../components/DiagramCard';
import { SiteHeader } from '../../components/SiteHeader';
import { db, insertDiagram, type LocalDiagram } from '../../store/db';
import { useAccount, useFailureText } from '../account/session';
import { downloadDiagram, importFile } from '../editor/files';
import { AccountDiagrams, deleteFromAccount } from './AccountDiagrams';

function useLocalDiagrams() {
  const [list, setList] = useState<LocalDiagram[] | 'error' | null>(null);
  useEffect(() => {
    const subscription = liveQuery(() =>
      db.diagrams.orderBy('updatedAt').reverse().toArray(),
    ).subscribe({
      next: setList,
      error: () => setList('error'),
    });
    return () => subscription.unsubscribe();
  }, []);
  return list;
}

function NewDiagramDialog({
  open,
  onOpenChange,
  onCreate,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreate: (doc: DiagramDocument) => void;
}) {
  const { t } = useTranslation();
  const [context, setContext] = useState(() => {
    const { key, tempo, meter } = createDiagram('x');
    return { key, tempo, meter };
  });
  const schema = z.object({ title: z.string().trim().min(1, t('library.titleRequired')).max(200) });
  const form = useForm({ resolver: zodResolver(schema), defaultValues: { title: '' } });
  const submit = form.handleSubmit(({ title }) =>
    onCreate({ ...createDiagram(title), ...context }),
  );
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('library.new')}
      closeLabel={t('common.close')}
    >
      <form onSubmit={(e) => void submit(e)} className="flex flex-col gap-4">
        <Field label={t('library.titleField')} error={form.formState.errors.title?.message}>
          {(p) => <Input {...p} autoFocus maxLength={200} {...form.register('title')} />}
        </Field>
        <Field label={t('music.key')}>
          {() => (
            <KeyFields value={context.key} onChange={(key) => setContext({ ...context, key })} />
          )}
        </Field>
        <Field label={t('music.tempo')}>
          {() => (
            <TempoFields
              value={context.tempo}
              onChange={(tempo) => setContext({ ...context, tempo })}
            />
          )}
        </Field>
        <Field label={t('music.meter')}>
          {() => (
            <MeterFields
              value={context.meter}
              onChange={(meter) => setContext({ ...context, meter })}
            />
          )}
        </Field>
        <Button type="submit" variant="primary">
          {t('library.create')}
        </Button>
      </form>
    </Dialog>
  );
}

export function LibraryPage() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const keyName = useKeyName();
  const diagrams = useLocalDiagrams();
  const file = useRef<HTMLInputElement>(null);
  const [creating, setCreating] = useState(false);
  const [removing, setRemoving] = useState<LocalDiagram | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const explain = (error: ImportError) =>
    t(`importError.${error.code}`, {
      detail: error.code === 'invalid' ? (error.details[0] ?? '') : '',
    });
  const open = async (doc: DiagramDocument) => {
    await insertDiagram(doc);
    await navigate(`/d/${doc.id}`);
  };
  const openExample = async () => {
    const result = importDiagram(example);
    if (!result.ok) return setMessage(explain(result.error));
    const now = new Date().toISOString();
    await open({ ...result.document, id: newId.diagram(), createdAt: now, updatedAt: now });
  };
  const account = useAccount();
  const failureText = useFailureText();
  const inAccount = account !== null && removing?.cloud?.userId === account.id;
  const failed = () => setMessage(t('library.storageError'));

  return (
    <div className="min-h-dvh">
      <SiteHeader />
      <main className="mx-auto w-full max-w-5xl px-4 py-6">
        <div className="mb-5 flex flex-wrap items-center gap-2">
          <h1 className="mr-auto font-display text-3xl font-bold">{t('library.title')}</h1>
          <Button onClick={() => file.current?.click()}>
            <FileUp aria-hidden size={16} /> {t('library.import')}
          </Button>
          <Button variant="primary" onClick={() => setCreating(true)}>
            <Plus aria-hidden size={16} /> {t('library.new')}
          </Button>
          <input
            ref={file}
            type="file"
            accept=".json,application/json"
            hidden
            data-testid="import-file"
            onChange={(e) => {
              const chosen = e.target.files?.[0];
              e.target.value = '';
              if (!chosen) return;
              importFile(chosen).then(
                (r) => (r.ok ? navigate(`/d/${r.document.id}`) : setMessage(explain(r.error))),
                failed,
              );
            }}
          />
        </div>
        {diagrams === 'error' && <p role="alert">{t('library.storageError')}</p>}
        {Array.isArray(diagrams) && diagrams.length === 0 && (
          <div className="flex flex-col items-start gap-3 border-l-4 border-playhead py-2 pl-5">
            <p className="max-w-prose text-lg">{t('library.empty')}</p>
            <Button onClick={() => void openExample().catch(failed)}>{t('library.example')}</Button>
          </div>
        )}
        {Array.isArray(diagrams) && (
          <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {diagrams.map((d) => (
              <li
                key={d.id}
                className="relative rounded-lg border border-line bg-panel focus-within:ring-2 focus-within:ring-ink hover:border-ink"
              >
                <Link to={`/d/${d.id}`} className="block p-4 pb-12 outline-none">
                  <ShapeStrip doc={d.document} />
                  <span className="block truncate font-display text-lg font-semibold">
                    {d.title}
                  </span>
                  <span className="block text-sm text-muted">
                    {keyName(d.document.key)} · {d.document.tempo.bpm} BPM ·{' '}
                    {formatMeter(d.document.meter)}
                  </span>
                </Link>
                <div className="absolute inset-x-2 bottom-1.5 flex items-center">
                  <time dateTime={d.updatedAt} className="ml-2 flex-1 text-xs text-muted">
                    {new Date(d.updatedAt).toLocaleDateString(i18n.resolvedLanguage)}
                  </time>
                  <IconButton
                    icon={Download}
                    label={t('library.export', { title: d.title })}
                    onClick={() => downloadDiagram(d.document)}
                  />
                  <IconButton
                    icon={Trash2}
                    label={t('library.delete', { title: d.title })}
                    onClick={() => setRemoving(d)}
                  />
                </div>
              </li>
            ))}
          </ul>
        )}
        {Array.isArray(diagrams) && (
          <AccountDiagrams local={diagrams} onError={(e) => setMessage(failureText(e))} />
        )}
        <p className="mt-10 text-xs text-muted">
          <a href="/third-party-notices.txt" className="underline">
            {t('library.notices')}
          </a>
        </p>
      </main>
      <NewDiagramDialog
        open={creating}
        onOpenChange={setCreating}
        onCreate={(doc) => void open(doc).catch(failed)}
      />
      <Dialog
        open={removing !== null}
        onOpenChange={() => setRemoving(null)}
        title={t('library.deleteTitle')}
        description={t('library.deleteHelp', { title: removing?.title })}
        closeLabel={t('common.close')}
      >
        {inAccount && <p className="text-sm">{t('library.deleteInAccount')}</p>}
        <div className="flex flex-wrap justify-end gap-2">
          <Button onClick={() => setRemoving(null)}>{t('common.cancel')}</Button>
          {removing && inAccount && (
            <Button
              variant="danger"
              onClick={() => {
                const { id } = removing;
                setRemoving(null);
                deleteFromAccount(id)
                  .then(() => db.diagrams.delete(id))
                  .catch((e: unknown) => setMessage(failureText(e)));
              }}
            >
              {t('library.deleteEverywhere')}
            </Button>
          )}
          <Button
            variant="danger"
            onClick={() => {
              if (removing) db.diagrams.delete(removing.id).catch(failed);
              setRemoving(null);
            }}
          >
            {t('library.deleteConfirm')}
          </Button>
        </div>
      </Dialog>
      {message && <Notice onDismiss={() => setMessage(null)}>{message}</Notice>}
    </div>
  );
}
