import { Prisma } from '@kiskis/db';
import { finishTournamentManually, lockTournament } from '@kiskis/engine';
import {
  ApiError,
  type PaginationQuery,
  type adminTournamentCreateSchema,
  type adminTournamentPatchSchema,
} from '@kiskis/shared';
import type { z } from 'zod';
import { isUniqueViolation, type ServiceDeps } from '../common';
import { queueLive } from '../../live/collect';
import { diffFields, notFound, paginate, tournamentDto, writeAudit } from './common';

type CreateBody = z.infer<typeof adminTournamentCreateSchema>;
type PatchBody = z.infer<typeof adminTournamentPatchSchema>;

/** Нормализует призовой фонд до строки с 2 знаками; фонд должен быть > 0. */
function normalizePrize(v: string | number): string {
  const s = typeof v === 'number' ? v.toFixed(2) : v;
  const d = new Prisma.Decimal(s);
  if (d.lte(0)) throw new ApiError('VALIDATION_ERROR', 'prizePool must be positive');
  return d.toFixed(2);
}

export function slugify(name: string): string {
  const s = name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
    .replace(/-+$/g, '');
  return s || 'tournament';
}

export async function listTournaments(deps: ServiceDeps, q: PaginationQuery) {
  const page = await paginate(q, (args) =>
    deps.db.tournament.findMany({ ...args, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] }),
  );
  return { items: page.items.map(tournamentDto), nextCursor: page.nextCursor };
}

export async function getTournament(deps: ServiceDeps, id: string) {
  const t = await deps.db.tournament.findUnique({ where: { id } });
  if (!t) throw notFound('Tournament');
  return tournamentDto(t);
}

export async function createTournament(deps: ServiceDeps, actorId: string, body: CreateBody) {
  const prizePool = normalizePrize(body.prizePool);
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      const t = await deps.db.$transaction(async (tx) => {
        const base = slugify(body.name);
        const taken = new Set(
          (
            await tx.tournament.findMany({
              where: { slug: { startsWith: base } },
              select: { slug: true },
            })
          ).map((r) => r.slug),
        );
        let slug = base;
        for (let i = 2; taken.has(slug); i++) slug = `${base}-${i}`;
        const created = await tx.tournament.create({
          data: {
            slug,
            name: body.name,
            sport: body.sport,
            prizePool,
            startAt: new Date(body.startAt),
            endAt: new Date(body.endAt),
          },
        });
        await writeAudit(tx, deps.clock, {
          actorId,
          action: 'TOURNAMENT_CREATE',
          entityType: 'Tournament',
          entityId: created.id,
        });
        return created;
      });
      return tournamentDto(t);
    } catch (e) {
      if (isUniqueViolation(e, 'slug')) continue; // гонка за slug — пересчитать суффикс
      throw e;
    }
  }
  throw new ApiError('VALIDATION_ERROR', 'Could not allocate a unique slug');
}

