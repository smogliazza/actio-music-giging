// SPDX-License-Identifier: Apache-2.0
import {
  connect,
  deleteConnection,
  deleteEvent,
  eventsBeyond,
  groupSections,
  putEvent,
  setGroup,
  setMeasures,
  setPickup,
  setSectionMeter,
  suggestKind,
  updateConnection,
  updateSection,
} from '@musical-sketch/arrangement-engine';
import { chordPitches, scalePitches, voiceChord } from '@musical-sketch/music-engine';
import {
  CONNECTION_KINDS,
  LIMITS,
  MARKER_TYPES,
  SECTION_KINDS,
  newId,
  type ChordEvent,
  type Connection,
  type DiagramDocument,
  type MusicalEvent,
  type Section,
  type SectionId,
} from '@musical-sketch/shared-types';
import { barTicks, beatLengths, sectionBars, unitTicks } from '@musical-sketch/timeline-engine';
import { Button, Field, IconButton, Input, Select, Switch, TextArea } from '@musical-sketch/ui';
import { Trash2, Volume2 } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import {
  ChordText,
  useKeyName,
  useNotation,
  usePitchName,
  useScaleName,
} from '../../components/chord';
import { KeyFields, MeterFields, NumberInput, TempoFields } from '../../components/music-fields';
import { engine } from '../../playback/player';
import { edit, select, useEditor } from '../../store/editor';
import { ProgressionGrid } from './ProgressionGrid';
import { ChordScales, ScaleNotes, ScalePicker } from './ScalePanel';

export function Inspector({ onError }: { onError: (message: string) => void }) {
  const { t } = useTranslation();
  const doc = useEditor((s) => s.doc);
  const selection = useEditor((s) => s.selection);
  if (!doc) return null;
  let body: ReactNode = <p className="text-sm text-muted">{t('inspector.empty')}</p>;
  if (selection?.type === 'connection') {
    const connection = doc.connections.find((c) => c.id === selection.id);
    if (connection)
      body = <ConnectionPanel key={connection.id} doc={doc} connection={connection} />;
  } else if (selection) {
    const sectionId = selection.type === 'event' ? selection.sectionId : selection.id;
    const section = doc.sections.find((s) => s.id === sectionId);
    const event =
      selection.type === 'event' ? section?.events.find((e) => e.id === selection.id) : null;
    if (section) {
      body = (
        <>
          <SectionPanel key={section.id} doc={doc} section={section} />
          {event?.kind === 'chord' && (
            <ChordPanel key={event.id} doc={doc} section={section} event={event} />
          )}
          <CuePanel
            doc={doc}
            section={section}
            selected={event && event.kind !== 'chord' ? event : null}
          />
          <LinksPanel doc={doc} section={section} onError={onError} />
          <SectionDetails doc={doc} section={section} />
        </>
      );
    }
  }
  return (
    <section aria-label={t('inspector.title')} className="flex flex-col gap-4 p-3">
      {body}
    </section>
  );
}

function SectionPanel({ doc, section }: { doc: DiagramDocument; section: Section }) {
  const { t } = useTranslation();
  const [confirm, setConfirm] = useState<number | null>(null);
  const lost = confirm === null ? 0 : eventsBeyond(section, confirm).length;
  const apply = (measures: number) => {
    edit((d) => setMeasures(d, section.id, measures));
    setConfirm(null);
  };
  return (
    <>
      <div className="flex gap-2">
        <div className="flex-1">
          <Field label={t('section.name')}>
            {(p) => (
              <Input
                {...p}
                className="font-display text-base font-semibold"
                maxLength={80}
                value={section.name}
                onChange={(e) =>
                  e.target.value.trim() !== '' &&
                  edit(
                    (d) => updateSection(d, section.id, { name: e.target.value }),
                    `name-${section.id}`,
                  )
                }
              />
            )}
          </Field>
        </div>
        <div className="w-20">
          <Field label={t('section.length')}>
            {({ id }) => (
              <NumberInput
                id={id}
                value={section.measures}
                min={1}
                max={LIMITS.measuresPerSection}
                onCommit={(n) => (eventsBeyond(section, n).length > 0 ? setConfirm(n) : apply(n))}
              />
            )}
          </Field>
        </div>
      </div>
      {confirm !== null && lost > 0 && (
        <div role="alert" className="rounded-md border border-danger p-2.5 text-sm">
          <p>{t('section.shortenWarning', { count: lost })}</p>
          <div className="mt-2 flex gap-2">
            <Button variant="danger" onClick={() => apply(confirm)}>
              {t('section.shorten', { count: confirm })}
            </Button>
            <Button onClick={() => setConfirm(null)}>{t('common.cancel')}</Button>
          </div>
        </div>
      )}
      <ProgressionGrid key={`${section.id}-${doc.id}`} section={section} />
    </>
  );
}

