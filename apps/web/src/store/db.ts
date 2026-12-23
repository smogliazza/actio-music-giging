// SPDX-License-Identifier: Apache-2.0
import { exportDiagram, importDiagram } from '@musical-sketch/arrangement-engine';
import type { DiagramDocument } from '@musical-sketch/shared-types';
import Dexie, { type EntityTable } from 'dexie';

/** What the server last confirmed for this diagram. */
export interface CloudLink {
  /** Account the diagram was saved under. Another account must not push to it. */
  userId: string;
  revision: number;
  /** Local change counter at the time of that confirmation. */
  syncedChange: number;
  visibility: 'private' | 'unlisted' | 'public';
  shareToken: string | null;
  /** Set when the server holds a newer revision than the one local edits started from. */
  conflictRevision: number | null;
}

export interface LocalDiagram {
  id: string;
  title: string;
  updatedAt: string;
  /** Increases with every local save; used to detect a second tab. */
  change: number;
  document: DiagramDocument;
  cloud: CloudLink | null;
}

/** An imported pad sound. It stays on this device and is never uploaded. */
export interface StoredSample {
  id: string;
  name: string;
  /** MIDI note of the recording. */
  root: number;
  data: ArrayBuffer;
}

export class LocalDatabase extends Dexie {
  diagrams!: EntityTable<LocalDiagram, 'id'>;
  samples!: EntityTable<StoredSample, 'id'>;
  constructor(name = 'musical-sketch') {
    super(name);
    this.version(1).stores({ diagrams: 'id, updatedAt' });
    this.version(2).stores({ samples: 'id' });
  }
}
export const db = new LocalDatabase();

export class StaleWriteError extends Error {
  constructor() {
    super('This diagram was changed elsewhere on this device');
  }
}

export async function insertDiagram(document: DiagramDocument, cloud: CloudLink | null = null) {
  await db.diagrams.add({
    id: document.id,
    title: document.title,
    updatedAt: document.updatedAt,
    change: 1,
    document,
    cloud: cloud && { ...cloud, syncedChange: 1 },
  });
  // Best effort: asks the browser not to evict the data under storage pressure.
  void navigator.storage?.persist?.().catch(() => false);
}

/** Saves only if nobody else saved since `expected`; returns the new counter. */
export function saveDocument(document: DiagramDocument, expected: number): Promise<number> {
  return db.transaction('rw', db.diagrams, async () => {
    const record = await db.diagrams.get(document.id);
    if (!record || record.change !== expected) throw new StaleWriteError();
    const change = expected + 1;
    const { title, updatedAt } = document;
    await db.diagrams.update(document.id, { document, title, updatedAt, change });
    return change;
  });
}

/** Stored documents pass through the importer, so old schema versions are migrated. */
export async function loadDiagram(id: string): Promise<LocalDiagram | null> {
  const record = await db.diagrams.get(id);
  if (!record) return null;
  const result = importDiagram(exportDiagram(record.document));
  if (!result.ok) throw new Error(`Stored diagram is unreadable: ${result.error.code}`);
  return { ...record, document: result.document };
}
