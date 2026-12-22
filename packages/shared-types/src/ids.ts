// SPDX-License-Identifier: Apache-2.0
import { z } from 'zod';

const localId = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);

export const DiagramId = z.uuid().brand<'DiagramId'>();
export type DiagramId = z.infer<typeof DiagramId>;
export const SectionId = localId.brand<'SectionId'>();
export type SectionId = z.infer<typeof SectionId>;
export const EventId = localId.brand<'EventId'>();
export type EventId = z.infer<typeof EventId>;
export const ConnectionId = localId.brand<'ConnectionId'>();
export type ConnectionId = z.infer<typeof ConnectionId>;
export const PathId = localId.brand<'PathId'>();
export type PathId = z.infer<typeof PathId>;
export const PathStepId = localId.brand<'PathStepId'>();
export type PathStepId = z.infer<typeof PathStepId>;
export const GroupId = localId.brand<'GroupId'>();
export type GroupId = z.infer<typeof GroupId>;
export const CustomScaleId = localId.brand<'CustomScaleId'>();
export type CustomScaleId = z.infer<typeof CustomScaleId>;

/** Every ID is a UUID v4 so that documents created offline never collide. */
const uuid = () => globalThis.crypto.randomUUID();
export const newId = {
  diagram: () => uuid() as DiagramId,
  section: () => uuid() as SectionId,
  event: () => uuid() as EventId,
  connection: () => uuid() as ConnectionId,
  path: () => uuid() as PathId,
  step: () => uuid() as PathStepId,
  group: () => uuid() as GroupId,
  scale: () => uuid() as CustomScaleId,
};
