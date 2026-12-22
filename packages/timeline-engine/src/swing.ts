// SPDX-License-Identifier: Apache-2.0
import { TICKS_PER_QUARTER, type Swing } from '@musical-sketch/shared-types';

/**
 * Moves an offset within a beat to where it is played. Stored positions never
 * change. Beats that do not hold whole swung pairs (6/8, triplets) stay straight.
 */
export function swingOffset(offset: number, beatLength: number, swing: Swing | null): number {
  if (!swing || swing.percent === 50) return offset;
  const half = swing.unit === 'eighth' ? TICKS_PER_QUARTER / 2 : TICKS_PER_QUARTER / 4;
  const pair = half * 2;
  if (beatLength % pair !== 0) return offset;
  const start = Math.floor(offset / pair) * pair;
  const inside = offset - start;
  const long = (pair * swing.percent) / 100;
  return inside < half
    ? start + (inside * long) / half
    : start + long + ((inside - half) * (pair - long)) / half;
}
