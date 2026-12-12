import { z } from 'zod';

/**
 * GGG-165 (Phase 2, GGG-51; SPEC §12.5): антифрод — сигналы аккаунтов, кластеры, удержание выплат.
 * Только сигналы и ручное решение админа: автоматических банов нет. Кластеры вычисляются на лету.
 */

export const SIGNAL_KINDS = ['IP', 'DEVICE', 'WALLET'] as const;
export const signalKindSchema = z.enum(SIGNAL_KINDS);
export type SignalKind = z.infer<typeof signalKindSchema>;

export const PAYOUT_HOLD_REASONS = ['CLUSTER', 'MANUAL'] as const;
export const payoutHoldReasonSchema = z.enum(PAYOUT_HOLD_REASONS);
export type PayoutHoldReason = z.infer<typeof payoutHoldReasonSchema>;

export const antifraudConfigSchema = z
  .object({
    /** IP учитывается в кластере, только если виден у аккаунта за последние N дней (по Clock). */
    ipWindowDays: z.number().int().min(1).max(365),
    /** IP, общий у большего числа аккаунтов, считается публичным (NAT, оператор) и в связь не идёт. */
    ipMaxUsers: z.number().int().min(2).max(1000),
    /** `lastSeenAt` сигнала обновляется не чаще, чем раз в N минут (нагрузка на запрос). */
    signalTouchMinutes: z.number().int().min(1).max(1440),
    /** Фоновый скан PENDING-выплат на кластер (воркер), минуты. */
    holdScanEveryMinutes: z.number().int().min(1).max(1440),
  })
  .strict();
export type AntifraudConfig = z.infer<typeof antifraudConfigSchema>;
export const ANTIFRAUD_CONFIG: AntifraudConfig = antifraudConfigSchema.parse({
  ipWindowDays: 30,
  ipMaxUsers: 20,
  signalTouchMinutes: 60,
  holdScanEveryMinutes: 15,
});

/** Заголовок с идентификатором устройства клиента (uuid в localStorage, SPEC §12.5). */
export const DEVICE_ID_HEADER = 'x-device-id';
export const deviceIdSchema = z.string().trim().min(8).max(128);
/**
 * Только при явном APP_ENV=staging|preview: IP для сигнала антифрода берётся из этого заголовка (QA задаёт IP
 * явно — все сессии QA идут с одного адреса). При любом другом APP_ENV (в т.ч. не заданном) — игнорируется.
 */
export const SIM_CLIENT_IP_HEADER = 'x-sim-client-ip';

const IP_RE = /^(?:\d{1,3}(?:\.\d{1,3}){3}|[0-9a-fA-F:]{2,39})$/;

/**
 * IP клиента для сигнала `IP` (API_CONTRACT «Общие правила», SPEC §12.5). Fail-closed:
 * - `appEnv` строго `staging` | `preview` → только `x-sim-client-ip` (нет / невалиден → `null`), `x-forwarded-for` не читается;
 * - иначе (`production`, `development`, `undefined`) `x-sim-client-ip` игнорируется; IP = элемент `[len − trustedHops]`
 *   списка `x-forwarded-for` (правые `trustedHops` элементов дописали доверенные прокси; всё левее прислал клиент).
 *   Нет заголовка, элементов меньше `trustedHops`, `trustedHops = 0` или значение не IP → `null` (сигнал не пишется;
 *   адрес сокета и левые элементы не используются).
 */
export function clientIpForSignal(input: {
  appEnv: string | undefined;
  forwardedFor: string | null | undefined;
  simClientIp: string | null | undefined;
  trustedHops: number;
}): string | null {
  const valid = (v: string | null | undefined) => {
    const t = v?.trim();
    return t && IP_RE.test(t) ? t : null;
  };
  if (input.appEnv === 'staging' || input.appEnv === 'preview') return valid(input.simClientIp);
  if (!input.forwardedFor || input.trustedHops < 1) return null;
  const parts = input.forwardedFor.split(',').map((s) => s.trim());
  if (parts.length < input.trustedHops) return null;
  return valid(parts[parts.length - input.trustedHops]);
}

/** Нормализация кошелька для сравнения: EVM (0x…) — lower-case, остальные (TRON) — как есть. */
export function normalizeWallet(address: string): string {
  const a = address.trim();
  return /^0x/i.test(a) ? a.toLowerCase() : a;
}

