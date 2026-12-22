// SPDX-License-Identifier: Apache-2.0
/**
 * Keeps saved copies in step with the account. The device's copy is always the
 * one being edited; the server never overwrites unsent work (ADR-0004).
 */
import { copyDiagram } from '@musical-sketch/arrangement-engine';
import type { DiagramDocument } from '@musical-sketch/shared-types';
import { liveQuery } from 'dexie';
import { useEffect, useState } from 'react';
import { create } from 'zustand';
import { ApiFailure, api, failureCode, readDocument, request, type Schemas } from '../api/client';
import { db, insertDiagram, type CloudLink, type LocalDiagram } from './db';
import { flush, replaceDocument, useEditor } from './editor';

const PUSH_DELAY_MS = 2000;
const RETRY_MS = 30_000;

export const linkFrom = (detail: Schemas['DiagramDetail'], userId: string): CloudLink => ({
  userId,
  revision: detail.revision,
  syncedChange: 0,
  visibility: detail.visibility,
  shareToken: detail.share_token ?? null,
  conflictRevision: null,
});

export type SyncStatus = 'none' | 'other-account' | 'conflict' | 'pending' | 'failed' | 'synced';

/** Diagrams whose last upload failed. */
export const useSyncFailures = create<Record<string, string>>(() => ({}));

export function syncStatus(
  record: Pick<LocalDiagram, 'id' | 'cloud' | 'change'>,
  userId: string | null,
  failures: Record<string, string>,
): SyncStatus {
  const { cloud } = record;
  if (!cloud) return 'none';
  if (cloud.userId !== userId) return userId ? 'other-account' : 'none';
  if (cloud.conflictRevision !== null) return 'conflict';
  if (record.change === cloud.syncedChange) return 'synced';
  return failures[record.id] ? 'failed' : 'pending';
}

/** One sync at a time per diagram, across all tabs. */
const exclusively = <T>(id: string, task: () => Promise<T>): Promise<T> =>
  'locks' in navigator ? navigator.locks.request(`cloud:${id}`, task) : task();

const updateLink = (id: string, change: Partial<CloudLink>) =>
  db.transaction('rw', db.diagrams, async () => {
    const cloud = (await db.diagrams.get(id))?.cloud;
    if (cloud) await db.diagrams.update(id, { cloud: { ...cloud, ...change } });
  });

/** Uploads local changes, if there are any and nothing stands in the way. */
export const pushDiagram = (id: string, userId: string) =>
  exclusively(id, async () => {
    const record = await db.diagrams.get(id);
    const link = record?.cloud;
    if (!record || !link || link.userId !== userId || link.conflictRevision !== null) return;
    if (record.change === link.syncedChange) return;
    try {
      const saved = await request(
        api.PUT('/diagrams/{id}', {
          params: { path: { id } },
          body: { expected_revision: link.revision, document: { ...record.document } },
        }),
      );
      await updateLink(id, { revision: saved.revision, syncedChange: record.change });
      useSyncFailures.setState({ [id]: '' });
    } catch (error) {
      const code = failureCode(error);
      if (error instanceof ApiFailure && code === 'revision_conflict') {
        await updateLink(id, { conflictRevision: error.currentRevision });
      } else if (code === 'not_found') {
        // Deleted on another device. The work here is kept as a local diagram.
        await db.diagrams.update(id, { cloud: null });
      } else {
        useSyncFailures.setState({ [id]: code });
      }
    }
  });

/** Replaces the local copy, unless it changed after `expectedChange`. */
async function takeCloud(
  id: string,
  userId: string,
  expectedChange: number,
  detail: Schemas['DiagramDetail'],
): Promise<boolean> {
  const document = readDocument(detail.document);
  const change = expectedChange + 1;
  const taken = await db.transaction('rw', db.diagrams, async () => {
    const record = await db.diagrams.get(id);
    if (record?.change !== expectedChange) return false;
    const { title, updatedAt } = document;
    const cloud = { ...linkFrom(detail, userId), syncedChange: change };
    await db.diagrams.update(id, { document, title, updatedAt, change, cloud });
    return true;
  });
  const editor = useEditor.getState();
  // Unsaved edits win: their next save notices the newer copy and says so.
  if (taken && editor.doc?.id === id && editor.save === 'saved') replaceDocument(document, change);
  return taken;
}

const fetchDiagram = (id: string) =>
  request(api.GET('/diagrams/{id}', { params: { path: { id } } }));

