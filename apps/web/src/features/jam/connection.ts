// SPDX-License-Identifier: Apache-2.0
/**
 * One performer's or director's link to a Jam session. It reconnects by
 * itself, and always says whether what is on screen can be trusted.
 */
import {
  JAM_PROTOCOL_VERSION,
  JamServerMessage,
  type JamClientMessage,
  type JamCommand,
  type JamParticipant,
  type JamState,
} from '@musical-sketch/shared-types';
import { ClockEstimate } from './follow';

export type JamPhase =
  | 'connecting'
  | 'live'
  /** Connected as far as we know, but nothing has arrived for too long. */
  | 'stale'
  | 'reconnecting'
  | 'ended'
  /** The server speaks another version of the protocol. */
  | 'incompatible';

export interface JamSnapshot {
  phase: JamPhase;
  role: 'director' | 'performer' | null;
  state: JamState | null;
  revision: number | null;
  sequence: number;
  participants: JamParticipant[];
  /** Counts full resynchronisations, so that a director can reassert control. */
  epoch: number;
  /** Code of the last refused command. */
  problem: string | null;
}

export const PING_MS = 4000;
/** Two missed answers. Longer than any normal Wi-Fi hiccup. */
export const STALE_MS = 9000;
const DEAD_MS = 20_000;
const ACK_MS = 5000;

export interface JamEnvironment {
  open: (url: string) => WebSocket;
  /** Distinguishes "gone" from "unreachable", which a failed handshake cannot. */
  probe: (sessionId: string) => Promise<'available' | 'gone' | 'unreachable'>;
  random: () => number;
}

export class JamConnection {
  private snapshot: JamSnapshot = {
    phase: 'connecting',
    role: null,
    state: null,
    revision: null,
    sequence: -1,
    participants: [],
    epoch: 0,
    problem: null,
  };
  private readonly listeners = new Set<() => void>();
  private socket: WebSocket | null = null;
  private clock = new ClockEstimate();
  private attempts = 0;
  private lastHeard = 0;
  private stopped = false;
  private retry: ReturnType<typeof setTimeout> | undefined;
  private pinger: ReturnType<typeof setInterval> | undefined;
  private commands = 0;
  private readonly prefix = crypto.randomUUID();
  private readonly waiting = new Map<string, (sequence: number | null) => void>();

  constructor(
    private readonly sessionId: string,
    private readonly url: string,
    private readonly environment: JamEnvironment,
  ) {}

  get = () => this.snapshot;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };
  /** Our best guess at the server's clock, in milliseconds. */
  serverNow = () => Date.now() + this.clock.offset;

  private update(change: Partial<JamSnapshot>) {
    this.snapshot = { ...this.snapshot, ...change };
    for (const listener of this.listeners) listener();
  }

  start() {
    this.stopped = false;
    this.connect();
    this.pinger = setInterval(() => this.beat(), PING_MS / 4);
  }

  stop() {
    this.stopped = true;
    clearTimeout(this.retry);
    clearInterval(this.pinger);
    this.drop();
  }

  private drop() {
    const { socket } = this;
    this.socket = null;
    for (const settle of this.waiting.values()) settle(null);
    this.waiting.clear();
    if (!socket) return;
    socket.onopen = socket.onmessage = socket.onclose = null;
    socket.close();
  }

  private connect() {
    const socket = this.environment.open(this.url);
    this.socket = socket;
    this.lastHeard = Date.now();
    socket.onopen = () => this.ping();
    socket.onmessage = (event: MessageEvent<unknown>) => this.receive(event.data);
    socket.onclose = () => void this.lost();
  }

  private lastPing = 0;
  private ping() {
    this.lastPing = Date.now();
    this.transmit({ kind: 'ping', client_time: this.lastPing });
  }

  private transmit(message: JamClientMessage) {
    if (this.socket?.readyState !== WebSocket.OPEN) return false;
    this.socket.send(JSON.stringify(message));
    return true;
  }

  private beat() {
    if (!this.socket) return;
    const silence = Date.now() - this.lastHeard;
    if (silence > DEAD_MS) return void this.lost();
    if (silence > STALE_MS && this.snapshot.phase === 'live') this.update({ phase: 'stale' });
    if (Date.now() - this.lastPing >= PING_MS) this.ping();
  }

  private async lost() {
    this.drop();
    if (this.stopped || this.over()) return;
    this.update({ phase: this.snapshot.state ? 'reconnecting' : 'connecting' });
    const availability = await this.environment.probe(this.sessionId);
    // Another path may have reconnected or stopped us while the probe ran.
    if (this.stopped || this.socket || this.over()) return;
    if (availability === 'gone') return this.update({ phase: 'ended' });
    // Spread out, so that a whole band does not return in the same instant.
    const delay = Math.min(10_000, 500 * 2 ** this.attempts++) * (0.5 + this.environment.random());
    clearTimeout(this.retry);
    this.retry = setTimeout(() => this.connect(), delay);
  }

  private over = () => this.snapshot.phase === 'ended' || this.snapshot.phase === 'incompatible';

  /** Called when the browser reports the network is back. */
  retryNow = () => {
    if (this.socket || this.stopped || this.over()) return;
    clearTimeout(this.retry);
    this.attempts = 0;
    this.connect();
  };

  private receive(data: unknown) {
    const receivedAt = Date.now();
    this.lastHeard = receivedAt;
    let message: JamServerMessage;
    try {
      message = JamServerMessage.parse(JSON.parse(String(data)));
    } catch {
      // Guessing at a message we cannot read could show the band the wrong bar.
      this.update({ phase: 'incompatible' });
      return this.drop();
    }
    if (this.snapshot.phase === 'stale') this.update({ phase: 'live' });
    switch (message.kind) {
      case 'snapshot':
        this.attempts = 0;
        if (message.protocol_version !== JAM_PROTOCOL_VERSION) return;
        // A snapshot replaces everything, whatever was missed before it.
        return this.update({
          phase: 'live',
          role: message.role,
          state: message.state,
          revision: message.diagram_revision,
          sequence: message.sequence,
          epoch: this.snapshot.epoch + 1,
        });
      case 'event':
        // Events hold the full state, so a newer one also covers any gap before it.
        if (message.event.sequence <= this.snapshot.sequence) return;
        return this.update({
          state: message.event.payload,
          revision: message.event.diagram_revision,
          sequence: message.event.sequence,
        });
      case 'participants':
        return this.update({ participants: message.participants });
      case 'pong':
        return this.clock.add(message.client_time, receivedAt, message.server_time);
      case 'ack':
        this.settle(message.command_id, message.sequence);
        return this.snapshot.problem === null ? undefined : this.update({ problem: null });
      case 'rejected':
        if (message.command_id) this.settle(message.command_id, null);
        return this.update({ problem: message.code });
      case 'closed':
        this.update({ phase: 'ended' });
        return this.drop();
    }
  }

  private settle(id: string, sequence: number | null) {
    this.waiting.get(id)?.(sequence);
    this.waiting.delete(id);
  }

  /** Resolves to true once the server has stored the command. */
  async command(command: JamCommand): Promise<boolean> {
    const command_id = `${this.prefix}-${++this.commands}`;
    if (!this.transmit({ kind: 'command', command_id, command })) return false;
    const sequence = await new Promise<number | null>((resolve) => {
      this.waiting.set(command_id, resolve);
      setTimeout(() => this.settle(command_id, null), ACK_MS);
    });
    return sequence !== null;
  }
}
