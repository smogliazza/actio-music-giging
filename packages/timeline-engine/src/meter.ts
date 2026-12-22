// SPDX-License-Identifier: Apache-2.0
import { TICKS_PER_QUARTER, type Meter, type Tempo } from '@musical-sketch/shared-types';

export const unitTicks = (meter: Meter) => (TICKS_PER_QUARTER * 4) / meter.denominator;
export const barTicks = (meter: Meter) => meter.numerator * unitTicks(meter);

/**
 * Lengths of the felt beats in one bar. Compound meters (6/8, 9/8, 12/8) are
 * grouped in threes; irregular eighth meters (7/8) in twos with a final three.
 */
export function beatLengths(meter: Meter): number[] {
  const unit = unitTicks(meter);
  const { numerator, denominator, grouping } = meter;
  if (grouping && grouping.reduce((a, b) => a + b, 0) === numerator) {
    return grouping.map((n) => n * unit);
  }
  if (denominator >= 8 && numerator > 3) {
    if (numerator % 3 === 0) return Array<number>(numerator / 3).fill(3 * unit);
    if (numerator % 2 === 1) {
      return [...Array<number>((numerator - 3) / 2).fill(2 * unit), 3 * unit];
    }
    return Array<number>(numerator / 2).fill(2 * unit);
  }
  return Array<number>(numerator).fill(unit);
}

export function beatAt(meter: Meter, tick: number): { beat: number; offset: number } {
  let start = 0;
  const beats = beatLengths(meter);
  for (const [beat, length] of beats.entries()) {
    if (tick < start + length) return { beat, offset: tick - start };
    start += length;
  }
  return { beat: beats.length - 1, offset: 0 };
}

const TEMPO_UNIT_TICKS: Record<Tempo['unit'], number> = {
  half: TICKS_PER_QUARTER * 2,
  'dotted-quarter': (TICKS_PER_QUARTER * 3) / 2,
  quarter: TICKS_PER_QUARTER,
  eighth: TICKS_PER_QUARTER / 2,
};

export const secondsPerTick = (tempo: Tempo) => 60 / (tempo.bpm * TEMPO_UNIT_TICKS[tempo.unit]);

export const formatMeter = (meter: Meter) => `${meter.numerator}/${meter.denominator}`;
