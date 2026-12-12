-- GGG-164: удаление раунда черновика (API_CONTRACT §6 «Мастер турнира и прогресс раундов»)
-- AlterEnum
ALTER TYPE "AdminAction" ADD VALUE 'ROUND_DELETE';
