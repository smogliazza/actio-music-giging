// SPDX-License-Identifier: Apache-2.0
import { deleteCustomScale } from '@musical-sketch/arrangement-engine';
import {
  degreeSemitone,
  scalePitches,
  suggestScales,
  type ScaleSuggestion,
} from '@musical-sketch/music-engine';
import {
  SCALE_IDS,
  ScaleDegree,
  newId,
  type ChordEvent,
  type DiagramDocument,
  type Key,
  type Pitch,
  type ScaleRef,
} from '@musical-sketch/shared-types';
import { Button, Field, IconButton, Input, Select, cx } from '@musical-sketch/ui';
import { Star, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { PitchSelect } from '../../components/music-fields';
import { usePitchName, useScaleName } from '../../components/chord';
import { edit } from '../../store/editor';

export const sameScale = (a: ScaleRef | null, b: ScaleRef | null) =>
  JSON.stringify(a) === JSON.stringify(b);

export function ScaleNotes({
  pitches,
  emphasize = [],
  avoid = [],
}: {
  pitches: Pitch[];
  emphasize?: Pitch[];
  avoid?: Pitch[];
}) {
  const { t } = useTranslation();
  const name = usePitchName();
  const has = (list: Pitch[], p: Pitch) => list.some((q) => name(q) === name(p));
  return (
    <ul className="flex flex-wrap gap-1">
      {pitches.map((p, i) => {
        const strong = has(emphasize, p);
        const weak = has(avoid, p);
        return (
          <li
            key={i}
            title={strong ? t('scales.emphasize') : weak ? t('scales.avoid') : undefined}
            className={cx(
              'min-w-7 rounded px-1.5 py-0.5 text-center text-sm',
              strong ? 'bg-ink font-bold text-canvas' : 'bg-sunken',
              weak && 'text-muted line-through',
            )}
          >
            {name(p)}
            {(strong || weak) && (
              <span className="sr-only">
                {' '}
                ({strong ? t('scales.emphasize') : t('scales.avoid')})
              </span>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** Scale guidance for one chord. Choosing a scale never changes the chord. */
export function ChordScales({
  doc,
  event,
  chordKey,
  onChange,
}: {
  doc: DiagramDocument;
  event: ChordEvent;
  chordKey: Key;
  onChange: (event: ChordEvent) => void;
}) {
  const { t } = useTranslation();
  const scaleName = useScaleName(doc);
  const pitchName = usePitchName();
  const [all, setAll] = useState(false);
  const { primary, alternatives } = event.scales;
  const suggestions = suggestScales(event.chord, chordKey);
  const setPrimary = (scale: ScaleRef | null) =>
    onChange({
      ...event,
      scales: { primary: scale, alternatives: alternatives.filter((a) => !sameScale(a, scale)) },
    });
  const toggleAlternative = (scale: ScaleRef) => {
    const present = alternatives.some((a) => sameScale(a, scale));
    const next = present
      ? alternatives.filter((a) => !sameScale(a, scale))
      : [...alternatives, scale].slice(0, 12);
    onChange({ ...event, scales: { ...event.scales, alternatives: next } });
  };
  const explain = (s: ScaleSuggestion) =>
    t(`scales.reason.${s.reason}`, { notes: s.outside.map(pitchName).join(', ') });

  return (
    <div className="flex flex-col gap-3">
      <div>
        <h3 className="text-sm font-semibold">{t('scales.title')}</h3>
        <p className="text-xs text-muted">{t('scales.legend')}</p>
      </div>
      {primary && (
        <div className="rounded-md border-2 border-ink p-2.5">
          <div className="flex items-center justify-between">
            <strong>{scaleName(primary)}</strong>
            <Button variant="quiet" onClick={() => setPrimary(null)}>
              {t('scales.clear')}
            </Button>
          </div>
          <ScaleNotes pitches={scalePitches(primary, doc.customScales)} />
        </div>
      )}
      {alternatives.map((scale) => (
        <div
          key={JSON.stringify(scale)}
          className="flex items-center justify-between rounded-md border border-line pl-2.5 text-sm"
        >
          <span>
            {scaleName(scale)} <span className="text-xs text-muted">{t('scales.alternative')}</span>
          </span>
          <Button variant="quiet" onClick={() => toggleAlternative(scale)}>
            {t('scales.remove')}
          </Button>
        </div>
      ))}
      <ul className="flex flex-col gap-3">
        {suggestions.slice(0, all ? undefined : 3).map((s) => (
          <li key={s.scale.scaleId}>
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-semibold">{scaleName(s.scale)}</span>
              <span className="flex">
                <IconButton
                  icon={Star}
                  label={t('scales.usePrimary', { scale: scaleName(s.scale) })}
                  active={sameScale(primary, s.scale)}
                  onClick={() => setPrimary(sameScale(primary, s.scale) ? null : s.scale)}
                />
                <Button
                  variant="quiet"
                  aria-pressed={alternatives.some((a) => sameScale(a, s.scale))}
                  onClick={() => toggleAlternative(s.scale)}
                >
                  {t('scales.alternative')}
                </Button>
              </span>
            </div>
            <ScaleNotes pitches={scalePitches(s.scale)} emphasize={s.emphasize} avoid={s.avoid} />
            <p className="mt-0.5 text-xs text-muted">{explain(s)}</p>
          </li>
        ))}
      </ul>
      {suggestions.length === 0 && <p className="text-sm text-muted">{t('scales.none')}</p>}
      {suggestions.length > 3 && (
        <Button variant="quiet" onClick={() => setAll(!all)}>
          {all ? t('scales.fewer') : t('scales.more', { count: suggestions.length - 3 })}
        </Button>
      )}
      <ScalePicker
        doc={doc}
        tonic={event.chord.root}
        label={t('scales.other')}
        onPick={setPrimary}
      />
    </div>
  );
}

/** Any library or custom scale on any tonic, plus creation of custom scales. */
export function ScalePicker({
  doc,
  tonic,
  label,
  onPick,
}: {
  doc: DiagramDocument;
  tonic: Pitch;
  label: string;
  onPick: (scale: ScaleRef) => void;
}) {
  const { t } = useTranslation();
  const [root, setRoot] = useState(tonic);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const [degrees, setDegrees] = useState('');
  const parsed = degrees.trim().split(/[\s,]+/);
  const distinct = new Set(
    parsed.filter((d) => ScaleDegree.safeParse(d).success).map(degreeSemitone),
  );
  const valid = parsed.length >= 2 && parsed.length <= 12 && distinct.size === parsed.length;

  return (
    <div className="flex flex-col gap-2">
      <Field label={label}>
        {(p) => (
          <div className="flex gap-1.5">
            <PitchSelect label={t('music.tonic')} value={root} onChange={setRoot} />
            <Select
              {...p}
              value=""
              onChange={(e) => {
                const value = e.target.value;
                if (value === 'new') return setCreating(true);
                const scaleId = SCALE_IDS.find((id) => id === value);
                const custom = doc.customScales.find((s) => s.id === value);
                if (scaleId) onPick({ type: 'library', tonic: root, scaleId });
                else if (custom) onPick({ type: 'custom', tonic: root, customScaleId: custom.id });
              }}
            >
              <option value="" disabled>
                {t('scales.choose')}
              </option>
              {SCALE_IDS.map((id) => (
                <option key={id} value={id}>
                  {t(`scale.${id}`)}
                </option>
              ))}
              {doc.customScales.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
              <option value="new">{t('scales.create')}</option>
            </Select>
          </div>
        )}
      </Field>
      {creating && (
        <form
          className="flex flex-col gap-2 rounded-md border border-line p-2.5"
          onSubmit={(e) => {
            e.preventDefault();
            if (!valid || !name.trim()) return;
            const scale = { id: newId.scale(), name: name.trim(), degrees: parsed };
            edit((d) => ({ ...d, customScales: [...d.customScales, scale] }));
            onPick({ type: 'custom', tonic: root, customScaleId: scale.id });
            setCreating(false);
            setName('');
            setDegrees('');
          }}
        >
          <Field label={t('scales.name')}>
            {(p) => (
              <Input
                {...p}
                value={name}
                maxLength={60}
                required
                onChange={(e) => setName(e.target.value)}
              />
            )}
          </Field>
          <Field
            label={t('scales.degrees')}
            hint={t('scales.degreesHint')}
            error={degrees && !valid ? t('scales.degreesError') : undefined}
          >
            {(p) => (
              <Input
                {...p}
                value={degrees}
                placeholder="1 b2 3 4 5 b6 b7"
                onChange={(e) => setDegrees(e.target.value)}
              />
            )}
          </Field>
          <div className="flex gap-2">
            <Button type="submit" variant="primary" disabled={!valid || !name.trim()}>
              {t('scales.save')}
            </Button>
            <Button variant="quiet" onClick={() => setCreating(false)}>
              {t('common.cancel')}
            </Button>
          </div>
        </form>
      )}
      {doc.customScales.map((s) => (
        <div key={s.id} className="flex items-center justify-between text-xs text-muted">
          <span>
            {s.name}: {s.degrees.join(' ')}
          </span>
          <IconButton
            icon={Trash2}
            label={t('scales.delete', { name: s.name })}
            onClick={() => edit((d) => deleteCustomScale(d, s.id))}
          />
        </div>
      ))}
    </div>
  );
}
