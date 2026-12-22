// SPDX-License-Identifier: Apache-2.0
import { useEffect, useState } from 'react';
import { useParams } from 'react-router';
import { stop, usePlayer } from '../../playback/player';
import { loadDiagram } from '../../store/db';
import { flush, openDocument, useEditor } from '../../store/editor';

/** Opens the diagram named in the URL, and saves pending edits on the way out. */
export function useDiagram(): 'loading' | 'ready' | 'missing' | 'unreadable' {
  const { id = '' } = useParams();
  const open = useEditor((s) => s.doc?.id === id);
  const [problem, setProblem] = useState<{ id: string; state: 'missing' | 'unreadable' } | null>(
    null,
  );

  useEffect(() => {
    if (useEditor.getState().doc?.id === id) return;
    if (usePlayer.getState().doc?.id !== id) stop();
    let cancelled = false;
    const load = async () => {
      await flush();
      const record = await loadDiagram(id);
      if (cancelled) return;
      if (record) openDocument(record);
      else setProblem({ id, state: 'missing' });
    };
    load().catch(() => {
      if (!cancelled) setProblem({ id, state: 'unreadable' });
    });
    return () => {
      cancelled = true;
    };
  }, [id]);

  useEffect(() => {
    const save = () => void flush();
    const onVisibility = () => document.visibilityState === 'hidden' && save();
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      const { save: state } = useEditor.getState();
      if (state === 'saved') return;
      save();
      // Ask only when leaving now would really lose something.
      if (state === 'failed' || state === 'other-tab') event.preventDefault();
    };
    window.addEventListener('pagehide', save);
    window.addEventListener('beforeunload', onBeforeUnload);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('pagehide', save);
      window.removeEventListener('beforeunload', onBeforeUnload);
      document.removeEventListener('visibilitychange', onVisibility);
      save();
    };
  }, []);

  if (open) return 'ready';
  return problem?.id === id ? problem.state : 'loading';
}
