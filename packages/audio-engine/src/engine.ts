// SPDX-License-Identifier: Apache-2.0
import { makeLoopable, SAMPLE_LIMITS, SampleError, type PadSample } from './sample';
import type {
  ChannelName,
  ChannelSettings,
  ClickSound,
  EngineStatus,
  LoopRange,
  OutputDevice,
  PadSound,
  PlaybackScore,
} from './types';
import { createReverb, playClick, playPad, type ScheduledVoice } from './voices';

/**
 * The timer only decides *when to queue* sounds; each sound is started by the
 * audio clock. The window is long enough to survive background-tab throttling,
 * which limits timers to about one per second.
 */
const WAKE_MS = 50;
const LOOKAHEAD_VISIBLE = 0.25;
const LOOKAHEAD_HIDDEN = 2.5;
/** Small lead so that the first beat is never scheduled in the past. */
const START_DELAY = 0.08;

export interface EngineEnvironment {
  createContext: () => AudioContext;
  setInterval: (callback: () => void, ms: number) => number;
  clearInterval: (id: number) => void;
  isHidden: () => boolean;
  mediaDevices: Pick<MediaDevices, 'enumerateDevices'> | undefined;
  decode: (data: ArrayBuffer) => Promise<AudioBuffer>;
}

const browserEnvironment: EngineEnvironment = {
  createContext: () => new AudioContext({ latencyHint: 'interactive' }),
  setInterval: (callback, ms) => window.setInterval(callback, ms),
  clearInterval: (id) => window.clearInterval(id),
  isHidden: () => document.hidden,
  mediaDevices: typeof navigator === 'undefined' ? undefined : navigator.mediaDevices,
  // An offline context decodes without waiting for a user gesture.
  decode: (data) => new OfflineAudioContext(2, 1, 44_100).decodeAudioData(data),
};

interface Graph {
  context: AudioContext;
  master: GainNode;
  reverb: AudioNode;
  channels: Record<ChannelName, { gain: GainNode; panner: StereoPannerNode }>;
}

interface Anchor {
  contextTime: number;
  songTime: number;
}

interface Playback {
  score: PlaybackScore;
  loop: LoopRange | null;
  /** Points where song time and audio-clock time are known to coincide. */
  anchors: Anchor[];
  /** Everything before this song position is already queued. */
  queued: Anchor;
  finished: boolean;
  timer: number;
}

/** AudioContext.setSinkId is not in every browser, nor in every type library. */
type SinkContext = AudioContext & { setSinkId?: (id: string) => Promise<void> };

export interface StartOptions {
  from: number;
  loop?: LoopRange | null;
  /** Clicks played before the song position starts moving. */
  countIn?: PlaybackScore | null;
}

export class AudioEngine {
  private graph: Graph | null = null;
  private playback: Playback | null = null;
  private voices: ScheduledVoice[] = [];
  private manualPad: ScheduledVoice | null = null;
  private currentStatus: EngineStatus = 'idle';
  private readonly listeners = new Set<() => void>();
  private clickSound: ClickSound = 'click';
  private padSound: PadSound = 'warm';
  private padSample: PadSample | null = null;
  private masterVolume = 0.8;
  private readonly channelSettings: Record<ChannelName, ChannelSettings> = {
    metronome: { volume: 0.8, muted: false, pan: 0 },
    pad: { volume: 0.6, muted: false, pan: 0 },
  };
  /** Called once when the song reaches its end without looping. */
  onEnded: (() => void) | null = null;

  constructor(private readonly environment: EngineEnvironment = browserEnvironment) {}

  get status(): EngineStatus {
    return this.currentStatus;
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };

  private setStatus(status: EngineStatus) {
    if (status === this.currentStatus) return;
    this.currentStatus = status;
    for (const listener of this.listeners) listener();
  }

  /** Must be called from a user gesture. Resolves to false when audio cannot run. */
  async activate(): Promise<boolean> {
    try {
      this.graph ??= this.buildGraph();
      if (this.graph.context.state !== 'running') await this.graph.context.resume();
      this.syncStatus();
      return this.graph.context.state === 'running';
    } catch {
      this.setStatus('unavailable');
      return false;
    }
  }

