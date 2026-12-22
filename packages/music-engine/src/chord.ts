// SPDX-License-Identifier: Apache-2.0
import type { Chord, Pitch } from '@musical-sketch/shared-types';
import {
  normalizeAccidentals,
  parsePitch,
  pitchClass,
  pitchFromDegree,
  transposePitch,
  type Interval,
} from './pitch';

export type ChordBody = Omit<Chord, 'root' | 'bass' | 'function'>;

export const plainBody = (quality: Chord['quality'] = 'major'): ChordBody => ({
  quality,
  sixth: false,
  seventh: null,
  extension: null,
  alterations: [],
  additions: [],
  omissions: [],
});

export const makeChord = (root: Pitch, body: Partial<ChordBody> = {}, bass: Pitch | null = null) =>
  ({ ...plainBody(), ...body, root, bass, function: null }) satisfies Chord;

/** A chord tone relative to the root's major scale; degrees run past 7 for extensions. */
export interface ChordTone {
  degree: number;
  accidental: number;
}

const TRIADS: Record<Chord['quality'], ChordTone[]> = {
  major: [tone(1), tone(3), tone(5)],
  minor: [tone(1), tone(3, -1), tone(5)],
  diminished: [tone(1), tone(3, -1), tone(5, -1)],
  augmented: [tone(1), tone(3), tone(5, 1)],
  sus2: [tone(1), tone(2), tone(5)],
  sus4: [tone(1), tone(4), tone(5)],
  power: [tone(1), tone(5)],
};

function tone(degree: number, accidental = 0): ChordTone {
  return { degree, accidental };
}

/** Derives the interval set from the semantic chord. */
export function chordTones(chord: ChordBody): ChordTone[] {
  let tones = TRIADS[chord.quality].filter(
    (t) => !chord.omissions.some((omitted) => omitted === t.degree),
  );
  const altered = (degree: number) =>
    chord.alterations
      .map((a) => ({ degree: Number(a.slice(1)), accidental: a.startsWith('b') ? -1 : 1 }))
      .filter((a) => a.degree === degree);

  const fifths = altered(5);
  if (fifths.length > 0) tones = [...tones.filter((t) => t.degree !== 5), ...fifths];
  if (chord.sixth) tones.push(tone(6));
  if (chord.seventh) tones.push(tone(7, { major: 0, minor: -1, diminished: -2 }[chord.seventh]));

  const natural = new Set<number>(chord.additions);
  if (chord.extension !== null) {
    natural.add(9);
    // The 11th clashes with a major third, so a 13th chord omits it by convention.
    if (chord.extension === 11 || (chord.extension === 13 && chord.quality === 'minor')) {
      natural.add(11);
    }
    if (chord.extension === 13) natural.add(13);
  }
  for (const degree of [9, 11, 13]) {
    const alterations = altered(degree);
    if (alterations.length > 0) tones.push(...alterations);
    else if (natural.has(degree)) tones.push(tone(degree));
  }
  for (const degree of [2, 4]) if (natural.has(degree)) tones.push(tone(degree));
  return tones.sort((a, b) => a.degree - b.degree || a.accidental - b.accidental);
}

export const toneToPitch = (t: ChordTone, root: Pitch) =>
  pitchFromDegree(((t.degree - 1) % 7) + 1, t.accidental, root);

export const chordPitches = (chord: Chord) =>
  chordTones(chord).map((t) => toneToPitch(t, chord.root));
export const chordPitchClasses = (chord: Chord) => [
  ...new Set(chordPitches(chord).map(pitchClass)),
];

export const isDominant = (chord: ChordBody) =>
  chord.seventh === 'minor' && (chord.quality === 'major' || chord.quality === 'augmented');

export const transposeChord = (chord: Chord, interval: Interval): Chord => ({
  ...chord,
  root: transposePitch(chord.root, interval),
  bass: chord.bass && transposePitch(chord.bass, interval),
});

export type ParseResult<T> = { ok: true; value: T } | { ok: false; error: ChordParseError };
export type ChordParseError = 'empty' | 'root' | 'suffix' | 'bass';

const ALT = ['b5', '#5', 'b9', '#9'] as const;
export const isAltChord = (body: ChordBody) =>
  body.seventh === 'minor' &&
  body.quality === 'major' &&
  body.alterations.length === 4 &&
  ALT.every((a) => body.alterations.includes(a));

/**
 * Parses everything after the root. `initial` lets number systems supply the
 * quality from the numeral itself (a lowercase Roman numeral is minor).
 */
