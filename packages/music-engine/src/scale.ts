// SPDX-License-Identifier: Apache-2.0
import type {
  Chord,
  CustomScale,
  Key,
  Pitch,
  ScaleId,
  ScaleRef,
} from '@musical-sketch/shared-types';
import { chordPitchClasses, chordTones, isDominant, toneToPitch } from './chord';
import {
  accidentalValue,
  mod,
  pitchClass,
  pitchFromDegree,
  transposePitch,
  type Interval,
} from './pitch';

export const SCALES: Record<ScaleId, readonly string[]> = {
  major: ['1', '2', '3', '4', '5', '6', '7'],
  minor: ['1', '2', 'b3', '4', '5', 'b6', 'b7'],
  'harmonic-minor': ['1', '2', 'b3', '4', '5', 'b6', '7'],
  'melodic-minor': ['1', '2', 'b3', '4', '5', '6', '7'],
  'major-pentatonic': ['1', '2', '3', '5', '6'],
  'minor-pentatonic': ['1', 'b3', '4', '5', 'b7'],
  blues: ['1', 'b3', '4', 'b5', '5', 'b7'],
  dorian: ['1', '2', 'b3', '4', '5', '6', 'b7'],
  phrygian: ['1', 'b2', 'b3', '4', '5', 'b6', 'b7'],
  lydian: ['1', '2', '3', '#4', '5', '6', '7'],
  mixolydian: ['1', '2', '3', '4', '5', '6', 'b7'],
  locrian: ['1', 'b2', 'b3', '4', 'b5', 'b6', 'b7'],
  'lydian-dominant': ['1', '2', '3', '#4', '5', '6', 'b7'],
  'phrygian-dominant': ['1', 'b2', '3', '4', '5', 'b6', 'b7'],
  altered: ['1', 'b2', 'b3', 'b4', 'b5', 'b6', 'b7'],
  'whole-tone': ['1', '2', '3', '#4', '#5', 'b7'],
  'diminished-whole-half': ['1', '2', 'b3', '4', 'b5', 'b6', '6', '7'],
  'diminished-half-whole': ['1', 'b2', 'b3', '3', '#4', '5', '6', 'b7'],
  augmented: ['1', 'b3', '3', '5', '#5', '7'],
  chromatic: ['1', 'b2', '2', 'b3', '3', '4', '#4', '5', 'b6', '6', 'b7', '7'],
};

export function degreePitch(degree: string, tonic: Pitch): Pitch {
  return pitchFromDegree(Number(degree.slice(-1)), accidentalValue(degree.slice(0, -1)), tonic);
}

export const degreeSemitone = (degree: string) =>
  pitchClass(degreePitch(degree, { letter: 'C', accidental: 0 }));

/** null when the reference points at a custom scale the document no longer has. */
export function scaleDegrees(ref: ScaleRef, custom: readonly CustomScale[]) {
  if (ref.type === 'library') return SCALES[ref.scaleId];
  return custom.find((s) => s.id === ref.customScaleId)?.degrees ?? null;
}

export function scalePitches(ref: ScaleRef, custom: readonly CustomScale[] = []): Pitch[] {
  return (scaleDegrees(ref, custom) ?? []).map((d) => degreePitch(d, ref.tonic));
}

export const transposeScaleRef = (ref: ScaleRef, interval: Interval): ScaleRef => ({
  ...ref,
  tonic: transposePitch(ref.tonic, interval),
});

export const keyScale = (key: Key): ScaleRef => ({
  type: 'library',
  tonic: key.tonic,
  scaleId: key.mode,
});

export type SuggestionReason = 'in-key' | 'near-key' | 'outside-key' | 'triad-only';
export interface ScaleSuggestion {
  scale: ScaleRef & { type: 'library' };
  reason: SuggestionReason;
  /** Scale notes that are not in the key. */
  outside: Pitch[];
  /** Third and seventh: the tones that define the chord's colour. */
  emphasize: Pitch[];
  /** Notes a semitone above a chord tone, which obscure it when held. */
  avoid: Pitch[];
}

/** Ordered from most to least common so that ties resolve predictably. */
const CANDIDATES: ScaleId[] = [
  'major',
  'dorian',
  'mixolydian',
  'minor',
  'lydian',
  'phrygian',
  'locrian',
  'major-pentatonic',
  'minor-pentatonic',
  'blues',
  'melodic-minor',
  'harmonic-minor',
  'lydian-dominant',
  'phrygian-dominant',
  'altered',
  'diminished-half-whole',
  'diminished-whole-half',
  'whole-tone',
  'augmented',
];

/**
 * Deterministic chord-scale matching. A scale qualifies only if it contains
 * every chord tone; five/six-note scales qualify on the triad alone and say so.
 */
export function suggestScales(chord: Chord, key: Key): ScaleSuggestion[] {
  const keyClasses = new Set(scalePitches(keyScale(key)).map(pitchClass));
  const chordClasses = chordPitchClasses(chord);
  const tones = chordTones(chord);
  const triadClasses = tones
    .filter((t) => t.degree <= 5)
    .map((t) => pitchClass(toneToPitch(t, chord.root)));
  const emphasize = tones
    .filter((t) => t.degree === 3 || t.degree === 7)
    .map((t) => toneToPitch(t, chord.root));
  const dominant = isDominant(chord);
  const naturalFourth = mod(pitchClass(chord.root) + 5, 12);

  return CANDIDATES.flatMap((scaleId, order) => {
    const scale = { type: 'library' as const, tonic: chord.root, scaleId };
    const pitches = scalePitches(scale);
    const classes = new Set(pitches.map(pitchClass));
    const full = chordClasses.every((pc) => classes.has(pc));
    const compact = pitches.length <= 6 && triadClasses.every((pc) => classes.has(pc));
    if (!full && !compact) return [];
    const outside = pitches.filter((p) => !keyClasses.has(pitchClass(p)));
    const avoid = pitches.filter((p) => {
      const pc = pitchClass(p);
      if (chordClasses.includes(pc) || !chordClasses.includes(mod(pc - 1, 12))) return false;
      // On a dominant chord the altered tensions are wanted; only the plain 4th fights the 3rd.
      return !dominant || pc === naturalFourth;
    });
    const reason: SuggestionReason = !full
      ? 'triad-only'
      : outside.length === 0
        ? 'in-key'
        : outside.length <= 2
          ? 'near-key'
          : 'outside-key';
    const suggestion: ScaleSuggestion = { scale, reason, outside, emphasize, avoid };
    return [{ suggestion, rank: outside.length * 100 + (full ? 0 : 50) + order }];
  })
    .sort((a, b) => a.rank - b.rank)
    .map(({ suggestion }) => suggestion);
}