  private buildGraph(): Graph {
    const context = this.environment.createContext();
    const master = context.createGain();
    master.gain.value = this.masterVolume;
    // Protects ears and the mixing desk if both channels peak together.
    const limiter = context.createDynamicsCompressor();
    limiter.threshold.value = -6;
    limiter.ratio.value = 12;
    master.connect(limiter).connect(context.destination);

    const channel = (name: ChannelName) => {
      const { volume, muted, pan } = this.channelSettings[name];
      const gain = context.createGain();
      const panner = context.createStereoPanner();
      gain.gain.value = muted ? 0 : volume;
      panner.pan.value = pan;
      gain.connect(panner).connect(master);
      return { gain, panner };
    };
    const channels = { metronome: channel('metronome'), pad: channel('pad') };
    const reverb = createReverb(context);
    reverb.connect(channels.pad.gain);
    context.addEventListener('statechange', () => this.syncStatus());
    return { context, master, reverb, channels };
  }

  private syncStatus() {
    const state = this.graph?.context.state;
    if (state === 'running') this.setStatus('running');
    else if (state === 'closed') this.setStatus('unavailable');
    else if (state) this.setStatus('interrupted');
  }

  async start(score: PlaybackScore, options: StartOptions): Promise<boolean> {
    if (!(await this.activate()) || !this.graph) return false;
    this.stop();
    const { context } = this.graph;
    const { countIn = null, loop = null } = options;
    const begin = context.currentTime + START_DELAY;
    if (countIn) {
      for (const click of countIn.clicks) this.queueClick(begin + click.time, click.level);
    }
    const from = Math.max(0, Math.min(options.from, score.duration));
    const anchor = { contextTime: begin + (countIn?.duration ?? 0), songTime: from };
    this.playback = {
      score,
      loop: loop && loop.end > loop.start && from < loop.end ? loop : null,
      anchors: [anchor],
      queued: { ...anchor },
      finished: false,
      timer: this.environment.setInterval(() => this.tick(), WAKE_MS),
    };
    // Pads already sounding at this point are picked up mid-chord.
    for (const pad of score.pads) {
      if (pad.time < from && pad.end > from) {
        const end = Math.min(pad.end, this.playback.loop?.end ?? pad.end);
        this.queuePad(pad.notes, anchor.contextTime, anchor.contextTime + end - from);
      }
    }
    this.tick();
    return true;
  }

  stop() {
    if (this.playback) this.environment.clearInterval(this.playback.timer);
    this.playback = null;
    const now = this.graph?.context.currentTime ?? 0;
    for (const voice of this.voices) voice.stop(now);
    this.voices = [];
  }

  get isPlaying() {
    return this.playback !== null;
  }

  /** Song position in seconds as heard now, or null when stopped. */
  position(): number | null {
    if (!this.playback || !this.graph) return null;
    const now = this.graph.context.currentTime;
    const anchor =
      this.playback.anchors.findLast((a) => a.contextTime <= now) ?? this.playback.anchors[0];
    if (!anchor) return null;
    const elapsed = Math.max(0, now - anchor.contextTime);
    return Math.min(anchor.songTime + elapsed, this.playback.score.duration);
  }

  /** Seconds of count-in left, 0 once the song itself is running. */
  countInRemaining(): number {
    const first = this.playback?.anchors[0];
    if (!first || !this.graph || (this.playback?.anchors.length ?? 0) > 1) return 0;
    return Math.max(0, first.contextTime - this.graph.context.currentTime);
  }

  private tick() {
    const { playback, graph } = this;
    if (!playback || !graph || graph.context.state !== 'running') return;
    const now = graph.context.currentTime;
    const lookahead = this.environment.isHidden() ? LOOKAHEAD_HIDDEN : LOOKAHEAD_VISIBLE;
    const horizon = now + lookahead;
    const { score, loop, queued } = playback;

    while (!playback.finished && queued.contextTime < horizon) {
      const limit = loop ? loop.end : score.duration;
      const until = Math.min(limit, queued.songTime + (horizon - queued.contextTime));
      const toContext = (time: number) => queued.contextTime + (time - queued.songTime);
      for (const click of score.clicks) {
        if (click.time >= queued.songTime && click.time < until) {
          this.queueClick(toContext(click.time), click.level);
        }
      }
      for (const pad of score.pads) {
        if (pad.time >= queued.songTime && pad.time < until) {
          this.queuePad(pad.notes, toContext(pad.time), toContext(Math.min(pad.end, limit)));
        }
      }
      queued.contextTime = toContext(until);
      queued.songTime = until;
      if (until < limit) break;
      if (loop) {
        queued.songTime = loop.start;
        playback.anchors.push({ ...queued });
        for (const pad of score.pads) {
          if (pad.time < loop.start && pad.end > loop.start) {
            this.queuePad(pad.notes, queued.contextTime, toContext(Math.min(pad.end, loop.end)));
          }
        }
      } else playback.finished = true;
    }

    this.voices = this.voices.filter((v) => v.end > now);
    const current = playback.anchors.findLastIndex((a) => a.contextTime <= now);
    if (current > 0) playback.anchors.splice(0, current);
    if (playback.finished && now >= queued.contextTime) {
      this.environment.clearInterval(playback.timer);
      this.playback = null;
      this.onEnded?.();
    }
  }

