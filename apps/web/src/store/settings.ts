// SPDX-License-Identifier: Apache-2.0
import type {
  ChannelSettings,
  ClickLevel,
  ClickSound,
  PadSound,
} from '@musical-sketch/audio-engine';
import type { NotationSystem } from '@musical-sketch/notation-engine';
import { create } from 'zustand';
import { persist } from 'zustand/middleware';

export type Subdivision = 'none' | 'eighth' | 'triplet' | 'sixteenth';
export type PadMode = 'chord' | 'section' | 'continuous' | 'manual';
export type AccentLevel = ClickLevel | 'silent';

export interface MetronomeSettings {
  enabled: boolean;
  sound: ClickSound;
  subdivision: Subdivision;
  /** Level per beat; beats past the end use a plain click. */
  accents: AccentLevel[];
  countInBars: 0 | 1 | 2;
}
export interface PadSettings {
  enabled: boolean;
  sound: PadSound;
  /** An imported sound that replaces `sound`. */
  sampleId?: string | undefined;
  mode: PadMode;
}

/** Preferences of this device. None of it belongs to a diagram. */
export interface Settings {
  notation: NotationSystem;
  seventhSyllable: 'Si' | 'Ti';
  theme: 'light' | 'dark' | 'system';
  metronome: MetronomeSettings;
  pad: PadSettings;
  master: number;
  channels: { metronome: ChannelSettings; pad: ChannelSettings };
  outputId: string;
}

export const useSettings = create<Settings>()(
  persist(
    (): Settings => ({
      notation: 'american',
      seventhSyllable: 'Si',
      theme: 'system',
      metronome: {
        enabled: true,
        sound: 'click',
        subdivision: 'none',
        accents: ['accent'],
        countInBars: 0,
      },
      pad: { enabled: false, sound: 'warm', mode: 'chord' },
      master: 0.8,
      channels: {
        metronome: { volume: 0.8, muted: false, pan: 0 },
        pad: { volume: 0.6, muted: false, pan: 0 },
      },
      outputId: '',
    }),
    {
      name: 'musical-sketch-settings',
      version: 1,
      // Device IDs can change between visits; start from the default output.
      partialize: ({ outputId: _, ...rest }) => ({ ...rest, outputId: '' }),
    },
  ),
);

export const updateSettings = useSettings.setState;
