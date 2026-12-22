// SPDX-License-Identifier: Apache-2.0
/** Pure editing operations. Each returns a new, valid document. */
import {
  intervalBetween,
  transposeChord,
  transposeKey,
  transposeScaleRef,
  type Interval,
  type SpellingPreference,
} from '@musical-sketch/music-engine';
import {
  LIMITS,
  newId,
  type ArrangementPath,
  type Connection,
  type ConnectionId,
  type ConnectionKind,
  type CustomScaleId,
  type DiagramDocument,
  type EventId,
  type GroupId,
  type Key,
  type Meter,
  type MusicalEvent,
  type PathId,
  type Section,
  type SectionId,
} from '@musical-sketch/shared-types';
import { beatLengths, sectionBars, sectionTick, unitTicks } from '@musical-sketch/timeline-engine';
import { continuations, createsForwardCycle, generateSteps, isForward, repairPath } from './graph';

type Doc = DiagramDocument;

export const activePath = (doc: Doc): ArrangementPath => {
  const path = doc.paths.find((p) => p.id === doc.activePathId) ?? doc.paths[0];
  if (!path) throw new Error('A diagram always has at least one path');
  return path;
};

const mapSection = (doc: Doc, id: SectionId, change: (section: Section) => Section): Doc => ({
  ...doc,
  sections: doc.sections.map((s) => (s.id === id ? change(s) : s)),
});

export const repairPaths = (doc: Doc): Doc => ({
  ...doc,
  paths: doc.paths.map((p) => repairPath(doc, p).path),
});

const nextConnection = (from: SectionId, to: SectionId): Connection => ({
  id: newId.connection(),
  from,
  to,
  kind: 'next',
  label: '',
  times: null,
  condition: '',
});

const COLUMN = 260;

/** Appends a section, linked from the end of the active path so it is heard at once. */
export function addSection(doc: Doc, section: Section): Doc {
  if (doc.sections.length >= LIMITS.sections) return doc;
  const path = activePath(doc);
  const lastId = path.steps.at(-1)?.sectionId;
  const last = doc.sections.find((s) => s.id === lastId);
  const rightmost = Math.max(-COLUMN, ...doc.sections.map((s) => s.layout.x));
  const placed = {
    ...section,
    layout: last
      ? { x: last.layout.x + COLUMN, y: last.layout.y }
      : { x: rightmost + COLUMN, y: 0 },
  };
  const taken = (s: Section) =>
    Math.abs(s.layout.x - placed.layout.x) < 200 && Math.abs(s.layout.y - placed.layout.y) < 110;
  while (doc.sections.some(taken)) placed.layout.y += 130;

  const connection = last && nextConnection(last.id, placed.id);
  const step = { id: newId.step(), sectionId: placed.id, via: connection?.id ?? null };
  return {
    ...doc,
    sections: [...doc.sections, placed],
    connections: connection ? [...doc.connections, connection] : doc.connections,
    paths: doc.paths.map((p) =>
      p.id === path.id && (last || p.steps.length === 0) ? { ...p, steps: [...p.steps, step] } : p,
    ),
  };
}

export const updateSection = (
  doc: Doc,
  id: SectionId,
  patch: Partial<Omit<Section, 'id' | 'events' | 'measures' | 'meter' | 'pickupTicks'>>,
): Doc => mapSection(doc, id, (s) => ({ ...s, ...patch }));

export function duplicateSection(doc: Doc, id: SectionId, name: string): Doc {
  const source = doc.sections.find((s) => s.id === id);
  if (!source) return doc;
  const events = source.events.map((e) => ({ ...e, id: newId.event() }));
  return addSection(doc, { ...source, id: newId.section(), name, events });
}

/** Removes a section and bridges a simple chain across the gap it leaves. */
export function deleteSection(doc: Doc, id: SectionId): Doc {
  const into = doc.connections.filter((c) => c.to === id && c.from !== id && isForward(c.kind));
  const out = doc.connections.filter((c) => c.from === id && c.to !== id && isForward(c.kind));
  const connections = doc.connections.filter((c) => c.from !== id && c.to !== id);
  for (const a of into) {
    for (const b of out) {
      if (connections.some((c) => c.from === a.from && c.to === b.to && isForward(c.kind)))
        continue;
      connections.push({ ...a, id: newId.connection(), to: b.to });
    }
  }
  return repairPaths({
    ...doc,
    sections: doc.sections.filter((s) => s.id !== id),
    connections,
  });
}

/** True when every section is linked once, in list order, and played in that order. */
export function isSimpleChain(doc: Doc): boolean {
  const { steps } = activePath(doc);
  return (
    doc.connections.length === Math.max(0, doc.sections.length - 1) &&
    steps.length === doc.sections.length &&
    steps.every((step, i) => step.sectionId === doc.sections[i]?.id) &&
    doc.connections.every((c) => c.kind === 'next')
  );
}

