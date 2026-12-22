// SPDX-License-Identifier: Apache-2.0
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { LETTERS, SCALE_IDS, type Chord, type Key } from '@musical-sketch/shared-types';
import {
  chordPitchClasses,
  chordPitches,
  formatPitch,
  intervalBetween,
  invertInterval,
  mod,
  parseChord,
  parsePitch,
  pitchClass,
  scalePitches,
  suggestScales,
  transposeChord,
  transposeKey,
  transposePitch,
} from '../src';

const p = (name: string) => {
  const pitch = parsePitch(name);
  if (!pitch) throw new Error(name);
  return pitch;
};
const chord = (name: string): Chord => {
  const result = parseChord(name);
  if (!result.ok) throw new Error(`${name}: ${result.error}`);
  return result.value;
};
const names = (pitches: ReturnType<typeof chordPitches>) => pitches.map(formatPitch).join(' ');
const major = (tonic: string): Key => ({ tonic: p(tonic), mode: 'major' });
const anyPitch = fc.record({
  letter: fc.constantFrom(...LETTERS),
  accidental: fc.integer({ min: -1, max: 1 }),
});

describe('pitch', () => {
  it('distinguishes enharmonic spellings that sound the same', () => {
    expect(pitchClass(p('C#'))).toBe(pitchClass(p('Db')));
    expect(p('C#')).not.toEqual(p('Db'));
    expect(pitchClass(p('B#'))).toBe(0);
    expect(pitchClass(p('Cb'))).toBe(11);
  });

  it('transposes by spelled intervals', () => {
    const minorThird = intervalBetween(p('A'), p('C'));
    expect(formatPitch(transposePitch(p('E'), minorThird))).toBe('G');
    expect(formatPitch(transposePitch(p('F#'), minorThird))).toBe('A');
    expect(formatPitch(transposePitch(p('Ab'), minorThird))).toBe('Cb');
  });

  it('always lands on the right pitch class, with a readable spelling', async () => {
    await fc.assert(
      fc.property(anyPitch, anyPitch, anyPitch, (from, to, pitch) => {
        const interval = intervalBetween(from, to);
        const moved = transposePitch(pitch, interval);
        expect(pitchClass(moved)).toBe(mod(pitchClass(pitch) + interval.semitones, 12));
        expect(Math.abs(moved.accidental)).toBeLessThanOrEqual(2);
      }),
    );
  });

  it('picks simple key signatures and honours a spelling preference', () => {
    expect(formatPitch(transposeKey(major('C'), 1, 'auto').tonic)).toBe('Db');
    expect(formatPitch(transposeKey(major('C'), 1, 'sharps').tonic)).toBe('C#');
    expect(formatPitch(transposeKey(major('C'), -2, 'auto').tonic)).toBe('Bb');
    expect(formatPitch(transposeKey({ tonic: p('A'), mode: 'minor' }, 4, 'auto').tonic)).toBe('C#');
  });
});

describe('chords', () => {
  it.each([
    ['C', 'C E G'],
    ['Dm7', 'D F A C'],
    ['G7', 'G B D F'],
    ['Fmaj7', 'F A C E'],
    ['Bø', 'B D F A'],
    ['Bm7b5', 'B D F A'],
    ['Bdim7', 'B D F Ab'],
    ['C#m7', 'C# E G# B'],
    ['Eb6/9', 'Eb G Bb C F'],
    ['CmMaj7', 'C Eb G B'],
    ['Gsus4', 'G C D'],
    ['G7sus4', 'G C D F'],
    ['A5', 'A E'],
    ['Caug', 'C E G#'],
    ['C13', 'C E G Bb D A'],
    ['C7#9', 'C E G Bb D#'],
    ['Cadd9', 'C E G D'],
    ['CΔ', 'C E G B'],
    ['F#7alt', 'F# A# C C## E G G##'],
  ])('derives %s as %s', (name, expected) => {
    expect(names(chordPitches(chord(name)))).toBe(expected);
  });

  it('keeps the bass note of a slash chord apart from 6/9', () => {
    expect(chord('C/E').bass).toEqual(p('E'));
    expect(chord('C6/9').bass).toBeNull();
    expect(chord('C6/9/G').bass).toEqual(p('G'));
  });

  it.each([
    ['', 'empty'],
    ['H7', 'root'],
    ['Cfoo', 'suffix'],
    ['C/X', 'bass'],
    ['C/', 'bass'],
  ])('rejects %j with reason %s', (text, error) => {
    expect(parseChord(text)).toEqual({ ok: false, error });
  });

  it('is unchanged by transposing there and back', async () => {
    await fc.assert(
      fc.property(anyPitch, anyPitch, fc.constantFrom('m7', 'maj7', '7alt', '6/9'), (a, b, s) => {
        const original = chord(`C${s}`);
        const interval = intervalBetween(a, b);
        const there = transposeChord(original, interval);
        const back = transposeChord(there, invertInterval(interval));
        expect(chordPitchClasses(back)).toEqual(chordPitchClasses(original));
      }),
    );
  });
});

describe('scales', () => {
  const scale = (tonic: string, scaleId: (typeof SCALE_IDS)[number]) =>
    names(scalePitches({ type: 'library', tonic: p(tonic), scaleId }));

  it('spells the library correctly', () => {
    expect(scale('Eb', 'major')).toBe('Eb F G Ab Bb C D');
    expect(scale('A', 'harmonic-minor')).toBe('A B C D E F G#');
    expect(scale('A', 'blues')).toBe('A C D Eb E G');
    expect(scale('G', 'altered')).toBe('G Ab Bb Cb Db Eb F');
    expect(scale('C', 'whole-tone')).toBe('C D E F# G# Bb');
  });

  it('has the right size for symmetric scales', () => {
    const size = (id: (typeof SCALE_IDS)[number]) =>
      new Set(scalePitches({ type: 'library', tonic: p('C'), scaleId: id }).map(pitchClass)).size;
    expect(size('chromatic')).toBe(12);
    expect(size('diminished-whole-half')).toBe(8);
    expect(size('diminished-half-whole')).toBe(8);
    expect(size('augmented')).toBe(6);
  });

  it('suggests the diatonic mode first', () => {
    const first = (name: string, key: string) => suggestScales(chord(name), major(key))[0]?.scale;
    expect(first('Dm7', 'C')).toMatchObject({ scaleId: 'dorian', tonic: p('D') });
    expect(first('G7', 'C')).toMatchObject({ scaleId: 'mixolydian' });
    expect(first('Fmaj7', 'C')).toMatchObject({ scaleId: 'lydian' });
    expect(first('Em7', 'C')).toMatchObject({ scaleId: 'phrygian' });
    expect(first('Dm7', 'Bb')).toMatchObject({ scaleId: 'phrygian' });
  });

  it('explains notes to emphasise and avoid', () => {
    const [ionian] = suggestScales(chord('Cmaj7'), major('C'));
    expect(ionian?.reason).toBe('in-key');
    expect(names(ionian?.emphasize ?? [])).toBe('E B');
    expect(names(ionian?.avoid ?? [])).toBe('F');
    const [mixolydian] = suggestScales(chord('G7'), major('C'));
    expect(names(mixolydian?.avoid ?? [])).toBe('C');
  });

  it('only claims a full match when every chord tone is in the scale', () => {
    for (const s of suggestScales(chord('G7alt'), major('C'))) {
      if (s.reason === 'triad-only') continue;
      const classes = scalePitches(s.scale).map(pitchClass);
      for (const pc of chordPitchClasses(chord('G7alt'))) expect(classes).toContain(pc);
    }
  });
});
