// SPDX-License-Identifier: Apache-2.0
import {
  activePath,
  addSection,
  createChordEvent,
  createDiagram,
  createSection,
  moveSection,
  putEvent,
} from '@musical-sketch/arrangement-engine';
import { makeChord } from '@musical-sketch/music-engine';
import type { DiagramDocument, Meter } from '@musical-sketch/shared-types';
import { buildTimeline } from '@musical-sketch/timeline-engine';
import { describe, expect, it } from 'vitest';
import type { MetronomeSettings, PadSettings } from '../store/settings';
import { mapTick } from './player';
import { buildCountIn, buildScore } from './score';

const metronome: MetronomeSettings = {
  enabled: true,
  sound: 'click',
  subdivision: 'none',
  accents: ['accent'],
  countInBars: 0,
};
const pad: PadSettings = { enabled: false, sound: 'warm', mode: 'chord' };
const timelineOf = (doc: DiagramDocument) => buildTimeline(doc, activePath(doc));

function score(
  doc: DiagramDocument,
  overrides: {
    metronome?: Partial<MetronomeSettings>;
    pad?: Partial<PadSettings>;
    tempoScale?: number;
  } = {},
) {
  return buildScore(timelineOf(doc), {
    metronome: { ...metronome, ...overrides.metronome },
    pad: { ...pad, ...overrides.pad },
    swing: doc.swing,
    key: doc.key,
    tempoScale: overrides.tempoScale ?? 1,
  });
}
const base = (meter: Partial<Meter> = {}, pickupTicks = 0) => {
  const doc = createDiagram('t');
  return addSection(
    { ...doc, tempo: { bpm: 60, unit: 'quarter' }, meter: { ...doc.meter, ...meter } },
    { ...createSection('A', 'verse', 1), pickupTicks },
  );
};
const times = (s: { clicks: { time: number }[] }) => s.clicks.map((c) => Number(c.time.toFixed(3)));

describe('metronome score', () => {
  it('accents the first beat of each bar', () => {
    expect(score(base()).clicks.map((c) => c.level)).toEqual(['accent', 'beat', 'beat', 'beat']);
  });
  it('clicks felt beats in compound and irregular meters', () => {
    expect(times(score(base({ numerator: 6, denominator: 8 })))).toEqual([0, 1.5]);
    expect(times(score(base({ numerator: 7, denominator: 8 })))).toEqual([0, 1, 2]);
  });
  it('plays only the last beats of a pickup, without a false accent', () => {
    const s = score(base({}, 960));
    expect(times(s)).toEqual([0, 1, 2, 3, 4]);
    expect(s.clicks.map((c) => c.level).slice(0, 2)).toEqual(['beat', 'accent']);
  });
  it('subdivides, swings and silences', () => {
    const doc = { ...base(), swing: { unit: 'eighth' as const, percent: 75 } };
    const s = score(doc, { metronome: { subdivision: 'eighth', accents: ['accent', 'silent'] } });
    expect(times(s)).toEqual([0, 0.75, 1.75, 2, 2.75, 3, 3.75]);
    expect(times(score(base(), { metronome: { subdivision: 'triplet' } })).slice(0, 4)).toEqual([
      0, 0.333, 0.667, 1,
    ]);
  });
  it('scales with the practice tempo', () => {
    expect(score(base(), { tempoScale: 0.5 }).duration).toBeCloseTo(8);
  });
  it('counts in full bars at the tempo and meter of the start position', () => {
    const countIn = buildCountIn(
      timelineOf(base({ numerator: 3 }, 960)),
      0,
      { ...metronome, countInBars: 2 },
      1,
    );
    expect(countIn?.duration).toBeCloseTo(6);
    expect(countIn?.clicks).toHaveLength(6);
  });
});

describe('pad score', () => {
  const doc = () => {
    const d = base();
    const id = d.sections[0]!.id;
    const chord = (letter: 'C' | 'G') => makeChord({ letter, accidental: 0 });
    return putEvent(
      putEvent(d, id, createChordEvent(chord('C'), { measure: 0, tick: 0 })),
      id,
      createChordEvent(chord('G'), { measure: 0, tick: 1920 }),
    );
  };
  it('follows chords, sections, or the whole song', () => {
    const on = (mode: PadSettings['mode']) => score(doc(), { pad: { enabled: true, mode } }).pads;
    expect(on('chord').map((p) => [p.time, p.end])).toEqual([
      [0, 2],
      [2, 4],
    ]);
    expect(on('section')).toHaveLength(1);
    expect(on('continuous')[0]).toMatchObject({ time: 0, end: 4 });
    expect(on('manual')).toEqual([]);
  });
});

describe('applying edits during playback', () => {
  it('stays at the same musical place when sections move', () => {
    let doc = addSection(base(), createSection('B', 'chorus', 2));
    const before = timelineOf(doc);
    doc = moveSection(doc, doc.sections[1]!.id, 0);
    // Bar 2, beat 2 of B.
    expect(mapTick(before, timelineOf(doc), 3840 + 3840 + 960)).toBe(3840 + 960);
  });
});
