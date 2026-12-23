// SPDX-License-Identifier: Apache-2.0
import { SAMPLE_LIMITS, SampleError } from '@musical-sketch/audio-engine';
import { liveQuery } from 'dexie';
import { useEffect, useState } from 'react';
import { engine, refreshSample } from '../playback/player';
import { db, type StoredSample } from './db';
import { updateSettings } from './settings';

const MIDDLE_C = 60;

const choose = (sampleId: string | undefined) =>
  updateSettings((s) => ({ pad: { ...s.pad, sampleId } }));

/** Keeps the file only if it can really be played, then selects it. */
export async function importSample(file: File): Promise<void> {
  if (file.size > SAMPLE_LIMITS.bytes) throw new SampleError('too-large');
  const data = await file.arrayBuffer();
  await engine.prepareSample(data, MIDDLE_C);
  const name = file.name.replace(/\.[^.]*$/, '').slice(0, 60) || file.name.slice(0, 60);
  const id = crypto.randomUUID();
  await db.samples.add({ id, name, root: MIDDLE_C, data });
  choose(id);
}

export async function setSampleRoot(id: string, root: number) {
  await db.samples.update(id, { root });
  await refreshSample();
}

export async function deleteSample(id: string) {
  choose(undefined);
  await db.samples.delete(id);
}

export type SampleInfo = Omit<StoredSample, 'data'>;

export function useSamples(): SampleInfo[] {
  const [samples, setSamples] = useState<SampleInfo[]>([]);
  useEffect(() => {
    const query = liveQuery(async () =>
      (await db.samples.toArray())
        .map(({ id, name, root }) => ({ id, name, root }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    );
    const subscription = query.subscribe({ next: setSamples, error: () => setSamples([]) });
    return () => subscription.unsubscribe();
  }, []);
  return samples;
}
