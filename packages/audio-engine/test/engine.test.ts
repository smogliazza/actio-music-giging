// SPDX-License-Identifier: Apache-2.0
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AudioEngine,
  SAMPLE_LIMITS,
  makeLoopable,
  type EngineEnvironment,
  type PlaybackScore,
} from '../src';

/** Records what the engine asks of Web Audio; time moves only when a test says so. */
class FakeParam {
  value = 0;
  targets: number[] = [];
  setValueAtTime = (value: number) => {
    this.value = value;
    return this;
  };
  linearRampToValueAtTime = () => this;
  exponentialRampToValueAtTime = () => this;
  cancelScheduledValues = () => this;
  setTargetAtTime = (value: number) => {
    this.targets.push(value);
    return this;
  };
}
class FakeNode {
  gain = new FakeParam();
  pan = new FakeParam();
  frequency = new FakeParam();
  detune = new FakeParam();
  playbackRate = new FakeParam();
  loop = false;
  loopStart = 0;
  loopEnd = 0;
  threshold = new FakeParam();
  ratio = new FakeParam();
  type = '';
  buffer: unknown = null;
  started: number | null = null;
  stopped: number | null = null;
  connect = (next: FakeNode) => next;
  disconnect = () => undefined;
  start = (at: number) => void (this.started = at);
  stop = (at: number) => void (this.stopped = at);
}
class FakeContext {
  currentTime = 0;
  sampleRate = 100;
  state: string = 'suspended';
  destination = new FakeNode();
  oscillators: FakeNode[] = [];
  sources: FakeNode[] = [];
  panners: FakeNode[] = [];
  gains: FakeNode[] = [];
  sinks: string[] = [];
  failSink = false;
  private listener: () => void = () => undefined;
  addEventListener = (_: string, listener: () => void) => void (this.listener = listener);
  resume = async () => this.setState('running');
  close = async () => this.setState('closed');
  setState(state: string) {
    this.state = state;
    this.listener();
  }
  createGain = () => this.keep(this.gains);
  createStereoPanner = () => this.keep(this.panners);
  createOscillator = () => this.keep(this.oscillators);
  createBufferSource = () => this.keep(this.sources);
  createBiquadFilter = () => new FakeNode();
  createConvolver = () => new FakeNode();
  createDynamicsCompressor = () => new FakeNode();
  createBuffer = (_: number, length: number) => ({
    getChannelData: () => new Float32Array(length),
  });
  setSinkId = async (id: string) => {
    if (this.failSink && id !== '') throw new Error('gone');
    this.sinks.push(id);
  };
  private keep(list: FakeNode[]) {
    const node = new FakeNode();
    list.push(node);
    return node;
  }
}

/** One byte of file is one sample at 100 Hz; an empty file cannot be decoded. */
function recording(data: ArrayBuffer): AudioBuffer {
  if (data.byteLength === 0) throw new Error('not audio');
  const samples = Float32Array.from(new Uint8Array(data), (v) => v / 255);
  return {
    sampleRate: 100,
    numberOfChannels: 1,
    duration: samples.length / 100,
    getChannelData: () => samples,
  } as unknown as AudioBuffer;
}

let context: FakeContext;
let wake: (() => void) | null;
let hidden: boolean;
let engine: AudioEngine;

beforeEach(() => {
  context = new FakeContext();
  wake = null;
  hidden = false;
  const environment: EngineEnvironment = {
    createContext: () => context as unknown as AudioContext,
    setInterval: (callback) => {
      wake = callback;
      return 1;
    },
    clearInterval: () => void (wake = null),
    isHidden: () => hidden,
    mediaDevices: undefined,
    decode: async (data) => recording(data),
  };
  engine = new AudioEngine(environment);
});

function run(seconds: number, step = 0.05) {
  const target = context.currentTime + seconds;
  while (context.currentTime < target - 1e-9) {
    context.currentTime = Math.min(target, context.currentTime + step);
    wake?.();
  }
}
const clicks = (count: number, gap = 0.5): PlaybackScore => ({
  duration: count * gap,
  clicks: Array.from({ length: count }, (_, i) => ({ time: i * gap, level: 'beat' as const })),
  pads: [],
});
const starts = () => context.oscillators.map((o) => Number(o.started?.toFixed(3)));