/**
 * Moves a section in the list. In a plain chain the order *is* the arrangement,
 * so links and path follow; once routes exist, the graph stays as drawn.
 */
export function moveSection(doc: Doc, id: SectionId, toIndex: number): Doc {
  const section = doc.sections.find((s) => s.id === id);
  if (!section) return doc;
  const sections = doc.sections.filter((s) => s.id !== id);
  sections.splice(Math.max(0, Math.min(toIndex, sections.length)), 0, section);
  if (!isSimpleChain(doc)) return { ...doc, sections };

  const slots = doc.sections.map((s) => s.layout);
  const placed = sections.map((s, i) => ({ ...s, layout: slots[i] ?? s.layout }));
  const connections = placed.slice(1).map((s, i) => {
    const from = placed[i]?.id ?? s.id;
    const same = doc.connections.find((c) => c.from === from && c.to === s.id);
    return same ?? nextConnection(from, s.id);
  });
  const chained = { ...doc, sections: placed, connections };
  const oldSteps = activePath(doc).steps;
  const steps = placed.map((s, i) => ({
    id: oldSteps.find((step) => step.sectionId === s.id)?.id ?? newId.step(),
    sectionId: s.id,
    via: connections[i - 1]?.id ?? null,
  }));
  return repairPaths({
    ...chained,
    paths: doc.paths.map((p) => (p.id === doc.activePathId ? { ...p, steps } : p)),
  });
}

/** Moves events that no longer fit into the nearest free earlier position. */
function refit(section: Section, globalMeter: Meter): Section {
  const bars = new Map(sectionBars(section, globalMeter).map((b) => [b.measure, b]));
  const taken = new Set<string>();
  const slot = (kind: string, measure: number, tick: number) => `${kind}:${measure}:${tick}`;
  const fits = (e: MusicalEvent) => e.at.tick < (bars.get(e.at.measure)?.length ?? 0);
  for (const e of section.events) if (fits(e)) taken.add(slot(e.kind, e.at.measure, e.at.tick));
  const events = section.events.map((event) => {
    if (fits(event)) return event;
    const bar = bars.get(event.at.measure);
    if (!bar) return event;
    let tick = beatLengths(bar.meter)
      .slice(0, -1)
      .reduce((a, b) => a + b, 0);
    if (tick >= bar.length) tick = 0;
    let step = Math.floor((bar.length - tick) / 2);
    let candidate = tick;
    while (taken.has(slot(event.kind, event.at.measure, candidate)) && step >= 1) {
      candidate = tick + step;
      step = Math.floor(step / 2);
    }
    // Pathologically dense bars: walk back to any free tick rather than collide.
    while (taken.has(slot(event.kind, event.at.measure, candidate)) && candidate > 0) candidate--;
    taken.add(slot(event.kind, event.at.measure, candidate));
    return { ...event, at: { ...event.at, tick: candidate } };
  });
  return { ...section, events };
}

export const setSectionMeter = (doc: Doc, id: SectionId, meter: Meter | null): Doc =>
  mapSection(doc, id, (s) => {
    const limit = unitTicks(meter ?? doc.meter) * ((meter ?? doc.meter).numerator - 1);
    return refit({ ...s, meter, pickupTicks: Math.min(s.pickupTicks, limit) }, doc.meter);
  });

export function setGlobalMeter(doc: Doc, meter: Meter): Doc {
  const limit = unitTicks(meter) * (meter.numerator - 1);
  const sections = doc.sections.map((s) =>
    refit(s.meter ? s : { ...s, pickupTicks: Math.min(s.pickupTicks, limit) }, meter),
  );
  return { ...doc, meter, sections };
}

/** Events that a shorter section or pickup would drop, so the UI can ask first. */
export const eventsBeyond = (section: Section, measures: number) =>
  section.events.filter((e) => e.at.measure >= measures);

export const setMeasures = (doc: Doc, id: SectionId, measures: number): Doc => {
  const count = Math.max(1, Math.min(measures, LIMITS.measuresPerSection));
  return mapSection(doc, id, (s) => ({
    ...s,
    measures: count,
    events: s.events.filter((e) => e.at.measure < count),
  }));
};

export const setPickup = (doc: Doc, id: SectionId, pickupTicks: number): Doc =>
  mapSection(doc, id, (s) => {
    const events = s.events.filter((e) => e.at.measure >= 0 || e.at.tick < pickupTicks);
    return { ...s, pickupTicks, events };
  });

/**
 * Adds or replaces an event. Chord, tempo and meter events own their position.
 * A position outside the section is ignored.
 */