export interface SignalRow {
  userId: string;
  kind: SignalKind;
  value: string;
  lastSeenAt: Date;
}

export interface ClusterLink {
  kind: SignalKind;
  value: string;
  /** Аккаунты кластера с этим значением, `userId` ↑. */
  userIds: string[];
}
export interface AccountCluster {
  /** Стабильный в пределах состава id: минимальный `userId` кластера. */
  id: string;
  userIds: string[];
  links: ClusterLink[];
}

/**
 * Кластеры аккаунтов (SPEC §12.5): компоненты связности графа «аккаунт — общий сигнал одного вида».
 * DEVICE и WALLET — за всё время; IP — только с `lastSeenAt ≥ now − ipWindowDays` и не больше `ipMaxUsers`
 * аккаунтов на значение. Возвращаются только кластеры из ≥ 2 аккаунтов; порядок — размер ↓, затем `id` ↑.
 */
export function buildClusters(
  signals: readonly SignalRow[],
  now: Date,
  config: AntifraudConfig = ANTIFRAUD_CONFIG,
): AccountCluster[] {
  const ipFrom = now.getTime() - config.ipWindowDays * 24 * 3600 * 1000;
  const byValue = new Map<string, { kind: SignalKind; value: string; users: Set<string> }>();
  for (const s of signals) {
    if (s.kind === 'IP' && s.lastSeenAt.getTime() < ipFrom) continue;
    const key = `${s.kind}\u0000${s.value}`;
    const g = byValue.get(key) ?? { kind: s.kind, value: s.value, users: new Set<string>() };
    g.users.add(s.userId);
    byValue.set(key, g);
  }
  const links = [...byValue.values()].filter(
    (g) => g.users.size >= 2 && !(g.kind === 'IP' && g.users.size > config.ipMaxUsers),
  );

  const parent = new Map<string, string>();
  const find = (x: string): string => {
    let r = x;
    while (parent.get(r) !== r) r = parent.get(r)!;
    let c = x;
    while (parent.get(c) !== r) {
      const n = parent.get(c)!;
      parent.set(c, r);
      c = n;
    }
    return r;
  };
  const union = (a: string, b: string) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent.set(ra < rb ? rb : ra, ra < rb ? ra : rb);
  };
  for (const g of links) for (const u of g.users) if (!parent.has(u)) parent.set(u, u);
  for (const g of links) {
    const [first, ...rest] = [...g.users];
    for (const u of rest) union(first!, u);
  }

  const clusters = new Map<string, AccountCluster>();
  for (const u of parent.keys()) {
    const root = find(u);
    const c = clusters.get(root) ?? { id: root, userIds: [], links: [] };
    c.userIds.push(u);
    clusters.set(root, c);
  }
  for (const g of links) {
    const c = clusters.get(find([...g.users][0]!))!;
    c.links.push({ kind: g.kind, value: g.value, userIds: [...g.users].sort() });
  }
  const kindOrder = (k: SignalKind) => SIGNAL_KINDS.indexOf(k);
  return [...clusters.values()]
    .map((c) => {
      const userIds = c.userIds.sort();
      return {
        id: userIds[0]!,
        userIds,
        links: c.links.sort(
          (a, b) =>
            kindOrder(a.kind) - kindOrder(b.kind) ||
            (a.value < b.value ? -1 : a.value > b.value ? 1 : 0),
        ),
      };
    })
    .sort((a, b) => b.userIds.length - a.userIds.length || (a.id < b.id ? -1 : 1));
}

/** Состояние удержания выплаты (поля Payout.hold*). */
export interface PayoutHoldState {
  status: 'PENDING' | 'PAID';
  heldAt: Date | null;
  holdReleasedAt: Date | null;
}

/** Выплата на удержании: поставлена (`heldAt`) и не снята (`holdReleasedAt = null`). */
export function isPayoutOnHold(p: Pick<PayoutHoldState, 'heldAt' | 'holdReleasedAt'>): boolean {
  return p.heldAt !== null && p.holdReleasedAt === null;
}

/**
 * Нужно ли системе поставить выплату на удержание `CLUSTER` (SPEC §12.5): `PENDING`, пользователь в кластере,
 * ещё не на удержании и удержание этой выплаты админ никогда не снимал (решение админа не перебивается).
 */
export function shouldAutoHold(p: PayoutHoldState, inCluster: boolean): boolean {
  return p.status === 'PENDING' && inCluster && p.heldAt === null && p.holdReleasedAt === null;
}
