import type { z } from 'zod';
import type { myEntrySchema, publicRoundSchema, tournamentDetailSchema } from '@kiskis/shared';

export type MyEntry = z.infer<typeof myEntrySchema>;
export type PublicRound = z.infer<typeof publicRoundSchema>;
export type TournamentFull = z.infer<typeof tournamentDetailSchema>;
