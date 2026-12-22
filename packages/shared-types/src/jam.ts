// SPDX-License-Identifier: Apache-2.0
/**
 * Jam Mode wire contract. Visual guidance and control state only: there is
 * deliberately no message type that could carry audio (ADR-0005).
 */
import { z } from 'zod';

export const JAM_PROTOCOL_VERSION = 1;

export const JamPosition = z.strictObject({
  step_index: z.int().min(0),
  section_id: z.string(),
  measure: z.int().min(-1),
  tick: z.int().min(0),
});
export type JamPosition = z.infer<typeof JamPosition>;

export const JamLoop = z.strictObject({
  from_step: z.int().min(0),
  to_step: z.int().min(0),
});
export type JamLoop = z.infer<typeof JamLoop>;

export const JamState = z.strictObject({
  status: z.enum(['stopped', 'playing', 'paused']),
  path_id: z.string(),
  position: JamPosition,
  /** Server time at which `position` was true. Clients extrapolate from here. */
  anchor: z.string(),
  loop: JamLoop.nullable(),
  /** Live tempo scaling, 1 = as written. Keeps section tempo relationships. */
  tempo_scale: z.number(),
});
export type JamState = z.infer<typeof JamState>;

export const JAM_EVENT_TYPES = [
  'transport.start',
  'transport.pause',
  'transport.stop',
  'transport.seek',
  'transport.position',
  'section.change',
  'path.change',
  'loop.change',
  'tempo.change',
  'revision.activate',
] as const;

export const JamEnvelope = z.strictObject({
  event_id: z.string(),
  session_id: z.string(),
  sequence: z.int().min(0),
  server_timestamp: z.string(),
  diagram_revision: z.int().min(1),
  state_version: z.int().min(0),
  type: z.enum(JAM_EVENT_TYPES),
  /** Full resulting transport state: small, and makes every event self-healing. */
  payload: JamState,
});
export type JamEnvelope = z.infer<typeof JamEnvelope>;

export const JamParticipant = z.strictObject({
  id: z.string(),
  name: z.string(),
  role: z.enum(['director', 'performer']),
  connected: z.boolean(),
});
export type JamParticipant = z.infer<typeof JamParticipant>;

export const JamServerMessage = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('snapshot'),
    protocol_version: z.literal(JAM_PROTOCOL_VERSION),
    session_id: z.string(),
    diagram_id: z.string(),
    diagram_revision: z.int(),
    sequence: z.int(),
    state_version: z.int(),
    server_timestamp: z.string(),
    role: z.enum(['director', 'performer']),
    state: JamState,
  }),
  z.strictObject({ kind: z.literal('event'), event: JamEnvelope }),
  z.strictObject({ kind: z.literal('participants'), participants: z.array(JamParticipant) }),
  z.strictObject({ kind: z.literal('ack'), command_id: z.string(), sequence: z.int() }),
  z.strictObject({
    kind: z.literal('rejected'),
    command_id: z.string().nullable(),
    code: z.string(),
    message: z.string(),
  }),
  z.strictObject({ kind: z.literal('pong'), client_time: z.number(), server_time: z.number() }),
  z.strictObject({ kind: z.literal('closed') }),
]);
export type JamServerMessage = z.infer<typeof JamServerMessage>;

export type JamCommand =
  | { type: 'transport.start'; position: JamPosition }
  | { type: 'transport.pause'; position: JamPosition }
  | { type: 'transport.stop' }
  | { type: 'transport.seek'; position: JamPosition }
  | { type: 'transport.position'; position: JamPosition }
  | { type: 'section.change'; step_index: number }
  | { type: 'path.change'; path_id: string; position: JamPosition }
  | { type: 'loop.change'; loop: JamLoop | null; position: JamPosition }
  | { type: 'tempo.change'; tempo_scale: number; position: JamPosition }
  | { type: 'revision.activate'; revision: number; path_id: string; position: JamPosition };

export type JamClientMessage =
  | { kind: 'command'; command_id: string; command: JamCommand }
  | { kind: 'ping'; client_time: number };
