// SPDX-License-Identifier: Apache-2.0
/** Local transport. Joins the domain timeline to the audio engine. */
import { activePath } from '@musical-sketch/arrangement-engine';
import { AudioEngine, type EngineStatus } from '@musical-sketch/audio-engine';
import type { DiagramDocument } from '@musical-sketch/shared-types';
import {
  buildTimeline,
  glance,
  positionToTick,
  secondsToTick,
  tickToSeconds,
  type Glance,
  type Timeline,
} from '@musical-sketch/timeline-engine';
import { useEffect, useRef, useState } from 'react';
import { create } from 'zustand';
import { db } from '../store/db';
import { updateSettings, useSettings } from '../store/settings';
import { buildCountIn, buildScore } from './score';

export interface PlayerState {
  status: 'stopped' | 'playing' | 'paused';
  /** Resting position; while playing, ask `currentTick()`. */
  tick: number;
  doc: DiagramDocument | null;
  timeline: Timeline | null;
  /** Newer document waiting for the user to apply it during playback. */
  pending: DiagramDocument | null;
  loop: { from: number; to: number } | null;
  tempoScale: number;
  audio: EngineStatus;
}

export const usePlayer = create<PlayerState>(() => ({
  status: 'stopped',
  tick: 0,
  doc: null,
  timeline: null,
  pending: null,
  loop: null,
  tempoScale: 1,
  audio: 'idle',
}));
const { getState: get, setState: set } = usePlayer;

export const engine = new AudioEngine();
engine.subscribe(() => set({ audio: engine.status }));
engine.onEnded = () => set({ status: 'stopped', tick: 0 });

export function currentTick(): number {
  const { status, timeline, tick, tempoScale } = get();
  const seconds = status === 'playing' ? engine.position() : null;
  if (seconds === null || !timeline) return tick;
  return Math.max(0, secondsToTick(timeline, seconds * tempoScale));
}

/** The same musical spot in another version of the arrangement. */
export function mapTick(from: Timeline | null, to: Timeline, tick: number): number {
  const item = from?.items.findLast((i) => i.start <= tick);
  const bar = item?.bars.findLast((b) => b.start <= tick);
  if (!item || !bar) return 0;
  const same = to.items.find((i) => i.section.id === item.section.id && i.pass === item.pass);
  if (!same) return Math.min(tick, Math.max(0, to.totalTicks - 1));
  const at = { measure: bar.measure, tick: Math.floor(tick - bar.start) };
  return positionToTick(to, same.stepIndex, at) ?? same.start;
}

/** While playing, edits wait: a change must not restart or shift what is being heard. */
export function setDocument(doc: DiagramDocument) {
  const state = get();
  if (state.doc === doc) return;
  if (state.status === 'playing' && state.doc?.id === doc.id) {
    set({ pending: doc });
    return;
  }
  const timeline = buildTimeline(doc, activePath(doc));
  const same = state.doc?.id === doc.id;
  set({
    doc,
    timeline,
    pending: null,
    tick: same ? mapTick(state.timeline, timeline, state.tick) : 0,
    loop: same ? clampLoop(state.loop, timeline) : null,
  });
}

const clampLoop = (loop: PlayerState['loop'], timeline: Timeline) =>
  loop && loop.to < timeline.items.length ? loop : null;

export async function applyPending() {
  const { pending, timeline: before } = get();
  if (!pending) return;
  const tick = currentTick();
  const timeline = buildTimeline(pending, activePath(pending));
  const next = mapTick(before, timeline, tick);
  set((s) => ({
    doc: pending,
    timeline,
    pending: null,
    tick: next,
    loop: clampLoop(s.loop, timeline),
  }));
  if (get().status === 'playing') await startAt(next, false);
}

async function startAt(tick: number, countIn: boolean): Promise<boolean> {
  const { timeline, doc, loop, tempoScale } = get();
  if (!timeline || !doc || timeline.totalTicks === 0) return false;
  const { metronome, pad } = useSettings.getState();
  const score = buildScore(timeline, {
    metronome,
    pad,
    swing: doc.swing,
    key: doc.key,
    tempoScale,
  });
  const seconds = (at: number) => tickToSeconds(timeline, at) / tempoScale;
  const [first, last] = [loop && timeline.items[loop.from], loop && timeline.items[loop.to]];
  const range = first && last ? { start: first.start, end: last.start + last.length } : null;
  const from = range && (tick < range.start || tick >= range.end) ? range.start : tick;
  const started = await engine.start(score, {
    from: seconds(from),
    loop: range && { start: seconds(range.start), end: seconds(range.end) },
    countIn: countIn ? buildCountIn(timeline, from, metronome, tempoScale) : null,
  });
  set({ status: started ? 'playing' : 'stopped', tick: from });
  return started;
}