/** Learns of saves made on other devices. */
export async function pullChanges(userId: string) {
  const newer = new Map<string, number>();
  for (let page = 0, more = true; more; page++) {
    const result = await request(api.GET('/diagrams', { params: { query: { page } } }));
    for (const item of result.items) newer.set(item.id, item.revision);
    more = result.has_more;
  }
  for (const { id } of await db.diagrams.toArray()) {
    await exclusively(id, async () => {
      const record = await db.diagrams.get(id);
      const link = record?.cloud;
      const revision = newer.get(id);
      if (!record || link?.userId !== userId || !revision || revision <= link.revision) return;
      if (record.change === link.syncedChange) {
        await takeCloud(id, userId, record.change, await fetchDiagram(id));
      } else {
        await updateLink(id, { conflictRevision: revision });
      }
    });
  }
}

export async function saveToAccount(id: string, userId: string) {
  await flush();
  await exclusively(id, async () => {
    const record = await db.diagrams.get(id);
    if (!record) throw new ApiFailure('not_found');
    const created = await request(
      api.POST('/diagrams', { body: { document: { ...record.document } } }),
    );
    const cloud = { ...linkFrom(created, userId), syncedChange: record.change };
    await db.diagrams.update(id, { cloud });
  });
}

/** A new diagram on this device, linked to its copy in the account. */
export async function downloadFromAccount(id: string, userId: string) {
  const detail = await fetchDiagram(id);
  await insertDiagram(readDocument(detail.document), linkFrom(detail, userId));
}

export async function setVisibility(id: string, visibility: CloudLink['visibility']) {
  const detail = await request(
    api.PUT('/diagrams/{id}/visibility', { params: { path: { id } }, body: { visibility } }),
  );
  await updateLink(id, {
    visibility: detail.visibility,
    shareToken: detail.share_token ?? null,
  });
}

export type Resolution = 'mine' | 'cloud' | 'both';

/** Returns the id of the extra diagram when both versions are kept. */
export async function resolveConflict(id: string, userId: string, choice: Resolution) {
  await flush();
  if (choice === 'mine') {
    // Always against the newest revision; the version it replaces stays in the history.
    const { revision } = await fetchDiagram(id);
    await updateLink(id, { revision, conflictRevision: null });
    await pushDiagram(id, userId);
    return null;
  }
  const record = await db.diagrams.get(id);
  if (!record) return null;
  const detail = await fetchDiagram(id);
  let kept: DiagramDocument | null = null;
  if (choice === 'both') {
    const { provenance } = record.document;
    kept = { ...copyDiagram(record.document, '', `${record.title.slice(0, 190)} (2)`), provenance };
    await insertDiagram(kept);
  }
  await takeCloud(id, userId, record.change, detail);
  return kept?.id ?? null;
}

type LinkInfo = Pick<LocalDiagram, 'id' | 'cloud' | 'change'>;

export function useLocalRecord(id: string): LinkInfo | null {
  const [record, setRecord] = useState<LinkInfo | null>(null);
  useEffect(() => {
    const subscription = liveQuery(() => db.diagrams.get(id)).subscribe({
      next: (r) => setRecord(r ? { id: r.id, cloud: r.cloud, change: r.change } : null),
      error: () => setRecord(null),
    });
    return () => subscription.unsubscribe();
  }, [id]);
  return record;
}

/** Runs while someone is signed in: uploads after a pause in editing, pulls on return. */
export function useCloudSync(userId: string | null) {
  useEffect(() => {
    if (!userId) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let pending: string[] = [];
    const push = async () => {
      for (const id of pending) await pushDiagram(id, userId);
    };
    const schedule = (delay: number) => {
      clearTimeout(timer);
      if (pending.length > 0) timer = setTimeout(() => void push(), delay);
    };
    const pull = () => {
      if (document.visibilityState === 'visible' && navigator.onLine)
        pullChanges(userId).catch(() => undefined);
    };
    const subscription = liveQuery(() => db.diagrams.toArray()).subscribe({
      next: (records) => {
        const unsent = (r: LocalDiagram) =>
          ['pending', 'failed'].includes(syncStatus(r, userId, useSyncFailures.getState()));
        pending = records.filter(unsent).map((r) => r.id);
        schedule(PUSH_DELAY_MS);
      },
      error: () => undefined,
    });
    const online = () => {
      pull();
      schedule(0);
    };
    const retry = setInterval(() => {
      if (Object.values(useSyncFailures.getState()).some(Boolean)) schedule(0);
    }, RETRY_MS);
    pull();
    window.addEventListener('online', online);
    document.addEventListener('visibilitychange', pull);
    return () => {
      clearTimeout(timer);
      clearInterval(retry);
      subscription.unsubscribe();
      window.removeEventListener('online', online);
      document.removeEventListener('visibilitychange', pull);
    };
  }, [userId]);
}
