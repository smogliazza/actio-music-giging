// SPDX-License-Identifier: Apache-2.0
import { activePath, importDiagram } from '@musical-sketch/arrangement-engine';
import type { JamServerMessage, JamState } from '@musical-sketch/shared-types';
import { buildTimeline, tickToSeconds } from '@musical-sketch/timeline-engine';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import song from '../../../../../fixtures/valid/full-song.json?raw';
import { JamConnection, PING_MS, STALE_MS } from './connection';
import { commandsBetween, type Lead } from './director';
import { ClockEstimate, followTick, positionAt } from './follow';

const imported = importDiagram(song);
if (!imported.ok) throw new Error('fixture');
const timeline = buildTimeline(imported.document, activePath(imported.document));
const T0 = Date.parse('2026-01-01T00:00:00Z');
const at = (tick: number) => {
  const position = positionAt(timeline, tick);
  if (!position) throw new Error('no position');
  return position;
};
const state = (change: Partial<JamState> = {}): JamState => ({
  status: 'playing',
  path_id: 'short',
  position: at(0),
  anchor: new Date(T0).toISOString(),
  loop: null,
  tempo_scale: 1,
  ...change,
});

describe('following the band', () => {
  const second = timeline.items[1];
  const third = timeline.items[2];
  if (!second || !third) throw new Error('fixture');

  it('turns every tick into a position and back', () => {
    for (let tick = 0; tick < timeline.totalTicks; tick += 137) {
      const paused = state({ status: 'paused', position: at(tick) });
      expect(followTick(timeline, paused, T0 + 60_000)).toBe(tick);
    }
  });

  it('advances with the tempo map and the live tempo', () => {
    const reach = tickToSeconds(timeline, third.start);
    const full = followTick(timeline, state(), T0 + reach * 1000) ?? 0;
    expect(Math.abs(full - third.start)).toBeLessThan(2);
    const half = followTick(timeline, state({ tempo_scale: 0.5 }), T0 + reach * 2000) ?? 0;
    expect(Math.abs(half - third.start)).toBeLessThan(2);
  });

  it('wraps inside a loop and stops at the end of the song', () => {
    const loop = { from_step: second.stepIndex, to_step: second.stepIndex };
    const position = at(second.start);
    const length =
      tickToSeconds(timeline, second.start + second.length) - tickToSeconds(timeline, second.start);
    const later = T0 + length * 3500;
    const tick = followTick(timeline, state({ loop, position }), later) ?? 0;
    expect(tick).toBeGreaterThan(second.start);
    expect(tick).toBeLessThan(second.start + second.length);
    expect(followTick(timeline, state(), T0 + 3_600_000)).toBe(timeline.totalTicks - 1);
  });

  it('never runs backwards and refuses positions from another arrangement', () => {
    expect(followTick(timeline, state({ position: at(500) }), T0 - 800)).toBe(500);
    const foreign = { ...at(0), step_index: 99 };
    expect(followTick(timeline, state({ position: foreign }), T0)).toBeNull();
  });

  it('trusts the quickest clock exchange', () => {
    const clock = new ClockEstimate();
    clock.add(1000, 1800, 6900);
    clock.add(2000, 2020, 7010);
    clock.add(3000, 3400, 8900);
    expect(clock.offset).toBe(5000);
  });
});

describe('what the director sends', () => {
  const lead: Lead = { status: 'stopped', pathId: 'short', tick: 0, loop: null, tempoScale: 1 };
  const types = (after: Partial<Lead>, before: Partial<Lead> = {}) =>
    commandsBetween({ ...lead, ...before }, { ...lead, ...after }, at(0)).map((c) => c.type);

  it('says nothing when nothing changed', () => expect(types({})).toEqual([]));
  it('reports each kind of change', () => {
    expect(types({ status: 'playing' })).toEqual(['transport.start']);
    expect(types({ status: 'paused', tick: 9 }, { status: 'playing' })).toEqual([
      'transport.pause',
    ]);
    expect(types({}, { status: 'playing', tick: 9 })).toEqual(['transport.stop']);
    expect(types({ tick: 960 })).toEqual(['transport.seek']);
    expect(types({ tempoScale: 0.8, tick: 5 })).toEqual(['tempo.change']);
  });
  it('restores the loop that a path change clears', () => {
    const loop = { from_step: 0, to_step: 1 };
    expect(types({ pathId: 'long', loop }, { loop })).toEqual(['path.change', 'loop.change']);
    expect(types({ pathId: 'long' }, { loop })).toEqual(['path.change']);
  });
});

