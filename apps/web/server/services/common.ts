import { Prisma, type PrismaClient } from '@kiskis/db';
import type { Clock } from '@kiskis/shared';

export interface ServiceDeps {
  db: PrismaClient;
  clock: Clock;
}

export type Tx = Prisma.TransactionClient;

export function isUniqueViolation(e: unknown, field?: string): boolean {
  if (!(e instanceof Prisma.PrismaClientKnownRequestError) || e.code !== 'P2002') return false;
  if (!field) return true;
  const target = e.meta?.target;
  return Array.isArray(target) ? target.includes(field) : String(target ?? '').includes(field);
}

export const iso = (d: Date): string => d.toISOString();
export const money = (d: Prisma.Decimal): string => d.toFixed(2);
