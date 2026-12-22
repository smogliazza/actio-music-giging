// SPDX-License-Identifier: Apache-2.0
import { activePath } from '@musical-sketch/arrangement-engine';
import type { DiagramDocument, JamState, PathId } from '@musical-sketch/shared-types';
import { buildTimeline, glance, type Glance, type Timeline } from '@musical-sketch/timeline-engine';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { api, failureCode, readDocument, request } from '../../api/client';
import { glanceKey } from '../../playback/player';
import { JamConnection, type JamEnvironment } from './connection';
import { followTick } from './follow';

const environment: JamEnvironment = {
  open: (url) => new WebSocket(url),
  random: Math.random,
  probe: (id) =>
    request(api.GET('/jams/{id}', { params: { path: { id } } })).then(
      () => 'available',
      (error: unknown) => (failureCode(error) === 'not_found' ? 'gone' : 'unreachable'),
    ),
};

export function useJamConnection(id: string) {
  const [connection, setConnection] = useState<JamConnection | null>(null);
  useEffect(() => {
    const url = `${location.origin.replace(/^http/, 'ws')}/api/v1/jams/${id}/socket`;
    const next = new JamConnection(id, url, environment);
    next.start();

    setConnection(next);
    window.addEventListener('online', next.retryNow);
    return () => {
      window.removeEventListener('online', next.retryNow);
      next.stop();
    };
  }, [id]);
  return connection;
}

const none = () => () => undefined;
export const useJamSnapshot = (connection: JamConnection | null) =>
  useSyncExternalStore(connection?.subscribe ?? none, connection?.get ?? (() => null));

/** The arrangement at the session's active revision. */
export function useJamDocument(id: string, revision: number | null) {
  return useQuery({
    queryKey: ['jam-document', id, revision],
    enabled: revision !== null,
    staleTime: Infinity,
    retry: true,
    queryFn: async () => {
      const active = await request(api.GET('/jams/{id}/document', { params: { path: { id } } }));
      // The director moved on again while this was loading. The next event asks anew.
      if (active.revision !== revision) throw new Error('superseded');
      return { revision: active.revision, doc: readDocument(active.document) };
    },
  });
}

/**
 * What a performer sees, re-rendering once per beat. Between messages, and
 * through a short loss of contact, the position is worked out from the tempo.
 */
export function useFollow(
  connection: JamConnection | null,
  doc: DiagramDocument | null,
  state: JamState | null,
): Glance | null {
  const pathId = state?.path_id;
  const timeline = useMemo<Timeline | null>(() => {
    if (!doc || !pathId || !doc.paths.some((p) => p.id === pathId)) return null;
    const played = { ...doc, activePathId: pathId as PathId };
    return buildTimeline(played, activePath(played));
  }, [doc, pathId]);
  const [value, setValue] = useState<Glance | null>(null);
  useEffect(() => {
    if (!connection || !timeline || !state) return;
    let frame = 0;
    const show = () => {
      const tick = followTick(timeline, state, connection.serverNow());
      const next = tick === null ? null : glance(timeline, tick);
      setValue((old) =>
        glanceKey(old) === glanceKey(next) && old?.location.item === next?.location.item
          ? old
          : next,
      );
      if (state.status === 'playing') frame = requestAnimationFrame(show);
    };
    frame = requestAnimationFrame(show);
    return () => cancelAnimationFrame(frame);
  }, [connection, timeline, state]);
  return timeline ? value : null;
}
