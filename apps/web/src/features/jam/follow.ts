// SPDX-License-Identifier: Apache-2.0
/** Where the band is, worked out from the last thing the server said. */
import type { JamPosition, JamState } from '@musical-sketch/shared-types';
import {
  locate,
  positionToTick,
  secondsToTick,
  tickToSeconds,
  type Timeline,
} from '@musical-sketch/timeline-engine';

/** Tick at server time `now`, or null if the state does not fit this arrangement. */
export function followTick(timeline: Timeline, state: JamState, now: number): number | null {
  const { position, loop } = state;
  const at = { measure: position.measure, tick: position.tick };
  const start = positionToTick(timeline, position.step_index, at);
  if (start === null) return null;
  if (state.status !== 'playing') return start;
  // The report may be from a moment ahead of our clock estimate; never run backwards.
  const elapsed = Math.max(0, now - Date.parse(state.anchor)) / 1000;
  let seconds = tickToSeconds(timeline, start) + elapsed * state.tempo_scale;
  const first = loop && timeline.items.find((i) => i.stepIndex === loop.from_step);
  const last = loop && timeline.items.find((i) => i.stepIndex === loop.to_step);
  if (first && last) {
    const from = tickToSeconds(timeline, first.start);
    const to = tickToSeconds(timeline, last.start + last.length);
    // A loop behind the playhead has no effect until the director goes back into it.
    if (tickToSeconds(timeline, start) < to && seconds >= to) {
      seconds = from + ((seconds - from) % (to - from));
    }
  }
  return Math.min(secondsToTick(timeline, seconds), timeline.totalTicks - 1);
}

export function positionAt(timeline: Timeline, tick: number): JamPosition | null {
  const place = locate(timeline, tick);
  return (
    place && {
      step_index: place.item.stepIndex,
      section_id: place.item.section.id,
      measure: place.bar.measure,
      tick: place.tickInBar,
    }
  );
}

/**
 * Estimates how far the server's clock is ahead of ours. The exchange with the
 * shortest round trip is the most trustworthy; old ones expire with drift.
 */
export class ClockEstimate {
  private samples: { offset: number; roundTrip: number }[] = [];
  add(sentAt: number, receivedAt: number, serverTime: number) {
    const roundTrip = receivedAt - sentAt;
    if (roundTrip < 0) return;
    this.samples.push({ offset: serverTime - (sentAt + receivedAt) / 2, roundTrip });
    if (this.samples.length > 12) this.samples.shift();
  }
  get offset(): number {
    const best = this.samples.reduce<(typeof this.samples)[number] | null>(
      (a, b) => (a && a.roundTrip <= b.roundTrip ? a : b),
      null,
    );
    return best?.offset ?? 0;
  }
}
