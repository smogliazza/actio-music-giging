// SPDX-License-Identifier: Apache-2.0
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  addSection,
  activePath,
  connect,
  createChordEvent,
  createDiagram,
  createSection,
  extendPath,
  putEvent,
} from '../../arrangement-engine/src';
import { makeChord } from '../../music-engine/src';
import { newId, type DiagramDocument, type Meter } from '@musical-sketch/shared-types';
import {
  barTicks,
  beatLengths,
  buildTimeline,
  glance,
  locate,
  positionToTick,
  secondsToTick,
  swingOffset,
  sectionBars,
  tickToSeconds,
} from '../src';

const meter = (numerator: number, denominator: Meter['denominator'], grouping?: number[]) => ({
  numerator,
  denominator,
  grouping: grouping ?? null,
});
const build = (doc: DiagramDocument) => buildTimeline(doc, activePath(doc));
const chord = (letter: 'C' | 'D' | 'F' | 'G') => makeChord({ letter, accidental: 0 });

describe('meters', () => {
  it.each([
    [meter(4, 4), [960, 960, 960, 960]],
    [meter(3, 4), [960, 960, 960]],
    [meter(6, 8), [1440, 1440]],
    [meter(7, 8), [960, 960, 1440]],
    [meter(7, 8, [3, 2, 2]), [1440, 960, 960]],
    [meter(5, 4), [960, 960, 960, 960, 960]],
    [meter(3, 8), [480, 480, 480]],
  ])('%o', (m, beats) => {
    expect(beatLengths(m)).toEqual(beats);
  });

  it('beats always fill the bar exactly, in whole ticks', async () => {
    const denominators = [1, 2, 4, 8, 16, 32] as const;
    await fc.assert(
      fc.property(fc.integer({ min: 1, max: 32 }), fc.constantFrom(...denominators), (n, d) => {
        const beats = beatLengths(meter(n, d));
        expect(beats.every(Number.isInteger)).toBe(true);
        expect(beats.reduce((a, b) => a + b, 0)).toBe(barTicks(meter(n, d)));
      }),
    );
  });
});

