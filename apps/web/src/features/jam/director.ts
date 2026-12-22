// SPDX-License-Identifier: Apache-2.0
/**
 * Lets the band follow the director's own player. Only positions and states
 * are sent. The sound stays on the director's device (ADR-0005).
 */
import type {
  DiagramDocument,
  JamCommand,
  JamLoop,
  JamPosition,
} from '@musical-sketch/shared-types';
import { activePath } from '@musical-sketch/arrangement-engine';
import { buildTimeline, type Timeline } from '@musical-sketch/timeline-engine';
import {
  adopt,
  applyPending,
  currentTick,
  engine,
  mapTick,
  setDocument,
  usePlayer,
  type PlayerState,
} from '../../playback/player';
import type { JamConnection } from './connection';
import { followTick, positionAt } from './follow';

const REPORT_MS = 4000;
const RETRY_MS = 1000;

/** The part of the player that the band follows. */
export interface Lead {
  status: PlayerState['status'];
  pathId: string;
  /** Resting tick; changes when the director jumps somewhere. */
  tick: number;
  loop: JamLoop | null;
  tempoScale: number;
}

function leadOf(player: PlayerState): (Lead & { timeline: Timeline }) | null {
  const { timeline, doc, loop } = player;
  if (!timeline || !doc || timeline.items.length === 0) return null;
  const from = loop && timeline.items[loop.from];
  const to = loop && timeline.items[loop.to];
  return {
    timeline,
    status: player.status,
    pathId: doc.activePathId,
    tick: player.tick,
    loop: from && to ? { from_step: from.stepIndex, to_step: to.stepIndex } : null,
    tempoScale: player.tempoScale,
  };
}

/** Commands that take the band from `before` to `after`, in a safe order. */
export function commandsBetween(before: Lead, after: Lead, position: JamPosition): JamCommand[] {
  const commands: JamCommand[] = [];
  const newPath = before.pathId !== after.pathId;
  if (newPath) commands.push({ type: 'path.change', path_id: after.pathId, position });
  // Changing the path clears the loop on the server, so it is set again.
  const oldLoop = newPath ? null : before.loop;
  const sameLoop =
    oldLoop?.from_step === after.loop?.from_step && oldLoop?.to_step === after.loop?.to_step;
  if (!sameLoop) commands.push({ type: 'loop.change', loop: after.loop, position });
  if (before.tempoScale !== after.tempoScale)
    commands.push({ type: 'tempo.change', tempo_scale: after.tempoScale, position });
  if (before.status !== after.status) {
    if (after.status === 'playing') commands.push({ type: 'transport.start', position });
    else if (after.status === 'paused') commands.push({ type: 'transport.pause', position });
    else commands.push({ type: 'transport.stop' });
  } else if (before.tick !== after.tick && commands.length === 0) {
    commands.push({ type: 'transport.seek', position });
  }
  return commands;
}

/** The arrangement with the session's path selected, or null if it has no such path. */
export function onPath(doc: DiagramDocument, pathId: string): DiagramDocument | null {
  const path = doc.paths.find((p) => p.id === pathId);
  return path ? { ...doc, activePathId: path.id } : null;
}

export class JamDirector {
  /** What the server was last told. */
  private told: Lead | null = null;
  private epoch = 0;
  private busy = false;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private readonly cleanup: (() => void)[] = [];

  constructor(private readonly connection: JamConnection) {}

  /** Puts the player where the session is. A reloaded page has no sound, so it rests there. */
  begin(doc: DiagramDocument) {
    const { state } = this.connection.get();
    const played = state && onPath(doc, state.path_id);
    if (state && played) {
      const timeline = buildTimeline(played, activePath(played));
      const index = (step: number) => timeline.items.findIndex((i) => i.stepIndex === step);
      adopt(played, {
        status: state.status === 'stopped' ? 'stopped' : 'paused',
        tick: Math.floor(followTick(timeline, state, this.connection.serverNow()) ?? 0),
        tempoScale: state.tempo_scale,
        loop: state.loop && { from: index(state.loop.from_step), to: index(state.loop.to_step) },
      });
    }
    const report = setInterval(() => this.report(), REPORT_MS);
    this.cleanup.push(
      usePlayer.subscribe(this.sync),
      this.connection.subscribe(this.sync),
      () => clearInterval(report),
      () => clearTimeout(this.timer),
    );
    this.sync();
  }

  end() {
    for (const undo of this.cleanup.splice(0)) undo();
  }

  private readonly sync = () => {
    const { phase, state, epoch } = this.connection.get();
    const player = usePlayer.getState();
    const lead = leadOf(player);
    if (phase !== 'live' || !state || !lead || this.busy) return;
    if (epoch !== this.epoch) {
      // After a reconnect the server's word is compared with the player afresh.
      this.epoch = epoch;
      this.told = {
        status: state.status,
        pathId: state.path_id,
        tick: followTick(lead.timeline, { ...state, status: 'paused' }, 0) ?? -1,
        loop: state.loop,
        tempoScale: state.tempo_scale,
      };
    }
    // The band starts with the song, not with the count-in.
    const countIn = lead.status === 'playing' ? engine.countInRemaining() : 0;
    clearTimeout(this.timer);
    if (countIn > 0) {
      this.timer = setTimeout(this.sync, countIn * 1000 + 5);
      return;
    }
    const tick = lead.status === 'playing' ? currentTick() : lead.tick;
    const position = positionAt(lead.timeline, tick);
    if (!this.told || !position) return;
    const commands = commandsBetween(this.told, lead, position);
    this.told = lead;
    for (const command of commands) void this.tell(command);
  };

  private async tell(command: JamCommand) {
    const stored = await this.connection.command(command);
    if (stored || this.connection.get().phase !== 'live') return;
    // Refused or lost while connected: compare with the server's state again shortly.
    this.epoch = 0;
    clearTimeout(this.timer);
    this.timer = setTimeout(this.sync, RETRY_MS);
  }

  /** Corrects drift between the audio clock and the performers' estimate. */
  private report() {
    const { status, timeline } = usePlayer.getState();
    if (status !== 'playing' || !timeline || this.busy || this.told?.status !== 'playing') return;
    if (this.connection.get().phase !== 'live') return;
    const position = positionAt(timeline, currentTick());
    if (position) void this.connection.command({ type: 'transport.position', position });
  }

  /** Moves the whole band to a newer revision at the matching place. */
  async activate(doc: DiagramDocument, revision: number): Promise<boolean> {
    const { timeline } = usePlayer.getState();
    const next = buildTimeline(doc, activePath(doc));
    const position = positionAt(next, mapTick(timeline, next, currentTick()));
    if (!position || !this.told) return false;
    this.busy = true;
    const stored = await this.connection.command({
      type: 'revision.activate',
      revision,
      path_id: doc.activePathId,
      position,
    });
    if (stored) {
      this.told = { ...this.told, pathId: doc.activePathId, loop: null };
      setDocument(doc);
      await applyPending();
    }
    this.busy = false;
    this.sync();
    return stored;
  }
}
