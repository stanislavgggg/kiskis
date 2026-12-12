import { describe, expect, it } from 'vitest';
import {
  ANTIFRAUD_CONFIG,
  buildClusters,
  clientIpForSignal,
  isPayoutOnHold,
  normalizeWallet,
  shouldAutoHold,
  type SignalRow,
} from './antifraud';
import { parseAuditMeta } from './auditMeta';
import { ERROR_HTTP_STATUS } from './errors';
import { adminPayoutHoldBodySchema } from './schemas/points';

const now = new Date('2027-03-10T12:00:00Z');
const daysAgo = (d: number) => new Date(now.getTime() - d * 86400_000);
const sig = (userId: string, kind: SignalRow['kind'], value: string, ago = 0): SignalRow => ({
  userId,
  kind,
  value,
  lastSeenAt: daysAgo(ago),
});

describe('buildClusters (SPEC §12.5)', () => {
  it('связность по устройству, кошельку и IP: транзитивно, id = min userId', () => {
    const c = buildClusters(
      [
        sig('u3', 'DEVICE', 'd1'),
        sig('u4', 'DEVICE', 'd1'),
        sig('u4', 'WALLET', '0xabc'),
        sig('u9', 'WALLET', '0xabc'),
        sig('u5', 'IP', '203.0.113.7'),
        sig('u6', 'IP', '203.0.113.7'),
        sig('u1', 'IP', '198.51.100.1'),
      ],
      now,
    );
    expect(c.map((x) => [x.id, x.userIds])).toEqual([
      ['u3', ['u3', 'u4', 'u9']],
      ['u5', ['u5', 'u6']],
    ]);
    expect(c[0]!.links).toEqual([
      { kind: 'DEVICE', value: 'd1', userIds: ['u3', 'u4'] },
      { kind: 'WALLET', value: '0xabc', userIds: ['u4', 'u9'] },
    ]);
  });

  it('IP старше окна не связывает; DEVICE и WALLET — без срока', () => {
    const w = ANTIFRAUD_CONFIG.ipWindowDays;
    expect(buildClusters([sig('a', 'IP', 'x', w + 1), sig('b', 'IP', 'x', 0)], now)).toEqual([]);
    expect(buildClusters([sig('a', 'IP', 'x', w - 1), sig('b', 'IP', 'x', 0)], now)).toHaveLength(
      1,
    );
    expect(
      buildClusters([sig('a', 'DEVICE', 'd', 400), sig('b', 'DEVICE', 'd', 0)], now),
    ).toHaveLength(1);
  });

  it('публичный IP (больше ipMaxUsers аккаунтов) игнорируется', () => {
    const many = Array.from({ length: ANTIFRAUD_CONFIG.ipMaxUsers + 1 }, (_, i) =>
      sig(`u${String(i).padStart(3, '0')}`, 'IP', '100.64.0.1'),
    );
    expect(buildClusters(many, now)).toEqual([]);
    expect(buildClusters(many.slice(0, ANTIFRAUD_CONFIG.ipMaxUsers), now)[0]!.userIds).toHaveLength(
      ANTIFRAUD_CONFIG.ipMaxUsers,
    );
  });

  it('один аккаунт с несколькими сигналами — не кластер', () => {
    expect(buildClusters([sig('a', 'IP', 'x'), sig('a', 'DEVICE', 'd')], now)).toEqual([]);
  });
});

describe('удержание выплаты', () => {
  it('isPayoutOnHold / shouldAutoHold: решение админа не перебивается', () => {
    const t = new Date();
    expect(isPayoutOnHold({ heldAt: t, holdReleasedAt: null })).toBe(true);
    expect(isPayoutOnHold({ heldAt: t, holdReleasedAt: t })).toBe(false);
    expect(isPayoutOnHold({ heldAt: null, holdReleasedAt: null })).toBe(false);
    const fresh = { status: 'PENDING' as const, heldAt: null, holdReleasedAt: null };
    expect(shouldAutoHold(fresh, true)).toBe(true);
    expect(shouldAutoHold(fresh, false)).toBe(false);
    expect(shouldAutoHold({ ...fresh, status: 'PAID' }, true)).toBe(false);
    expect(shouldAutoHold({ ...fresh, heldAt: t, holdReleasedAt: t }, true)).toBe(false);
  });
  it('кошелёк EVM сравнивается без регистра, TRON — как есть', () => {
    expect(normalizeWallet(' 0xAbC ')).toBe('0xabc');
    expect(normalizeWallet('TXyZ')).toBe('TXyZ');
  });
  it('коды ошибок и аудит', () => {
    expect(ERROR_HTTP_STATUS.PAYOUT_ON_HOLD).toBe(409);
    expect(ERROR_HTTP_STATUS.PAYOUT_NOT_ON_HOLD).toBe(409);
    expect(ERROR_HTTP_STATUS.POINTS_BALANCE_NEGATIVE).toBe(422);
    expect(ERROR_HTTP_STATUS.SEASON_NOT_ENDED).toBe(409);
    expect(ERROR_HTTP_STATUS.SEASON_ALREADY_FINALIZED).toBe(409);
    expect(ERROR_HTTP_STATUS.IDEMPOTENCY_CONFLICT).toBe(409);
    expect(adminPayoutHoldBodySchema.safeParse({ note: 'ok' }).success).toBe(false);
    expect(() =>
      parseAuditMeta('PAYOUT_HOLD', { note: 'shared wallet', walletAddress: '0x1' }),
    ).toThrow();
    expect(
      parseAuditMeta('PAYOUT_HOLD_RELEASE', { note: 'verified', reason: 'CLUSTER' }),
    ).toBeTruthy();
  });
});

describe('clientIpForSignal — fail-closed (ревью GGG-176)', () => {
  const base = { forwardedFor: 'evil, 198.51.100.7', simClientIp: '203.0.113.9', trustedHops: 1 };
  it('production / development / не задан: x-sim-client-ip игнорируется, берётся правый доверенный хоп', () => {
    for (const appEnv of ['production', 'development', undefined, '', 'Staging'])
      expect(clientIpForSignal({ ...base, appEnv })).toBe('198.51.100.7');
  });
  it('staging / preview: только x-sim-client-ip; без него — нет сигнала', () => {
    expect(clientIpForSignal({ ...base, appEnv: 'staging' })).toBe('203.0.113.9');
    expect(clientIpForSignal({ ...base, appEnv: 'preview', simClientIp: null })).toBeNull();
    expect(clientIpForSignal({ ...base, appEnv: 'preview', simClientIp: 'not-an-ip' })).toBeNull();
  });
  it('число доверенных хопов, отсутствие заголовка', () => {
    const env = { appEnv: 'production', simClientIp: null };
    expect(clientIpForSignal({ ...env, forwardedFor: 'a, 1.1.1.1, 2.2.2.2', trustedHops: 2 })).toBe(
      '1.1.1.1',
    );
    expect(clientIpForSignal({ ...env, forwardedFor: '2.2.2.2', trustedHops: 2 })).toBeNull();
    expect(clientIpForSignal({ ...env, forwardedFor: null, trustedHops: 1 })).toBeNull();
    expect(clientIpForSignal({ ...env, forwardedFor: '2.2.2.2', trustedHops: 0 })).toBeNull();
    expect(clientIpForSignal({ ...env, forwardedFor: 'evil, garbage', trustedHops: 1 })).toBeNull();
  });
});
