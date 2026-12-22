// SPDX-License-Identifier: Apache-2.0
import {
  chordLabel,
  parseNotation,
  renderChord,
  renderPitch,
  type NotationOptions,
} from '@musical-sketch/notation-engine';
import { parseChord } from '@musical-sketch/music-engine';
import type { Chord, Key, Pitch, ScaleRef, DiagramDocument } from '@musical-sketch/shared-types';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useSettings } from '../store/settings';

export function useNotation(key: Key): NotationOptions {
  const system = useSettings((s) => s.notation);
  const seventhSyllable = useSettings((s) => s.seventhSyllable);
  return useMemo(() => ({ system, key, seventhSyllable }), [system, key, seventhSyllable]);
}

/** Root on the baseline, suffix smaller, as on a chord chart. */
export function ChordText({ chord, options }: { chord: Chord; options: NotationOptions }) {
  const { root, suffix, bass } = chordLabel(chord, options);
  return (
    <span className="font-display font-semibold whitespace-nowrap">
      {root}
      <span className="text-[0.72em] font-medium">{suffix}</span>
      {bass && <span className="text-[0.85em] font-medium">/{bass}</span>}
    </span>
  );
}

/**
 * Reads the active notation first, then plain chord symbols, so that "Am7" is
 * understood even while numbers are displayed.
 */
export function readChord(text: string, options: NotationOptions): Chord | null {
  const native = parseNotation(text, options);
  if (native.ok) return native.value;
  const american = parseChord(text);
  return american.ok ? american.value : null;
}

/** Plain text that `readChord` accepts back. */
export const writeChord = (chord: Chord, options: NotationOptions) =>
  renderChord(chord, options).replace(/♯/g, '#').replace(/♭/g, 'b');

/** Note names stay absolute even when chords are shown as numbers. */
export function usePitchName() {
  const system = useSettings((s) => s.notation);
  const seventhSyllable = useSettings((s) => s.seventhSyllable);
  return (pitch: Pitch) =>
    renderPitch(pitch, {
      system: system === 'solfege' ? 'solfege' : 'american',
      key: { tonic: pitch, mode: 'major' },
      seventhSyllable,
    });
}

export function useKeyName() {
  const { t } = useTranslation();
  const pitchName = usePitchName();
  return (key: Key) => `${pitchName(key.tonic)} ${t(`mode.${key.mode}`)}`;
}

export function useScaleName(doc: DiagramDocument) {
  const { t } = useTranslation();
  const pitchName = usePitchName();
  return (ref: ScaleRef) => {
    const name =
      ref.type === 'library'
        ? t(`scale.${ref.scaleId}`)
        : (doc.customScales.find((s) => s.id === ref.customScaleId)?.name ?? '?');
    return `${pitchName(ref.tonic)} ${name}`;
  };
}