export const play = () => startAt(get().tick, true);

export function pause() {
  const tick = Math.floor(currentTick());
  engine.stop();
  set({ status: 'paused', tick });
  settlePending();
}

export function stop() {
  engine.stop();
  set({ status: 'stopped', tick: 0 });
  settlePending();
}

function settlePending() {
  const { pending } = get();
  if (pending) setDocument(pending);
}

export async function seek(tick: number) {
  const total = get().timeline?.totalTicks ?? 0;
  const target = Math.max(0, Math.min(Math.floor(tick), Math.max(0, total - 1)));
  set({ tick: target });
  if (get().status === 'playing') await startAt(target, false);
}

/** Takes over a place in a session that is already under way, without playing. */
export function adopt(
  doc: DiagramDocument,
  place: Pick<PlayerState, 'loop' | 'tempoScale' | 'tick'> & { status: 'stopped' | 'paused' },
) {
  engine.stop();
  set({ doc, timeline: buildTimeline(doc, activePath(doc)), pending: null, ...place });
}

export async function seekStep(offset: 1 | -1) {
  const { timeline } = get();
  if (!timeline) return;
  const tick = currentTick();
  const index = timeline.items.findLastIndex((i) => i.start <= tick);
  const target = timeline.items[Math.max(0, index + offset)];
  if (target) await seek(target.start);
}

export async function setLoop(loop: PlayerState['loop']) {
  set({ loop });
  if (get().status === 'playing') await startAt(Math.floor(currentTick()), false);
}

export async function setTempoScale(tempoScale: number) {
  const tick = Math.floor(currentTick());
  set({ tempoScale, tick });
  if (get().status === 'playing') await startAt(tick, false);
}

// Mixer changes are heard at once; changes to what is played re-queue the score.
function applySettings() {
  const { master, channels, metronome, pad } = useSettings.getState();
  engine.setMaster(master);
  engine.setChannel('metronome', channels.metronome);
  engine.setChannel('pad', channels.pad);
  engine.setSounds({ click: metronome.sound, pad: pad.sound });
}
applySettings();

const requeue = () => {
  if (get().status === 'playing') void startAt(Math.floor(currentTick()), false);
};

/** Loads the chosen imported sound, or goes back to the built-in one. */
export async function refreshSample() {
  const { sampleId } = useSettings.getState().pad;
  const chosen = () => useSettings.getState().pad.sampleId === sampleId;
  try {
    const stored = sampleId ? await db.samples.get(sampleId) : null;
    if (sampleId && !stored) throw new Error('The imported sound is gone');
    const sample = stored ? await engine.prepareSample(stored.data, stored.root) : null;
    if (!chosen()) return;
    engine.setSample(sample);
    requeue();
  } catch {
    if (chosen()) updateSettings((s) => ({ pad: { ...s.pad, sampleId: undefined } }));
  }
}
if (useSettings.getState().pad.sampleId) void refreshSample();

useSettings.subscribe((next, previous) => {
  applySettings();
  if (next.pad.sampleId !== previous.pad.sampleId) return void refreshSample();
  if (next.metronome !== previous.metronome || next.pad !== previous.pad) requeue();
});

/** Calls back every animation frame while playing, and once per resting position. */
export function usePlayhead(onTick: (tick: number) => void) {
  const callback = useRef(onTick);
  useEffect(() => {
    callback.current = onTick;
  });
  const status = usePlayer((s) => s.status);
  const tick = usePlayer((s) => s.tick);
  const timeline = usePlayer((s) => s.timeline);
  useEffect(() => {
    if (status !== 'playing') {
      callback.current(tick);
      return;
    }
    let frame = 0;
    const loop = () => {
      callback.current(currentTick());
      frame = requestAnimationFrame(loop);
    };
    loop();
    return () => cancelAnimationFrame(frame);
  }, [status, tick, timeline]);
}

export const glanceKey = (g: Glance | null) =>
  g &&
  [g.location.item.stepIndex, g.location.bar.measure, g.location.beat, g.chord?.event.id].join();

/** Current and next musical information; re-renders once per beat, not per frame. */
export function useGlance(): Glance | null {
  const timeline = usePlayer((s) => s.timeline);
  const [value, setValue] = useState<Glance | null>(() =>
    timeline ? glance(timeline, get().tick) : null,
  );
  usePlayhead((tick) => {
    const next = timeline && glance(timeline, tick);
    setValue((old) =>
      glanceKey(old) === glanceKey(next) && old?.location.item === next?.location.item ? old : next,
    );
  });
  return value;
}
