-- CreateEnum
CREATE TYPE "CompetitionType" AS ENUM ('LEAGUE', 'CUP');

-- CreateEnum
CREATE TYPE "ProviderStatus" AS ENUM ('SCHEDULED', 'LIVE', 'FINISHED', 'POSTPONED', 'SUSPENDED', 'ABANDONED', 'CANCELLED', 'AWARDED');

-- CreateEnum
CREATE TYPE "SyncTrigger" AS ENUM ('LIVE_SYNC', 'DAILY_IMPORT', 'COMPETITION_SYNC', 'MATCH_IMPORT', 'MATCH_RESYNC', 'SIMULATOR');

-- CreateEnum
CREATE TYPE "MatchSyncKind" AS ENUM ('CREATED', 'UPDATED');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "AdminAction" ADD VALUE 'COMPETITION_TRACK';
ALTER TYPE "AdminAction" ADD VALUE 'COMPETITION_UNTRACK';
ALTER TYPE "AdminAction" ADD VALUE 'COMPETITION_UPDATE';
ALTER TYPE "AdminAction" ADD VALUE 'COMPETITION_SYNC';
ALTER TYPE "AdminAction" ADD VALUE 'MATCH_RESCHEDULE';
ALTER TYPE "AdminAction" ADD VALUE 'MATCH_RESYNC';

-- AlterTable
ALTER TABLE "Match" ADD COLUMN     "competitionId" TEXT,
ADD COLUMN     "providerAwayScore" INTEGER,
ADD COLUMN     "providerHomeScore" INTEGER,
ADD COLUMN     "providerStartsAt" TIMESTAMP(3),
ADD COLUMN     "providerStatus" "ProviderStatus",
ADD COLUMN     "providerSyncedAt" TIMESTAMP(3),
ADD COLUMN     "providerWinner" "Pick",
ADD COLUMN     "season" TEXT,
ADD COLUMN     "stage" TEXT,
ADD COLUMN     "venue" TEXT;

-- CreateTable
CREATE TABLE "Competition" (
    "id" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "externalId" TEXT NOT NULL,
    "sport" "Sport" NOT NULL,
    "type" "CompetitionType" NOT NULL,
    "name" TEXT NOT NULL,
    "country" TEXT,
    "logoUrl" TEXT,
    "currentSeason" TEXT,
    "isTracked" BOOLEAN NOT NULL DEFAULT false,
    "lastSyncedAt" TIMESTAMP(3),
    "lastSyncError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Competition_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MatchSyncLog" (
    "id" TEXT NOT NULL,
    "matchId" TEXT NOT NULL,
    "kind" "MatchSyncKind" NOT NULL,
    "trigger" "SyncTrigger" NOT NULL,
    "changes" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MatchSyncLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProviderUsage" (
    "id" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "day" DATE NOT NULL,
    "requests" INTEGER NOT NULL DEFAULT 0,
    "remainingReported" INTEGER,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ProviderUsage_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Competition_sport_isTracked_idx" ON "Competition"("sport", "isTracked");

-- CreateIndex
CREATE UNIQUE INDEX "Competition_provider_externalId_key" ON "Competition"("provider", "externalId");

-- CreateIndex
CREATE INDEX "MatchSyncLog_matchId_createdAt_idx" ON "MatchSyncLog"("matchId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "ProviderUsage_provider_day_key" ON "ProviderUsage"("provider", "day");

-- CreateIndex
CREATE INDEX "Match_competitionId_startsAt_idx" ON "Match"("competitionId", "startsAt");

-- CreateIndex
CREATE INDEX "Match_startsAt_idx" ON "Match"("startsAt");

-- CreateIndex
CREATE INDEX "Match_status_startsAt_idx" ON "Match"("status", "startsAt");

-- AddForeignKey
ALTER TABLE "Match" ADD CONSTRAINT "Match_competitionId_fkey" FOREIGN KEY ("competitionId") REFERENCES "Competition"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MatchSyncLog" ADD CONSTRAINT "MatchSyncLog_matchId_fkey" FOREIGN KEY ("matchId") REFERENCES "Match"("id") ON DELETE CASCADE ON UPDATE CASCADE;

