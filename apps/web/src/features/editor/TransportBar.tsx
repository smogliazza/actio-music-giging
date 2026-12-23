// SPDX-License-Identifier: Apache-2.0
import {
  CLICK_SOUNDS,
  PAD_SOUNDS,
  SampleError,
  type ChannelName,
  type OutputDevice,
} from '@musical-sketch/audio-engine';
import { makeChord, voiceChord } from '@musical-sketch/music-engine';
import { Button, Field, IconButton, Popover, Select, Slider, Switch, cx } from '@musical-sketch/ui';
import {
  Drum,
  FileUp,
  Pause,
  Play,
  Repeat,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  Square,
  Trash2,
  Waves,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ChordText, useNotation } from '../../components/chord';
import {
  applyPending,
  engine,
  pause,
  play,
  seekStep,
  setLoop,
  setTempoScale,
  stop,
  useGlance,
  usePlayer,
} from '../../playback/player';
import { deleteSample, importSample, setSampleRoot, useSamples } from '../../store/samples';
import {
  updateSettings,
  useSettings,
  type AccentLevel,
  type PadMode,
  type Subdivision,
} from '../../store/settings';

const SUBDIVISIONS: Subdivision[] = ['none', 'eighth', 'triplet', 'sixteenth'];
const PAD_MODES: PadMode[] = ['chord', 'section', 'continuous', 'manual'];
const ACCENTS: AccentLevel[] = ['accent', 'beat', 'silent'];

const NOTE_NAMES = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'];
/** C1 to C7. */
const ROOTS = Array.from({ length: 73 }, (_, i) => 24 + i);

const pick = <T extends string>(list: readonly T[], value: string, fallback: T) =>
  list.find((v) => v === value) ?? fallback;

function Options({ values, prefix }: { values: readonly string[]; prefix: string }) {
  const { t } = useTranslation();
  return values.map((v) => (
    <option key={v} value={v}>
      {t(`${prefix}.${v}`)}
    </option>
  ));
}

function MetronomePanel() {
  const { t } = useTranslation();
  const metronome = useSettings((s) => s.metronome);
  const patch = (change: Partial<typeof metronome>) =>
    updateSettings({ metronome: { ...metronome, ...change } });
  const accents = Array.from({ length: 8 }, (_, i): AccentLevel => metronome.accents[i] ?? 'beat');
  return (
    <>
      <Switch
        label={t('metronome.enabled')}
        checked={metronome.enabled}
        onChange={(enabled) => patch({ enabled })}
      />
      <Field label={t('metronome.sound')}>
        {(p) => (
          <Select
            {...p}
            value={metronome.sound}
            onChange={(e) => patch({ sound: pick(CLICK_SOUNDS, e.target.value, 'click') })}
          >
            <Options values={CLICK_SOUNDS} prefix="clickSound" />
          </Select>
        )}
      </Field>
      <Field label={t('metronome.subdivision')}>
        {(p) => (
          <Select
            {...p}
            value={metronome.subdivision}
            onChange={(e) => patch({ subdivision: pick(SUBDIVISIONS, e.target.value, 'none') })}
          >
            <Options values={SUBDIVISIONS} prefix="subdivision" />
          </Select>
        )}
      </Field>
      <div>
        <h3 className="mb-1 text-xs font-medium text-muted">{t('metronome.accents')}</h3>
        <div className="grid grid-cols-8 gap-1">
          {accents.map((level, i) => (
            <button
              key={i}
              type="button"
              aria-label={t('metronome.accentLabel', { beat: i + 1, level: t(`accent.${level}`) })}
              onClick={() => {
                const next = ACCENTS[(ACCENTS.indexOf(level) + 1) % ACCENTS.length] ?? 'beat';
                patch({ accents: accents.map((a, j) => (j === i ? next : a)) });
              }}
              className="flex h-14 flex-col items-center justify-end gap-1 rounded bg-sunken pb-1 text-xs"
            >
              <span
                aria-hidden
                className={cx(
                  'w-4 rounded-sm',
                  level === 'accent'
                    ? 'h-7 bg-ink'
                    : level === 'beat'
                      ? 'h-4 bg-muted'
                      : 'h-0.5 bg-line',
                )}
              />
              {i + 1}
            </button>
          ))}
        </div>
      </div>
      <Field label={t('metronome.countIn')}>
        {(p) => (
          <Select
            {...p}
            value={metronome.countInBars}
            onChange={(e) =>
              patch({ countInBars: e.target.value === '1' ? 1 : e.target.value === '2' ? 2 : 0 })
            }
          >
            {[0, 1, 2].map((n) => (
              <option key={n} value={n}>
                {n === 0 ? t('metronome.noCountIn') : t('section.bars', { count: n })}
              </option>
            ))}
          </Select>
        )}
      </Field>
    </>
  );
}

