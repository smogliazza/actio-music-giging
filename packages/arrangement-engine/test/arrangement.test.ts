// SPDX-License-Identifier: Apache-2.0
import { readFileSync, readdirSync } from 'node:fs';
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { makeChord, parsePitch } from '@musical-sketch/music-engine';
import { renderChord } from '@musical-sketch/notation-engine';
import {
  LIMITS,
  type ConnectionKind,
  type DiagramDocument,
  type SectionId,
} from '@musical-sketch/shared-types';
import {
  activePath,
  addPath,
  addSection,
  connect,
  copyDiagram,
  createChordEvent,
  createDiagram,
  createSection,
  deleteConnection,
  deleteSection,
  duplicateSection,
  exportDiagram,
  extendPath,
  generateSteps,
  groupSections,
  importDiagram,
  moveSection,
  putEvent,
  setGlobalMeter,
  setGroup,
  setKey,
  setMeasures,
  transposeBySemitones,
  updateConnection,
  updateSection,
  validateDiagram,
} from '../src';

const pitch = (name: string) => parsePitch(name) ?? { letter: 'C' as const, accidental: 0 };

function song(...names: string[]) {
  let doc = createDiagram('Song');
  for (const name of names) doc = addSection(doc, createSection(name, 'custom', 2));
  return doc;
}
const id = (doc: DiagramDocument, name: string): SectionId => {
  const section = doc.sections.find((s) => s.name === name);
  if (!section) throw new Error(name);
  return section.id;
};
const played = (doc: DiagramDocument, steps = activePath(doc).steps) =>
  steps.map((s) => doc.sections.find((x) => x.id === s.sectionId)?.name).join(' ');
function link(doc: DiagramDocument, from: string, to: string, kind: ConnectionKind, times = 1) {
  const result = connect(doc, id(doc, from), id(doc, to), kind, times);
  if (!result.ok) throw new Error(result.error);
  return result.doc;
}

describe('sections', () => {
  it('are heard as soon as they are added', () => {
    const doc = song('Intro', 'Verse', 'Chorus');
    expect(played(doc)).toBe('Intro Verse Chorus');
    expect(validateDiagram(doc)).toEqual([]);
  });

  it('keep their identity when reordered, and a plain chain follows the list', () => {
    const doc = song('A', 'B', 'C');
    const moved = moveSection(doc, id(doc, 'C'), 0);
    expect(played(moved)).toBe('C A B');
    expect(id(moved, 'C')).toBe(id(doc, 'C'));
    expect(validateDiagram(moved)).toEqual([]);
  });

  it('reordering never rewires a graph that has routes', () => {
    const doc = link(song('A', 'B', 'C'), 'A', 'C', 'branch');
    const moved = moveSection(doc, id(doc, 'C'), 0);
    expect(moved.connections).toEqual(doc.connections);
    expect(played(moved)).toBe('A B C');
  });

  it('deleting bridges the gap', () => {
    const doc = song('A', 'B', 'C');
    const next = deleteSection(doc, id(doc, 'B'));
    expect(played(next)).toBe('A C');
    expect(validateDiagram(next)).toEqual([]);
  });

  it('duplicates with fresh identities', () => {
    let doc = song('A');
    const chord = makeChord(pitch('C'));
    doc = putEvent(doc, id(doc, 'A'), createChordEvent(chord, { measure: 0, tick: 0 }));
    doc = duplicateSection(doc, id(doc, 'A'), 'A2');
    expect(validateDiagram(doc)).toEqual([]);
    expect(doc.sections[1]?.events[0]?.id).not.toBe(doc.sections[0]?.events[0]?.id);
  });

  it('drops a group with its last member', () => {
    let doc = song('A', 'B');
    doc = groupSections(doc, [id(doc, 'A')], 'Part 1');
    expect(doc.groups).toHaveLength(1);
    expect(setGroup(doc, id(doc, 'A'), null).groups).toHaveLength(0);
  });
});

