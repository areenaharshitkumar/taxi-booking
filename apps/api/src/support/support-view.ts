import type { SupportSessionView } from '@taxi/shared';
import type { Prisma } from '../generated/prisma/client';

export const supportSessionSelect = {
  id: true,
  adminName: true,
  reason: true,
  startedAt: true,
  expiresAt: true,
  endedAt: true,
} as const satisfies Prisma.SupportSessionSelect;

export function toSupportSessionView(
  row: Prisma.SupportSessionGetPayload<{ select: typeof supportSessionSelect }>,
  now: Date = new Date(),
): SupportSessionView {
  return {
    id: row.id,
    adminName: row.adminName,
    reason: row.reason,
    startedAt: row.startedAt.toISOString(),
    expiresAt: row.expiresAt.toISOString(),
    endedAt: row.endedAt?.toISOString() ?? null,
    active: row.endedAt === null && row.expiresAt > now,
  };
}
