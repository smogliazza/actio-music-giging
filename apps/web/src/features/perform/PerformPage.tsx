// SPDX-License-Identifier: Apache-2.0
import { IconButton } from '@musical-sketch/ui';
import { ArrowLeft, Maximize } from 'lucide-react';
import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { setDocument, useGlance } from '../../playback/player';
import { useEditor } from '../../store/editor';
import { NotationSelect } from '../editor/ContextBar';
import { TransportBar } from '../editor/TransportBar';
import { useDiagram } from '../editor/useDiagram';
import { Stage } from './Stage';

/** Keeps the screen on where the browser allows it; harmless elsewhere. */
export function useWakeLock() {
  useEffect(() => {
    let lock: WakeLockSentinel | null = null;
    let active = true;
    const request = () => {
      if (document.visibilityState !== 'visible' || !('wakeLock' in navigator)) return;
      navigator.wakeLock.request('screen').then(
        (sentinel) => (active ? (lock = sentinel) : void sentinel.release()),
        () => undefined,
      );
    };
    request();
    document.addEventListener('visibilitychange', request);
    return () => {
      active = false;
      document.removeEventListener('visibilitychange', request);
      void lock?.release();
    };
  }, []);
}

export function FullscreenButton() {
  const { t } = useTranslation();
  if (!document.fullscreenEnabled) return null;
  const toggle = () =>
    void (document.fullscreenElement
      ? document.exitFullscreen()
      : document.documentElement.requestFullscreen());
  return <IconButton icon={Maximize} label={t('perform.fullscreen')} onClick={toggle} />;
}

export function PerformPage() {
  const { t } = useTranslation();
  const state = useDiagram();
  const doc = useEditor((s) => s.doc);
  const glance = useGlance();
  useWakeLock();
  useEffect(() => {
    if (state === 'ready' && doc) setDocument(doc);
  }, [doc, state]);
  if (state !== 'ready' || !doc)
    return <p className="p-6">{t(`editor.${state === 'missing' ? 'missing' : 'loading'}`)}</p>;
  return (
    <main data-theme="dark" className="flex h-dvh flex-col bg-canvas text-ink">
      <header className="flex items-center gap-2 px-3 pt-2">
        <Link
          to={`/d/${doc.id}`}
          className="inline-flex min-h-9 items-center gap-1.5 rounded-md px-3 text-sm hover:bg-sunken pointer-coarse:min-h-11"
        >
          <ArrowLeft aria-hidden size={16} /> {t('perform.back')}
        </Link>
        <strong className="min-w-0 flex-1 truncate">{doc.title}</strong>
        <NotationSelect />
        <FullscreenButton />
      </header>
      <Stage doc={doc} glance={glance} />
      <TransportBar compact />
    </main>
  );
}