export function parseChordBody(
  text: string,
  initial: Chord['quality'] = 'major',
): ChordBody | null {
  let rest = normalizeAccidentals(text).replace(/[\s(),]/g, '');
  const body = plainBody(initial);
  const take = (pattern: RegExp) => {
    const match = pattern.exec(rest);
    if (!match) return null;
    rest = rest.slice(match[0].length);
    return match;
  };

  if (rest === '5') return { ...body, quality: 'power' };

  let majorSeventh = false;
  const setExtension = (number: string) => {
    body.extension = ([9, 11, 13] as const).find((n) => String(n) === number) ?? null;
  };
  if (take(/^(ø|Ø)/)) {
    body.quality = 'diminished';
    body.seventh = 'minor';
    setExtension(take(/^(7|9|11|13)/)?.[0] ?? '');
  } else if (take(/^(dim|°|º|o(?!m))/)) {
    body.quality = 'diminished';
    const major = take(/^(maj|M)(?=\d)/);
    const number = take(/^(7|9|11|13)/)?.[0];
    if (number) {
      body.seventh = major ? 'major' : 'diminished';
      setExtension(number);
    } else if (take(/^(6\/9|69)/)) {
      body.sixth = true;
      body.additions.push(9);
    } else if (take(/^6/)) body.sixth = true;
  } else {
    if (take(/^(min|mi|m(?!aj|a(?!dd|ug)))/) || take(/^-/)) body.quality = 'minor';
    else if (take(/^(aug|\+(?!5))/)) body.quality = 'augmented';
    const triangle = take(/^(Δ|△)/);
    if (triangle || take(/^(maj|Maj|MAJ|major|ma(?=\d)|M)/)) {
      majorSeventh = true;
      // A bare triangle conventionally means a major seventh; a bare "maj" is a triad.
      if (triangle && !/^(7|9|11|13)/.test(rest)) body.seventh = 'major';
    }
    const number = take(/^(6\/9|69|6|7|9|11|13)/)?.[0];
    if (number === '6') body.sixth = true;
    else if (number === '69' || number === '6/9') {
      body.sixth = true;
      body.additions.push(9);
    } else if (number) {
      body.seventh = majorSeventh ? 'major' : 'minor';
      setExtension(number);
    }
  }

  while (rest) {
    let match: RegExpExecArray | null;
    if ((match = take(/^sus(2|4)?/))) {
      body.quality = match[1] === '2' ? 'sus2' : 'sus4';
    } else if ((match = take(/^add(2|4|9|11|13)/))) {
      const added = ([2, 4, 9, 11, 13] as const).find((n) => String(n) === match?.[1]);
      if (added && !body.additions.includes(added)) body.additions.push(added);
    } else if ((match = take(/^(?:no|omit)(3|5)/))) {
      const omitted = match[1] === '3' ? 3 : 5;
      if (!body.omissions.includes(omitted)) body.omissions.push(omitted);
    } else if (take(/^alt/)) {
      body.seventh = 'minor';
      body.alterations = [...ALT];
    } else if ((match = take(/^(b5|#5|b9|#9|#11|b13|\+5|-5|\+9|-9|\+11|-13)/))) {
      const name = match[0].replace('+', '#').replace('-', 'b');
      const alteration = (['b5', '#5', 'b9', '#9', '#11', 'b13'] as const).find((a) => a === name);
      if (alteration && !body.alterations.includes(alteration)) body.alterations.push(alteration);
    } else return null;
  }
  return body;
}

export function parseChord(text: string): ParseResult<Chord> {
  const source = normalizeAccidentals(text.trim());
  if (!source) return { ok: false, error: 'empty' };
  const match = /^([A-G](?:##|#|x|bb|b)?)(.*)$/.exec(source);
  const root = match?.[1] ? parsePitch(match[1]) : null;
  if (!match || !root) return { ok: false, error: 'root' };
  let suffix = match[2] ?? '';
  let bass: Pitch | null = null;
  const slash = /\/([^/\d].*|)$/.exec(suffix);
  if (slash) {
    bass = parsePitch(slash[1] ?? '');
    if (!bass) return { ok: false, error: 'bass' };
    suffix = suffix.slice(0, slash.index);
  }
  const body = parseChordBody(suffix);
  return body ? { ok: true, value: makeChord(root, body, bass) } : { ok: false, error: 'suffix' };
}

/** Close voicing around middle C with the bass an octave below, as MIDI notes. */
export function voiceChord(chord: Chord): number[] {
  const bass = 36 + pitchClass(chord.bass ?? chord.root);
  const notes = [bass];
  let previous = 47;
  for (const pc of chordPitchClasses(chord)) {
    let note = 48 + pc;
    while (note <= previous) note += 12;
    // Fold extensions back so that a 13th chord does not climb out of pad range.
    while (note > 76) note -= 12;
    if (!notes.includes(note)) notes.push(note);
    previous = note;
  }
  return notes.sort((a, b) => a - b);
}
