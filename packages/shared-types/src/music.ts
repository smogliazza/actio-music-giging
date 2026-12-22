// SPDX-License-Identifier: Apache-2.0
import { z } from 'zod';
import { CustomScaleId } from './ids';

export const LETTERS = ['C', 'D', 'E', 'F', 'G', 'A', 'B'] as const;

/** A spelled pitch class: C# and Db are different values with the same sound. */
export const Pitch = z.strictObject({
  letter: z.enum(LETTERS),
  accidental: z.int().min(-2).max(2),
});
export type Pitch = z.infer<typeof Pitch>;

export const KEY_MODES = [
  'major',
  'minor',
  'dorian',
  'phrygian',
  'lydian',
  'mixolydian',
  'locrian',
] as const;
export const Key = z.strictObject({ tonic: Pitch, mode: z.enum(KEY_MODES) });
export type Key = z.infer<typeof Key>;

export const CHORD_QUALITIES = [
  'major',
  'minor',
  'diminished',
  'augmented',
  'sus2',
  'sus4',
  'power',
] as const;
export const ALTERATIONS = ['b5', '#5', 'b9', '#9', '#11', 'b13'] as const;

/** Rejects combinations that no notation can express, such as a 9th chord without a 7th. */
function isCoherentChord(chord: {
  quality: string;
  sixth: boolean;
  seventh: string | null;
  extension: number | null;
  alterations: string[];
  additions: number[];
  omissions: number[];
}): boolean {
  const unique = (list: unknown[]) => new Set(list).size === list.length;
  if (![chord.alterations, chord.additions, chord.omissions].every(unique)) return false;
  if (chord.extension !== null && chord.seventh === null) return false;
  if (chord.sixth && chord.seventh !== null) return false;
  if (chord.seventh === 'diminished' && chord.quality !== 'diminished') return false;
  if (chord.quality !== 'power') return true;
  return (
    !chord.sixth &&
    chord.seventh === null &&
    chord.alterations.length + chord.additions.length + chord.omissions.length === 0
  );
}

/** Semantic chord. The interval set is derived from this, never stored twice. */
export const Chord = z
  .strictObject({
    root: Pitch,
    quality: z.enum(CHORD_QUALITIES),
    sixth: z.boolean(),
    seventh: z.enum(['major', 'minor', 'diminished']).nullable(),
    extension: z.union([z.literal(9), z.literal(11), z.literal(13)]).nullable(),
    alterations: z.array(z.enum(ALTERATIONS)).max(6),
    additions: z
      .array(z.union([z.literal(2), z.literal(4), z.literal(9), z.literal(11), z.literal(13)]))
      .max(5),
    omissions: z.array(z.union([z.literal(3), z.literal(5)])).max(2),
    bass: Pitch.nullable(),
    /** Optional harmonic function supplied by the user, such as "V/V". */
    function: z.string().max(40).nullable(),
  })
  .refine(isCoherentChord, { message: 'Contradictory chord structure' });
export type Chord = z.infer<typeof Chord>;

export const SCALE_IDS = [
  'major',
  'minor',
  'harmonic-minor',
  'melodic-minor',
  'major-pentatonic',
  'minor-pentatonic',
  'blues',
  'dorian',
  'phrygian',
  'lydian',
  'mixolydian',
  'locrian',
  'lydian-dominant',
  'phrygian-dominant',
  'altered',
  'whole-tone',
  'diminished-whole-half',
  'diminished-half-whole',
  'augmented',
  'chromatic',
] as const;
export type ScaleId = (typeof SCALE_IDS)[number];

/** A scale degree relative to the major scale, such as "b3" or "#4". */
export const ScaleDegree = z.string().regex(/^(bb|b|#|##)?[1-7]$/);

export const CustomScale = z.strictObject({
  id: CustomScaleId,
  name: z.string().trim().min(1).max(60),
  degrees: z.array(ScaleDegree).min(2).max(12),
});
export type CustomScale = z.infer<typeof CustomScale>;

export const ScaleRef = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('library'), tonic: Pitch, scaleId: z.enum(SCALE_IDS) }),
  z.strictObject({ type: z.literal('custom'), tonic: Pitch, customScaleId: CustomScaleId }),
]);
export type ScaleRef = z.infer<typeof ScaleRef>;

/** PPQ: integer ticks per quarter note. Divisible by 2, 3 and 5 (ADR-0003). */
export const TICKS_PER_QUARTER = 960;

export const Meter = z.strictObject({
  numerator: z.int().min(1).max(32),
  denominator: z.union([
    z.literal(1),
    z.literal(2),
    z.literal(4),
    z.literal(8),
    z.literal(16),
    z.literal(32),
  ]),
  /** Beat grouping in denominator units, e.g. 7/8 as [2,2,3]. null = conventional. */
  grouping: z.array(z.int().min(1).max(32)).min(1).max(32).nullable(),
});
export type Meter = z.infer<typeof Meter>;

export const TEMPO_UNITS = ['half', 'dotted-quarter', 'quarter', 'eighth'] as const;
export const Tempo = z.strictObject({
  bpm: z.number().min(20).max(400),
  unit: z.enum(TEMPO_UNITS),
});
export type Tempo = z.infer<typeof Tempo>;

export const Swing = z.strictObject({
  unit: z.enum(['eighth', 'sixteenth']),
  /** Share of the pair taken by the first note: 50 is straight, 67 is triplet swing. */
  percent: z.int().min(50).max(75),
});
export type Swing = z.infer<typeof Swing>;