export function putEvent(doc: Doc, sectionId: SectionId, event: MusicalEvent): Doc {
  return mapSection(doc, sectionId, (s) => {
    if (sectionTick(sectionBars(s, doc.meter), event.at) === null) return s;
    const exclusive = event.kind === 'chord' || event.kind === 'tempo' || event.kind === 'meter';
    const collides = (e: MusicalEvent) =>
      exclusive &&
      e.kind === event.kind &&
      e.at.measure === event.at.measure &&
      e.at.tick === event.at.tick;
    const exists = s.events.some((e) => e.id === event.id);
    const others = s.events.filter((e) => e.id === event.id || !collides(e));
    const events = exists ? others.map((e) => (e.id === event.id ? event : e)) : [...others, event];
    if (events.length > LIMITS.eventsPerSection) return s;
    return event.kind === 'meter' ? refit({ ...s, events }, doc.meter) : { ...s, events };
  });
}

export const deleteEvent = (doc: Doc, sectionId: SectionId, id: EventId): Doc =>
  mapSection(doc, sectionId, (s) => {
    const removed = s.events.find((e) => e.id === id);
    const next = { ...s, events: s.events.filter((e) => e.id !== id) };
    return removed?.kind === 'meter' ? refit(next, doc.meter) : next;
  });

export type ConnectError = 'cycle' | 'duplicate' | 'self' | 'unknown-section';

export function connect(
  doc: Doc,
  from: SectionId,
  to: SectionId,
  kind: ConnectionKind,
  times = 1,
): { ok: true; doc: Doc; connection: Connection } | { ok: false; error: ConnectError } {
  const known = (id: SectionId) => doc.sections.some((s) => s.id === id);
  if (!known(from) || !known(to)) return { ok: false, error: 'unknown-section' };
  if (from === to && kind !== 'repeat') return { ok: false, error: 'self' };
  if (doc.connections.some((c) => c.from === from && c.to === to && c.kind === kind)) {
    return { ok: false, error: 'duplicate' };
  }
  if (isForward(kind) && createsForwardCycle(doc.connections, from, to)) {
    return { ok: false, error: 'cycle' };
  }
  const connection: Connection = {
    ...nextConnection(from, to),
    kind,
    times: isForward(kind) ? null : times,
  };
  return { ok: true, connection, doc: { ...doc, connections: [...doc.connections, connection] } };
}

/** The most useful connection kind for a new link: forward if possible, else a return. */
export function suggestKind(doc: Doc, from: SectionId, to: SectionId): ConnectionKind {
  if (from === to) return 'repeat';
  if (createsForwardCycle(doc.connections, from, to)) return 'return';
  return doc.connections.some((c) => c.from === from && c.kind === 'next') ? 'branch' : 'next';
}

/** Keeps the connection's ID, so a path that already uses it keeps its choice. */
export const updateConnection = (
  doc: Doc,
  id: ConnectionId,
  patch: Partial<Pick<Connection, 'kind' | 'label' | 'times' | 'condition'>>,
): Doc => {
  const current = doc.connections.find((c) => c.id === id);
  if (!current) return doc;
  if (patch.kind && patch.kind !== current.kind) {
    const others = { ...doc, connections: doc.connections.filter((c) => c.id !== id) };
    if (!connect(others, current.from, current.to, patch.kind).ok) return doc;
  }
  return repairPaths({
    ...doc,
    connections: doc.connections.map((c) => {
      if (c.id !== id) return c;
      const next = { ...c, ...patch };
      return { ...next, times: isForward(next.kind) ? null : (next.times ?? 1) };
    }),
  });
};

export const deleteConnection = (doc: Doc, id: ConnectionId): Doc =>
  repairPaths({ ...doc, connections: doc.connections.filter((c) => c.id !== id) });

const mapPath = (
  doc: Doc,
  id: PathId,
  change: (path: ArrangementPath) => ArrangementPath,
): Doc => ({
  ...doc,
  paths: doc.paths.map((p) => (p.id === id ? change(p) : p)),
});

export const startPath = (doc: Doc, id: PathId, sectionId: SectionId): Doc =>
  mapPath(doc, id, (p) => ({ ...p, steps: [{ id: newId.step(), sectionId, via: null }] }));

export const extendPath = (doc: Doc, id: PathId, via: ConnectionId): Doc =>
  mapPath(doc, id, (p) => {
    const choice = continuations(doc, p.steps).find((c) => c.id === via);
    if (!choice || p.steps.length >= LIMITS.stepsPerPath) return p;
    return { ...p, steps: [...p.steps, { id: newId.step(), sectionId: choice.to, via }] };
  });

