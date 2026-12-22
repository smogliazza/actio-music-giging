// SPDX-License-Identifier: Apache-2.0
import {
  exportDiagram,
  importDiagram,
  type ImportResult,
} from '@musical-sketch/arrangement-engine';
import { LIMITS, newId, type DiagramDocument } from '@musical-sketch/shared-types';
import { db, insertDiagram } from '../../store/db';

export const FILE_EXTENSION = '.sketch.json';

export function downloadDiagram(doc: DiagramDocument) {
  const url = URL.createObjectURL(new Blob([exportDiagram(doc)], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download =
    doc.title
      .replace(/[^\p{L}\p{N} _-]/gu, '')
      .trim()
      .slice(0, 80) || 'diagram';
  link.download += FILE_EXTENSION;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** Never overwrites: a file whose ID is already on this device becomes a new diagram. */
export async function importFile(file: File): Promise<ImportResult> {
  if (file.size > LIMITS.fileBytes) return { ok: false, error: { code: 'too-large' } };
  const result = importDiagram(await file.text());
  if (!result.ok) return result;
  const taken = (await db.diagrams.get(result.document.id)) !== undefined;
  const id = taken ? newId.diagram() : result.document.id;
  // A revision number only means something to the server that assigned it.
  const document = { ...result.document, id, revision: 0 };
  await insertDiagram(document);
  return { ...result, document };
}
