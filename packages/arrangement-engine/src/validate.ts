// SPDX-License-Identifier: Apache-2.0
import type { DiagramDocument, ScaleRef } from '@musical-sketch/shared-types';
import { barTicks, sectionBars, sectionTick } from '@musical-sketch/timeline-engine';
import { firstInvalidStep, hasForwardCycle, isForward } from './graph';

export type IssueCode =
  | 'duplicate-id'
  | 'unknown-section'
  | 'unknown-group'
  | 'unknown-scale'
  | 'unknown-active-path'
  | 'invalid-cycle'
  | 'self-connection'
  | 'invalid-times'
  | 'invalid-path'
  | 'event-out-of-range'
  | 'event-collision'
  | 'meter-not-on-barline'
  | 'invalid-grouping'
  | 'invalid-pickup';

export interface Issue {
  code: IssueCode;
  /** JSON-style location, e.g. "sections.2.events.0". */
  at: string;
}

/** Cross-reference rules that a schema alone cannot express. Mirrored by the API. */
export function validateDiagram(doc: DiagramDocument): Issue[] {
  const issues: Issue[] = [];
  const add = (code: IssueCode, at: string) => issues.push({ code, at });
  const unique = (ids: readonly string[], at: string) => {
    if (new Set(ids).size !== ids.length) add('duplicate-id', at);
  };
  const sections = new Set(doc.sections.map((s) => s.id));
  const groups = new Set(doc.groups.map((g) => g.id));
  const scales = new Set(doc.customScales.map((s) => s.id));
  unique(
    doc.sections.map((s) => s.id),
    'sections',
  );
  unique(
    doc.sections.flatMap((s) => s.events.map((e) => e.id)),
    'events',
  );
  unique(
    doc.connections.map((c) => c.id),
    'connections',
  );
  unique(
    doc.paths.map((p) => p.id),
    'paths',
  );
  unique(
    doc.paths.flatMap((p) => p.steps.map((s) => s.id)),
    'steps',
  );
  unique(
    doc.groups.map((g) => g.id),
    'groups',
  );
  unique(
    doc.customScales.map((s) => s.id),
    'customScales',
  );

  const checkScale = (ref: ScaleRef | null, at: string) => {
    if (ref?.type === 'custom' && !scales.has(ref.customScaleId)) add('unknown-scale', at);
  };
  const checkMeter = (meter: DiagramDocument['meter'], at: string) => {
    if (meter.grouping && meter.grouping.reduce((a, b) => a + b, 0) !== meter.numerator) {
      add('invalid-grouping', at);
    }
  };
  checkMeter(doc.meter, 'meter');

  for (const [i, section] of doc.sections.entries()) {
    const at = `sections.${i}`;
    if (section.groupId && !groups.has(section.groupId)) add('unknown-group', at);
    checkScale(section.scale, at);
    if (section.meter) checkMeter(section.meter, at);
    if (section.pickupTicks >= barTicks(section.meter ?? doc.meter)) add('invalid-pickup', at);
    const bars = sectionBars(section, doc.meter);
    const occupied = new Set<string>();
    for (const [j, event] of section.events.entries()) {
      const eventAt = `${at}.events.${j}`;
      if (sectionTick(bars, event.at) === null) add('event-out-of-range', eventAt);
      if (event.kind === 'chord' || event.kind === 'tempo' || event.kind === 'meter') {
        const slot = `${event.kind}:${event.at.measure}:${event.at.tick}`;
        if (occupied.has(slot)) add('event-collision', eventAt);
        occupied.add(slot);
      }
      if (event.kind === 'meter') {
        checkMeter(event.meter, eventAt);
        if (event.at.tick !== 0 || event.at.measure < 0) add('meter-not-on-barline', eventAt);
      }
      if (event.kind === 'chord') {
        checkScale(event.scales.primary, eventAt);
        for (const ref of event.scales.alternatives) checkScale(ref, eventAt);
      }
    }
  }

  for (const [i, c] of doc.connections.entries()) {
    const at = `connections.${i}`;
    if (!sections.has(c.from) || !sections.has(c.to)) add('unknown-section', at);
    if (c.from === c.to && c.kind !== 'repeat') add('self-connection', at);
    if (isForward(c.kind) !== (c.times === null)) add('invalid-times', at);
  }
  if (hasForwardCycle(doc.connections)) add('invalid-cycle', 'connections');

  if (!doc.paths.some((p) => p.id === doc.activePathId)) add('unknown-active-path', 'activePathId');
  for (const [i, path] of doc.paths.entries()) {
    const step = firstInvalidStep(doc, path.steps);
    if (step >= 0) add('invalid-path', `paths.${i}.steps.${step}`);
  }
  return issues;
}