function PadPanel() {
  const { t } = useTranslation();
  const pad = useSettings((s) => s.pad);
  const doc = usePlayer((s) => s.doc);
  const glance = useGlance();
  const [held, setHeld] = useState(false);
  const samples = useSamples();
  const sample = samples.find((s) => s.id === pad.sampleId);
  const file = useRef<HTMLInputElement>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const patch = (change: Partial<typeof pad>) => updateSettings({ pad: { ...pad, ...change } });
  useEffect(() => () => engine.releasePad(), []);
  const chord =
    glance?.chord?.event.chord ?? (doc && makeChord(doc.key.tonic, { quality: 'power' }));
  const hold = async () => {
    if (held || !chord) {
      engine.releasePad();
      setHeld(false);
    } else setHeld(await engine.holdPad(voiceChord(chord)));
  };
  return (
    <>
      <Switch
        label={t('pad.enabled')}
        checked={pad.enabled}
        onChange={(enabled) => patch({ enabled })}
      />
      <Field label={t('pad.sound')}>
        {(p) => (
          <Select
            {...p}
            value={sample?.id ?? pad.sound}
            onChange={(e) => {
              const { value } = e.target;
              const imported = samples.some((s) => s.id === value);
              patch(
                imported
                  ? { sampleId: value }
                  : { sampleId: undefined, sound: pick(PAD_SOUNDS, value, 'warm') },
              );
            }}
          >
            <Options values={PAD_SOUNDS} prefix="padSound" />
            {samples.length > 0 && (
              <optgroup label={t('sample.group')}>
                {samples.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </optgroup>
            )}
          </Select>
        )}
      </Field>
      {sample && (
        <div className="flex items-end gap-2">
          <div className="flex-1">
            <Field label={t('sample.root')} hint={t('sample.rootHint')}>
              {(p) => (
                <Select
                  {...p}
                  value={sample.root}
                  onChange={(e) => void setSampleRoot(sample.id, Number(e.target.value))}
                >
                  {ROOTS.map((note) => (
                    <option key={note} value={note}>
                      {NOTE_NAMES[note % 12]}
                      {Math.floor(note / 12) - 1}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
          </div>
          <IconButton
            icon={Trash2}
            label={t('sample.delete', { name: sample.name })}
            className="self-center"
            onClick={() => void deleteSample(sample.id)}
          />
        </div>
      )}
      <Button onClick={() => file.current?.click()}>
        <FileUp aria-hidden size={16} /> {t('sample.import')}
      </Button>
      <input
        ref={file}
        type="file"
        accept="audio/*"
        hidden
        data-testid="import-sound"
        onChange={(e) => {
          const chosen = e.target.files?.[0];
          e.target.value = '';
          if (!chosen) return;
          setProblem(null);
          importSample(chosen).catch((error: unknown) =>
            setProblem(error instanceof SampleError ? error.code : 'storage'),
          );
        }}
      />
      {problem ? (
        <p role="alert" className="text-xs text-danger">
          {t(`sampleError.${problem}`)}
        </p>
      ) : (
        <p className="text-xs text-muted">{t('sample.importHint')}</p>
      )}
      <Field label={t('pad.mode')} hint={t(`padModeHint.${pad.mode}`)}>
        {(p) => (
          <Select
            {...p}
            value={pad.mode}
            onChange={(e) => patch({ mode: pick(PAD_MODES, e.target.value, 'chord') })}
          >
            <Options values={PAD_MODES} prefix="padMode" />
          </Select>
        )}
      </Field>
      <Button
        aria-pressed={held}
        variant={held ? 'primary' : 'outline'}
        onClick={() => void hold()}
      >
        {held ? t('pad.release') : t('pad.hold')}
      </Button>
    </>
  );
}

function ChannelControls({ name }: { name: ChannelName }) {
  const { t } = useTranslation();
  const channels = useSettings((s) => s.channels);
  const channel = channels[name];
  const patch = (change: Partial<typeof channel>) =>
    updateSettings({ channels: { ...channels, [name]: { ...channel, ...change } } });
  const pan = Math.round(channel.pan * 100);
  const panText =
    pan === 0
      ? t('mixer.center')
      : t(pan < 0 ? 'mixer.left' : 'mixer.right', { amount: Math.abs(pan) });
  return (
    <div>
      <Switch
        label={t(`mixer.${name}`)}
        checked={!channel.muted}
        onChange={(on) => patch({ muted: !on })}
      />
      <div className="grid grid-cols-[4rem_1fr] items-center gap-x-2 text-xs text-muted">
        <span>{t('mixer.volume')}</span>
        <Slider
          label={t('mixer.volumeOf', { channel: t(`mixer.${name}`) })}
          value={channel.volume}
          valueText={`${Math.round(channel.volume * 100)}%`}
          onChange={(volume) => patch({ volume })}
        />
        <span>{panText}</span>
        <Slider
          label={t('mixer.panOf', { channel: t(`mixer.${name}`) })}
          min={-1}
          step={0.05}
          value={channel.pan}
          valueText={panText}
          onChange={(value) => patch({ pan: value })}
        />
      </div>
    </div>
  );
}

function MixerPanel() {
  const { t } = useTranslation();
  const master = useSettings((s) => s.master);
  const outputId = useSettings((s) => s.outputId);
  const [outputs, setOutputs] = useState<OutputDevice[]>([]);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (engine.canSelectOutput) void engine.listOutputs().then(setOutputs, () => setOutputs([]));
  }, []);
  return (
    <>
      <Field label={t('mixer.master')}>
        {() => (
          <Slider
            label={t('mixer.master')}
            value={master}
            valueText={`${Math.round(master * 100)}%`}
            onChange={(value) => updateSettings({ master: value })}
          />
        )}
      </Field>
      <ChannelControls name="metronome" />
      <ChannelControls name="pad" />
      <Field
        label={t('mixer.output')}
        hint={engine.canSelectOutput ? t('mixer.outputHint') : t('mixer.outputUnsupported')}
        error={failed ? t('mixer.outputFailed') : undefined}
      >
        {(p) => (
          <Select
            {...p}
            disabled={!engine.canSelectOutput}
            value={outputId}
            onChange={(e) => {
              const id = e.target.value;
              void engine.selectOutput(id).then((ok) => {
                setFailed(!ok);
                updateSettings({ outputId: ok ? id : '' });
              });
            }}
          >
            <option value="">{t('mixer.outputDefault')}</option>
            {outputs.map((o, i) => (
              <option key={o.id} value={o.id}>
                {o.label || t('mixer.outputUnnamed', { number: i + 1 })}
              </option>
            ))}
          </Select>
        )}
      </Field>
    </>
  );
}

/** Metronome, pad and mixer buttons, shared with the Jam director. */
export function AudioControls() {
  const { t } = useTranslation();
  const metronome = useSettings((s) => s.metronome.enabled);
  const pad = useSettings((s) => s.pad.enabled);
  return (
    <div className="flex">
      <Popover
        label={t('metronome.title')}
        align="end"
        trigger={<IconButton icon={Drum} label={t('metronome.title')} active={metronome} />}
      >
        <MetronomePanel />
      </Popover>
      <Popover
        label={t('pad.title')}
        align="end"
        trigger={<IconButton icon={Waves} label={t('pad.title')} active={pad} />}
      >
        <PadPanel />
      </Popover>
      <Popover
        label={t('mixer.title')}
        align="end"
        trigger={<IconButton icon={SlidersHorizontal} label={t('mixer.title')} />}
      >
        <MixerPanel />
      </Popover>
    </div>
  );
}

export function AudioNotice() {
  const { t } = useTranslation();
  const audio = usePlayer((s) => s.audio);
  const status = usePlayer((s) => s.status);
  if (audio === 'unavailable')
    return (
      <p role="alert" className="text-sm text-danger">
        {t('audio.unavailable')}
      </p>
    );
  if (audio === 'interrupted' && status === 'playing') {
    return (
      <Button variant="danger" onClick={() => void engine.activate()}>
        {t('audio.interrupted')}
      </Button>
    );
  }
  return null;
}

/** `compact` leaves out the position, for screens that already show it large. */
export function TransportBar({ compact = false }: { compact?: boolean }) {
  const { t } = useTranslation();
  const status = usePlayer((s) => s.status);
  const doc = usePlayer((s) => s.doc);
  const timeline = usePlayer((s) => s.timeline);
  const pending = usePlayer((s) => s.pending);
  const loop = usePlayer((s) => s.loop);
  const tempoScale = usePlayer((s) => s.tempoScale);
  const glance = useGlance();
  const fallback = doc?.key ?? {
    tonic: { letter: 'C' as const, accidental: 0 },
    mode: 'major' as const,
  };
  const options = useNotation(glance?.location.item.key ?? fallback);
  const nextOptions = useNotation(glance?.nextItem?.key ?? fallback);
  const empty = !timeline || timeline.totalTicks === 0;
  const place = glance?.location;
  const step = place?.item.stepIndex;
  const nextInSection =
    glance?.nextChord && place && glance.nextChord.start < place.item.start + place.item.length;

  return (
    <section
      aria-label={t('transport.title')}
      className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-line bg-panel px-3 py-2"
    >
      <div className="flex items-center gap-1">
        <IconButton
          icon={SkipBack}
          label={t('transport.previous')}
          disabled={empty}
          onClick={() => void seekStep(-1)}
        />
        <button
          type="button"
          aria-label={status === 'playing' ? t('transport.pause') : t('transport.play')}
          disabled={empty}
          onClick={() => (status === 'playing' ? pause() : void play())}
          className="grid size-12 place-items-center rounded-full bg-ink text-canvas disabled:opacity-35"
        >
          {status === 'playing' ? (
            <Pause aria-hidden />
          ) : (
            <Play aria-hidden className="translate-x-0.5" />
          )}
        </button>
        <IconButton icon={Square} label={t('transport.stop')} disabled={empty} onClick={stop} />
        <IconButton
          icon={SkipForward}
          label={t('transport.next')}
          disabled={empty}
          onClick={() => void seekStep(1)}
        />
        <IconButton
          icon={Repeat}
          label={loop ? t('transport.loopOff') : t('transport.loopOn')}
          active={loop !== null}
          disabled={empty || step === undefined}
          onClick={() => {
            const index = timeline?.items.findIndex((i) => i.stepIndex === step) ?? -1;
            void setLoop(loop || index < 0 ? null : { from: index, to: index });
          }}
        />
      </div>
      {place && !compact && (
        <div className="order-first flex min-w-0 basis-full items-center gap-4 sm:order-none sm:flex-1 sm:basis-auto">
          <div className="min-w-0">
            <div className="truncate font-semibold">{place.item.section.name}</div>
            <div className="text-xs text-muted tabular-nums">
              {place.bar.measure < 0
                ? t('timeline.pickup')
                : t('transport.position', {
                    bar: place.bar.measure + 1,
                    bars: place.item.section.measures,
                    beat: place.beat + 1,
                  })}
            </div>
          </div>
          {glance.chord && (
            <span className="text-3xl">
              <ChordText chord={glance.chord.event.chord} options={options} />
            </span>
          )}
          {glance.nextChord && (
            <span className="text-lg text-muted">
              <span className="mr-1 text-xs">{t('transport.upNext')}</span>
              <ChordText
                chord={glance.nextChord.event.chord}
                options={nextInSection ? options : nextOptions}
              />
            </span>
          )}
        </div>
      )}
      {pending && (
        <Button variant="primary" onClick={() => void applyPending()}>
          {t('transport.applyEdits')}
        </Button>
      )}
      <AudioNotice />
      <div className="ml-auto flex items-center gap-2">
        <Select
          aria-label={t('transport.speed')}
          title={t('transport.speed')}
          className="w-auto"
          value={tempoScale}
          onChange={(e) => void setTempoScale(Number(e.target.value))}
        >
          {[0.5, 0.6, 0.7, 0.8, 0.9, 1, 1.1, 1.2].map((n) => (
            <option key={n} value={n}>
              {Math.round(n * 100)}%
            </option>
          ))}
        </Select>
        <AudioControls />
      </div>
    </section>
  );
}
