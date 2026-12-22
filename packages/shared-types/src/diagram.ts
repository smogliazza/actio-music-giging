// SPDX-License-Identifier: Apache-2.0
import { z } from 'zod';
import { ConnectionId, DiagramId, EventId, GroupId, PathId, PathStepId, SectionId } from './ids';
import { Chord, CustomScale, Key, Meter, ScaleRef, Swing, Tempo } from './music';

export const FORMAT_NAME = 'musical-sketch';
/** Governs serialization compatibility. Unrelated to a diagram's revision. */
export const SCHEMA_VERSION = 1;

export const LIMITS = {
  fileBytes: 1_048_576,
  sections: 200,
  eventsPerSection: 1000,
  measuresPerSection: 256,
  connections: 1000,
  paths: 20,
  stepsPerPath: 500,
  repeatTimes: 99,
} as const;

/** measure 0 is the first full bar; -1 is the optional pickup bar. */
export const SectionPosition = z.strictObject({
  measure: z
    .int()
    .min(-1)
    .max(LIMITS.measuresPerSection - 1),
  tick: z.int().min(0).max(200_000),
});
export type SectionPosition = z.infer<typeof SectionPosition>;

const eventBase = { id: EventId, at: SectionPosition };
const duration = z.int().min(1).max(50_000_000).nullable();

export const ChordEvent = z.strictObject({
  ...eventBase,
  kind: z.literal('chord'),
  chord: Chord,
  /** null: sounds until the next chord or the end of the section. */
  durationTicks: duration,
  scales: z.strictObject({
    primary: ScaleRef.nullable(),
    alternatives: z.array(ScaleRef).max(12),
  }),
});
export type ChordEvent = z.infer<typeof ChordEvent>;

export const MARKER_TYPES = ['stop', 'hit', 'cue', 'rehearsal'] as const;
export const MarkerEvent = z.strictObject({
  ...eventBase,
  kind: z.literal('marker'),
  marker: z.enum(MARKER_TYPES),
  label: z.string().max(120),
});
export type MarkerEvent = z.infer<typeof MarkerEvent>;

export const PhraseEvent = z.strictObject({
  ...eventBase,
  kind: z.literal('phrase'),
  name: z.string().min(1).max(120),
  detail: z.string().max(1000),
  durationTicks: duration,
});
export const InstructionEvent = z.strictObject({
  ...eventBase,
  kind: z.literal('instruction'),
  text: z.string().min(1).max(1000),
});
export const TempoEvent = z.strictObject({ ...eventBase, kind: z.literal('tempo'), tempo: Tempo });
/** Must sit on tick 0 of a full bar; applies until the section ends. */
export const MeterEvent = z.strictObject({ ...eventBase, kind: z.literal('meter'), meter: Meter });

export const MusicalEvent = z.discriminatedUnion('kind', [
  ChordEvent,
  MarkerEvent,
  PhraseEvent,
  InstructionEvent,
  TempoEvent,
  MeterEvent,
]);
export type MusicalEvent = z.infer<typeof MusicalEvent>;

export const SECTION_KINDS = [
  'intro',
  'verse',
  'chorus',
  'bridge',
  'interlude',
  'instrumental',
  'outro',
  'custom',
] as const;
export type SectionKind = (typeof SECTION_KINDS)[number];

export const Section = z.strictObject({
  id: SectionId,
  name: z.string().trim().min(1).max(80),
  kind: z.enum(SECTION_KINDS),
  measures: z.int().min(1).max(LIMITS.measuresPerSection),
  pickupTicks: z.int().min(0).max(200_000),
  key: Key.nullable(),
  tempo: Tempo.nullable(),
  meter: Meter.nullable(),
  scale: ScaleRef.nullable(),
  notes: z.string().max(4000),
  groupId: GroupId.nullable(),
  /** Graph canvas position only. It never carries musical time. */
  layout: z.strictObject({
    x: z.number().min(-1_000_000).max(1_000_000),
    y: z.number().min(-1_000_000).max(1_000_000),
  }),
  events: z.array(MusicalEvent).max(LIMITS.eventsPerSection),
});
export type Section = z.infer<typeof Section>;

export const CONNECTION_KINDS = ['next', 'branch', 'repeat', 'return'] as const;
export const Connection = z.strictObject({
  id: ConnectionId,
  from: SectionId,
  to: SectionId,
  /** next/branch must stay acyclic; repeat/return are the only edges that may go back. */
  kind: z.enum(CONNECTION_KINDS),
  label: z.string().max(80),
  /** How many times a repeat/return may be taken in one performance. null for next/branch. */
  times: z.int().min(1).max(LIMITS.repeatTimes).nullable(),
  /** Human-readable condition such as "if the solo continues". */
  condition: z.string().max(200),
});
export type Connection = z.infer<typeof Connection>;
export type ConnectionKind = Connection['kind'];

export const PathStep = z.strictObject({
  id: PathStepId,
  sectionId: SectionId,
  /** The connection taken to arrive here. null only for the first step. */
  via: ConnectionId.nullable(),
});
export type PathStep = z.infer<typeof PathStep>;

export const ArrangementPath = z.strictObject({
  id: PathId,
  name: z.string().trim().min(1).max(80),
  steps: z.array(PathStep).max(LIMITS.stepsPerPath),
});
export type ArrangementPath = z.infer<typeof ArrangementPath>;

export const Provenance = z.strictObject({
  sourceDiagramId: DiagramId,
  sourceRevision: z.int().min(0),
  sourceTitle: z.string().max(200),
  sourceCreator: z.string().max(80),
});
export type Provenance = z.infer<typeof Provenance>;

export const DIFFICULTIES = ['beginner', 'intermediate', 'advanced'] as const;

export const DiagramDocument = z.strictObject({
  format: z.literal(FORMAT_NAME),
  schemaVersion: z.literal(SCHEMA_VERSION),
  id: DiagramId,
  /** Assigned by the server when a cloud save is accepted. 0 = never saved to an account. */
  revision: z.int().min(0),
  title: z.string().trim().min(1).max(200),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  key: Key,
  tempo: Tempo,
  meter: Meter,
  swing: Swing.nullable(),
  notes: z.string().max(10_000),
  metadata: z.strictObject({
    genre: z.string().max(60),
    style: z.string().max(60),
    instruments: z.array(z.string().trim().min(1).max(40)).max(20),
    difficulty: z.enum(DIFFICULTIES).nullable(),
    tags: z.array(z.string().trim().min(1).max(40)).max(20),
  }),
  provenance: Provenance.nullable(),
  groups: z.array(z.strictObject({ id: GroupId, name: z.string().trim().min(1).max(80) })).max(50),
  sections: z.array(Section).max(LIMITS.sections),
  connections: z.array(Connection).max(LIMITS.connections),
  paths: z.array(ArrangementPath).min(1).max(LIMITS.paths),
  activePathId: PathId,
  customScales: z.array(CustomScale).max(50),
});
export type DiagramDocument = z.infer<typeof DiagramDocument>;
