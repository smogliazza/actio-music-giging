// SPDX-License-Identifier: Apache-2.0
import {
  setGlobalMeter,
  setKey,
  transposeByInterval,
  transposeBySemitones,
} from '@musical-sketch/arrangement-engine';
import {
  NAMED_INTERVALS,
  type IntervalName,
  type SpellingPreference,
} from '@musical-sketch/music-engine';
import { NOTATION_SYSTEMS } from '@musical-sketch/notation-engine';
import { DIFFICULTIES } from '@musical-sketch/shared-types';
import {
  Button,
  Field,
  Input,
  Popover,
  Select,
  Slider,
  Switch,
  TextArea,
} from '@musical-sketch/ui';
import { ChevronDown } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useKeyName } from '../../components/chord';
import { KeyFields, MeterFields, TempoFields } from '../../components/music-fields';
import { formatMeter } from '@musical-sketch/timeline-engine';
import { edit, useEditor } from '../../store/editor';
import { updateSettings, useSettings } from '../../store/settings';
import { PathBar } from './PathBar';

const splitList = (text: string) =>
  [
    ...new Set(
      text
        .split(',')
        .map((s) => s.trim().slice(0, 40))
        .filter(Boolean),
    ),
  ].slice(0, 20);

/** Free text while typing; the parsed list is stored on blur. */
function ListInput({
  id,
  value,
  onCommit,
}: {
  id: string;
  value: string[];
  onCommit: (v: string[]) => void;
}) {
  return (
    <Input
      id={id}
      key={value.join()}
      defaultValue={value.join(', ')}
      onBlur={(e) => onCommit(splitList(e.target.value))}
    />
  );
}

export function NotationSelect() {
  const { t } = useTranslation();
  const notation = useSettings((s) => s.notation);
  return (
    <Select
      aria-label={t('notation.label')}
      className="w-auto"
      value={notation}
      onChange={(e) => {
        const system = NOTATION_SYSTEMS.find((n) => n === e.target.value);
        if (system) updateSettings({ notation: system });
      }}
    >
      {NOTATION_SYSTEMS.map((n) => (
        <option key={n} value={n}>
          {t(`notation.${n}`)}
        </option>
      ))}
    </Select>
  );
}