function ChordPanel({
  doc,
  section,
  event,
}: {
  doc: DiagramDocument;
  section: Section;
  event: ChordEvent;
}) {
  const { t } = useTranslation();
  const chordKey = section.key ?? doc.key;
  const options = useNotation(chordKey);
  const pitchName = usePitchName();
  const save = (next: ChordEvent, key?: string) => edit((d) => putEvent(d, section.id, next), key);
  const beat = beatLengths(section.meter ?? doc.meter)[0] ?? 960;
  useEffect(() => () => engine.releasePad(), []);
  return (
    <div className="flex flex-col gap-3 border-t border-line pt-4">
      <div className="flex items-center justify-between">
        <div>
          <div className="text-4xl">
            <ChordText chord={event.chord} options={options} />
          </div>
          <p className="mt-1 text-sm text-muted">
            {chordPitches(event.chord).map(pitchName).join(' – ')}
          </p>
        </div>
        <div className="flex">
          <IconButton
            icon={Volume2}
            label={t('chord.hold')}
            onPointerDown={() => void engine.holdPad(voiceChord(event.chord))}
            onPointerUp={() => engine.releasePad()}
            onPointerLeave={() => engine.releasePad()}
            onKeyDown={(e) => {
              if ((e.key === ' ' || e.key === 'Enter') && !e.repeat)
                void engine.holdPad(voiceChord(event.chord));
            }}
            onKeyUp={() => engine.releasePad()}
          />
          <IconButton
            icon={Trash2}
            label={t('chord.delete')}
            onClick={() => {
              select({ type: 'section', id: section.id });
              edit((d) => deleteEvent(d, section.id, event.id));
            }}
          />
        </div>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <Field label={t('chord.duration')}>
          {(p) => (
            <Select
              {...p}
              value={event.durationTicks ?? ''}
              onChange={(e) =>
                save({ ...event, durationTicks: e.target.value ? Number(e.target.value) : null })
              }
            >
              <option value="">{t('chord.untilNext')}</option>
              {[1, 2, 3, 4, 6, 8].map((n) => (
                <option key={n} value={n * beat}>
                  {t('chord.beats', { count: n })}
                </option>
              ))}
              {event.durationTicks !== null &&
                ![1, 2, 3, 4, 6, 8].some((n) => n * beat === event.durationTicks) && (
                  <option value={event.durationTicks}>{t('chord.customDuration')}</option>
                )}
            </Select>
          )}
        </Field>
        <Field label={t('chord.function')}>
          {(p) => (
            <Input
              {...p}
              maxLength={40}
              placeholder="V/V"
              value={event.chord.function ?? ''}
              onChange={(e) =>
                save(
                  { ...event, chord: { ...event.chord, function: e.target.value || null } },
                  `fn-${event.id}`,
                )
              }
            />
          )}
        </Field>
      </div>
      <ChordScales doc={doc} event={event} chordKey={chordKey} onChange={(e) => save(e)} />
    </div>
  );
}

const CUE_KINDS = [...MARKER_TYPES, 'phrase', 'instruction', 'tempo', 'meter'] as const;
type CueKind = (typeof CUE_KINDS)[number];

