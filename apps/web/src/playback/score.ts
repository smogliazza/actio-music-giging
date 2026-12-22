// SPDX-License-Identifier: Apache-2.0
/** Turns a timeline into the plain, timed score that the audio engine plays. */
import type { ClickEvent, PadEvent, PlaybackScore } from '@musical-sketch/audio-engine';
import { makeChord, voiceChord } from '@musical-sketch/music-engine';
import { TICKS_PER_QUARTER, type Key, type Swing } from '@musical-sketch/shared-types';
import {
  barTicks,
  beatLengths,
  isTimedChord,
  secondsPerTick,
  swingOffset,
  tickToSeconds,
  type Bar,
  type Timeline,
} from '@musical-sketch/timeline-engine';
import type { MetronomeSettings, PadSettings, Subdivision } from '../store/settings';

const SUBDIVISION_TICKS: Record<Subdivision, number> = {
  none: Infinity,
  eighth: TICKS_PER_QUARTER / 2,
  triplet: TICKS_PER_QUARTER / 3,
  sixteenth: TICKS_PER_QUARTER / 4,
};

interface TickClick {
  tick: number;
  level: ClickEvent['level'];
}

function barClicks(bar: Bar, settings: MetronomeSettings, swing: Swing | null): TickClick[] {
  const clicks: TickClick[] = [];
  // A pickup holds only the end of a bar, so its first clicks are skipped.
  const skipped = barTicks(bar.meter) - bar.length;
  const step = SUBDIVISION_TICKS[settings.subdivision];
  let start = 0;
  for (const [beat, length] of beatLengths(bar.meter).entries()) {
    const level = settings.accents[beat] ?? 'beat';
    if (level !== 'silent' && start >= skipped) clicks.push({ tick: start - skipped, level });
    for (let offset = step; offset < length; offset += step) {
      const at = start + offset;
      if (at < skipped) continue;
      const swung = start + swingOffset(offset, length, swing);
      clicks.push({ tick: swung - skipped, level: 'subdivision' });
    }
    start += length;
  }
  return clicks;
}

const droneNotes = (key: Key) => voiceChord(makeChord(key.tonic, { quality: 'power' }));

export function buildScore(
  timeline: Timeline,
  options: {
    metronome: MetronomeSettings;
    pad: PadSettings;
    swing: Swing | null;
    key: Key;
    /** 1 = written tempo. */
    tempoScale: number;
  },
): PlaybackScore {
  const { metronome, pad, swing, tempoScale } = options;
  const at = (tick: number) => tickToSeconds(timeline, tick) / tempoScale;
  const clicks: ClickEvent[] = metronome.enabled
    ? timeline.items.flatMap((item) =>
        item.bars.flatMap((bar) =>
          barClicks(bar, metronome, swing).map((c) => ({
            time: at(bar.start + c.tick),
            level: c.level,
          })),
        ),
      )
    : [];
  const pads: PadEvent[] = [];
  if (pad.enabled && timeline.totalTicks > 0) {
    if (pad.mode === 'continuous') {
      pads.push({ time: 0, end: at(timeline.totalTicks), notes: droneNotes(options.key) });
    }
    for (const item of timeline.items) {
      if (pad.mode === 'section') {
        const [time, end] = [at(item.start), at(item.start + item.length)];
        pads.push({ time, end, notes: droneNotes(item.key) });
      }
      if (pad.mode === 'chord') {
        for (const { event, start, length } of item.events.filter(isTimedChord)) {
          pads.push({ time: at(start), end: at(start + length), notes: voiceChord(event.chord) });
        }
      }
    }
  }
  return { duration: at(timeline.totalTicks), clicks, pads };
}

/** Full bars of clicks in the meter and tempo of the place where playback starts. */
export function buildCountIn(
  timeline: Timeline,
  tick: number,
  metronome: MetronomeSettings,
  tempoScale: number,
): PlaybackScore | null {
  if (metronome.countInBars === 0) return null;
  const item = timeline.items.findLast((i) => i.start <= tick);
  const bar = item?.bars.findLast((b) => b.start <= tick);
  const segment = timeline.tempoMap.findLast((s) => s.start <= tick);
  if (!bar || !segment) return null;
  const perTick = secondsPerTick(segment.tempo) / tempoScale;
  const length = barTicks(bar.meter);
  const full: Bar = { ...bar, measure: 0, start: 0, length };
  const clicks = Array.from({ length: metronome.countInBars }, (_, i) =>
    barClicks(full, { ...metronome, subdivision: 'none' }, null).map((c) => ({
      time: (i * length + c.tick) * perTick,
      level: c.level,
    })),
  ).flat();
  return { duration: metronome.countInBars * length * perTick, clicks, pads: [] };
}
