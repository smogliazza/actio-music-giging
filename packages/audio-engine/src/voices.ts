// SPDX-License-Identifier: Apache-2.0
import type { PadSample } from './sample';
import type { ClickLevel, ClickSound, PadSound } from './types';

/** A sound that has been handed to the audio clock and can still be cancelled. */
export interface ScheduledVoice {
  end: number;
  stop(at: number): void;
}

const CLICKS: Record<ClickSound, { type: OscillatorType; pitch: number; decay: number }> = {
  click: { type: 'square', pitch: 1500, decay: 0.03 },
  wood: { type: 'triangle', pitch: 900, decay: 0.06 },
  beep: { type: 'sine', pitch: 1000, decay: 0.09 },
};
const LEVELS: Record<ClickLevel, { pitch: number; gain: number }> = {
  accent: { pitch: 1.5, gain: 1 },
  beat: { pitch: 1, gain: 0.65 },
  subdivision: { pitch: 0.8, gain: 0.28 },
};

export function playClick(
  context: BaseAudioContext,
  output: AudioNode,
  at: number,
  sound: ClickSound,
  level: ClickLevel,
): ScheduledVoice {
  const { type, pitch, decay } = CLICKS[sound];
  const oscillator = context.createOscillator();
  const envelope = context.createGain();
  oscillator.type = type;
  oscillator.frequency.setValueAtTime(pitch * LEVELS[level].pitch, at);
  envelope.gain.setValueAtTime(LEVELS[level].gain * 0.5, at);
  envelope.gain.exponentialRampToValueAtTime(0.0001, at + decay);
  oscillator.connect(envelope).connect(output);
  oscillator.start(at);
  oscillator.stop(at + decay + 0.01);
  return {
    end: at + decay,
    stop: (when) => {
      oscillator.stop(when);
      envelope.disconnect();
    },
  };
}

interface PadShape {
  cutoff: number;
  attack: number;
  release: number;
  gain: number;
  reverb: number;
}
interface PadPreset extends PadShape {
  type: OscillatorType;
  detune: number;
}
/** Leaves a recording's own tone alone. */
const SAMPLE_SHAPE: PadShape = {
  cutoff: 18_000,
  attack: 0.08,
  release: 0.6,
  gain: 0.4,
  reverb: 0.1,
};
const PADS: Record<PadSound, PadPreset> = {
  warm: {
    type: 'sawtooth',
    cutoff: 900,
    detune: 7,
    attack: 0.25,
    release: 0.6,
    gain: 0.16,
    reverb: 0.2,
  },
  bright: {
    type: 'sawtooth',
    cutoff: 3200,
    detune: 9,
    attack: 0.12,
    release: 0.5,
    gain: 0.11,
    reverb: 0.2,
  },
  dark: {
    type: 'triangle',
    cutoff: 480,
    detune: 5,
    attack: 0.4,
    release: 0.9,
    gain: 0.3,
    reverb: 0.25,
  },
  soft: { type: 'sine', cutoff: 2000, detune: 4, attack: 0.5, release: 1, gain: 0.22, reverb: 0.3 },
  ambient: {
    type: 'triangle',
    cutoff: 1500,
    detune: 12,
    attack: 1.2,
    release: 2.2,
    gain: 0.2,
    reverb: 0.8,
  },
  drone: {
    type: 'sawtooth',
    cutoff: 600,
    detune: 3,
    attack: 1,
    release: 1.5,
    gain: 0.16,
    reverb: 0.35,
  },
};

export const midiToFrequency = (note: number) => 440 * 2 ** ((note - 69) / 12);

export function playPad(
  context: BaseAudioContext,
  outputs: { dry: AudioNode; reverb: AudioNode },
  notes: readonly number[],
  at: number,
  end: number,
  sound: PadSound | PadSample,
): ScheduledVoice {
  const synth = typeof sound === 'string' ? PADS[sound] : null;
  const preset: PadShape = synth ?? SAMPLE_SHAPE;
  const filter = context.createBiquadFilter();
  const envelope = context.createGain();
  const send = context.createGain();
  filter.type = 'lowpass';
  filter.frequency.setValueAtTime(preset.cutoff, at);
  send.gain.setValueAtTime(preset.reverb, at);
  filter.connect(envelope).connect(outputs.dry);
  envelope.connect(send).connect(outputs.reverb);

  // Short chords still get a full fade in and out, only quicker.
  const attack = Math.min(preset.attack, (end - at) / 2);
  const level = preset.gain / Math.sqrt(Math.max(1, notes.length));
  envelope.gain.setValueAtTime(0, at);
  envelope.gain.linearRampToValueAtTime(level, at + attack);
  const finish = end + preset.release;
  if (Number.isFinite(end)) {
    envelope.gain.setValueAtTime(level, end);
    envelope.gain.linearRampToValueAtTime(0, finish);
  }

  const sources: AudioScheduledSourceNode[] = [];
  const add = (source: AudioScheduledSourceNode) => {
    source.connect(filter);
    source.start(at);
    if (Number.isFinite(finish)) source.stop(finish);
    sources.push(source);
  };
  for (const note of notes) {
    if (typeof sound !== 'string') {
      const source = context.createBufferSource();
      source.buffer = sound.buffer;
      source.playbackRate.setValueAtTime(2 ** ((note - sound.root) / 12), at);
      source.loop = true;
      source.loopStart = sound.loopStart;
      source.loopEnd = sound.buffer.duration;
      add(source);
    } else if (synth) {
      for (const detune of [-synth.detune, synth.detune]) {
        const oscillator = context.createOscillator();
        oscillator.type = synth.type;
        oscillator.frequency.setValueAtTime(midiToFrequency(note), at);
        oscillator.detune.setValueAtTime(detune, at);
        add(oscillator);
      }
    }
  }
  return {
    end: finish,
    stop: (when) => {
      const fade = 0.08;
      envelope.gain.cancelScheduledValues(when);
      envelope.gain.setTargetAtTime(0, when, fade / 4);
      for (const source of sources) source.stop(Math.max(when, at) + fade);
    },
  };
}

/** Synthesised impulse response, so no sample has to be downloaded. */
export function createReverb(context: BaseAudioContext): ConvolverNode {
  const seconds = 2.4;
  const length = Math.floor(context.sampleRate * seconds);
  const buffer = context.createBuffer(2, length, context.sampleRate);
  for (let channel = 0; channel < 2; channel++) {
    const data = buffer.getChannelData(channel);
    for (let i = 0; i < length; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / length) ** 3;
  }
  const convolver = context.createConvolver();
  convolver.buffer = buffer;
  return convolver;
}