class FakeSocket {
  static readonly OPEN = 1;
  readyState = 0;
  sent: { kind: string; command_id?: string }[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onclose: (() => void) | null = null;
  send(text: string) {
    this.sent.push(JSON.parse(text) as { kind: string });
  }
  close() {
    this.readyState = 3;
  }
  open() {
    this.readyState = 1;
    this.onopen?.();
  }
  say(message: unknown) {
    this.onmessage?.({ data: JSON.stringify(message) });
  }
  fail() {
    this.readyState = 3;
    this.onclose?.();
  }
}

describe('the connection', () => {
  let sockets: FakeSocket[];
  let availability: 'available' | 'gone' | 'unreachable';
  let connection: JamConnection;
  const last = () => {
    const socket = sockets.at(-1);
    if (!socket) throw new Error('no socket');
    return socket;
  };
  const snapshot = (sequence: number): JamServerMessage => ({
    kind: 'snapshot',
    protocol_version: 1,
    session_id: 's',
    diagram_id: 'd',
    diagram_revision: 1,
    sequence,
    state_version: 0,
    server_timestamp: '',
    role: 'performer',
    state: state(),
  });
  const event = (sequence: number, change: Partial<JamState>) => ({
    kind: 'event',
    event: {
      event_id: 'e',
      session_id: 's',
      sequence,
      server_timestamp: '',
      diagram_revision: 1,
      state_version: 1,
      type: 'tempo.change',
      payload: state(change),
    },
  });

  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('WebSocket', FakeSocket);
    sockets = [];
    availability = 'available';
    connection = new JamConnection('s', 'ws://x', {
      open: () => {
        sockets.push(new FakeSocket());
        return last() as unknown as WebSocket;
      },
      probe: () => Promise.resolve(availability),
      random: () => 0.5,
    });
    connection.start();
    last().open();
    last().say(snapshot(3));
  });
  afterEach(() => {
    connection.stop();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('ignores repeated and late events', () => {
    last().say(event(5, { tempo_scale: 1.5 }));
    last().say(event(4, { tempo_scale: 0.5 }));
    last().say(event(5, { tempo_scale: 0.5 }));
    expect(connection.get()).toMatchObject({ sequence: 5, state: { tempo_scale: 1.5 } });
  });

  it('admits when it has heard nothing, and recovers', () => {
    vi.advanceTimersByTime(STALE_MS + PING_MS);
    expect(connection.get().phase).toBe('stale');
    last().say({ kind: 'pong', client_time: Date.now(), server_time: Date.now() });
    expect(connection.get().phase).toBe('live');
  });

  it('reconnects with a growing delay and takes the new snapshot', async () => {
    last().fail();
    expect(connection.get().phase).toBe('reconnecting');
    await vi.advanceTimersByTimeAsync(499);
    expect(sockets).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(2);
    expect(sockets).toHaveLength(2);
    last().fail();
    await vi.advanceTimersByTimeAsync(999);
    expect(sockets).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(2);
    last().open();
    // Even a lower number wins after a reconnect: the snapshot is the truth.
    last().say(snapshot(1));
    expect(connection.get()).toMatchObject({ phase: 'live', sequence: 1, epoch: 2 });
  });

  it('replaces a socket that has gone silent without closing', async () => {
    await vi.advanceTimersByTimeAsync(25_000);
    expect(sockets.length).toBeGreaterThan(1);
  });

  it('stops for good when the session is over', async () => {
    availability = 'gone';
    last().fail();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(connection.get().phase).toBe('ended');
    expect(sockets).toHaveLength(1);
  });

  it('refuses messages it does not understand', () => {
    last().say({ kind: 'event', event: { audio: 'AAAA' } });
    expect(connection.get().phase).toBe('incompatible');
  });

  it('reports whether a command was stored', async () => {
    const stored = connection.command({ type: 'transport.stop' });
    const id = last().sent.at(-1)?.command_id;
    last().say({ kind: 'ack', command_id: id, sequence: 4 });
    expect(await stored).toBe(true);
    const lost = connection.command({ type: 'transport.stop' });
    last().fail();
    expect(await lost).toBe(false);
  });
});
