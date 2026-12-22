// SPDX-License-Identifier: Apache-2.0
/**
 * Projects one arrangement path onto musical time.
 *
 * Override precedence, highest first: event, section, global. An event-level
 * tempo or meter lasts until the end of its section, never beyond it.
 */
import type {
  ArrangementPath,
  ChordEvent,
  DiagramDocument,
  Key,
  Meter,
  MusicalEvent,
  Section,
  SectionPosition,
  Tempo,
} from '@musical-sketch/shared-types';
import { barTicks, beatAt, secondsPerTick, unitTicks } from './meter';

export interface Bar {
  /** 0-based within the section; -1 is the pickup. */
  measure: number;
  /** Relative to the section start in `sectionBars`, absolute in a timeline. */
  start: number;
  length: number;
  meter: Meter;
}

export function sectionBars(section: Section, globalMeter: Meter): Bar[] {
  const bars: Bar[] = [];
  let meter = section.meter ?? globalMeter;
  let start = 0;
  if (section.pickupTicks > 0) {
    bars.push({ measure: -1, start, length: section.pickupTicks, meter });
    start += section.pickupTicks;
  }
  const changes = new Map<number, Meter>();
  for (const event of section.events) {
    if (event.kind === 'meter') changes.set(event.at.measure, event.meter);
  }
  for (let measure = 0; measure < section.measures; measure++) {
    meter = changes.get(measure) ?? meter;
    const length = barTicks(meter);
    bars.push({ measure, start, length, meter });
    start += length;
  }
  return bars;
}

/** Tick from the section start, or null when the position lies outside the section. */
export function sectionTick(bars: readonly Bar[], at: SectionPosition): number | null {
  const bar = bars.find((b) => b.measure === at.measure);
  return bar && at.tick < bar.length ? bar.start + at.tick : null;
}

export interface TimedEvent {
  event: MusicalEvent;
  start: number;
  /** 0 for point events such as markers. */
  length: number;
}
export interface TimedChord extends TimedEvent {
  event: ChordEvent;
}
export const isTimedChord = (timed: TimedEvent): timed is TimedChord =>
  timed.event.kind === 'chord';

export interface TimelineItem {
  stepIndex: number;
  section: Section;
  /** Which time this section is heard, starting at 1. */
  pass: number;
  key: Key;
  start: number;
  length: number;
  bars: Bar[];
  events: TimedEvent[];
}

export interface TempoSegment {
  start: number;
  seconds: number;
  tempo: Tempo;
}

export interface Timeline {
  items: TimelineItem[];
  tempoMap: TempoSegment[];
  totalTicks: number;
  totalSeconds: number;
}

export function buildTimeline(doc: DiagramDocument, path: ArrangementPath): Timeline {
  const sections = new Map(doc.sections.map((s) => [s.id, s]));
  const passes = new Map<string, number>();
  const items: TimelineItem[] = [];
  const tempi: { start: number; tempo: Tempo }[] = [];
  let cursor = 0;

  for (const [stepIndex, step] of path.steps.entries()) {
    const section = sections.get(step.sectionId);
    if (!section) continue;
    const pass = (passes.get(section.id) ?? 0) + 1;
    passes.set(section.id, pass);
    const relative = sectionBars(section, doc.meter);
    const last = relative.at(-1);
    const length = last ? last.start + last.length : 0;
    const start = cursor;
    tempi.push({ start, tempo: section.tempo ?? doc.tempo });

    const located = section.events
      .flatMap((event) => {
        const tick = sectionTick(relative, event.at);
        return tick === null ? [] : [{ event, tick }];
      })
      .sort((a, b) => a.tick - b.tick);
    for (const { event, tick } of located) {
      if (event.kind === 'tempo') tempi.push({ start: start + tick, tempo: event.tempo });
    }
    const events = located.map(({ event, tick }): TimedEvent => {
      const limit = length - tick;
      let eventLength = 0;
      if (event.kind === 'chord') {
        const next = located.find((o) => o.event.kind === 'chord' && o.tick > tick);
        const available = next ? next.tick - tick : limit;
        eventLength = Math.min(event.durationTicks ?? available, available);
      } else if (event.kind === 'phrase') {
        eventLength = Math.min(event.durationTicks ?? limit, limit);
      }
      return { event, start: start + tick, length: eventLength };
    });

    items.push({
      stepIndex,
      section,
      pass,
      key: section.key ?? doc.key,
      start,
      length,
      bars: relative.map((b) => ({ ...b, start: b.start + start })),
      events,
    });
    cursor += length;
  }

  const tempoMap: TempoSegment[] = [];
  for (const { start, tempo } of tempi) {
    const previous = tempoMap.at(-1);
    if (previous && previous.start === start) {
      previous.tempo = tempo;
      continue;
    }
    const seconds = previous
      ? previous.seconds + (start - previous.start) * secondsPerTick(previous.tempo)
      : 0;
    tempoMap.push({ start, seconds, tempo });
  }
  const timeline = { items, tempoMap, totalTicks: cursor, totalSeconds: 0 };
  return { ...timeline, totalSeconds: tickToSeconds(timeline, cursor) };
}

