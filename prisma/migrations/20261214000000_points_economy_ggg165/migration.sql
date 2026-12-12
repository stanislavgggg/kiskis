-- GGG-165 (Phase 2, GGG-51; SPEC §12): журнал очков, сезоны, призы сезона через Payouts Queue, антифрод.
-- Существующие выплаты получают kind = TOURNAMENT (DEFAULT), tournamentId у них уже заполнен.

-- CreateEnum
CREATE TYPE "PayoutKind" AS ENUM ('TOURNAMENT', 'SEASON');

-- CreateEnum
CREATE TYPE "PayoutHoldReason" AS ENUM ('CLUSTER', 'MANUAL');

-- CreateEnum
CREATE TYPE "PointReason" AS ENUM ('ROUND_SURVIVED', 'EXACT_SKILL_SCORE', 'TOURNAMENT_WIN', 'ADMIN_ADJUSTMENT');

-- CreateEnum
CREATE TYPE "PointSourceType" AS ENUM ('ROUND', 'TOURNAMENT', 'ADMIN');

-- CreateEnum
CREATE TYPE "SignalKind" AS ENUM ('IP', 'DEVICE', 'WALLET');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "AdminAction" ADD VALUE 'POINTS_ADJUST';
ALTER TYPE "AdminAction" ADD VALUE 'PAYOUT_HOLD';
ALTER TYPE "AdminAction" ADD VALUE 'PAYOUT_HOLD_RELEASE';
ALTER TYPE "AdminAction" ADD VALUE 'SEASON_FINALIZE';

-- AlterTable
ALTER TABLE "Payout" ADD COLUMN     "heldAt" TIMESTAMP(3),
ADD COLUMN     "holdNote" TEXT,
ADD COLUMN     "holdReason" "PayoutHoldReason",
ADD COLUMN     "holdReleasedAt" TIMESTAMP(3),
ADD COLUMN     "holdReleasedById" TEXT,
ADD COLUMN     "kind" "PayoutKind" NOT NULL DEFAULT 'TOURNAMENT',
ADD COLUMN     "seasonId" TEXT,
ALTER COLUMN "tournamentId" DROP NOT NULL;

-- CreateTable
CREATE TABLE "PointLedgerEntry" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "amount" INTEGER NOT NULL,
    "reason" "PointReason" NOT NULL,
    "sourceType" "PointSourceType" NOT NULL,
    "sourceId" TEXT NOT NULL,
    "subjectId" TEXT,
    "awardKey" TEXT NOT NULL,
    "idempotencyKey" TEXT NOT NULL,
    "seasonId" TEXT NOT NULL,
    "actorId" TEXT,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PointLedgerEntry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Season" (
    "id" TEXT NOT NULL,
    "finalizedAt" TIMESTAMP(3) NOT NULL,
    "finalizedById" TEXT NOT NULL,

    CONSTRAINT "Season_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SeasonPrize" (
    "id" TEXT NOT NULL,
    "seasonId" TEXT NOT NULL,
    "place" INTEGER NOT NULL,
    "userId" TEXT NOT NULL,
    "points" INTEGER NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SeasonPrize_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AccountSignal" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "kind" "SignalKind" NOT NULL,
    "value" TEXT NOT NULL,
    "firstSeenAt" TIMESTAMP(3) NOT NULL,
    "lastSeenAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AccountSignal_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PointLedgerEntry_idempotencyKey_key" ON "PointLedgerEntry"("idempotencyKey");

-- CreateIndex
CREATE INDEX "PointLedgerEntry_userId_createdAt_idx" ON "PointLedgerEntry"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "PointLedgerEntry_seasonId_userId_idx" ON "PointLedgerEntry"("seasonId", "userId");

-- CreateIndex
CREATE INDEX "PointLedgerEntry_sourceType_sourceId_idx" ON "PointLedgerEntry"("sourceType", "sourceId");

-- CreateIndex
CREATE INDEX "PointLedgerEntry_awardKey_idx" ON "PointLedgerEntry"("awardKey");

-- CreateIndex
CREATE UNIQUE INDEX "SeasonPrize_seasonId_place_key" ON "SeasonPrize"("seasonId", "place");

-- CreateIndex
CREATE UNIQUE INDEX "SeasonPrize_seasonId_userId_key" ON "SeasonPrize"("seasonId", "userId");

-- CreateIndex
CREATE INDEX "AccountSignal_kind_value_idx" ON "AccountSignal"("kind", "value");

-- CreateIndex
CREATE UNIQUE INDEX "AccountSignal_userId_kind_value_key" ON "AccountSignal"("userId", "kind", "value");

-- CreateIndex
CREATE INDEX "Payout_status_heldAt_idx" ON "Payout"("status", "heldAt");

-- CreateIndex
CREATE UNIQUE INDEX "Payout_userId_seasonId_key" ON "Payout"("userId", "seasonId");

-- AddForeignKey
ALTER TABLE "Payout" ADD CONSTRAINT "Payout_seasonId_fkey" FOREIGN KEY ("seasonId") REFERENCES "Season"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PointLedgerEntry" ADD CONSTRAINT "PointLedgerEntry_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PointLedgerEntry" ADD CONSTRAINT "PointLedgerEntry_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SeasonPrize" ADD CONSTRAINT "SeasonPrize_seasonId_fkey" FOREIGN KEY ("seasonId") REFERENCES "Season"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SeasonPrize" ADD CONSTRAINT "SeasonPrize_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AccountSignal" ADD CONSTRAINT "AccountSignal_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- GGG-165: инварианты, которые Prisma не выражает.
-- Выплата относится ровно к одному: турниру (TOURNAMENT) или сезону (SEASON).
ALTER TABLE "Payout" ADD CONSTRAINT "Payout_kind_target_check" CHECK (
  ("kind" = 'TOURNAMENT' AND "tournamentId" IS NOT NULL AND "seasonId" IS NULL)
  OR ("kind" = 'SEASON' AND "seasonId" IS NOT NULL AND "tournamentId" IS NULL)
);
-- Нулевых записей журнала не бывает (начисляется только delta ≠ 0).
ALTER TABLE "PointLedgerEntry" ADD CONSTRAINT "PointLedgerEntry_amount_nonzero_check" CHECK ("amount" <> 0);
-- Сезон — календарный месяц UTC "YYYY-MM".
ALTER TABLE "PointLedgerEntry" ADD CONSTRAINT "PointLedgerEntry_seasonId_format_check" CHECK ("seasonId" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$');
ALTER TABLE "Season" ADD CONSTRAINT "Season_id_format_check" CHECK ("id" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$');
