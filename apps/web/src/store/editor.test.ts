// SPDX-License-Identifier: Apache-2.0
import { addSection, createDiagram, createSection } from '@musical-sketch/arrangement-engine';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { db, insertDiagram, loadDiagram, saveDocument } from './db';
import { edit, flush, openDocument, redo, undo, useEditor } from './editor';

const state = useEditor.getState;
async function open() {
  const doc = createDiagram('Song');
  await insertDiagram(doc);
  const record = await loadDiagram(doc.id);
  if (!record) throw new Error('missing');
  openDocument(record);
  return doc.id;
}
const rename = (title: string, key?: string) => edit((d) => ({ ...d, title }), key);

beforeEach(async () => {
  vi.restoreAllMocks();
  await db.diagrams.clear();
});

describe('history', () => {
  it('undoes and redoes, and drops the redo branch on a new edit', async () => {
    await open();
    rename('A');
    rename('B');
    undo();
    expect(state().doc?.title).toBe('A');
    redo();
    expect(state().doc?.title).toBe('B');
    undo();
    rename('C');
    expect(state().future).toEqual([]);
    undo();
    undo();
    undo();
    expect(state().doc?.title).toBe('Song');
  });

  it('merges typing into one step', async () => {
    await open();
    for (const text of ['N', 'Ne', 'New']) rename(text, 'title');
    undo();
    expect(state().doc?.title).toBe('Song');
  });
});

describe('saving', () => {
  it('reports unsaved, then saved, and survives a reload', async () => {
    const id = await open();
    rename('Kept');
    expect(state().save).toBe('unsaved');
    await flush();
    expect(state().save).toBe('saved');
    expect((await loadDiagram(id))?.document.title).toBe('Kept');
  });

  it('does not lose an edit made while a save is running', async () => {
    const id = await open();
    rename('First');
    const saving = flush();
    rename('Second');
    await saving;
    await flush();
    expect(state().save).toBe('saved');
    expect((await loadDiagram(id))?.document.title).toBe('Second');
  });

  it('stops rather than overwrite another tab', async () => {
    const id = await open();
    const other = await loadDiagram(id);
    if (!other) throw new Error();
    await saveDocument({ ...other.document, title: 'Other tab' }, other.change);
    rename('Mine');
    await flush();
    expect(state().save).toBe('other-tab');
    expect((await loadDiagram(id))?.document.title).toBe('Other tab');
    expect(state().doc?.title).toBe('Mine');
  });

  it('says so when storage fails, and recovers on retry', async () => {
    await open();
    vi.spyOn(db.diagrams, 'update').mockRejectedValueOnce(new Error('QuotaExceeded'));
    edit((d) => addSection(d, createSection('A', 'verse')));
    await flush();
    expect(state().save).toBe('failed');
    await flush();
    expect(state().save).toBe('saved');
  });
});