/** Last entry whose value is <= target; entries are sorted. */
function lastAtOrBefore<T>(list: readonly T[], target: number, value: (entry: T) => number) {
  let low = 0;
  let high = list.length - 1;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    const entry = list[middle];
    if (entry !== undefined && value(entry) <= target) low = middle;
    else high = middle - 1;
  }
  return list[low];
}

export function tickToSeconds(timeline: Pick<Timeline, 'tempoMap'>, tick: number): number {
  const segment = lastAtOrBefore(timeline.tempoMap, tick, (s) => s.start);
  return segment ? segment.seconds + (tick - segment.start) * secondsPerTick(segment.tempo) : 0;
}

/** Fractional: callers round for display, never when storing a position. */
export function secondsToTick(timeline: Pick<Timeline, 'tempoMap'>, seconds: number): number {
  const segment = lastAtOrBefore(timeline.tempoMap, seconds, (s) => s.seconds);
  return segment ? segment.start + (seconds - segment.seconds) / secondsPerTick(segment.tempo) : 0;
}

export interface Location {
  item: TimelineItem;
  bar: Bar;
  /** 0-based. */
  beat: number;
  /** Sixteenth-note slot within the beat, 0-based. */
  subdivision: number;
  tickInBar: number;
}

export function locate(timeline: Timeline, tick: number): Location | null {
  const clamped = Math.max(0, Math.min(Math.floor(tick), timeline.totalTicks - 1));
  const item = lastAtOrBefore(timeline.items, clamped, (i) => i.start);
  const bar = item && lastAtOrBefore(item.bars, clamped, (b) => b.start);
  if (!item || !bar) return null;
  const tickInBar = clamped - bar.start;
  // A pickup is counted against the end of a full bar, as players count it.
  const counted = bar.measure === -1 ? barTicks(bar.meter) - bar.length + tickInBar : tickInBar;
  const { beat, offset } = beatAt(bar.meter, counted);
  const sixteenth = Math.min(240, unitTicks(bar.meter));
  return { item, bar, beat, subdivision: Math.floor(offset / sixteenth), tickInBar };
}

export function positionToTick(
  timeline: Timeline,
  stepIndex: number,
  at: SectionPosition,
): number | null {
  const item = timeline.items.find((i) => i.stepIndex === stepIndex);
  return item ? sectionTick(item.bars, at) : null;
}

export interface Glance {
  location: Location;
  chord: TimedChord | null;
  nextChord: TimedChord | null;
  nextItem: TimelineItem | null;
  /** The next cue, marker or instruction still ahead within this section. */
  nextCue: TimedEvent | null;
}

/** What a performer needs right now and next. */
export function glance(timeline: Timeline, tick: number): Glance | null {
  const location = locate(timeline, tick);
  if (!location) return null;
  const { item } = location;
  const position = Math.max(0, Math.floor(tick));
  const nextItem = timeline.items[timeline.items.indexOf(item) + 1] ?? null;
  const chords = item.events.filter(isTimedChord);
  return {
    location,
    chord: chords.findLast((c) => c.start <= position && position < c.start + c.length) ?? null,
    nextChord:
      chords.find((c) => c.start > position) ?? nextItem?.events.find(isTimedChord) ?? null,
    nextItem,
    nextCue:
      item.events.find(
        (e) => e.start >= position && (e.event.kind === 'marker' || e.event.kind === 'instruction'),
      ) ?? null,
  };
}
