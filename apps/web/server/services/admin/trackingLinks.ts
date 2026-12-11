import { randomBytes } from 'node:crypto';
import type { TrackingLink } from '@kiskis/db';
import {
  ApiError,
  type PaginationQuery,
  type adminTrackingLinkCreateSchema,
  type adminTrackingLinkPatchSchema,
} from '@kiskis/shared';
import type { z } from 'zod';
import { isUniqueViolation, type ServiceDeps } from '../common';
import { notFound, paginate, writeAudit } from './common';

type CreateBody = z.infer<typeof adminTrackingLinkCreateSchema>;
type PatchBody = z.infer<typeof adminTrackingLinkPatchSchema>;

function linkDto(l: TrackingLink) {
  return {
    id: l.id,
    campaign: l.campaign,
    code: l.code,
    url: `/r/${l.code}`,
    clicks: l.clicks,
    registrations: l.registrations,
    qualifiedCount: l.qualifiedCount,
  };
}

/** 8 символов base32-подобного алфавита без похожих (0/O, 1/l). */
function generateCode(): string {
  const alphabet = 'abcdefghjkmnpqrstuvwxyz23456789';
  const bytes = randomBytes(8);
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join('');
}

export async function listTrackingLinks(deps: ServiceDeps, q: PaginationQuery) {
  const page = await paginate(q, (args) =>
    deps.db.trackingLink.findMany({ ...args, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] }),
  );
  return { items: page.items.map(linkDto), nextCursor: page.nextCursor };
}

export async function createTrackingLink(deps: ServiceDeps, actorId: string, body: CreateBody) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const code = body.code ?? generateCode();
    try {
      return await deps.db.$transaction(async (tx) => {
        const l = await tx.trackingLink.create({ data: { campaign: body.campaign, code } });
        await writeAudit(tx, deps.clock, {
          actorId,
          action: 'TRACKING_LINK_CREATE',
          entityType: 'TrackingLink',
          entityId: l.id,
          meta: { campaign: l.campaign, code: l.code },
        });
        return linkDto(l);
      });
    } catch (e) {
      if (!isUniqueViolation(e)) throw e;
      if (body.code) throw new ApiError('DUPLICATE_CODE', 'Tracking code is already taken');
      // сгенерированный код совпал — пробуем другой
    }
  }
  throw new ApiError('DUPLICATE_CODE', 'Could not generate a unique code');
}

export async function patchTrackingLink(
  deps: ServiceDeps,
  actorId: string,
  id: string,
  body: PatchBody,
) {
  return deps.db.$transaction(async (tx) => {
    const l = await tx.trackingLink.findUnique({ where: { id } });
    if (!l) throw notFound('Tracking link');
    if (l.campaign === body.campaign) return linkDto(l);
    const updated = await tx.trackingLink.update({
      where: { id },
      data: { campaign: body.campaign },
    });
    await writeAudit(tx, deps.clock, {
      actorId,
      action: 'TRACKING_LINK_UPDATE',
      entityType: 'TrackingLink',
      entityId: id,
      meta: { changes: { campaign: { from: l.campaign, to: body.campaign } } },
    });
    return linkDto(updated);
  });
}

/** Удаление только без регистраций (иначе 409 `TRACKING_LINK_IN_USE`). */
export async function deleteTrackingLink(deps: ServiceDeps, actorId: string, id: string) {
  await deps.db.$transaction(async (tx) => {
    const l = await tx.trackingLink.findUnique({
      where: { id },
      include: { _count: { select: { users: true } } },
    });
    if (!l) throw notFound('Tracking link');
    if (l.registrations > 0 || l._count.users > 0)
      throw new ApiError('TRACKING_LINK_IN_USE', 'Tracking link has registrations');
    await tx.trackingLink.delete({ where: { id } });
    await writeAudit(tx, deps.clock, {
      actorId,
      action: 'TRACKING_LINK_DELETE',
      entityType: 'TrackingLink',
      entityId: id,
      meta: { campaign: l.campaign, code: l.code },
    });
  });
  return { ok: true as const };
}
