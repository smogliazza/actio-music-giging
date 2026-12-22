// SPDX-License-Identifier: Apache-2.0
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { parseChord } from '@musical-sketch/music-engine';
import {
  ALTERATIONS,
  CHORD_QUALITIES,
  Chord,
  LETTERS,
  type Key,
} from '@musical-sketch/shared-types';
import { NOTATION_SYSTEMS, parseNotation, renderChord } from '../src';

const C: Key = { tonic: { letter: 'C', accidental: 0 }, mode: 'major' };
const A_MINOR: Key = { tonic: { letter: 'A', accidental: 0 }, mode: 'minor' };
const show = (name: string, system: (typeof NOTATION_SYSTEMS)[number], key = C) => {
  const parsed = parseChord(name);
  if (!parsed.ok) throw new Error(name);
  return renderChord(parsed.value, { system, key });
};

describe('rendering', () => {
  it.each([
    ['Dm7', 'Dm7', '2-7', 'ii7', 'Rem7'],
    ['G7', 'G7', '57', 'V7', 'Sol7'],
    ['Fmaj7', 'Fmaj7', '4maj7', 'IVmaj7', 'Famaj7'],
    ['Bø', 'Bø', '7ø', 'viiø', 'Siø'],
    ['Bb7', 'B♭7', '♭77', '♭VII7', 'Si♭7'],
    ['C/E', 'C/E', '1/3', 'I/3', 'Do/Mi'],
    ['F#dim7', 'F♯°7', '♯4°7', '♯iv°7', 'Fa♯°7'],
    ['G7alt', 'G7alt', '57alt', 'V7alt', 'Sol7alt'],
  ])('%s', (name, american, nashville, roman, solfege) => {
    expect(show(name, 'american')).toBe(american);
    expect(show(name, 'nashville')).toBe(nashville);
    expect(show(name, 'roman')).toBe(roman);
    expect(show(name, 'solfege')).toBe(solfege);
  });

  it('counts degrees from the tonic major scale in minor keys', () => {
    expect(show('Am', 'roman', A_MINOR)).toBe('i');
    expect(show('F', 'roman', A_MINOR)).toBe('♭VI');
    expect(show('C', 'nashville', A_MINOR)).toBe('♭3');
  });

  it('offers Ti for the seventh syllable', () => {
    const parsed = parseChord('B');
    if (!parsed.ok) throw new Error();
    const options = { system: 'solfege', key: C, seventhSyllable: 'Ti' } as const;
    expect(renderChord(parsed.value, options)).toBe('Ti');
    expect(parseNotation('Ti', options)).toEqual(parsed);
  });

  it('keeps the spelling the user chose for equivalent chords', () => {
    expect(show('Bm7b5', 'american')).toBe('Bm7♭5');
    expect(show('Bø7', 'american')).toBe('Bø');
  });
});

const pitch = fc.record({
  letter: fc.constantFrom(...LETTERS),
  accidental: fc.integer({ min: -1, max: 1 }),
});
const coherentChord = fc
  .record({
    root: pitch,
    quality: fc.constantFrom(...CHORD_QUALITIES),
    sixth: fc.boolean(),
    seventh: fc.constantFrom(null, 'major', 'minor', 'diminished'),
    extension: fc.constantFrom(null, 9, 11, 13),
    alterations: fc.uniqueArray(fc.constantFrom(...ALTERATIONS), { maxLength: 2 }),
    additions: fc.uniqueArray(fc.constantFrom(2, 4, 9, 11, 13), { maxLength: 2 }),
    omissions: fc.uniqueArray(fc.constantFrom(3, 5), { maxLength: 1 }),
    bass: fc.option(pitch, { nil: null }),
    function: fc.constant(null),
  })
  .filter((c) => Chord.safeParse(c).success)
  .map((c) => Chord.parse(c));

describe('reversibility', () => {
  const canonical = (chord: Chord) => ({
    ...chord,
    alterations: [...chord.alterations].sort(),
    additions: [...chord.additions].sort(),
    omissions: [...chord.omissions].sort(),
  });
  it.each(NOTATION_SYSTEMS)('%s text reads back as the same chord', async (system) => {
    await fc.assert(
      fc.property(coherentChord, pitch, (chord, tonic) => {
        const options = { system, key: { tonic, mode: 'major' as const } };
        const text = renderChord(chord, options);
        const back = parseNotation(text, options);
        if (!back.ok) throw new Error(`${text}: ${back.error}`);
        expect(canonical(back.value), text).toEqual(canonical(chord));
      }),
      { numRuns: 2000 },
    );
  });

  it('reports unreadable input instead of guessing', () => {
    const roman = { system: 'roman', key: C } as const;
    expect(parseNotation('IX', roman).ok).toBe(false);
    expect(parseNotation('8', { system: 'nashville', key: C }).ok).toBe(false);
  });
});
