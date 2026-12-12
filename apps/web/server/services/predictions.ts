import { ApiError, isSkillScoreAllowed, type PutPredictionsBody } from '@kiskis/shared';
import { queueLiveMatches } from '../live/collect';
import { isUniqueViolation, iso, type ServiceDeps, type Tx } from './common';

const MAX_ATTEMPTS = 3;

/**
 * Квалификация (SPEC §2.8): когда у пользователя впервые ≥ 2 записей `Prediction` (за всё время, все турниры) —
 * `qualifiedAt` и `qualifiedCount + 1`, ровно один раз. Идемпотентно: условный `updateMany` по `qualifiedAt IS NULL`.
 */
export async function applyQualification(tx: Tx, userId: string, now: Date): Promise<boolean> {
  // Сериализуем параллельные сохранения одного пользователя: иначе две транзакции
  // видят по одному прогнозу и обе не квалифицируют (lost update).
  await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${userId} FOR UPDATE`;
  const total = await tx.prediction.count({ where: { entry: { userId } } });
  if (total < 2) return false;
  const r = await tx.user.updateMany({
    where: { id: userId, qualifiedAt: null },
    data: { qualifiedAt: now },
  });
  if (r.count !== 1) return false;
  const user = await tx.user.findUniqueOrThrow({
    where: { id: userId },
    select: { trackingLinkId: true },
  });
  if (user.trackingLinkId) {
    await tx.trackingLink.update({
      where: { id: user.trackingLinkId },
      data: { qualifiedCount: { increment: 1 } },
    });
  }
  return true;
}

/**
 * PUT /api/rounds/:roundId/predictions. Порядок проверок — API_CONTRACT §3 (бан проверяется выше).
 * Атомарно: либо сохраняются все элементы, либо ни один. Дедлайн — только по `Clock`.
 */
export async function putPredictions(
  deps: ServiceDeps,
  userId: string,
  roundId: string,
  body: PutPredictionsBody,
) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await deps.db.$transaction(async (tx) => {
        const round = await tx.round.findUnique({
          where: { id: roundId },
          include: { tournament: true, matches: true },
        });
        if (!round || round.tournament.status === 'DRAFT')
          throw new ApiError('NOT_FOUND', 'Round not found');

        // 1. участие
        const entry = await tx.entry.findUnique({
          where: { userId_tournamentId: { userId, tournamentId: round.tournamentId } },
        });
        if (!entry)
          throw new ApiError('NOT_PARTICIPANT', 'You are not participating in this tournament');
        if (entry.status !== 'ALIVE')
          throw new ApiError('ENTRY_ELIMINATED', 'Your entry is no longer alive');

        // 2. дедлайн: Clock, а не только Round.status (воркер мог не успеть перевести раунд в LOCKED)
        const now = deps.clock.now();
        if (now.getTime() >= round.lockAt.getTime() || round.status !== 'PENDING') {
          throw new ApiError('ROUND_LOCKED', 'Predictions are closed for this round');
        }

        // 3. матчи
        const byId = new Map(round.matches.map((m) => [m.id, m]));
        for (const p of body.predictions) {
          const m = byId.get(p.matchId);
          if (!m)
            throw new ApiError('MATCH_NOT_IN_ROUND', `Match ${p.matchId} is not in this round`);
          if (m.status === 'CANCELLED' || m.status === 'FINISHED') {
            throw new ApiError(
              'MATCH_NOT_PREDICTABLE',
              `Match ${p.matchId} does not accept predictions`,
            );
          }
          if (p.pick === 'DRAW' && m.sport === 'BASKETBALL') {
            throw new ApiError('PICK_NOT_ALLOWED', 'DRAW is not allowed for basketball');
          }
        }
        // 4. skillScore: для баскетбола равный счёт недопустим (формат уже проверен Zod)
        for (const p of body.predictions) {
          const m = byId.get(p.matchId)!;
          if (p.skillScore !== undefined && !isSkillScoreAllowed(p.skillScore, m.sport)) {
            throw new ApiError(
              'VALIDATION_ERROR',
              `skillScore ${p.skillScore} is not valid for ${m.sport}`,
            );
          }
        }

        const existing = await tx.prediction.findMany({
          where: { entryId: entry.id, matchId: { in: body.predictions.map((p) => p.matchId) } },
        });
        const existingByMatch = new Map(existing.map((p) => [p.matchId, p]));
        const changedMatchIds: string[] = [];
        for (const p of body.predictions) {
          const skillScore = p.skillScore ?? null;
          const prev = existingByMatch.get(p.matchId);
          if (!prev) {
            await tx.prediction.create({
              data: { entryId: entry.id, matchId: p.matchId, pick: p.pick, skillScore },
            });
            changedMatchIds.push(p.matchId);
          } else if (prev.pick !== p.pick || prev.skillScore !== skillScore) {
            await tx.prediction.update({
              where: { id: prev.id },
              data: { pick: p.pick, skillScore },
            });
            changedMatchIds.push(p.matchId);
          } // идентичный повтор — без записи
        }
        await applyQualification(tx, userId, now);
        // Новый/изменённый прогноз → `picks.total` матча в живом потоке (распределение до lockAt не раскрывается).
        queueLiveMatches(changedMatchIds);

        const saved = await tx.prediction.findMany({
          where: { entryId: entry.id, matchId: { in: body.predictions.map((p) => p.matchId) } },
          orderBy: { createdAt: 'asc' },
        });
        return {
          predictions: saved.map((p) => ({
            matchId: p.matchId,
            roundId,
            pick: p.pick,
            skillScore: p.skillScore,
            updatedAt: iso(p.updatedAt),
          })),
        };
      });
    } catch (e) {
      // Двойной клик / параллельные запросы: unique(entryId, matchId) → повторяем транзакцию (второй проход — update), без 500.
      if (isUniqueViolation(e) && attempt < MAX_ATTEMPTS) continue;
      throw e;
    }
  }
}
