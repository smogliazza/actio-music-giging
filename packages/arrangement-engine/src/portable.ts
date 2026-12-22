// SPDX-License-Identifier: Apache-2.0
import { DiagramDocument, FORMAT_NAME, LIMITS, SCHEMA_VERSION } from '@musical-sketch/shared-types';
import { validateDiagram, type Issue } from './validate';

export type ImportError =
  | { code: 'too-large' }
  | { code: 'not-json' }
  | { code: 'wrong-format' }
  | { code: 'newer-version'; version: number }
  | { code: 'invalid'; details: string[] };
export type ImportResult =
  | { ok: true; document: DiagramDocument; migratedFrom: number | null }
  | { ok: false; error: ImportError };

/** migrations[n] upgrades a version n document to version n + 1. */
export type Migrations = Record<number, (doc: Record<string, unknown>) => Record<string, unknown>>;
export const MIGRATIONS: Migrations = {};

export const exportDiagram = (doc: DiagramDocument) => JSON.stringify(doc, null, 2) + '\n';

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Imported text is data only: parsed as JSON, migrated, then fully validated. */
export function importDiagram(
  text: string,
  migrations = MIGRATIONS,
  target: number = SCHEMA_VERSION,
): ImportResult {
  if (new TextEncoder().encode(text).length > LIMITS.fileBytes) return fail({ code: 'too-large' });
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return fail({ code: 'not-json' });
  }
  if (!isRecord(data) || data.format !== FORMAT_NAME) return fail({ code: 'wrong-format' });
  const version = data.schemaVersion;
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 0) {
    return fail({ code: 'wrong-format' });
  }
  if (version > target) return fail({ code: 'newer-version', version });
  let current = data;
  for (let v = version; v < target; v++) {
    const migrate = migrations[v];
    if (!migrate) return fail({ code: 'wrong-format' });
    try {
      current = { ...migrate(current), schemaVersion: v + 1 };
    } catch {
      return fail({ code: 'invalid', details: [`migration ${v}`] });
    }
  }
  const parsed = DiagramDocument.safeParse(current);
  if (!parsed.success) {
    const details = parsed.error.issues
      .slice(0, 10)
      .map((i) => `${i.path.join('.')}: ${i.message}`);
    return fail({ code: 'invalid', details });
  }
  const issues: Issue[] = validateDiagram(parsed.data);
  if (issues.length > 0) {
    return fail({ code: 'invalid', details: issues.slice(0, 10).map((i) => `${i.at}: ${i.code}`) });
  }
  return { ok: true, document: parsed.data, migratedFrom: version < target ? version : null };
}

const fail = (error: ImportError): ImportResult => ({ ok: false, error });