describe('graph', () => {
  it('rejects forward cycles, self links and duplicates', () => {
    const doc = song('A', 'B');
    const [a, b] = [id(doc, 'A'), id(doc, 'B')];
    expect(connect(doc, b, a, 'next')).toEqual({ ok: false, error: 'cycle' });
    expect(connect(doc, a, a, 'branch')).toEqual({ ok: false, error: 'self' });
    expect(connect(doc, a, b, 'next')).toEqual({ ok: false, error: 'duplicate' });
    expect(connect(doc, b, a, 'return').ok).toBe(true);
  });

  it('plays repeats, then returns, then moves on', () => {
    let doc = song('Intro', 'Verse', 'Chorus', 'Outro');
    doc = link(doc, 'Verse', 'Verse', 'repeat', 1);
    doc = link(doc, 'Chorus', 'Verse', 'return', 1);
    expect(played(doc, generateSteps(doc))).toBe('Intro Verse Verse Chorus Verse Chorus Outro');
  });

  it('keeps every route in the graph when a path picks one', () => {
    let doc = song('Chorus', 'Outro');
    doc = addSection(doc, createSection('Solo', 'instrumental'));
    doc = deleteConnection(doc, doc.connections[1]?.id ?? doc.connections[0]!.id);
    doc = link(doc, 'Chorus', 'Solo', 'branch');
    const before = doc.connections.length;
    const solo = doc.connections.find((c) => c.kind === 'branch');
    doc = addPath(doc, 'Long version');
    const path = activePath(doc);
    doc = {
      ...doc,
      paths: doc.paths.map((p) => (p.id === path.id ? { ...p, steps: p.steps.slice(0, 1) } : p)),
    };
    if (solo) doc = extendPath(doc, path.id, solo.id);
    expect(played(doc)).toBe('Chorus Solo');
    expect(doc.connections).toHaveLength(before);
    expect(validateDiagram(doc)).toEqual([]);
  });

  it('refuses to exceed a repeat count, and re-fits when it is lowered', () => {
    let doc = link(song('A'), 'A', 'A', 'repeat', 2);
    const repeat = doc.connections[0]!;
    for (let i = 0; i < 5; i++) doc = extendPath(doc, doc.activePathId, repeat.id);
    expect(played(doc)).toBe('A A A');
    doc = updateConnection(doc, repeat.id, { times: 1 });
    expect(played(doc)).toBe('A A');
    expect(validateDiagram(doc)).toEqual([]);
  });
});

describe('any sequence of edits', () => {
  it('leaves a valid document', async () => {
    const op = fc.record({
      type: fc.nat(8),
      a: fc.nat(20),
      b: fc.nat(20),
      kind: fc.constantFrom<ConnectionKind>('next', 'branch', 'repeat', 'return'),
    });
    await fc.assert(
      fc.property(fc.array(op, { maxLength: 30 }), (ops) => {
        let doc = song('A', 'B');
        for (const { type, a, b, kind } of ops) {
          const from = doc.sections[a % (doc.sections.length || 1)];
          const to = doc.sections[b % (doc.sections.length || 1)];
          if (type <= 1 || !from || !to)
            doc = addSection(doc, createSection('N', 'verse', 1 + (a % 4)));
          else if (type === 2) doc = deleteSection(doc, from.id);
          else if (type === 3) doc = moveSection(doc, from.id, b);
          else if (type === 4) {
            const result = connect(doc, from.id, to.id, kind, 1 + (a % 3));
            if (result.ok) doc = result.doc;
          } else if (type === 5) {
            const connection = doc.connections[a % (doc.connections.length || 1)];
            if (connection) doc = deleteConnection(doc, connection.id);
          } else if (type === 6) {
            const bar = { measure: b % from.measures, tick: (a % 4) * 480 };
            doc = putEvent(doc, from.id, createChordEvent(makeChord(pitch('D')), bar));
          } else if (type === 7) {
            doc = setGlobalMeter(doc, { numerator: 1 + (a % 7), denominator: 8, grouping: null });
          } else doc = setMeasures(doc, from.id, 1 + (b % 5));
          expect(validateDiagram(doc)).toEqual([]);
        }
      }),
      { numRuns: 150 },
    );
  });
});

