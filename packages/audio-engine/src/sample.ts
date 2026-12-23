// SPDX-License-Identifier: Apache-2.0

/** A recording prepared for use as a pad: it can sound for any length of time. */
export interface PadSample {
  buffer: AudioBuffer;
  /** Seconds. Playback repeats from here to the end of the buffer. */
  loopStart: number;
  /** MIDI note that the recording sounds at its original speed. */
  root: number;
}

export const SAMPLE_LIMITS = { bytes: 10_485_760, seconds: 30 } as const;

export class SampleError extends Error {
  constructor(readonly code: 'too-large' | 'too-long' | 'unreadable' | 'silent') {
    super(`Sample refused: ${code}`);
  }
}

/**
 * Edits the samples in place so that the end flows into `loopStart` without a
 * click, and brings the peak to full scale so that every import is equally
 * loud. Returns the loop start as a sample index.
 */
export function makeLoopable(channels: readonly Float32Array[], sampleRate: number): number {
  const length = channels[0]?.length ?? 0;
  let peak = 0;
  for (const data of channels) for (const value of data) peak = Math.max(peak, Math.abs(value));
  if (peak < 0.001) throw new SampleError('silent');
  // The tail fades out while the head, up to the loop start, fades in under it.
  const fade = Math.floor(Math.min(length / 3, sampleRate));
  for (const data of channels) {
    for (let i = 0; i < length; i++) data[i] = (data[i] ?? 0) / peak;
    for (let i = 0; i < fade; i++) {
      const angle = ((i + 1) / fade) * (Math.PI / 2);
      const tail = length - fade + i;
      const mixed = (data[tail] ?? 0) * Math.cos(angle) + (data[i] ?? 0) * Math.sin(angle);
      data[tail] = Math.max(-1, Math.min(1, mixed));
    }
  }
  return fade;
}
