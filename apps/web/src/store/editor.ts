// SPDX-License-Identifier: Apache-2.0
import type {
  ConnectionId,
  DiagramDocument,
  EventId,
  SectionId,
} from '@musical-sketch/shared-types';
import { create } from 'zustand';
import { StaleWriteError, saveDocument, type LocalDiagram } from './db';

export type SaveState = 'saved' | 'unsaved' | 'saving' | 'failed' | 'other-tab';
export type Selection =
  | { type: 'section'; id: SectionId }
  | { type: 'event'; sectionId: SectionId; id: EventId }
  | { type: 'connection'; id: ConnectionId }
  | null;

interface EditorState {
  doc: DiagramDocument | null;
  past: DiagramDocument[];
  future: DiagramDocument[];
  save: SaveState;
  /** Local change counter of the last successful save. */
  change: number;
  selection: Selection;
  /** One-off message key about a side effect of the last edit. */
  notice: string | null;
}

const HISTORY = 200;
const COALESCE_MS = 1000;
const AUTOSAVE_MS = 400;

export const useEditor = create<EditorState>(() => ({
  doc: null,
  past: [],
  future: [],
  save: 'saved',
  change: 0,
  selection: null,
  notice: null,
}));

let coalesce: { key: string; at: number } | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;
let writing: Promise<void> | null = null;

const { getState: get, setState: set } = useEditor;

export function openDocument(record: LocalDiagram) {
  if (timer) clearTimeout(timer);
  timer = null;
  coalesce = null;
  set({
    doc: record.document,
    past: [],
    future: [],
    save: 'saved',
    change: record.change,
    selection: null,
    notice: null,
  });
}

function commit(doc: DiagramDocument, history: Partial<EditorState>) {
  const save = get().save === 'other-tab' ? 'other-tab' : 'unsaved';
  set({ ...history, doc: { ...doc, updatedAt: new Date().toISOString() }, save });
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => void flush(), AUTOSAVE_MS);
}

const totalSteps = (doc: DiagramDocument) => doc.paths.reduce((n, p) => n + p.steps.length, 0);

/**
 * Applies one edit. Consecutive edits with the same `key` (typing, dragging)
 * become a single undo step.
 */
export function edit(change: (doc: DiagramDocument) => DiagramDocument, key?: string) {
  const { doc, past } = get();
  if (!doc) return;
  const next = change(doc);
  if (next === doc) return;
  const now = Date.now();
  const merge = key !== undefined && coalesce?.key === key && now - coalesce.at < COALESCE_MS;
  coalesce = key === undefined ? null : { key, at: now };
  // Losing sections is expected to shorten a path; losing only links is worth a word.
  const shortened =
    next.sections.length >= doc.sections.length &&
    next.connections.length <= doc.connections.length &&
    totalSteps(next) < totalSteps(doc) &&
    next.connections !== doc.connections;
  commit(next, {
    past: merge ? past : [...past.slice(-HISTORY + 1), doc],
    future: [],
    notice: shortened ? 'notice.pathShortened' : null,
  });
}

export function undo() {
  const { doc, past, future } = get();
  const previous = past.at(-1);
  if (!doc || !previous) return;
  coalesce = null;
  commit(previous, { past: past.slice(0, -1), future: [doc, ...future], notice: null });
}

export function redo() {
  const { doc, past, future } = get();
  const [next, ...rest] = future;
  if (!doc || !next) return;
  coalesce = null;
  commit(next, { past: [...past, doc], future: rest, notice: null });
}

export const select = (selection: Selection) => set({ selection });
export const dismissNotice = () => set({ notice: null });

/** Writes pending edits. Serialised, so a slow write never overtakes a newer one. */
export async function flush(): Promise<void> {
  if (timer) clearTimeout(timer);
  timer = null;
  if (writing) {
    await writing;
    if (get().save === 'unsaved') await flush();
    return;
  }
  const { doc, change, save } = get();
  if (!doc || (save !== 'unsaved' && save !== 'failed')) return;
  writing = write(doc, change);
  await writing;
  writing = null;
}

async function write(doc: DiagramDocument, expected: number) {
  set({ save: 'saving' });
  try {
    const change = await saveDocument(doc, expected);
    if (get().doc?.id !== doc.id) return;
    const current = get().doc === doc;
    set({ change, save: current ? 'saved' : 'unsaved' });
    if (!current && !timer) timer = setTimeout(() => void flush(), AUTOSAVE_MS);
  } catch (error) {
    if (get().doc?.id !== doc.id) return;
    set({ save: error instanceof StaleWriteError ? 'other-tab' : 'failed' });
  }
}

/** Replaces the open document after a cloud pull or conflict decision. */
export function replaceDocument(doc: DiagramDocument, change: number) {
  set({ doc, change, save: 'saved', past: [], future: [], selection: null });
}
