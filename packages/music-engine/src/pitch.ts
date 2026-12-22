// SPDX-License-Identifier: Apache-2.0
import { LETTERS, type Key, type Pitch } from '@musical-sketch/shared-types';

const LETTER_SEMITONES = [0, 2, 4, 5, 7, 9, 11] as const;

export const mod = (value: number, size: number) => ((value % size) + size) % size;
export const letterIndex = (pitch: Pitch) => LETTERS.indexOf(pitch.letter);

const naturalSemitone = (index: number) => LETTER_SEMITONES[mod(index, 7)] ?? 0;
const letterAt = (index: number) => LETTERS[mod(index, 7)] ?? 'C';

export const pitchClass = (pitch: Pitch) =>
  mod(naturalSemitone(letterIndex(pitch)) + pitch.accidental, 12);

export const samePitch = (a: Pitch, b: Pitch) =>
  a.letter === b.letter && a.accidental === b.accidental;

/** Signed distance folded to -6..5. */
const fold = (semitones: number) => mod(semitones + 6, 12) - 6;

/** Interval as letter steps (0-6) plus semitones (0-11): keeps G# and Ab apart. */
export interface Interval {
  steps: number;
  semitones: number;
}

export const intervalBetween = (from: Pitch, to: Pitch): Interval => ({
  steps: mod(letterIndex(to) - letterIndex(from), 7),
  semitones: mod(pitchClass(to) - pitchClass(from), 12),
});

export const invertInterval = ({ steps, semitones }: Interval): Interval => ({
  steps: mod(-steps, 7),
  semitones: mod(-semitones, 12),
});

export type SpellingPreference = 'auto' | 'sharps' | 'flats';

const SHARP_SPELLING = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const FLAT_SPELLING = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];

export function spellPitchClass(pc: number, preference: 'sharps' | 'flats'): Pitch {
  const name = (preference === 'sharps' ? SHARP_SPELLING : FLAT_SPELLING)[mod(pc, 12)] ?? 'C';
  return parsePitch(name) ?? { letter: 'C', accidental: 0 };
}

export function transposePitch(pitch: Pitch, interval: Interval): Pitch {
  const target = mod(pitchClass(pitch) + interval.semitones, 12);
  const index = letterIndex(pitch) + interval.steps;
  const accidental = fold(target - naturalSemitone(index));
  if (Math.abs(accidental) <= 2) return { letter: letterAt(index), accidental };
  // A triple accidental is unreadable: fall back to the plain enharmonic name.
  return spellPitchClass(target, accidental > 0 ? 'sharps' : 'flats');
}

export function parsePitch(text: string): Pitch | null {
  const match = /^([A-Ga-g])(##|#|x|bb|b)?$/.exec(normalizeAccidentals(text.trim()));
  if (!match) return null;
  const letter = LETTERS.find((l) => l === match[1]?.toUpperCase());
  return letter ? { letter, accidental: accidentalValue(match[2] ?? '') } : null;
}

export const normalizeAccidentals = (text: string) =>
  text.replace(/♯/g, '#').replace(/♭/g, 'b').replace(/𝄪/gu, '##').replace(/𝄫/gu, 'bb');

export function accidentalValue(text: string): number {
  if (text === 'x') return 2;
  return text.startsWith('b') ? -text.length : text.length;
}

export const accidentalText = (value: number) =>
  value < 0 ? 'b'.repeat(-value) : '#'.repeat(value);

export const formatPitch = (pitch: Pitch) => pitch.letter + accidentalText(pitch.accidental);

/** Degree of `pitch` against the major scale of `tonic`: F# in C is { 4, +1 }. */
export function degreeOf(pitch: Pitch, tonic: Pitch): { degree: number; accidental: number } {
  const { steps, semitones } = intervalBetween(tonic, pitch);
  return { degree: steps + 1, accidental: fold(semitones - naturalSemitone(steps)) };
}

export function pitchFromDegree(degree: number, accidental: number, tonic: Pitch): Pitch {
  const steps = mod(degree - 1, 7);
  return transposePitch(tonic, { steps, semitones: mod(naturalSemitone(steps) + accidental, 12) });
}

const AUTO_MAJOR = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
const AUTO_MINOR = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'G#', 'A', 'Bb', 'B'];

/** Moves a key by semitones, choosing the tonic with the simpler key signature. */
export function transposeKey(key: Key, semitones: number, preference: SpellingPreference): Key {
  const pc = mod(pitchClass(key.tonic) + semitones, 12);
  if (preference !== 'auto') return { ...key, tonic: spellPitchClass(pc, preference) };
  if (mod(semitones, 12) === 0) return key;
  const majorLike = key.mode === 'major' || key.mode === 'lydian' || key.mode === 'mixolydian';
  const name = (majorLike ? AUTO_MAJOR : AUTO_MINOR)[pc] ?? 'C';
  return { ...key, tonic: parsePitch(name) ?? key.tonic };
}

/** Named intervals offered for transposition. */
export const NAMED_INTERVALS = {
  P1: { steps: 0, semitones: 0 },
  m2: { steps: 1, semitones: 1 },
  M2: { steps: 1, semitones: 2 },
  m3: { steps: 2, semitones: 3 },
  M3: { steps: 2, semitones: 4 },
  P4: { steps: 3, semitones: 5 },
  A4: { steps: 3, semitones: 6 },
  d5: { steps: 4, semitones: 6 },
  P5: { steps: 4, semitones: 7 },
  m6: { steps: 5, semitones: 8 },
  M6: { steps: 5, semitones: 9 },
  m7: { steps: 6, semitones: 10 },
  M7: { steps: 6, semitones: 11 },
} as const satisfies Record<string, Interval>;
export type IntervalName = keyof typeof NAMED_INTERVALS;
