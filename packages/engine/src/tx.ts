import type { Prisma, PrismaClient } from '@kiskis/db';

export type Tx = Prisma.TransactionClient;
export type Db = PrismaClient;

/** Сериализует все изменения состояния турнира (расчёт, lock, пересчёт, бан) блокировкой строки. */
export async function lockTournament(tx: Tx, tournamentId: string): Promise<void> {
  await tx.$queryRaw`SELECT id FROM "Tournament" WHERE id = ${tournamentId} FOR UPDATE`;
}