  private queueClick(at: number, level: PlaybackScore['clicks'][number]['level']) {
    if (!this.graph) return;
    const { context, channels } = this.graph;
    this.voices.push(playClick(context, channels.metronome.gain, at, this.clickSound, level));
  }

  private queuePad(notes: readonly number[], at: number, end: number) {
    if (!this.graph || end <= at) return;
    const sound = this.padSample ?? this.padSound;
    this.voices.push(playPad(this.graph.context, this.padOutputs(), notes, at, end, sound));
  }

  private padOutputs() {
    if (!this.graph) throw new Error('Audio graph is not ready');
    return { dry: this.graph.channels.pad.gain, reverb: this.graph.reverb };
  }

  /** Holds a pad until released, independently of the transport. */
  async holdPad(notes: readonly number[]): Promise<boolean> {
    if (!(await this.activate()) || !this.graph) return false;
    this.releasePad();
    const { context } = this.graph;
    const at = context.currentTime + 0.01;
    const sound = this.padSample ?? this.padSound;
    this.manualPad = playPad(context, this.padOutputs(), notes, at, Infinity, sound);
    return true;
  }

  releasePad() {
    if (this.graph) this.manualPad?.stop(this.graph.context.currentTime);
    this.manualPad = null;
  }

  setSounds(sounds: { click: ClickSound; pad: PadSound }) {
    this.clickSound = sounds.click;
    this.padSound = sounds.pad;
  }

  /** Reads an audio file. The data is copied first because decoding consumes it. */
  async prepareSample(data: ArrayBuffer, root: number): Promise<PadSample> {
    if (data.byteLength > SAMPLE_LIMITS.bytes) throw new SampleError('too-large');
    let buffer: AudioBuffer;
    try {
      buffer = await this.environment.decode(data.slice(0));
    } catch {
      throw new SampleError('unreadable');
    }
    if (buffer.duration > SAMPLE_LIMITS.seconds) throw new SampleError('too-long');
    const channels = Array.from({ length: buffer.numberOfChannels }, (_, i) =>
      buffer.getChannelData(i),
    );
    const loopStart = makeLoopable(channels, buffer.sampleRate) / buffer.sampleRate;
    return { buffer, loopStart, root };
  }

  /** Replaces the synthesised pad until called with null. */
  setSample(sample: PadSample | null) {
    this.padSample = sample;
  }

  setMaster(volume: number) {
    this.masterVolume = volume;
    if (this.graph) this.ramp(this.graph.master.gain, volume);
  }

  setChannel(name: ChannelName, settings: ChannelSettings) {
    this.channelSettings[name] = settings;
    const channel = this.graph?.channels[name];
    if (!channel) return;
    this.ramp(channel.gain.gain, settings.muted ? 0 : settings.volume);
    this.ramp(channel.panner.pan, settings.pan);
  }

  /** Short ramps avoid audible zipper noise. */
  private ramp(parameter: AudioParam, value: number) {
    parameter.setTargetAtTime(value, this.graph?.context.currentTime ?? 0, 0.015);
  }

  /** Output selection exists only where the browser implements setSinkId. */
  get canSelectOutput(): boolean {
    return (
      this.environment.mediaDevices !== undefined &&
      typeof AudioContext !== 'undefined' &&
      'setSinkId' in AudioContext.prototype
    );
  }

  async listOutputs(): Promise<OutputDevice[]> {
    const devices = (await this.environment.mediaDevices?.enumerateDevices()) ?? [];
    return devices
      .filter((d) => d.kind === 'audiooutput' && d.deviceId !== '')
      .map((d) => ({ id: d.deviceId, label: d.label }));
  }

  /** Falls back to the default output and returns false if the device is gone. */
  async selectOutput(id: string): Promise<boolean> {
    if (!(await this.activate()) || !this.graph) return false;
    const context: SinkContext = this.graph.context;
    if (!context.setSinkId) return id === '';
    try {
      await context.setSinkId(id);
      return true;
    } catch {
      if (id !== '') await context.setSinkId('').catch(() => undefined);
      return false;
    }
  }

  async dispose() {
    this.stop();
    this.releasePad();
    await this.graph?.context.close();
    this.graph = null;
    this.setStatus('idle');
  }
}
