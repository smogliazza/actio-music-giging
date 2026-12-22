// SPDX-License-Identifier: Apache-2.0
import {
  LIMITS,
  newId,
  type ArrangementPath,
  type Connection,
  type ConnectionKind,
  type DiagramDocument,
  type PathStep,
  type SectionId,
} from '@musical-sketch/shared-types';

export const isForward = (kind: ConnectionKind) => kind === 'next' || kind === 'branch';

export const outgoing = (doc: DiagramDocument, from: SectionId) =>
  doc.connections.filter((c) => c.from === from);

/** Would a forward edge from -> to close a cycle through other forward edges? */
export function createsForwardCycle(
  connections: readonly Connection[],
  from: SectionId,
  to: SectionId,
): boolean {
  const pending = [to];
  const seen = new Set<SectionId>();
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (node === from) return true;
    if (seen.has(node)) continue;
    seen.add(node);
    for (const c of connections) if (isForward(c.kind) && c.from === node) pending.push(c.to);
  }
  return false;
}

export function hasForwardCycle(connections: readonly Connection[]): boolean {
  const forward = connections.filter((c) => isForward(c.kind));
  const incoming = new Map<SectionId, number>();
  for (const c of forward) {
    incoming.set(c.from, incoming.get(c.from) ?? 0);
    incoming.set(c.to, (incoming.get(c.to) ?? 0) + 1);
  }
  const ready = [...incoming].filter(([, n]) => n === 0).map(([id]) => id);
  let visited = 0;
  for (let node = ready.pop(); node !== undefined; node = ready.pop()) {
    visited++;
    for (const c of forward) {
      if (c.from !== node) continue;
      const left = (incoming.get(c.to) ?? 0) - 1;
      incoming.set(c.to, left);
      if (left === 0) ready.push(c.to);
    }
  }
  return visited < incoming.size;
}

/** Repeat and return connections still available after the given steps. */
export function isExhausted(connection: Connection, steps: readonly PathStep[]): boolean {
  if (connection.times === null) return false;
  return steps.filter((s) => s.via === connection.id).length >= connection.times;
}

/** Routes a performance may take after the last step. */
export function continuations(doc: DiagramDocument, steps: readonly PathStep[]): Connection[] {
  const last = steps.at(-1);
  if (!last) return [];
  return outgoing(doc, last.sectionId).filter((c) => !isExhausted(c, steps));
}

/** Sections with no forward edge arriving are natural starting points. */
export function startSections(doc: DiagramDocument) {
  const targets = new Set(doc.connections.filter((c) => isForward(c.kind)).map((c) => c.to));
  const starts = doc.sections.filter((s) => !targets.has(s.id));
  return starts.length > 0 ? starts : doc.sections.slice(0, 1);
}

const PRIORITY: Record<ConnectionKind, number> = { repeat: 0, return: 1, next: 2, branch: 3 };

/**
 * The conventional reading of the graph: play each repeat, then each return,
 * then move on through "next". Branches are taken only when nothing else leads on.
 */
export function generateSteps(doc: DiagramDocument, prefix: readonly PathStep[] = []): PathStep[] {
  const steps = [...prefix];
  if (steps.length === 0) {
    const [first] = startSections(doc);
    if (!first) return [];
    steps.push({ id: newId.step(), sectionId: first.id, via: null });
  }
  while (steps.length < LIMITS.stepsPerPath) {
    const [choice] = continuations(doc, steps).sort((a, b) => PRIORITY[a.kind] - PRIORITY[b.kind]);
    if (!choice) break;
    steps.push({ id: newId.step(), sectionId: choice.to, via: choice.id });
  }
  return steps;
}

/** Index of the first step that the graph does not allow, or -1. */
export function firstInvalidStep(doc: DiagramDocument, steps: readonly PathStep[]): number {
  const sections = new Set(doc.sections.map((s) => s.id));
  const connections = new Map(doc.connections.map((c) => [c.id, c]));
  return steps.findIndex((step, index) => {
    if (!sections.has(step.sectionId)) return true;
    const previous = steps[index - 1];
    if (!previous) return step.via !== null;
    const via = step.via === null ? undefined : connections.get(step.via);
    return (
      !via ||
      via.from !== previous.sectionId ||
      via.to !== step.sectionId ||
      isExhausted(via, steps.slice(0, index))
    );
  });
}

/**
 * Re-fits a path after a structural edit: skips removed sections, re-links
 * neighbours where the graph allows it, and stops at the first real gap.
 */
export function repairPath(
  doc: DiagramDocument,
  path: ArrangementPath,
): { path: ArrangementPath; shortened: boolean } {
  if (firstInvalidStep(doc, path.steps) === -1) return { path, shortened: false };
  const alive = new Set(doc.sections.map((s) => s.id));
  const wanted = path.steps.filter((s) => alive.has(s.sectionId));
  const steps: PathStep[] = [];
  for (const step of wanted) {
    const previous = steps.at(-1);
    if (!previous) {
      steps.push({ ...step, via: null });
      continue;
    }
    const options = continuations(doc, steps).filter((c) => c.to === step.sectionId);
    const via = options.find((c) => c.id === step.via) ?? options[0];
    if (!via) break;
    steps.push({ ...step, via: via.id });
  }
  return { path: { ...path, steps }, shortened: steps.length < wanted.length };
}
