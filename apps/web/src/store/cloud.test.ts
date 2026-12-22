// SPDX-License-Identifier: Apache-2.0
import 'fake-indexeddb/auto';
import { createDiagram } from '@musical-sketch/arrangement-engine';
import type { DiagramDocument } from '@musical-sketch/shared-types';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { pullChanges, pushDiagram, resolveConflict, saveToAccount, syncStatus } from './cloud';
import { db, insertDiagram, loadDiagram, saveDocument } from './db';
import { edit, openDocument, useEditor } from './editor';

/** Just enough server: one account's diagrams with real revision checks. */
class FakeServer {
  stored = new Map<string, { revision: number; document: DiagramDocument }>();
  offline = false;
  writes = 0;

  private detail(id: string) {
    const entry = this.stored.get(id);
    return entry && { id, ...entry, visibility: 'private', share_token: null };
  }
  save(document: DiagramDocument) {
    const revision = (this.stored.get(document.id)?.revision ?? 0) + 1;
    this.stored.set(document.id, { revision, document: { ...document, revision } });
  }
  fetch = async (request: Request): Promise<Response> => {
    if (this.offline) throw new TypeError('network');
    const reply = (status: number, body: unknown) => Response.json(body, { status });
    const fail = (status: number, code: string, current_revision?: number) =>
      reply(status, { error: { code, message: code, current_revision } });
    const id = /\/diagrams\/([^/?]+)/.exec(request.url)?.[1];
    if (request.method === 'GET' && !id) {
      const items = [...this.stored].map(([key, v]) => ({ id: key, revision: v.revision }));
      return reply(200, { items, has_more: false });
    }
    if (request.method === 'GET') {
      return this.stored.has(id ?? '') ? reply(200, this.detail(id ?? '')) : fail(404, 'not_found');
    }
    this.writes++;
    const body = (await request.json()) as {
      document: DiagramDocument;
      expected_revision?: number;
    };
    if (id) {
      const current = this.stored.get(id);
      if (!current) return fail(404, 'not_found');
      if (current.revision !== body.expected_revision)
        return fail(409, 'revision_conflict', current.revision);
    }
    this.save(body.document);
    return reply(200, this.detail(body.document.id));
  };
}

let server: FakeServer;
let doc: DiagramDocument;
const USER = 'user-1';
const local = async () => {
  const record = await db.diagrams.get(doc.id);
  if (!record) throw new Error('missing');
  return record;
};
const change = async (title: string) => {
  const record = await local();
  await saveDocument({ ...record.document, title }, record.change);
};
const status = async (user: string | null = USER) => syncStatus(await local(), user, {});

beforeEach(async () => {
  await db.diagrams.clear();
  server = new FakeServer();
  vi.stubGlobal('fetch', server.fetch);
  doc = createDiagram('First');
  await insertDiagram(doc);
  await saveToAccount(doc.id, USER);
});
afterEach(() => {
  vi.unstubAllGlobals();
  useEditor.setState({ doc: null, save: 'saved' });
});

describe('cloud sync', () => {
  it('uploads changes once and then rests', async () => {
    expect(await status()).toBe('synced');
    await change('Second');
    expect(await status()).toBe('pending');
    await pushDiagram(doc.id, USER);
    await pushDiagram(doc.id, USER);
    expect(await status()).toBe('synced');
    expect(server.stored.get(doc.id)).toMatchObject({ revision: 2, document: { title: 'Second' } });
    expect(server.writes).toBe(2);
  });

  it('keeps edits through an outage', async () => {
    server.offline = true;
    await change('Offline');
    await pushDiagram(doc.id, USER);
    expect(await status()).toBe('pending');
    server.offline = false;
    await pushDiagram(doc.id, USER);
    expect(server.stored.get(doc.id)?.document.title).toBe('Offline');
  });

  it('never sends work under another account', async () => {
    await change('Mine');
    await pushDiagram(doc.id, 'user-2');
    expect(server.writes).toBe(1);
    expect(await status('user-2')).toBe('other-account');
    expect(await status(null)).toBe('none');
  });

  it('takes changes from another device, also into the open editor', async () => {
    const record = await loadDiagram(doc.id);
    if (record) openDocument(record);
    server.save({ ...doc, title: 'From the tablet' });
    await pullChanges(USER);
    expect((await local()).title).toBe('From the tablet');
    expect(useEditor.getState().doc?.title).toBe('From the tablet');
    expect(await status()).toBe('synced');
    // The editor can go on from there without a false alarm.
    edit((d) => ({ ...d, title: 'Continued' }));
    await vi.waitFor(async () => expect((await local()).title).toBe('Continued'), 2000);
  });

  it('keeps the local copy when the cloud copy was deleted', async () => {
    server.stored.clear();
    await change('Still here');
    await pushDiagram(doc.id, USER);
    expect(await local()).toMatchObject({ title: 'Still here', cloud: null });
  });
});

describe('a conflict', () => {
  beforeEach(async () => {
    server.save({ ...doc, title: 'Theirs' });
    await change('Ours');
    await pushDiagram(doc.id, USER);
  });

  it('stops syncing and overwrites neither side', async () => {
    expect(await status()).toBe('conflict');
    await pushDiagram(doc.id, USER);
    await pullChanges(USER);
    expect((await local()).title).toBe('Ours');
    expect(server.stored.get(doc.id)?.document.title).toBe('Theirs');
  });

  it('can keep the version on this device', async () => {
    await resolveConflict(doc.id, USER, 'mine');
    expect(server.stored.get(doc.id)).toMatchObject({ revision: 3, document: { title: 'Ours' } });
    expect(await status()).toBe('synced');
  });

  it('can take the version in the account', async () => {
    expect(await resolveConflict(doc.id, USER, 'cloud')).toBeNull();
    expect((await local()).title).toBe('Theirs');
    expect(await status()).toBe('synced');
  });

  it('can keep both', async () => {
    const kept = await resolveConflict(doc.id, USER, 'both');
    expect((await local()).title).toBe('Theirs');
    expect(await db.diagrams.get(kept ?? '')).toMatchObject({ title: 'Ours (2)', cloud: null });
  });

  it('is also noticed on arrival, before anything is sent', async () => {
    await resolveConflict(doc.id, USER, 'cloud');
    server.save({ ...doc, title: 'Theirs again' });
    await change('Ours again');
    await pullChanges(USER);
    expect(await status()).toBe('conflict');
  });
});