export const truncatePath = (doc: Doc, id: PathId, length: number): Doc =>
  mapPath(doc, id, (p) => ({ ...p, steps: p.steps.slice(0, length) }));

export const autoPath = (doc: Doc, id: PathId): Doc =>
  mapPath(doc, id, (p) => ({ ...p, steps: generateSteps(doc) }));

export function addPath(doc: Doc, name: string): Doc {
  if (doc.paths.length >= LIMITS.paths) return doc;
  const path = { id: newId.path(), name, steps: generateSteps(doc) };
  return { ...doc, paths: [...doc.paths, path], activePathId: path.id };
}

export const renamePath = (doc: Doc, id: PathId, name: string): Doc =>
  mapPath(doc, id, (p) => ({ ...p, name }));

export function deletePath(doc: Doc, id: PathId): Doc {
  const paths = doc.paths.filter((p) => p.id !== id);
  const [first] = paths;
  if (!first) return doc;
  return { ...doc, paths, activePathId: doc.activePathId === id ? first.id : doc.activePathId };
}

export function groupSections(doc: Doc, ids: readonly SectionId[], name: string): Doc {
  const id: GroupId = newId.group();
  const sections = doc.sections.map((s) => (ids.includes(s.id) ? { ...s, groupId: id } : s));
  return pruneGroups({ ...doc, groups: [...doc.groups, { id, name }], sections });
}

export const setGroup = (doc: Doc, sectionId: SectionId, groupId: GroupId | null): Doc =>
  pruneGroups(mapSection(doc, sectionId, (s) => ({ ...s, groupId })));

const pruneGroups = (doc: Doc): Doc => ({
  ...doc,
  groups: doc.groups.filter((g) => doc.sections.some((s) => s.groupId === g.id)),
});

export function deleteCustomScale(doc: Doc, id: CustomScaleId): Doc {
  const kept = <T extends { type: string; customScaleId?: CustomScaleId }>(ref: T) =>
    ref.customScaleId !== id;
  return {
    ...doc,
    customScales: doc.customScales.filter((s) => s.id !== id),
    sections: doc.sections.map((s) => ({
      ...s,
      scale: s.scale && kept(s.scale) ? s.scale : null,
      events: s.events.map((e) =>
        e.kind === 'chord'
          ? {
              ...e,
              scales: {
                primary: e.scales.primary && kept(e.scales.primary) ? e.scales.primary : null,
                alternatives: e.scales.alternatives.filter(kept),
              },
            }
          : e,
      ),
    })),
  };
}

/** Moves every pitch in the document by one interval, preserving all relationships. */
export function transposeByInterval(doc: Doc, interval: Interval, key?: Key): Doc {
  const moveKey = (k: Key): Key => ({
    ...k,
    tonic: transposeChordRoot(k.tonic, interval),
  });
  return {
    ...doc,
    key: key ?? moveKey(doc.key),
    sections: doc.sections.map((s) => ({
      ...s,
      key: s.key && moveKey(s.key),
      scale: s.scale && transposeScaleRef(s.scale, interval),
      events: s.events.map((e) =>
        e.kind === 'chord'
          ? {
              ...e,
              chord: transposeChord(e.chord, interval),
              scales: {
                primary: e.scales.primary && transposeScaleRef(e.scales.primary, interval),
                alternatives: e.scales.alternatives.map((r) => transposeScaleRef(r, interval)),
              },
            }
          : e,
      ),
    })),
  };
}

const transposeChordRoot = (tonic: Key['tonic'], interval: Interval) =>
  transposeScaleRef({ type: 'library', tonic, scaleId: 'major' }, interval).tonic;

export function transposeBySemitones(
  doc: Doc,
  semitones: number,
  preference: SpellingPreference = 'auto',
): Doc {
  const key = transposeKey(doc.key, semitones, preference);
  return transposeByInterval(doc, intervalBetween(doc.key.tonic, key.tonic), key);
}

/**
 * Changing the key moves the music with it. `keepPitches` is the explicit
 * request to relabel the tonal centre and leave every sounding note alone.
 */
export const setKey = (doc: Doc, key: Key, keepPitches = false): Doc =>
  keepPitches
    ? { ...doc, key }
    : transposeByInterval(doc, intervalBetween(doc.key.tonic, key.tonic), key);

/** An independent diagram that records where it came from. */
export function copyDiagram(doc: Doc, creator: string, title = doc.title, now = new Date()): Doc {
  const timestamp = now.toISOString();
  return {
    ...doc,
    id: newId.diagram(),
    revision: 0,
    title,
    createdAt: timestamp,
    updatedAt: timestamp,
    provenance: {
      sourceDiagramId: doc.id,
      sourceRevision: doc.revision,
      sourceTitle: doc.title,
      sourceCreator: creator,
    },
  };
}
