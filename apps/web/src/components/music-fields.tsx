// SPDX-License-Identifier: Apache-2.0
import { formatPitch, parsePitch } from '@musical-sketch/music-engine';
import {
  KEY_MODES,
  TEMPO_UNITS,
  type Key,
  type Meter,
  type Pitch,
  type Tempo,
} from '@musical-sketch/shared-types';
import { formatMeter } from '@musical-sketch/timeline-engine';
import { Input, Select } from '@musical-sketch/ui';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { usePitchName } from './chord';

const TONICS = [
  'C',
  'C#',
  'Db',
  'D',
  'D#',
  'Eb',
  'E',
  'F',
  'F#',
  'Gb',
  'G',
  'G#',
  'Ab',
  'A',
  'A#',
  'Bb',
  'B',
  'Cb',
];

export function PitchSelect({
  value,
  onChange,
  label,
  id,
}: {
  value: Pitch;
  onChange: (pitch: Pitch) => void;
  label?: string;
  id?: string;
}) {
  const name = usePitchName();
  const current = formatPitch(value);
  const options = TONICS.includes(current) ? TONICS : [current, ...TONICS];
  return (
    <Select
      id={id}
      aria-label={label}
      value={current}
      onChange={(e) => {
        const pitch = parsePitch(e.target.value);
        if (pitch) onChange(pitch);
      }}
      className="w-20"
    >
      {options.map((text) => {
        const pitch = parsePitch(text);
        return (
          <option key={text} value={text}>
            {pitch ? name(pitch) : text}
          </option>
        );
      })}
    </Select>
  );
}

export function KeyFields({ value, onChange }: { value: Key; onChange: (key: Key) => void }) {
  const { t } = useTranslation();
  return (
    <div className="flex gap-1.5">
      <PitchSelect
        label={t('music.tonic')}
        value={value.tonic}
        onChange={(tonic) => onChange({ ...value, tonic })}
      />
      <Select
        aria-label={t('music.mode')}
        value={value.mode}
        onChange={(e) => {
          const mode = KEY_MODES.find((m) => m === e.target.value);
          if (mode) onChange({ ...value, mode });
        }}
      >
        {KEY_MODES.map((mode) => (
          <option key={mode} value={mode}>
            {t(`mode.${mode}`)}
          </option>
        ))}
      </Select>
    </div>
  );
}

/** Commits on blur or Enter, so half-typed numbers never reach the document. */
export function NumberInput({
  value,
  onCommit,
  min,
  max,
  integer = true,
  ...props
}: {
  value: number;
  onCommit: (value: number) => void;
  min: number;
  max: number;
  integer?: boolean;
  id?: string;
  'aria-label'?: string;
  className?: string;
}) {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  const commit = () => {
    const parsed = Number(text.replace(',', '.'));
    if (text.trim() === '' || !Number.isFinite(parsed)) return setText(String(value));
    const rounded = integer ? Math.round(parsed) : Math.round(parsed * 100) / 100;
    const next = Math.max(min, Math.min(max, rounded));
    setText(String(next));
    if (next !== value) onCommit(next);
  };
  return (
    <Input
      {...props}
      inputMode={integer ? 'numeric' : 'decimal'}
      value={text}
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') commit();
        if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
          e.preventDefault();
          onCommit(Math.max(min, Math.min(max, value + (e.key === 'ArrowUp' ? 1 : -1))));
        }
      }}
    />
  );
}

export function TempoFields({ value, onChange }: { value: Tempo; onChange: (t: Tempo) => void }) {
  const { t } = useTranslation();
  return (
    <div className="flex gap-1.5">
      <Select
        aria-label={t('music.beatUnit')}
        value={value.unit}
        onChange={(e) => {
          const unit = TEMPO_UNITS.find((u) => u === e.target.value);
          if (unit) onChange({ ...value, unit });
        }}
      >
        {TEMPO_UNITS.map((unit) => (
          <option key={unit} value={unit}>
            {t(`tempoUnit.${unit}`)}
          </option>
        ))}
      </Select>
      <NumberInput
        aria-label={t('music.bpm')}
        className="w-20"
        value={value.bpm}
        min={20}
        max={400}
        integer={false}
        onCommit={(bpm) => onChange({ ...value, bpm })}
      />
    </div>
  );
}

const COMMON = ['4/4', '3/4', '2/4', '2/2', '5/4', '6/8', '9/8', '12/8', '7/8', '5/8'];
const GROUPINGS: Record<string, number[][]> = {
  '5/8': [
    [2, 3],
    [3, 2],
  ],
  '7/8': [
    [2, 2, 3],
    [3, 2, 2],
    [2, 3, 2],
  ],
  '8/8': [
    [3, 3, 2],
    [2, 3, 3],
    [3, 2, 3],
  ],
  '9/8': [
    [3, 3, 3],
    [2, 2, 2, 3],
  ],
};
const DENOMINATORS = [1, 2, 4, 8, 16, 32] as const;

export function parseMeter(text: string): Meter | null {
  const match = /^(\d{1,2})\s*\/\s*(\d{1,2})$/.exec(text.trim());
  const numerator = Number(match?.[1]);
  const denominator = DENOMINATORS.find((d) => d === Number(match?.[2]));
  if (!match || !denominator || numerator < 1 || numerator > 32) return null;
  return { numerator, denominator, grouping: null };
}

export function MeterFields({ value, onChange }: { value: Meter; onChange: (m: Meter) => void }) {
  const { t } = useTranslation();
  const [text, setText] = useState(formatMeter(value));
  useEffect(() => setText(formatMeter(value)), [value]);
  const groupings = GROUPINGS[formatMeter(value)];
  const commit = (next: string) => {
    const meter = parseMeter(next);
    if (!meter) setText(formatMeter(value));
    else if (formatMeter(meter) !== formatMeter(value)) onChange(meter);
  };
  return (
    <div className="flex gap-1.5">
      <Input
        aria-label={t('music.meter')}
        className="w-20"
        list="meters"
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          if (COMMON.includes(e.target.value)) commit(e.target.value);
        }}
        onBlur={() => commit(text)}
        onKeyDown={(e) => e.key === 'Enter' && commit(text)}
      />
      <datalist id="meters">
        {COMMON.map((m) => (
          <option key={m} value={m} />
        ))}
      </datalist>
      {groupings && (
        <Select
          aria-label={t('music.grouping')}
          value={value.grouping?.join('+') ?? ''}
          onChange={(e) =>
            onChange({
              ...value,
              grouping: groupings.find((g) => g.join('+') === e.target.value) ?? null,
            })
          }
        >
          <option value="">{t('music.groupingDefault')}</option>
          {groupings.map((g) => (
            <option key={g.join('+')} value={g.join('+')}>
              {g.join('+')}
            </option>
          ))}
        </Select>
      )}
    </div>
  );
}