/** Markers, phrases and instructions: annotations that never pretend to be chords. */
function CuePanel({
  doc,
  section,
  selected,
}: {
  doc: DiagramDocument;
  section: Section;
  selected: MusicalEvent | null;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<CueKind>('cue');
  const [bar, setBar] = useState(1);
  const [beat, setBeat] = useState(1);
  const [text, setText] = useState('');
  const [tempo, setTempo] = useState(section.tempo ?? doc.tempo);
  const [meter, setMeter] = useState(section.meter ?? doc.meter);
  const cues = section.events
    .filter((e) => e.kind !== 'chord')
    .sort((a, b) => a.at.measure - b.at.measure || a.at.tick - b.at.tick);
  const bars = sectionBars(section, doc.meter);
  const beats = beatLengths(bars.find((b) => b.measure === bar - 1)?.meter ?? doc.meter);
  const needsText = kind === 'phrase' || kind === 'instruction';

  const add = () => {
    const tick = kind === 'meter' ? 0 : beats.slice(0, beat - 1).reduce((a, b) => a + b, 0);
    const base = { id: newId.event(), at: { measure: bar - 1, tick } };
    const label = text.trim();
    let event: MusicalEvent;
    if (kind === 'phrase')
      event = { ...base, kind, name: label.slice(0, 120), detail: '', durationTicks: null };
    else if (kind === 'instruction') event = { ...base, kind, text: label };
    else if (kind === 'tempo') event = { ...base, kind, tempo };
    else if (kind === 'meter') event = { ...base, kind, meter };
    else event = { ...base, kind: 'marker', marker: kind, label: label.slice(0, 120) };
    edit((d) => putEvent(d, section.id, event));
    setText('');
    setOpen(false);
  };
  const describe = (e: MusicalEvent) => {
    if (e.kind === 'marker') return t(`marker.${e.marker}`) + (e.label && `: ${e.label}`);
    if (e.kind === 'phrase') return `${t('cue.phrase')}: ${e.name}`;
    if (e.kind === 'instruction') return e.text;
    if (e.kind === 'tempo') return `${e.tempo.bpm} BPM`;
    return e.kind === 'meter' ? `${e.meter.numerator}/${e.meter.denominator}` : '';
  };

  return (
    <div className="flex flex-col gap-2 border-t border-line pt-4">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-semibold">{t('cue.title')}</h3>
        <Button onClick={() => setOpen(!open)} aria-expanded={open}>
          {t('cue.add')}
        </Button>
      </div>
      {open && (
        <form
          className="flex flex-col gap-2 rounded-md border border-line p-2.5"
          onSubmit={(e) => {
            e.preventDefault();
            add();
          }}
        >
          <Field label={t('cue.kind')}>
            {(p) => (
              <Select
                {...p}
                value={kind}
                onChange={(e) => setKind(CUE_KINDS.find((k) => k === e.target.value) ?? 'cue')}
              >
                {CUE_KINDS.map((k) => (
                  <option key={k} value={k}>
                    {MARKER_TYPES.some((m) => m === k) ? t(`marker.${k}`) : t(`cue.${k}`)}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <div className="grid grid-cols-2 gap-2">
            <Field label={t('cue.bar')}>
              {({ id }) => (
                <NumberInput id={id} value={bar} min={1} max={section.measures} onCommit={setBar} />
              )}
            </Field>
            {kind !== 'meter' && (
              <Field label={t('cue.beat')}>
                {({ id }) => (
                  <NumberInput id={id} value={beat} min={1} max={beats.length} onCommit={setBeat} />
                )}
              </Field>
            )}
          </div>
          {kind === 'tempo' && (
            <Field label={t('music.tempo')}>
              {() => <TempoFields value={tempo} onChange={setTempo} />}
            </Field>
          )}
          {kind === 'meter' && (
            <Field label={t('music.meter')}>
              {() => <MeterFields value={meter} onChange={setMeter} />}
            </Field>
          )}
          {kind !== 'tempo' && kind !== 'meter' && (
            <Field label={needsText ? t('cue.text') : t('cue.label')}>
              {(p) => (
                <Input
                  {...p}
                  value={text}
                  required={needsText}
                  maxLength={kind === 'instruction' ? 1000 : 120}
                  onChange={(e) => setText(e.target.value)}
                />
              )}
            </Field>
          )}
          <Button type="submit" variant="primary">
            {t('cue.save')}
          </Button>
        </form>
      )}
      <ul>
        {cues.map((e) => (
          <li
            key={e.id}
            className={`flex items-center gap-2 rounded text-sm ${e.id === selected?.id ? 'bg-sunken' : ''}`}
          >
            <span className="w-14 shrink-0 pl-1 text-xs text-muted">
              {e.at.measure < 0 ? t('timeline.pickup') : t('cue.atBar', { bar: e.at.measure + 1 })}
            </span>
            <span className="min-w-0 flex-1 truncate">{describe(e)}</span>
            <IconButton
              icon={Trash2}
              label={t('cue.delete', { cue: describe(e) })}
              onClick={() => edit((d) => deleteEvent(d, section.id, e.id))}
            />
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Keyboard-friendly alternative to dragging between nodes. */
function LinksPanel({
  doc,
  section,
  onError,
}: {
  doc: DiagramDocument;
  section: Section;
  onError: (message: string) => void;
}) {
  const { t } = useTranslation();
  const name = (id: SectionId) => doc.sections.find((s) => s.id === id)?.name ?? '?';
  const out = doc.connections.filter((c) => c.from === section.id);
  return (
    <div className="flex flex-col gap-2 border-t border-line pt-4">
      <h3 className="text-sm font-semibold">{t('links.title')}</h3>
      {out.map((c) => (
        <Button
          key={c.id}
          className="justify-between"
          onClick={() => select({ type: 'connection', id: c.id })}
        >
          <span>{name(c.to)}</span>
          <span className="text-xs text-muted">
            {t(`connection.${c.kind}`)}
            {c.times !== null && ` ×${c.times}`}
          </span>
        </Button>
      ))}
      <Select
        aria-label={t('links.add')}
        value=""
        onChange={(e) => {
          const target = doc.sections.find((s) => s.id === e.target.value);
          if (!target) return;
          const result = connect(
            doc,
            section.id,
            target.id,
            suggestKind(doc, section.id, target.id),
          );
          if (!result.ok) return onError(t(`connectError.${result.error}`));
          edit(() => result.doc);
          select({ type: 'connection', id: result.connection.id });
        }}
      >
        <option value="" disabled>
          {t('links.add')}
        </option>
        {doc.sections.map((s) => (
          <option key={s.id} value={s.id}>
            {s.id === section.id ? t('links.itself') : s.name}
          </option>
        ))}
      </Select>
    </div>
  );
}

function SectionDetails({ doc, section }: { doc: DiagramDocument; section: Section }) {
  const { t } = useTranslation();
  const keyName = useKeyName();
  const scaleName = useScaleName(doc);
  const meter = section.meter ?? doc.meter;
  const unit = unitTicks(meter);
  const [newGroup, setNewGroup] = useState(false);
  const patch = (change: Parameters<typeof updateSection>[2], key?: string) =>
    edit((d) => updateSection(d, section.id, change), key);
  return (
    <details className="border-t border-line pt-4">
      <summary className="cursor-pointer text-sm font-semibold">{t('section.details')}</summary>
      <div className="mt-3 flex flex-col gap-3">
        <Field label={t('section.kind')}>
          {(p) => (
            <Select
              {...p}
              value={section.kind}
              onChange={(e) =>
                patch({ kind: SECTION_KINDS.find((k) => k === e.target.value) ?? 'custom' })
              }
            >
              {SECTION_KINDS.map((k) => (
                <option key={k} value={k}>
                  {t(`kind.${k}`)}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Switch
          label={t('section.ownKey', { value: keyName(doc.key) })}
          checked={section.key !== null}
          onChange={(on) => patch({ key: on ? doc.key : null })}
        />
        {section.key && <KeyFields value={section.key} onChange={(key) => patch({ key })} />}
        <Switch
          label={t('section.ownTempo', { value: doc.tempo.bpm })}
          checked={section.tempo !== null}
          onChange={(on) => patch({ tempo: on ? doc.tempo : null })}
        />
        {section.tempo && (
          <TempoFields
            value={section.tempo}
            onChange={(tempo) => patch({ tempo }, `tempo-${section.id}`)}
          />
        )}
        <Switch
          label={t('section.ownMeter', {
            value: `${doc.meter.numerator}/${doc.meter.denominator}`,
          })}
          checked={section.meter !== null}
          onChange={(on) => edit((d) => setSectionMeter(d, section.id, on ? d.meter : null))}
        />
        {section.meter && (
          <MeterFields
            value={section.meter}
            onChange={(m) => edit((d) => setSectionMeter(d, section.id, m))}
          />
        )}
        <Field
          label={t('section.pickup')}
          hint={t('section.pickupHint', { unit: `1/${meter.denominator}` })}
        >
          {({ id }) => (
            <NumberInput
              id={id}
              value={Math.round(section.pickupTicks / unit)}
              min={0}
              max={barTicks(meter) / unit - 1}
              onCommit={(n) => edit((d) => setPickup(d, section.id, n * unit))}
            />
          )}
        </Field>
        <div>
          {section.scale && (
            <div className="mb-2 rounded-md border border-line p-2.5">
              <div className="flex items-center justify-between text-sm font-semibold">
                {scaleName(section.scale)}
                <Button variant="quiet" onClick={() => patch({ scale: null })}>
                  {t('scales.clear')}
                </Button>
              </div>
              <ScaleNotes pitches={scalePitches(section.scale, doc.customScales)} />
            </div>
          )}
          <ScalePicker
            doc={doc}
            tonic={(section.key ?? doc.key).tonic}
            label={t('section.scale')}
            onPick={(scale) => patch({ scale })}
          />
        </div>
        <Field label={t('section.group')}>
          {(p) => (
            <Select
              {...p}
              value={section.groupId ?? ''}
              onChange={(e) => {
                if (e.target.value === 'new') return setNewGroup(true);
                const group = doc.groups.find((g) => g.id === e.target.value);
                edit((d) => setGroup(d, section.id, group?.id ?? null));
              }}
            >
              <option value="">{t('section.noGroup')}</option>
              {doc.groups.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name}
                </option>
              ))}
              <option value="new">{t('section.newGroup')}</option>
            </Select>
          )}
        </Field>
        {newGroup && (
          <Input
            autoFocus
            aria-label={t('section.groupName')}
            placeholder={t('section.groupName')}
            maxLength={80}
            onKeyDown={(e) => {
              const value = e.currentTarget.value.trim();
              if (e.key === 'Escape') setNewGroup(false);
              if (e.key !== 'Enter' || !value) return;
              edit((d) => groupSections(d, [section.id], value));
              setNewGroup(false);
            }}
          />
        )}
        <Field label={t('details.notes')}>
          {(p) => (
            <TextArea
              {...p}
              maxLength={4000}
              value={section.notes}
              onChange={(e) => patch({ notes: e.target.value }, `notes-${section.id}`)}
            />
          )}
        </Field>
      </div>
    </details>
  );
}

function ConnectionPanel({ doc, connection }: { doc: DiagramDocument; connection: Connection }) {
  const { t } = useTranslation();
  const name = (id: SectionId) => doc.sections.find((s) => s.id === id)?.name ?? '?';
  const patch = (change: Parameters<typeof updateConnection>[2], key?: string) =>
    edit((d) => updateConnection(d, connection.id, change), key);
  const allowed = CONNECTION_KINDS.filter((kind) => {
    if (kind === connection.kind) return true;
    const rest = { ...doc, connections: doc.connections.filter((c) => c.id !== connection.id) };
    return connect(rest, connection.from, connection.to, kind).ok;
  });
  return (
    <>
      <h2 className="font-display text-xl font-semibold">
        {name(connection.from)} → {name(connection.to)}
      </h2>
      <Field label={t('links.kind')} hint={t(`links.hint.${connection.kind}`)}>
        {(p) => (
          <Select
            {...p}
            value={connection.kind}
            onChange={(e) => {
              const kind = CONNECTION_KINDS.find((k) => k === e.target.value);
              if (!kind) return;
              patch({ kind });
            }}
          >
            {allowed.map((k) => (
              <option key={k} value={k}>
                {t(`connection.${k}`)}
              </option>
            ))}
          </Select>
        )}
      </Field>
      {connection.times !== null && (
        <Field label={t('links.times')}>
          {({ id }) => (
            <NumberInput
              id={id}
              value={connection.times ?? 1}
              min={1}
              max={LIMITS.repeatTimes}
              onCommit={(times) => patch({ times })}
            />
          )}
        </Field>
      )}
      <Field label={t('links.label')}>
        {(p) => (
          <Input
            {...p}
            maxLength={80}
            value={connection.label}
            onChange={(e) => patch({ label: e.target.value }, `label-${connection.id}`)}
          />
        )}
      </Field>
      <Field label={t('links.condition')} hint={t('links.conditionHint')}>
        {(p) => (
          <Input
            {...p}
            maxLength={200}
            value={connection.condition}
            onChange={(e) => patch({ condition: e.target.value }, `cond-${connection.id}`)}
          />
        )}
      </Field>
      <Button
        onClick={() => {
          select({ type: 'section', id: connection.from });
          edit((d) => deleteConnection(d, connection.id));
        }}
      >
        <Trash2 aria-hidden size={16} /> {t('links.delete')}
      </Button>
    </>
  );
}
