// SPDX-License-Identifier: Apache-2.0
import {
  FORMAT_NAME,
  SCHEMA_VERSION,
  newId,
  type Chord,
  type ChordEvent,
  type DiagramDocument,
  type Section,
  type SectionKind,
  type SectionPosition,
} from '@musical-sketch/shared-types';

export function createDiagram(title: string, now = new Date()): DiagramDocument {
  const pathId = newId.path();
  const timestamp = now.toISOString();
  return {
    format: FORMAT_NAME,
    schemaVersion: SCHEMA_VERSION,
    id: newId.diagram(),
    revision: 0,
    title,
    createdAt: timestamp,
    updatedAt: timestamp,
    key: { tonic: { letter: 'C', accidental: 0 }, mode: 'major' },
    tempo: { bpm: 100, unit: 'quarter' },
    meter: { numerator: 4, denominator: 4, grouping: null },
    swing: null,
    notes: '',
    metadata: { genre: '', style: '', instruments: [], difficulty: null, tags: [] },
    provenance: null,
    groups: [],
    sections: [],
    connections: [],
    paths: [{ id: pathId, name: 'Main', steps: [] }],
    activePathId: pathId,
    customScales: [],
  };
}

export function createSection(name: string, kind: SectionKind, measures = 4): Section {
  return {
    id: newId.section(),
    name,
    kind,
    measures,
    pickupTicks: 0,
    key: null,
    tempo: null,
    meter: null,
    scale: null,
    notes: '',
    groupId: null,
    layout: { x: 0, y: 0 },
    events: [],
  };
}

export const createChordEvent = (chord: Chord, at: SectionPosition): ChordEvent => ({
  id: newId.event(),
  kind: 'chord',
  at,
  chord,
  durationTicks: null,
  scales: { primary: null, alternatives: [] },
});
