// SPDX-License-Identifier: Apache-2.0
/** Glanceable display, shared by local rehearsal and Jam performers. */
import type { DiagramDocument, Key } from '@musical-sketch/shared-types';
import { beatLengths, isTimedChord, type Glance } from '@musical-sketch/timeline-engine';
import { cx } from '@musical-sketch/ui';
import { useTranslation } from 'react-i18next';
import { ChordText, useKeyName, useNotation, useScaleName } from '../../components/chord';

const C: Key = { tonic: { letter: 'C', accidental: 0 }, mode: 'major' };

export function Stage({
  doc,
  glance,
  dimmed = false,
}: {
  doc: DiagramDocument;
  glance: Glance | null;
  dimmed?: boolean;
}) {
  const { t } = useTranslation();
  const keyName = useKeyName();
  const scaleName = useScaleName(doc);
  const options = useNotation(glance?.location.item.key ?? C);
  const nextOptions = useNotation(glance?.nextItem?.key ?? C);
  if (!glance)
    return (
      <p className="grid flex-1 place-items-center p-6 text-xl text-muted">{t('perform.empty')}</p>
    );

  const { location, chord, nextChord, nextItem, nextCue } = glance;
  const { item, bar, beat } = location;
  const beats = beatLengths(bar.meter);
  const inSection = nextChord !== null && nextChord.start < item.start + item.length;
  const barsLeft = item.section.measures - Math.max(0, bar.measure);
  const scale = chord?.event.scales.primary ?? item.section.scale;
  const cue =
    nextCue?.event.kind === 'marker'
      ? `${t(`marker.${nextCue.event.marker}`)}${nextCue.event.label && `: ${nextCue.event.label}`}`
      : nextCue?.event.kind === 'instruction'
        ? nextCue.event.text
        : null;
  const barChords = item.events.filter(isTimedChord);

  return (
    <div className={cx('flex min-h-0 flex-1 flex-col gap-3 p-4 sm:p-6', dimmed && 'opacity-45')}>
      <div
        className="flex flex-wrap items-center justify-between gap-x-6 gap-y-1 rounded-lg px-4 py-2"
        style={{ background: `var(--kind-${item.section.kind})` }}
      >
        <h1 className="font-display text-[clamp(1.75rem,6vw,4rem)] leading-tight font-bold">
          {item.section.name}
          {item.pass > 1 && (
            <span className="ml-3 text-[0.5em]">{t('perform.pass', { number: item.pass })}</span>
          )}
        </h1>
        <p className="text-[clamp(1rem,2.4vw,1.75rem)] font-semibold tabular-nums">
          {bar.measure < 0
            ? t('timeline.pickup')
            : t('perform.bar', { bar: bar.measure + 1, bars: item.section.measures })}
        </p>
      </div>

      <div className="grid min-h-0 flex-1 grid-cols-1 items-center gap-4 sm:grid-cols-[2fr_1fr]">
        <div className="text-center" aria-live="off">
          <div className="text-[clamp(5rem,24vw,17rem)] leading-none">
            {chord ? (
              <ChordText chord={chord.event.chord} options={options} />
            ) : (
              <span className="text-muted">–</span>
            )}
          </div>
          <p className="mt-2 text-[clamp(1rem,2vw,1.5rem)] text-muted">
            {scale ? scaleName(scale) : keyName(item.key)}
          </p>
        </div>
        <div className="flex items-baseline justify-center gap-4 sm:flex-col sm:items-start">
          <span className="text-lg text-muted">{t('transport.upNext')}</span>
          <span className="text-[clamp(2.5rem,9vw,6rem)] leading-none">
            {nextChord ? (
              <ChordText
                chord={nextChord.event.chord}
                options={inSection ? options : nextOptions}
              />
            ) : (
              '–'
            )}
          </span>
          {barsLeft <= 2 && (
            <span className="text-[clamp(1.1rem,2.5vw,1.75rem)] font-semibold">
              → {nextItem ? nextItem.section.name : t('perform.end')}
            </span>
          )}
        </div>
      </div>

      {cue && (
        <p className="rounded-lg border-2 border-ink px-4 py-2 text-[clamp(1.1rem,2.5vw,1.75rem)] font-semibold">
          {cue}
        </p>
      )}

      <ol
        className="flex gap-2"
        aria-label={t('perform.beat', { beat: beat + 1, beats: beats.length })}
      >
        {beats.map((length, i) => (
          <li
            key={i}
            style={{ flexGrow: length }}
            className={cx(
              'grid h-10 place-items-center rounded-md text-xl font-bold tabular-nums sm:h-14 sm:text-2xl',
              i === beat ? 'bg-playhead text-canvas' : 'bg-sunken text-muted',
            )}
          >
            {i + 1}
          </li>
        ))}
      </ol>

      <ol className="flex gap-2 overflow-hidden text-lg" aria-label={t('perform.sectionChords')}>
        {barChords.map((c) => (
          <li
            key={c.start}
            className={cx(
              'rounded px-2 py-1',
              c === chord ? 'bg-ink text-canvas' : c.start < (chord?.start ?? 0) && 'text-muted',
            )}
          >
            <ChordText chord={c.event.chord} options={options} />
          </li>
        ))}
      </ol>
    </div>
  );
}
