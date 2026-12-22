// SPDX-License-Identifier: Apache-2.0

/** Everything the engine needs, in seconds. It knows nothing about bars or chords. */
export interface PlaybackScore {
  duration: number;
  clicks: ClickEvent[];
  pads: PadEvent[];
}
export type ClickLevel = 'accent' | 'beat' | 'subdivision';
export interface ClickEvent {
  time: number;
  level: ClickLevel;
}
export interface PadEvent {
  time: number;
  end: number;
  /** MIDI note numbers. */
  notes: number[];
}
export interface LoopRange {
  start: number;
  end: number;
}

export const CLICK_SOUNDS = ['click', 'wood', 'beep'] as const;
export type ClickSound = (typeof CLICK_SOUNDS)[number];
export const PAD_SOUNDS = ['warm', 'bright', 'dark', 'soft', 'ambient', 'drone'] as const;
export type PadSound = (typeof PAD_SOUNDS)[number];

export type ChannelName = 'metronome' | 'pad';
export interface ChannelSettings {
  volume: number;
  muted: boolean;
  /** -1 left, 0 centre, 1 right. */
  pan: number;
}

export type EngineStatus =
  /** No AudioContext yet: browsers require a user gesture first. */
  | 'idle'
  | 'running'
  /** The browser or operating system paused audio (call, lock screen, device loss). */
  | 'interrupted'
  | 'unavailable';

export interface OutputDevice {
  id: string;
  label: string;
}