describe('transposition', () => {
  const key = { tonic: pitch('C'), mode: 'major' as const };
  const base = () => {
    const doc = song('A');
    const chord = makeChord(pitch('F#'), { quality: 'minor', seventh: 'minor' }, pitch('A'));
    return updateSection(
      putEvent(doc, id(doc, 'A'), createChordEvent(chord, { measure: 0, tick: 0 })),
      id(doc, 'A'),
      { key: { tonic: pitch('G'), mode: 'major' } },
    );
  };
  const text = (doc: DiagramDocument) => {
    const event = doc.sections[0]?.events[0];
    if (event?.kind !== 'chord') throw new Error();
    return renderChord(event.chord, { system: 'american', key: doc.key });
  };

  it('moves chords, basses and local keys together', () => {
    const doc = transposeBySemitones(base(), 3);
    expect(doc.key.tonic).toEqual(pitch('Eb'));
    expect(text(doc)).toBe('Am7/C');
    expect(doc.sections[0]?.key?.tonic).toEqual(pitch('Bb'));
  });

  it('changing key preserves relationships unless pitches are kept explicitly', () => {
    const target = { ...key, tonic: pitch('D') };
    expect(text(setKey(base(), target))).toBe('G♯m7/B');
    const relabelled = setKey(base(), target, true);
    expect(text(relabelled)).toBe('F♯m7/A');
    expect(relabelled.key).toEqual(target);
  });
});

describe('copies', () => {
  it('are independent and remember their source', () => {
    const doc = { ...song('A'), revision: 7 };
    const copy = copyDiagram(doc, 'Ana');
    expect(copy.id).not.toBe(doc.id);
    expect(copy.revision).toBe(0);
    expect(copy.provenance).toMatchObject({ sourceDiagramId: doc.id, sourceRevision: 7 });
    const edited = deleteSection(copy, id(copy, 'A'));
    expect(doc.sections).toHaveLength(1);
    expect(edited.sections).toHaveLength(0);
  });
});

describe('portable format', () => {
  const fixtures = new URL('../../../fixtures/', import.meta.url);
  const read = (path: string) => readFileSync(new URL(path, fixtures), 'utf8');

  it('round-trips', () => {
    const doc = song('A', 'B');
    expect(importDiagram(exportDiagram(doc))).toEqual({
      ok: true,
      document: doc,
      migratedFrom: null,
    });
  });

  it.each(readdirSync(new URL('valid/', fixtures)))('accepts shared fixture %s', (name) => {
    const result = importDiagram(read(`valid/${name}`));
    expect(result).toMatchObject({ ok: true });
  });

  interface Broken {
    name: string;
    set: Record<string, unknown>;
  }
  const broken: Broken[] = JSON.parse(read('invalid-mutations.json'));
  it.each(broken)('rejects shared mutation: $name', ({ set }) => {
    const doc = JSON.parse(read('valid/full-song.json'));
    for (const [pointer, value] of Object.entries(set)) {
      const keys = pointer.split('.');
      const leaf = keys.pop() ?? '';
      const parent = keys.reduce((node, key) => node[key], doc);
      parent[leaf] = value;
    }
    expect(importDiagram(JSON.stringify(doc)).ok).toBe(false);
  });

  it('explains why a file is refused', () => {
    const error = (text: string) => {
      const result = importDiagram(text);
      return result.ok ? null : result.error.code;
    };
    expect(error('{')).toBe('not-json');
    expect(error('[]')).toBe('wrong-format');
    expect(error('{"format":"other"}')).toBe('wrong-format');
    expect(error('{"format":"musical-sketch","schemaVersion":99}')).toBe('newer-version');
    expect(error('{"format":"musical-sketch","schemaVersion":1}')).toBe('invalid');
    expect(error(' '.repeat(LIMITS.fileBytes + 1))).toBe('too-large');
  });

  it('migrates older versions step by step before validating', () => {
    const current = song('A');
    const { title, ...rest } = current;
    const old = JSON.stringify({ ...rest, name: title, schemaVersion: 0 });
    const result = importDiagram(old, { 0: ({ name, ...doc }) => ({ ...doc, title: name }) });
    expect(result).toEqual({ ok: true, document: current, migratedFrom: 0 });
    expect(importDiagram(old).ok).toBe(false);
  });
});
