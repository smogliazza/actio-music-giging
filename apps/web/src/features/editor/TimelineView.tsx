// SPDX-License-Identifier: Apache-2.0
import { chordLabel, type NotationOptions } from '@musical-sketch/notation-engine';
import {
  beatLengths,
  buildTimeline,
  formatMeter,
  isTimedChord,
  locate,
  type TimelineItem,
} from '@musical-sketch/timeline-engine';
import { activePath } from '@musical-sketch/arrangement-engine';
import { cx, IconButton } from '@musical-sketch/ui';
import { ZoomIn, ZoomOut } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useSettings } from '../../store/settings';
import { currentTick, seek, usePlayer, usePlayhead } from '../../playback/player';
import { select, useEditor } from '../../store/editor';

const ZOOMS = [0.008, 0.014, 0.022, 0.034, 0.052, 0.08];
const HEIGHT = 148;
const ROW = { section: 26, bars: 44, chords: 104, events: 128 };

/** One pass through one section. All geometry is derived from ticks. */
function Item({
  item,
  scale,
  selectedEvent,
}: {
  item: TimelineItem;
  scale: number;
  selectedEvent: string | null;
}) {
  const { t } = useTranslation();
  const system = useSettings((s) => s.notation);
  const seventhSyllable = useSettings((s) => s.seventhSyllable);
  const options: NotationOptions = { system, key: item.key, seventhSyllable };
  const x = (tick: number) => tick * scale;
  const { section } = item;
  const passes = item.pass > 1 ? ` (${item.pass})` : '';
  const showBeats = 960 * scale > 9;
  return (
    <g>
      <rect
        x={x(item.start)}
        y={0}
        width={Math.max(0, x(item.length) - 1.5)}
        height={ROW.section}
        rx={4}
        fill={`var(--kind-${section.kind})`}
      />
      <svg x={x(item.start)} y={0} width={Math.max(0, x(item.length) - 6)} height={ROW.section}>
        <text x={8} y={18} className="fill-ink font-display text-sm font-semibold">
          {section.name + passes}
        </text>
      </svg>
      {item.bars.map((bar, i) => {
        const previous = item.bars[i - 1];
        const changed = i > 0 && previous && formatMeter(previous.meter) !== formatMeter(bar.meter);
        let beat = bar.start;
        return (
          <g key={bar.measure}>
            <line
              x1={x(bar.start)}
              x2={x(bar.start)}
              y1={ROW.section}
              y2={HEIGHT}
              stroke="var(--muted)"
              strokeWidth={i === 0 ? 2 : 1}
            />
            {showBeats &&
              bar.measure >= 0 &&
              beatLengths(bar.meter).map((length, b) => {
                const at = beat;
                beat += length;
                return b === 0 ? null : (
                  <line
                    key={at}
                    x1={x(at)}
                    x2={x(at)}
                    y1={ROW.bars + 4}
                    y2={ROW.chords}
                    stroke="var(--line)"
                  />
                );
              })}
            {x(bar.length) > 22 && (
              <text
                x={x(bar.start) + 5}
                y={ROW.bars - 4}
                className="fill-muted text-[11px] tabular-nums"
              >
                {bar.measure < 0 ? t('timeline.pickup') : bar.measure + 1}
                {changed && ` · ${formatMeter(bar.meter)}`}
              </text>
            )}
          </g>
        );
      })}
      {item.events.map((timed) => {
        const { event, start, length } = timed;
        const pick = () => {
          select({ type: 'event', sectionId: section.id, id: event.id });
          void seek(start);
        };
        const interactive = {
          role: 'button',
          tabIndex: -1,
          onClick: (e: { stopPropagation: () => void }) => {
            e.stopPropagation();
            pick();
          },
        };
        if (isTimedChord(timed)) {
          const { root, suffix, bass } = chordLabel(timed.event.chord, options);
          const name = root + suffix + (bass && `/${bass}`);
          const width = Math.max(4, x(length) - 3);
          return (
            <g
              key={event.id}
              {...interactive}
              aria-label={t('timeline.chordLabel', { chord: name, section: section.name })}
            >
              <rect
                x={x(start) + 1.5}
                y={ROW.bars + 6}
                width={width}
                height={ROW.chords - ROW.bars - 12}
                rx={5}
                fill="var(--panel)"
                stroke={event.id === selectedEvent ? 'var(--ink)' : 'var(--line)'}
                strokeWidth={event.id === selectedEvent ? 2.5 : 1}
              />
              <svg x={x(start) + 1.5} y={ROW.bars + 6} width={width} height={48}>
                <text x={7} y={31} className="fill-ink font-display text-xl font-semibold">
                  {root}
                  <tspan className="text-sm font-medium">{suffix + (bass && `/${bass}`)}</tspan>
                </text>
              </svg>
            </g>
          );
        }
        const label =
          event.kind === 'marker'
            ? `${t(`marker.${event.marker}`)}${event.label && `: ${event.label}`}`
            : event.kind === 'phrase'
              ? event.name
              : event.kind === 'instruction'
                ? event.text
                : event.kind === 'tempo'
                  ? `${event.tempo.bpm} BPM`
                  : null;
        if (label === null) return null;
        return (
          <g key={event.id} {...interactive} aria-label={label}>
            <path d={`M${x(start)},${ROW.chords + 4} l6,6 l-6,6 l-6,-6 z`} fill="var(--ink)" />
            <text x={x(start) + 9} y={ROW.events - 8} className="fill-ink text-xs">
              {label.length > 40 ? `${label.slice(0, 39)}…` : label}
            </text>
          </g>
        );
      })}
    </g>
  );
}

