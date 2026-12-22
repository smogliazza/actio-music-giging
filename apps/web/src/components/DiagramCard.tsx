// SPDX-License-Identifier: Apache-2.0
import type { DiagramDocument } from '@musical-sketch/shared-types';

/** The song's own shape: sections in playing order, sized by length. */
export function ShapeStrip({ doc }: { doc: DiagramDocument }) {
  const steps = doc.paths.find((p) => p.id === doc.activePathId)?.steps ?? [];
  return (
    <span aria-hidden className="mb-3 flex h-5 gap-0.5 overflow-hidden rounded">
      {steps.map((step) => {
        const section = doc.sections.find((s) => s.id === step.sectionId);
        return (
          section && (
            <span
              key={step.id}
              style={{ flexGrow: section.measures, background: `var(--kind-${section.kind})` }}
            />
          )
        );
      })}
    </span>
  );
}