describe('scheduling', () => {
  it('queues each click once, on the audio clock and ahead of time', async () => {
    await engine.start(clicks(4), { from: 0 });
    expect(starts()).toEqual([0.08]);
    run(1.9);
    expect(starts()).toEqual([0.08, 0.58, 1.08, 1.58]);
  });

  it('does not depend on the timer being punctual', async () => {
    hidden = true;
    await engine.start(clicks(20), { from: 0 });
    run(6, 1);
    const times = starts();
    for (const [i, time] of times.entries()) expect(time).toBeCloseTo(0.08 + i * 0.5, 3);
    expect(times.length).toBeGreaterThan(12);
  });

  it('starts from the middle and reports the position', async () => {
    await engine.start(clicks(8), { from: 1.25 });
    run(0.58);
    expect(starts()[0]).toBeCloseTo(0.08 + 0.25, 3);
    expect(engine.position()).toBeCloseTo(1.75, 3);
  });

  it('loops without a gap', async () => {
    await engine.start(clicks(8), { from: 0, loop: { start: 0, end: 1 } });
    run(3);
    const times = starts();
    for (const [i, time] of times.entries()) expect(time).toBeCloseTo(0.08 + i * 0.5, 3);
    expect(engine.position()).toBeCloseTo((3 - 0.08) % 1, 3);
  });

  it('holds the position during the count-in', async () => {
    await engine.start(clicks(4), { from: 0.5, countIn: clicks(4) });
    run(1);
    expect(engine.position()).toBe(0.5);
    expect(engine.countInRemaining()).toBeCloseTo(1.08, 3);
    run(1.5);
    expect(engine.countInRemaining()).toBe(0);
    expect(engine.position()).toBeCloseTo(0.92, 3);
  });

  it('announces the end once', async () => {
    const ended = vi.fn();
    engine.onEnded = ended;
    await engine.start(clicks(2), { from: 0 });
    run(3);
    expect(ended).toHaveBeenCalledTimes(1);
    expect(engine.isPlaying).toBe(false);
    expect(engine.position()).toBeNull();
  });

  it('cancels sounds that were queued but not yet heard', async () => {
    await engine.start(clicks(4), { from: 0 });
    engine.stop();
    expect(context.oscillators[0]?.stopped).toBe(0);
    expect(wake).toBeNull();
  });

  it('picks up a pad that is already sounding', async () => {
    const pads = [{ time: 0, end: 4, notes: [60] }];
    await engine.start({ duration: 4, clicks: [], pads }, { from: 2 });
    expect(starts()).toEqual([0.08, 0.08]);
  });
});

describe('lifecycle', () => {
  it('is idle until used, and reports interruption and recovery', async () => {
    const seen: string[] = [];
    engine.subscribe(() => seen.push(engine.status));
    expect(engine.status).toBe('idle');
    await engine.start(clicks(40), { from: 0 });
    context.setState('interrupted');
    const before = context.oscillators.length;
    run(1);
    expect(context.oscillators).toHaveLength(before);
    await engine.activate();
    expect(seen).toEqual(['running', 'interrupted', 'running']);
  });

  it('reports audio as unavailable instead of throwing', async () => {
    const broken = new AudioEngine({
      createContext: () => {
        throw new Error('no audio');
      },
      setInterval: () => 0,
      clearInterval: () => undefined,
      isHidden: () => false,
      mediaDevices: undefined,
      decode: () => Promise.reject(new Error('no audio')),
    });
    expect(await broken.start(clicks(1), { from: 0 })).toBe(false);
    expect(broken.status).toBe('unavailable');
  });
});

describe('mixer and output', () => {
  it('applies settings made before and after activation', async () => {
    engine.setChannel('metronome', { volume: 0.5, muted: false, pan: -1 });
    await engine.activate();
    const [master, metronome] = context.gains;
    expect(metronome?.gain.value).toBe(0.5);
    expect(context.panners[0]?.pan.value).toBe(-1);
    engine.setChannel('metronome', { volume: 0.5, muted: true, pan: 1 });
    engine.setMaster(0.3);
    expect(metronome?.gain.targets).toEqual([0]);
    expect(context.panners[0]?.pan.targets).toEqual([1]);
    expect(master?.gain.targets).toEqual([0.3]);
  });

  it('falls back to the default output when a device disappears', async () => {
    expect(await engine.selectOutput('interface')).toBe(true);
    context.failSink = true;
    expect(await engine.selectOutput('unplugged')).toBe(false);
    expect(context.sinks).toEqual(['interface', '']);
  });
});

describe('imported sounds', () => {
  const file = (length: number, value = 100) => new Uint8Array(length).fill(value).buffer;

  it('joins the end to the loop start without a jump', () => {
    // Head and tail are at opposite extremes: the worst case for a click.
    const wave = Float32Array.from({ length: 900 }, (_, i) => Math.cos((i / 900) * Math.PI) * 0.2);
    const start = makeLoopable([wave], 100);
    expect(start).toBe(100);
    expect(Math.max(...wave.map(Math.abs))).toBeCloseTo(1, 5);
    const seam = Math.abs((wave.at(-1) ?? 0) - (wave[start] ?? 0));
    expect(seam).toBeLessThan(0.01);
    for (let i = 1; i < wave.length; i++) {
      expect(Math.abs((wave[i] ?? 0) - (wave[i - 1] ?? 0))).toBeLessThan(0.05);
    }
  });

  it('plays each note at its own speed and keeps sounding until the chord ends', async () => {
    engine.setSample(await engine.prepareSample(file(300), 60));
    const score = { duration: 10, clicks: [], pads: [{ time: 0, end: 8, notes: [60, 72, 67] }] };
    await engine.start(score, { from: 0 });
    expect(context.oscillators).toHaveLength(0);
    expect(context.sources.map((s) => s.playbackRate.value)).toEqual([1, 2, 2 ** (7 / 12)]);
    const [first] = context.sources;
    expect([first?.loop, first?.loopStart, first?.loopEnd]).toEqual([true, 1, 3]);
    expect(first?.stopped).toBeGreaterThan(8);
    engine.setSample(null);
    await engine.holdPad([60]);
    expect(context.oscillators.length).toBeGreaterThan(0);
  });

  it.each([
    ['too-large', new ArrayBuffer(SAMPLE_LIMITS.bytes + 1)],
    ['too-long', file(SAMPLE_LIMITS.seconds * 100 + 1)],
    ['unreadable', file(0)],
    ['silent', file(100, 0)],
  ])('refuses a file that is %s', async (code, data) => {
    await expect(engine.prepareSample(data, 60)).rejects.toMatchObject({ code });
  });
});