export function TimelineView() {
  const { t } = useTranslation();
  const doc = useEditor((s) => s.doc);
  const selection = useEditor((s) => s.selection);
  const playingTimeline = usePlayer((s) => s.timeline);
  const status = usePlayer((s) => s.status);
  const pending = usePlayer((s) => s.pending);
  const loop = usePlayer((s) => s.loop);
  const [zoom, setZoom] = useState(2);
  const [view, setView] = useState({ left: 0, width: 1200 });
  const scroller = useRef<HTMLDivElement>(null);
  const playhead = useRef<SVGGElement>(null);
  const scale = ZOOMS[zoom] ?? 0.022;

  // While edits wait to be applied, keep showing what is actually being played.
  const timeline = useMemo(
    () => (pending ? playingTimeline : doc && buildTimeline(doc, activePath(doc))),
    [doc, pending, playingTimeline],
  );

  useEffect(() => {
    const element = scroller.current;
    if (!element) return;
    const measure = () => setView({ left: element.scrollLeft, width: element.clientWidth || 1200 });
    measure();
    element.addEventListener('scroll', measure, { passive: true });
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => {
      element.removeEventListener('scroll', measure);
      observer.disconnect();
    };
  }, []);

  usePlayhead((tick) => {
    const x = tick * scale;
    playhead.current?.setAttribute('transform', `translate(${x},0)`);
    const element = scroller.current;
    if (!element || status !== 'playing') return;
    const { scrollLeft, clientWidth } = element;
    if (x < scrollLeft || x > scrollLeft + clientWidth * 0.8)
      element.scrollLeft = x - clientWidth * 0.15;
  });
  useEffect(() => {
    playhead.current?.setAttribute('transform', `translate(${currentTick() * scale},0)`);
  }, [scale]);

  if (!timeline) return null;

  /** Arrow keys move by beat, with Shift by bar; Enter selects what is there. */
  const onKeyDown = (e: KeyboardEvent) => {
    const place = locate(timeline, currentTick());
    if (!place) return;
    const { bar, item } = place;
    const beats = beatLengths(bar.meter);
    const starts = beats.map((_, i) => bar.start + beats.slice(0, i).reduce((a, b) => a + b, 0));
    const now = currentTick();
    let target: number | null = null;
    if (e.key === 'ArrowRight') {
      const end = bar.start + bar.length;
      target = e.shiftKey ? end : (starts.find((s) => s > now && s < end) ?? end);
    } else if (e.key === 'ArrowLeft') {
      const within = e.shiftKey ? undefined : starts.findLast((s) => s < now);
      const before = locate(timeline, bar.start - 1);
      if (within !== undefined) target = within;
      else if (now > bar.start || !before || bar.start === 0) target = bar.start;
      else {
        const lastBeat = e.shiftKey
          ? 0
          : before.tickInBar + 1 - (beatLengths(before.bar.meter).at(-1) ?? 0);
        target = before.bar.start + Math.max(0, lastBeat);
      }
    } else if (e.key === 'Home') target = 0;
    else if (e.key === 'End') target = timeline.totalTicks - 1;
    else if (e.key === 'Enter') {
      const here = item.events.filter((ev) => ev.start <= now).at(-1);
      select(
        here
          ? { type: 'event', sectionId: item.section.id, id: here.event.id }
          : { type: 'section', id: item.section.id },
      );
    } else return;
    e.preventDefault();
    if (target !== null) void seek(target);
  };

  const [from, to] = [view.left - 200, view.left + view.width + 200];
  const visible = timeline.items.filter(
    (i) => (i.start + i.length) * scale >= from && i.start * scale <= to,
  );
  const [first, last] = [loop && timeline.items[loop.from], loop && timeline.items[loop.to]];
  const selectedEvent = selection?.type === 'event' ? selection.id : null;

  return (
    <section aria-label={t('timeline.title')} className="flex h-full min-h-0 flex-col">
      <div className="flex items-center justify-between px-3 py-1">
        <h2 className="text-sm font-semibold">
          {t('timeline.title')}{' '}
          <span className="font-normal text-muted">{doc && activePath(doc).name}</span>
        </h2>
        <div className="flex">
          <IconButton
            icon={ZoomOut}
            label={t('timeline.zoomOut')}
            disabled={zoom === 0}
            onClick={() => setZoom(zoom - 1)}
          />
          <IconButton
            icon={ZoomIn}
            label={t('timeline.zoomIn')}
            disabled={zoom === ZOOMS.length - 1}
            onClick={() => setZoom(zoom + 1)}
          />
        </div>
      </div>
      <div
        ref={scroller}
        role="group"
        tabIndex={0}
        aria-label={t('timeline.keys')}
        onKeyDown={onKeyDown}
        className={cx(
          'min-h-0 flex-1 overflow-x-auto overflow-y-hidden px-3',
          timeline.items.length === 0 && 'grid place-items-center',
        )}
      >
        {timeline.items.length === 0 ? (
          <p className="text-sm text-muted">{t('timeline.empty')}</p>
        ) : (
          <svg
            width={timeline.totalTicks * scale + 40}
            height={HEIGHT}
            className="block overflow-visible select-none"
            onClick={(e) => {
              const x = e.clientX - e.currentTarget.getBoundingClientRect().left;
              const tick = Math.min(x / scale, timeline.totalTicks - 1);
              const place = locate(timeline, tick);
              if (!place) return;
              const beats = beatLengths(place.bar.meter).slice(0, place.beat);
              const beat = place.bar.measure < 0 ? 0 : beats.reduce((a, b) => a + b, 0);
              select({ type: 'section', id: place.item.section.id });
              void seek(place.bar.start + beat);
            }}
          >
            {first && last && (
              <rect
                x={first.start * scale}
                y={0}
                width={(last.start + last.length - first.start) * scale}
                height={HEIGHT}
                fill="var(--playhead)"
                opacity={0.12}
              />
            )}
            {visible.map((item) => (
              <Item key={item.stepIndex} item={item} scale={scale} selectedEvent={selectedEvent} />
            ))}
            <g ref={playhead} aria-hidden>
              <line y1={0} y2={HEIGHT} stroke="var(--playhead)" strokeWidth={2.5} />
              <path d="M-6,0 h12 l-6,8 z" fill="var(--playhead)" />
            </g>
          </svg>
        )}
      </div>
    </section>
  );
}
