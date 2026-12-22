// SPDX-License-Identifier: Apache-2.0
import { Button, IconButton, Input, Segmented } from '@musical-sketch/ui';
import { ArrowLeft, Download, Presentation, Redo2, Undo2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { Notice, ThemeToggle, useOnline } from '../../components/chrome';
import { pause, play, setDocument, usePlayer } from '../../playback/player';
import { loadDiagram } from '../../store/db';
import {
  dismissNotice,
  edit,
  flush,
  openDocument,
  redo,
  undo,
  useEditor,
} from '../../store/editor';
import { CloudButton, ConflictBanner } from './CloudPanel';
import { ContextBar } from './ContextBar';
import { downloadDiagram } from './files';
import { GraphView } from './GraphView';
import { Inspector } from './Inspector';
import { SectionList } from './SectionList';
import { TimelineView } from './TimelineView';
import { TransportBar } from './TransportBar';
import { useDiagram } from './useDiagram';

export function SaveStatus() {
  const { t } = useTranslation();
  const save = useEditor((s) => s.save);
  const online = useOnline();
  return (
    <span
      role="status"
      className={`text-xs whitespace-nowrap ${save === 'failed' || save === 'other-tab' ? 'font-semibold text-danger' : 'text-muted'}`}
    >
      {t(`save.${save}`)}
      {!online && ` · ${t('save.offline')}`}
    </span>
  );
}

const isTyping = (target: EventTarget | null) =>
  target instanceof HTMLElement &&
  target.closest('input, textarea, select, [contenteditable]') !== null;

function useShortcuts() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const command = e.ctrlKey || e.metaKey;
      const key = e.key.toLowerCase();
      if (command && key === 's') {
        e.preventDefault();
        void flush();
      } else if (isTyping(e.target)) return;
      else if (command && (key === 'y' || (key === 'z' && e.shiftKey))) {
        e.preventDefault();
        redo();
      } else if (command && key === 'z') {
        e.preventDefault();
        undo();
      } else if (
        e.key === ' ' &&
        !(
          e.target instanceof HTMLElement &&
          e.target.closest(
            'button, a, [role=button], [role=slider], [role=switch], .react-flow__node, summary',
          )
        )
      ) {
        e.preventDefault();
        if (usePlayer.getState().status === 'playing') pause();
        else void play();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}

const PANES = ['sections', 'graph', 'timeline', 'details'] as const;

export function EditorPage() {
  const { t } = useTranslation();
  const state = useDiagram();
  const doc = useEditor((s) => s.doc);
  const canUndo = useEditor((s) => s.past.length > 0);
  const canRedo = useEditor((s) => s.future.length > 0);
  const notice = useEditor((s) => s.notice);
  const save = useEditor((s) => s.save);
  const selection = useEditor((s) => s.selection);
  const [pane, setPane] = useState<(typeof PANES)[number]>('sections');
  const [error, setError] = useState<string | null>(null);
  useShortcuts();
  useEffect(() => {
    if (state === 'ready' && doc) setDocument(doc);
  }, [doc, state]);

  if (state !== 'ready' || !doc) {
    return (
      <main className="flex flex-col items-start gap-4 p-6">
        <p>{t(`editor.${state === 'ready' ? 'loading' : state}`)}</p>
        {state !== 'loading' && (
          <Link className="underline" to="/">
            {t('editor.toLibrary')}
          </Link>
        )}
      </main>
    );
  }
  const reload = async () => {
    const record = await loadDiagram(doc.id);
    if (record) openDocument(record);
  };
  const show = (name: (typeof PANES)[number]) => (pane === name ? 'flex' : 'hidden');

  return (
    <main className="flex h-dvh flex-col">
      <header className="flex items-center gap-1 border-b border-line bg-panel px-2 py-1.5">
        <Link
          to="/"
          aria-label={t('editor.toLibrary')}
          title={t('editor.toLibrary')}
          className="grid size-9 shrink-0 place-items-center rounded-md hover:bg-sunken pointer-coarse:size-11"
        >
          <ArrowLeft aria-hidden size={18} />
        </Link>
        <Input
          aria-label={t('editor.titleLabel')}
          className="max-w-md min-w-24 flex-1 border-transparent bg-transparent font-display text-lg font-semibold hover:border-line"
          maxLength={200}
          value={doc.title}
          onChange={(e) =>
            e.target.value.trim() !== '' && edit((d) => ({ ...d, title: e.target.value }), 'title')
          }
        />
        <div className="hidden px-2 sm:block">
          <SaveStatus />
        </div>
        <div className="ml-auto flex items-center">
          <IconButton icon={Undo2} label={t('editor.undo')} disabled={!canUndo} onClick={undo} />
          <IconButton icon={Redo2} label={t('editor.redo')} disabled={!canRedo} onClick={redo} />
          <IconButton
            icon={Download}
            label={t('editor.export')}
            onClick={() => downloadDiagram(doc)}
          />
          <CloudButton doc={doc} />
          <span className="hidden sm:block">
            <ThemeToggle />
          </span>
          <Link
            to={`/d/${doc.id}/perform`}
            className="ml-1 inline-flex min-h-9 items-center gap-1.5 rounded-md bg-ink px-3 text-sm font-medium text-canvas pointer-coarse:min-h-11"
          >
            <Presentation aria-hidden size={16} />{' '}
            <span className="hidden sm:inline">{t('editor.perform')}</span>
          </Link>
        </div>
      </header>
      {save === 'other-tab' && (
        <div
          role="alert"
          className="flex flex-wrap items-center gap-3 bg-danger px-4 py-2 text-sm text-white"
        >
          <span className="flex-1">{t('save.otherTabHelp')}</span>
          <Button onClick={() => downloadDiagram(doc)}>{t('save.exportMine')}</Button>
          <Button onClick={() => void reload()}>{t('save.loadOther')}</Button>
        </div>
      )}
      {save === 'failed' && (
        <div
          role="alert"
          className="flex flex-wrap items-center gap-3 bg-danger px-4 py-2 text-sm text-white"
        >
          <span className="flex-1">{t('save.failedHelp')}</span>
          <Button onClick={() => downloadDiagram(doc)}>{t('save.exportMine')}</Button>
          <Button onClick={() => void flush()}>{t('save.retry')}</Button>
        </div>
      )}
      <ConflictBanner id={doc.id} />
      <ContextBar />
      <div className="flex justify-center border-b border-line bg-panel p-1.5 lg:hidden">
        <Segmented
          label={t('editor.panes')}
          value={pane}
          onChange={setPane}
          options={PANES.map((value) => ({ value, label: t(`pane.${value}`) }))}
        />
      </div>
      <div className="grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-[15rem_minmax(0,1fr)_22rem] lg:grid-rows-[minmax(0,1fr)_13rem]">
        <div
          className={`${show('sections')} min-h-0 flex-col border-line bg-panel lg:row-span-2 lg:flex lg:border-r`}
        >
          <SectionList />
        </div>
        <div className={`${show('graph')} min-h-0 flex-col lg:col-start-2 lg:flex`}>
          <GraphView onConnectError={setError} />
        </div>
        <div
          className={`${show('timeline')} min-h-0 min-w-0 flex-col border-line bg-canvas lg:col-start-2 lg:row-start-2 lg:flex lg:border-t`}
        >
          <TimelineView />
        </div>
        <div
          className={`${show('details')} min-h-0 flex-col overflow-y-auto border-line bg-panel lg:col-start-3 lg:row-span-2 lg:row-start-1 lg:flex lg:border-l`}
        >
          <Inspector onError={setError} />
        </div>
      </div>
      {selection && pane !== 'details' && (
        <Button
          variant="primary"
          className="fixed right-3 bottom-28 z-10 shadow-lg lg:hidden"
          onClick={() => setPane('details')}
        >
          {t('editor.editSelection')}
        </Button>
      )}
      <TransportBar />
      {error ? (
        <Notice onDismiss={() => setError(null)}>{error}</Notice>
      ) : (
        notice && <Notice onDismiss={dismissNotice}>{t(notice)}</Notice>
      )}
    </main>
  );
}
