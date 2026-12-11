import { isoDate } from './schemas/common';

/** Заголовок серверного времени (Clock.now()) в каждом ответе /api/* (API_CONTRACT «Общие правила»). */
export const SERVER_NOW_HEADER = 'x-server-now';
export const serverNowHeaderSchema = isoDate;
