// SPDX-License-Identifier: Apache-2.0
import { importDiagram } from '@musical-sketch/arrangement-engine';
import type { DiagramDocument } from '@musical-sketch/shared-types';
import type { components, paths } from '@musical-sketch/shared-types/api';
import { QueryClient } from '@tanstack/react-query';
import createClient from 'openapi-fetch';

export type Schemas = components['schemas'];

export const api = createClient<paths>({
  baseUrl: `${window.location.origin}/api/v1`,
  headers: { 'X-Requested-With': 'sketch' },
  // Looked up at call time, so that tests can replace it.
  fetch: (request) => globalThis.fetch(request),
});

/** `code` is the server's stable reason, or `offline` when it could not be reached. */
export class ApiFailure extends Error {
  constructor(
    readonly code: string,
    readonly currentRevision: number | null = null,
  ) {
    super(code);
  }
}

const isErrorBody = (value: unknown): value is Schemas['ErrorBody'] =>
  typeof value === 'object' && value !== null && 'error' in value;

/** Resolves to the response data, or throws an `ApiFailure`. */
export async function request<T>(
  call: Promise<{ data?: T; error?: unknown; response: Response }>,
): Promise<T> {
  let result;
  try {
    result = await call;
  } catch {
    // Unreachable, or something other than our API answered.
    throw new ApiFailure('offline');
  }
  if (result.response.ok) return result.data as T;
  if (isErrorBody(result.error)) {
    throw new ApiFailure(result.error.error.code, result.error.error.current_revision ?? null);
  }
  throw new ApiFailure(result.response.status >= 500 ? 'offline' : 'internal');
}

export const failureCode = (error: unknown) =>
  error instanceof ApiFailure ? error.code : 'internal';

/** Documents from the server pass the same checks as an imported file. */
export function readDocument(value: unknown): DiagramDocument {
  const result = importDiagram(JSON.stringify(value));
  if (!result.ok) throw new ApiFailure(`document-${result.error.code}`);
  return result.document;
}

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 10_000,
      retry: (count, error) => count < 2 && failureCode(error) === 'offline',
    },
  },
});