describe('timeline', () => {
  const verse = createSection('Verse', 'verse', 2);
  const chorus = createSection('Chorus', 'chorus', 2);

  it('applies event over section over global, and ends overrides with the section', () => {
    let doc = createDiagram('t');
    doc = addSection(doc, { ...verse, tempo: { bpm: 60, unit: 'quarter' }, meter: meter(3, 4) });
    doc = addSection(doc, chorus);
    doc = putEvent(doc, verse.id, {
      id: newId.event(),
      kind: 'meter',
      at: { measure: 1, tick: 0 },
      meter: meter(7, 8),
    });
    doc = putEvent(doc, verse.id, {
      id: newId.event(),
      kind: 'tempo',
      at: { measure: 1, tick: 0 },
      tempo: { bpm: 120, unit: 'quarter' },
    });
    const timeline = build(doc);
    expect(timeline.items[0]?.bars.map((b) => b.length)).toEqual([2880, 3360]);
    expect(timeline.items[1]?.start).toBe(6240);
    expect(timeline.tempoMap.map((s) => [s.start, s.tempo.bpm])).toEqual([
      [0, 60],
      [2880, 120],
      [6240, 100],
    ]);
    // 3 beats at 60, 3.5 at 120, 8 at 100.
    expect(timeline.totalSeconds).toBeCloseTo(3 + 1.75 + 4.8, 9);
  });

  it('counts a pickup against the end of a bar', () => {
    const section = { ...createSection('A', 'verse', 1), pickupTicks: 960 };
    const timeline = build(addSection(createDiagram('t'), section));
    expect(timeline.totalTicks).toBe(960 + 3840);
    expect(locate(timeline, 0)).toMatchObject({ beat: 3, bar: { measure: -1 } });
    expect(locate(timeline, 960)).toMatchObject({ beat: 0, bar: { measure: 0 } });
  });

  it('repeats a section as a separate pass', () => {
    let doc = addSection(createDiagram('t'), verse);
    const link = connect(doc, verse.id, verse.id, 'repeat', 1);
    if (!link.ok) throw new Error(link.error);
    doc = extendPath(link.doc, link.doc.activePathId, link.connection.id);
    const timeline = build(doc);
    expect(timeline.items.map((i) => [i.pass, i.start])).toEqual([
      [1, 0],
      [2, 7680],
    ]);
    expect(positionToTick(timeline, 1, { measure: 1, tick: 480 })).toBe(7680 + 3840 + 480);
    expect(positionToTick(timeline, 1, { measure: 9, tick: 0 })).toBeNull();
  });

  it('sustains chords to the next one, and looks ahead across sections', () => {
    let doc = addSection(addSection(createDiagram('t'), verse), chorus);
    doc = putEvent(doc, verse.id, createChordEvent(chord('C'), { measure: 0, tick: 0 }));
    doc = putEvent(doc, verse.id, createChordEvent(chord('G'), { measure: 1, tick: 960 }));
    doc = putEvent(doc, chorus.id, createChordEvent(chord('F'), { measure: 0, tick: 0 }));
    const timeline = build(doc);
    expect(timeline.items[0]?.events.map((e) => e.length)).toEqual([4800, 2880]);
    const now = glance(timeline, 5000);
    expect(now?.chord?.event.chord.root.letter).toBe('G');
    expect(now?.nextChord?.event.chord.root.letter).toBe('F');
    expect(now?.nextItem?.section.name).toBe('Chorus');
    expect(glance(timeline, 4799)?.chord?.event.chord.root.letter).toBe('C');
  });

  it('handles an empty path', () => {
    const timeline = build(createDiagram('t'));
    expect(timeline.totalSeconds).toBe(0);
    expect(locate(timeline, 0)).toBeNull();
    expect(glance(timeline, 10)).toBeNull();
  });

  it('converts between ticks and seconds without drift, whatever the tempi', async () => {
    await fc.assert(
      fc.property(
        fc.array(fc.integer({ min: 20, max: 400 }), { minLength: 1, maxLength: 8 }),
        fc.double({ min: 0, max: 1, noNaN: true }),
        (tempi, where) => {
          let doc = createDiagram('t');
          for (const bpm of tempi) {
            const tempo = { bpm, unit: 'quarter' as const };
            doc = addSection(doc, { ...createSection('S', 'custom', 3), tempo });
          }
          const timeline = build(doc);
          const tick = Math.floor(where * timeline.totalTicks);
          expect(secondsToTick(timeline, tickToSeconds(timeline, tick))).toBeCloseTo(tick, 4);
          const place = locate(timeline, tick);
          if (place && tick < timeline.totalTicks) {
            expect(place.bar.start + place.tickInBar).toBe(tick);
          }
        },
      ),
    );
  });

  it('bars are contiguous', () => {
    const bars = sectionBars({ ...verse, measures: 5, pickupTicks: 480 }, meter(5, 8));
    for (const [i, bar] of bars.entries()) {
      const next = bars[i + 1];
      if (next) expect(next.start).toBe(bar.start + bar.length);
    }
  });
});

describe('swing', () => {
  const triplet = { unit: 'eighth', percent: 67 } as const;
  it('delays only the off-beat', () => {
    expect(swingOffset(0, 960, triplet)).toBe(0);
    expect(swingOffset(480, 960, triplet)).toBeCloseTo(643.2);
    expect(swingOffset(480, 960, { unit: 'sixteenth', percent: 67 })).toBe(480);
    expect(swingOffset(480, 960, null)).toBe(480);
  });
  it('leaves compound beats straight', () => {
    expect(swingOffset(480, 1440, triplet)).toBe(480);
  });
});