export async function patchTournament(
  deps: ServiceDeps,
  actorId: string,
  id: string,
  body: PatchBody,
) {
  return deps.db.$transaction(async (tx) => {
    await lockTournament(tx, id);
    const t = await tx.tournament.findUnique({ where: { id } });
    if (!t) throw notFound('Tournament');

    if (body.sport !== undefined && body.sport !== t.sport) {
      if (t.status !== 'DRAFT')
        throw new ApiError('INVALID_STATUS_TRANSITION', 'sport can only be changed in DRAFT');
      const foreign = await tx.match.count({
        where: { round: { tournamentId: id }, sport: { not: body.sport } },
      });
      if (foreign > 0)
        throw new ApiError('SPORT_MISMATCH', 'Tournament already has matches of another sport');
    }
    const newPrize = body.prizePool !== undefined ? normalizePrize(body.prizePool) : undefined;
    if (newPrize !== undefined && t.status === 'FINISHED' && !t.prizePool.equals(newPrize))
      throw new ApiError('INVALID_STATUS_TRANSITION', 'prizePool cannot change in FINISHED');

    const startAt = body.startAt ? new Date(body.startAt) : t.startAt;
    const endAt = body.endAt ? new Date(body.endAt) : t.endAt;
    if (endAt <= startAt) throw new ApiError('VALIDATION_ERROR', 'endAt must be after startAt');

    const next = {
      name: body.name,
      sport: body.sport,
      startAt: body.startAt ? startAt : undefined,
      endAt: body.endAt ? endAt : undefined,
    };
    const changes = diffFields(
      { name: t.name, sport: t.sport, startAt: t.startAt, endAt: t.endAt },
      next,
    );
    if (newPrize !== undefined && !t.prizePool.equals(newPrize))
      changes.prizePool = { from: t.prizePool.toFixed(2), to: newPrize };
    if (Object.keys(changes).length === 0) return tournamentDto(t); // идемпотентный повтор — без записи

    const updated = await tx.tournament.update({
      where: { id },
      data: {
        ...(changes.name ? { name: body.name } : {}),
        ...(changes.sport ? { sport: body.sport } : {}),
        ...(changes.startAt ? { startAt } : {}),
        ...(changes.endAt ? { endAt } : {}),
        ...(changes.prizePool ? { prizePool: newPrize } : {}),
      },
    });
    await writeAudit(tx, deps.clock, {
      actorId,
      action: 'TOURNAMENT_UPDATE',
      entityType: 'Tournament',
      entityId: id,
      meta: { changes },
    });
    queueLive({ tournamentId: id, kind: 'tournament' });
    return tournamentDto(updated);
  });
}

export async function deleteTournament(deps: ServiceDeps, actorId: string, id: string) {
  await deps.db.$transaction(async (tx) => {
    await lockTournament(tx, id);
    const t = await tx.tournament.findUnique({ where: { id } });
    if (!t) throw notFound('Tournament');
    if (t.status !== 'DRAFT')
      throw new ApiError('INVALID_STATUS_TRANSITION', 'Only DRAFT tournaments can be deleted');
    await tx.tournament.delete({ where: { id } });
    await writeAudit(tx, deps.clock, {
      actorId,
      action: 'TOURNAMENT_DELETE',
      entityType: 'Tournament',
      entityId: id,
    });
  });
  return { ok: true as const };
}

const NEXT_STATUS = {
  DRAFT: 'OPEN',
  OPEN: 'RUNNING',
  RUNNING: 'FINISHED',
  FINISHED: null,
} as const;

/** Переход статуса на шаг вперёд; ручной `RUNNING → FINISHED` определяет победителей через движок. */
export async function setTournamentStatus(
  deps: ServiceDeps,
  actorId: string,
  id: string,
  target: 'OPEN' | 'RUNNING' | 'FINISHED',
) {
  return deps.db.$transaction(
    async (tx) => {
      await lockTournament(tx, id);
      const t = await tx.tournament.findUnique({ where: { id } });
      if (!t) throw notFound('Tournament');
      if (NEXT_STATUS[t.status] !== target)
        throw new ApiError(
          'INVALID_STATUS_TRANSITION',
          `Cannot move tournament from ${t.status} to ${target}`,
        );

      const meta: Record<string, unknown> = { from: t.status, to: target };
      if (target === 'FINISHED') {
        const waiting = await tx.round.count({
          where: { tournamentId: id, status: 'LOCKED', needsAdminDecision: false },
        });
        if (waiting > 0)
          throw new ApiError(
            'INVALID_STATUS_TRANSITION',
            'A locked round is waiting for settlement',
          );
        const res = await finishTournamentManually(tx, id);
        meta.winnerEntryIds = res.winnerEntryIds;
      } else {
        await tx.tournament.update({ where: { id }, data: { status: target } });
      }
      await writeAudit(tx, deps.clock, {
        actorId,
        action: 'TOURNAMENT_STATUS',
        entityType: 'Tournament',
        entityId: id,
        meta,
      });
      queueLive({ tournamentId: id, kind: 'tournament' });
      return tournamentDto(await tx.tournament.findUniqueOrThrow({ where: { id } }));
    },
    { timeout: 30_000 },
  );
}
