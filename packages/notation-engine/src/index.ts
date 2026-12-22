// SPDX-License-Identifier: Apache-2.0
import {
  accidentalText,
  accidentalValue,
  degreeOf,
  isAltChord,
  makeChord,
  normalizeAccidentals,
  parseChord,
  parseChordBody,
  pitchFromDegree,
  type ChordBody,
  type ParseResult,
} from '@musical-sketch/music-engine';
import { LETTERS, type Chord, type Key, type Pitch } from '@musical-sketch/shared-types';

export const NOTATION_SYSTEMS = ['american', 'nashville', 'roman', 'solfege'] as const;
export type NotationSystem = (typeof NOTATION_SYSTEMS)[number];

export interface NotationOptions {
  system: NotationSystem;
  key: Key;
  /** Name of the seventh solfège syllable: "Si" (Romance countries) or "Ti". */
  seventhSyllable?: 'Si' | 'Ti';
}

/** Kept in parts so that a view can typeset the suffix differently. */
export interface ChordLabel {
  root: string;
  suffix: string;
  bass: string;
}

const SYLLABLES = ['Do', 'Re', 'Mi', 'Fa', 'Sol', 'La', 'Si'] as const;
const NUMERALS = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII'] as const;

const pretty = (text: string) => text.replace(/#/g, '♯').replace(/b/g, '♭');

export function renderPitch(pitch: Pitch, options: NotationOptions): string {
  const accidental = pretty(accidentalText(pitch.accidental));
  switch (options.system) {
    case 'american':
      return pitch.letter + accidental;
    case 'solfege': {
      const syllable = SYLLABLES[LETTERS.indexOf(pitch.letter)] ?? 'Do';
      return (syllable === 'Si' ? (options.seventhSyllable ?? 'Si') : syllable) + accidental;
    }
    case 'nashville':
    case 'roman': {
      const { degree, accidental: shift } = degreeOf(pitch, options.key.tonic);
      return pretty(accidentalText(shift)) + String(degree);
    }
  }
}

/** Everything after the root. `mark` is the quality sign the system uses. */
function renderBody(body: ChordBody, marks: { minor: string }): string {
  if (body.quality === 'power') return '5';
  if (isAltChord(body)) return '7alt' + renderTail({ ...body, alterations: [] });
  const number =
    body.extension !== null ? String(body.extension) : body.seventh !== null ? '7' : '';
  let head = '';
  if (body.quality === 'minor') head = marks.minor;
  if (body.quality === 'augmented') head = '+';
  if (body.quality === 'diminished') {
    if (body.seventh === 'minor') head = `ø${number === '7' ? '' : number}`;
    else head = body.seventh === 'major' ? `°maj${number}` : `°${number}`;
  } else if (body.seventh === 'major') {
    head += `maj${number}`;
  } else head += number;
  // The 6/9 chord is conventionally one figure.
  const sixNine = body.sixth && body.additions.includes(9);
  if (body.sixth) head += sixNine ? '69' : '6';
  if (body.quality === 'sus2' || body.quality === 'sus4') head += body.quality;
  const additions = sixNine ? body.additions.filter((n) => n !== 9) : body.additions;
  const tail = renderTail({ ...body, additions });
  // "C♭5" would read as a C♭ power chord, so a leading alteration is bracketed.
  return head === '' && /^[♭♯]/.test(tail) ? `(${tail})` : head + tail;
}

function renderTail(body: ChordBody): string {
  const parts = [
    ...body.alterations.map(pretty),
    ...body.additions.map((n) => `add${n}`),
    ...body.omissions.map((n) => `no${n}`),
  ];
  const [only] = parts;
  if (parts.length === 1 && only) return only.startsWith('no') ? `(${only})` : only;
  return parts.length > 1 ? `(${parts.join(',')})` : '';
}

export function chordLabel(chord: Chord, options: NotationOptions): ChordLabel {
  const bass = chord.bass ? renderPitch(chord.bass, options) : '';
  if (options.system !== 'roman') {
    const minor = options.system === 'nashville' ? '-' : 'm';
    return { root: renderPitch(chord.root, options), suffix: renderBody(chord, { minor }), bass };
  }
  const { degree, accidental } = degreeOf(chord.root, options.key.tonic);
  const numeral = NUMERALS[degree - 1] ?? 'I';
  const lower = chord.quality === 'minor' || chord.quality === 'diminished';
  return {
    root: pretty(accidentalText(accidental)) + (lower ? numeral.toLowerCase() : numeral),
    suffix: renderBody(chord, { minor: '' }),
    bass,
  };
}

export function renderChord(chord: Chord, options: NotationOptions): string {
  const { root, suffix, bass } = chordLabel(chord, options);
  return root + suffix + (bass && `/${bass}`);
}

/** Splits "root body /bass" where the root pattern belongs to the notation system. */
function parseWith(
  text: string,
  rootPattern: RegExp,
  root: (match: RegExpExecArray) => { pitch: Pitch; quality?: Chord['quality'] } | null,
  bassPitch: (text: string) => Pitch | null,
): ParseResult<Chord> {
  const source = normalizeAccidentals(text.trim());
  if (!source) return { ok: false, error: 'empty' };
  const match = rootPattern.exec(source);
  const parsed = match && root(match);
  if (!match || !parsed) return { ok: false, error: 'root' };
  let rest = source.slice(match[0].length);
  let bass: Pitch | null = null;
  const slash = rest.lastIndexOf('/');
  if (slash >= 0) {
    bass = bassPitch(rest.slice(slash + 1));
    if (!bass) return { ok: false, error: 'bass' };
    rest = rest.slice(0, slash);
  }
  const body = parseChordBody(rest, parsed.quality);
  if (!body) return { ok: false, error: 'suffix' };
  return { ok: true, value: makeChord(parsed.pitch, body, bass) };
}

/** Reads a chord in the given system. Inverse of `renderChord`. */
export function parseNotation(text: string, options: NotationOptions): ParseResult<Chord> {
  const { tonic } = options.key;
  const degreePitch = (value: string) => {
    const m = /^([b#]*)([1-7])$/.exec(value);
    return m ? pitchFromDegree(Number(m[2]), accidentalValue(m[1] ?? ''), tonic) : null;
  };
  switch (options.system) {
    case 'american':
      return parseChord(text);
    case 'nashville':
      return parseWith(text, /^[b#]*[1-7]/, (m) => wrap(degreePitch(m[0])), degreePitch);
    case 'roman':
      return parseWith(
        text,
        /^([b#]*)(VII|VI|IV|V|III|II|I|vii|vi|iv|v|iii|ii|i)/,
        (m) => {
          const numeral = m[2] ?? '';
          const degree = NUMERALS.findIndex((n) => n === numeral.toUpperCase()) + 1;
          const pitch = pitchFromDegree(degree, accidentalValue(m[1] ?? ''), tonic);
          return { pitch, quality: numeral === numeral.toLowerCase() ? 'minor' : 'major' };
        },
        degreePitch,
      );
    case 'solfege':
      return parseWith(text, /^(Do|Re|Mi|Fa|Sol|La|Si|Ti)(##|#|bb|b)?/, solfege, (value) => {
        const m = /^(Do|Re|Mi|Fa|Sol|La|Si|Ti)(##|#|bb|b)?$/.exec(value);
        return m && (solfege(m)?.pitch ?? null);
      });
  }
}

const wrap = (pitch: Pitch | null) => pitch && { pitch };

function solfege(match: RegExpExecArray): { pitch: Pitch } | null {
  const syllable = match[1] === 'Ti' ? 'Si' : match[1];
  const letter = LETTERS[SYLLABLES.findIndex((s) => s === syllable)];
  return letter ? { pitch: { letter, accidental: accidentalValue(match[2] ?? '') } } : null;
}
