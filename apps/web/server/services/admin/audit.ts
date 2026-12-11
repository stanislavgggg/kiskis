import type { Prisma } from '@kiskis/db';
import {
  ADMIN_ACTIONS,
  ENTITY_TYPES,
  ApiError,
  type AdminActionName,
  type adminAuditQuerySchema,
} from '@kiskis/shared';
import type { z } from 'zod';
import { iso, type ServiceDeps } from '../common';
import { paginate } from './common';

type Query = z.infer<typeof adminAuditQuerySchema>;

/** Журнал админ-действий, новые сверху. Только чтение. */
export async function listAudit(deps: ServiceDeps, q: Query) {
  if (q.action && !(ADMIN_ACTIONS as string[]).includes(q.action))
    throw new ApiError('VALIDATION_ERROR', `Unknown action: ${q.action}`);
  if (q.entityType && !(ENTITY_TYPES as readonly string[]).includes(q.entityType))
    throw new ApiError('VALIDATION_ERROR', `Unknown entityType: ${q.entityType}`);
  const where: Prisma.AdminAuditLogWhereInput = {
    ...(q.action ? { action: q.action as AdminActionName } : {}),
    ...(q.entityType ? { entityType: q.entityType } : {}),
    ...(q.entityId ? { entityId: q.entityId } : {}),
    ...(q.actorId ? { actorId: q.actorId } : {}),
  };
  const page = await paginate(q, (args) =>
    deps.db.adminAuditLog.findMany({
      ...args,
      where,
      include: { actor: { select: { id: true, email: true } } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    }),
  );
  return {
    items: page.items.map((a) => ({
      id: a.id,
      actor: { id: a.actor.id, email: a.actor.email },
      action: a.action,
      entityType: a.entityType,
      entityId: a.entityId,
      meta: a.meta,
      createdAt: iso(a.createdAt),
    })),
    nextCursor: page.nextCursor,
  };
}