export function ContextBar() {
  const { t } = useTranslation();
  const doc = useEditor((s) => s.doc);
  const keyName = useKeyName();
  const [keepPitches, setKeepPitches] = useState(false);
  const [spelling, setSpelling] = useState<SpellingPreference>('auto');
  if (!doc) return null;
  const { swing, metadata } = doc;
  const patchMetadata = (patch: Partial<typeof metadata>, key?: string) =>
    edit((d) => ({ ...d, metadata: { ...d.metadata, ...patch } }), key);

  return (
    <div className="flex shrink-0 items-center gap-2 overflow-x-auto border-b border-line bg-panel px-3 py-2 lg:flex-wrap">
      <Popover
        label={t('context.keyAndTranspose')}
        trigger={
          <Button>
            <span className="text-muted">{t('music.key')}</span> {keyName(doc.key)}
            <ChevronDown aria-hidden size={14} />
          </Button>
        }
      >
        <Field
          label={t('music.key')}
          hint={keepPitches ? t('context.keepPitchesOn') : t('context.keepPitchesOff')}
        >
          {() => (
            <KeyFields
              value={doc.key}
              onChange={(key) => edit((d) => setKey(d, key, keepPitches))}
            />
          )}
        </Field>
        <Switch label={t('context.keepPitches')} checked={keepPitches} onChange={setKeepPitches} />
        <hr className="border-line" />
        <h3 className="text-sm font-semibold">{t('context.transpose')}</h3>
        <div className="flex gap-2">
          <Button
            className="flex-1"
            onClick={() => edit((d) => transposeBySemitones(d, -1, spelling))}
          >
            {t('context.down')}
          </Button>
          <Button
            className="flex-1"
            onClick={() => edit((d) => transposeBySemitones(d, 1, spelling))}
          >
            {t('context.up')}
          </Button>
        </div>
        <Select
          aria-label={t('context.byInterval')}
          value=""
          onChange={(e) => {
            const name = Object.keys(NAMED_INTERVALS).find(
              (n): n is IntervalName => n === e.target.value,
            );
            if (name) edit((d) => transposeByInterval(d, NAMED_INTERVALS[name]));
          }}
        >
          <option value="" disabled>
            {t('context.byInterval')}
          </option>
          {Object.keys(NAMED_INTERVALS)
            .slice(1)
            .map((n) => (
              <option key={n} value={n}>
                {t(`interval.${n}`)}
              </option>
            ))}
        </Select>
        <Field label={t('context.spelling')}>
          {(p) => (
            <Select
              {...p}
              value={spelling}
              onChange={(e) =>
                setSpelling(
                  e.target.value === 'sharps'
                    ? 'sharps'
                    : e.target.value === 'flats'
                      ? 'flats'
                      : 'auto',
                )
              }
            >
              <option value="auto">{t('context.spellingAuto')}</option>
              <option value="sharps">{t('context.spellingSharps')}</option>
              <option value="flats">{t('context.spellingFlats')}</option>
            </Select>
          )}
        </Field>
      </Popover>

      <Popover
        label={t('context.time')}
        trigger={
          <Button>
            <span className="tabular-nums">
              {doc.tempo.bpm} BPM · {formatMeter(doc.meter)}
            </span>
            <ChevronDown aria-hidden size={14} />
          </Button>
        }
      >
        <Field label={t('music.tempo')}>
          {() => (
            <TempoFields
              value={doc.tempo}
              onChange={(tempo) => edit((d) => ({ ...d, tempo }), 'tempo')}
            />
          )}
        </Field>
        <Field label={t('music.meter')}>
          {() => (
            <MeterFields
              value={doc.meter}
              onChange={(meter) => edit((d) => setGlobalMeter(d, meter))}
            />
          )}
        </Field>
        <Field label={t('music.swing')}>
          {(p) => (
            <Select
              {...p}
              value={swing?.unit ?? 'none'}
              onChange={(e) => {
                const unit =
                  e.target.value === 'eighth'
                    ? 'eighth'
                    : e.target.value === 'sixteenth'
                      ? 'sixteenth'
                      : null;
                edit((d) => ({ ...d, swing: unit && { unit, percent: d.swing?.percent ?? 67 } }));
              }}
            >
              <option value="none">{t('music.straight')}</option>
              <option value="eighth">{t('music.swingEighth')}</option>
              <option value="sixteenth">{t('music.swingSixteenth')}</option>
            </Select>
          )}
        </Field>
        {swing && (
          <Slider
            label={t('music.swingAmount')}
            min={50}
            max={75}
            step={1}
            value={swing.percent}
            valueText={`${swing.percent}%`}
            onChange={(percent) =>
              edit((d) => ({ ...d, swing: d.swing && { ...d.swing, percent } }), 'swing')
            }
          />
        )}
      </Popover>

      <NotationSelect />
      <PathBar />

      <Popover
        label={t('context.details')}
        trigger={<Button variant="quiet">{t('context.details')}</Button>}
      >
        <Field label={t('details.notes')}>
          {(p) => (
            <TextArea
              {...p}
              maxLength={10000}
              value={doc.notes}
              onChange={(e) => edit((d) => ({ ...d, notes: e.target.value }), 'notes')}
            />
          )}
        </Field>
        <Field label={t('details.genre')}>
          {(p) => (
            <Input
              {...p}
              maxLength={60}
              value={metadata.genre}
              onChange={(e) => patchMetadata({ genre: e.target.value }, 'genre')}
            />
          )}
        </Field>
        <Field label={t('details.style')}>
          {(p) => (
            <Input
              {...p}
              maxLength={60}
              value={metadata.style}
              onChange={(e) => patchMetadata({ style: e.target.value }, 'style')}
            />
          )}
        </Field>
        <Field label={t('details.instruments')} hint={t('details.commas')}>
          {({ id }) => (
            <ListInput
              id={id}
              value={metadata.instruments}
              onCommit={(instruments) =>
                instruments.join() !== metadata.instruments.join() && patchMetadata({ instruments })
              }
            />
          )}
        </Field>
        <Field label={t('details.tags')} hint={t('details.commas')}>
          {({ id }) => (
            <ListInput
              id={id}
              value={metadata.tags}
              onCommit={(tags) => tags.join() !== metadata.tags.join() && patchMetadata({ tags })}
            />
          )}
        </Field>
        <Field label={t('details.difficulty')}>
          {(p) => (
            <Select
              {...p}
              value={metadata.difficulty ?? ''}
              onChange={(e) =>
                patchMetadata({
                  difficulty: DIFFICULTIES.find((d) => d === e.target.value) ?? null,
                })
              }
            >
              <option value="">{t('details.unspecified')}</option>
              {DIFFICULTIES.map((d) => (
                <option key={d} value={d}>
                  {t(`difficulty.${d}`)}
                </option>
              ))}
            </Select>
          )}
        </Field>
        {doc.provenance && (
          <p className="text-xs text-muted">
            {t('details.copiedFrom', {
              title: doc.provenance.sourceTitle,
              creator: doc.provenance.sourceCreator || t('details.unknownCreator'),
            })}
          </p>
        )}
      </Popover>
    </div>
  );
}
