'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { signOut } from 'next-auth/react';
import { useLocale, useTranslations } from 'next-intl';
import {
  displayNameSchema,
  meResponseSchema,
  walletAddressSchema,
  type MeResponse,
  type PatchMeBody,
} from '@kiskis/shared';
import { Badge, StatusBadge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { toast } from '@/components/ui/toast';
import { EmptyState } from '@/components/brand/empty-state';
import { apiFetch, ApiClientError } from '@/lib/api/client';
import { useApi } from '@/lib/api/use-api';
import { formatDate } from '@/lib/format';
import { ApiErrorView, useApiErrorText } from './api-error';
import { ListSkeleton } from './list-skeleton';
import { OfflineBanner } from './offline-banner';

function ProfileForm({ me, onSaved }: { me: MeResponse; onSaved: () => void }) {
  const t = useTranslations('profile');
  const tc = useTranslations('common');
  const apiErrorText = useApiErrorText();
  const [displayName, setDisplayName] = useState(me.displayName ?? '');
  const [wallet, setWallet] = useState(me.walletAddress ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setDisplayName(me.displayName ?? '');
    setWallet(me.walletAddress ?? '');
  }, [me.displayName, me.walletAddress]);

  const nameTrim = displayName.trim();
  const walletTrim = wallet.trim();
  const nameInvalid = nameTrim !== '' && !displayNameSchema.safeParse(nameTrim).success;
  const walletInvalid = walletTrim !== '' && !walletAddressSchema.safeParse(walletTrim).success;

  const body: Partial<PatchMeBody> = {};
  if (nameTrim !== (me.displayName ?? '')) body.displayName = nameTrim === '' ? null : nameTrim;
  if (walletTrim !== '' && walletTrim !== (me.walletAddress ?? '')) body.walletAddress = walletTrim;
  const dirty = Object.keys(body).length > 0;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!dirty || nameInvalid || walletInvalid) return;
    setSaving(true);
    setError(null);
    try {
      await apiFetch('/api/me', meResponseSchema, { method: 'PATCH', body });
      toast.success(t('profileSaved'));
      onSaved();
    } catch (err) {
      setError(apiErrorText(err instanceof ApiClientError ? err : { code: 'UNKNOWN' }));
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={submit} className="flex flex-col gap-4" data-testid="profile-form" noValidate>
      <label className="flex flex-col gap-1 text-sm">
        <span className="font-semibold">{t('displayName')}</span>
        <Input
          data-testid="display-name-input"
          value={displayName}
          onChange={(e) => setDisplayName(e.target.value)}
          aria-invalid={nameInvalid || undefined}
          autoComplete="nickname"
          maxLength={24}
        />
        <span
          className={nameInvalid ? 'text-xs text-destructive' : 'text-xs text-muted-foreground'}
        >
          {nameInvalid ? t('displayNameInvalid') : t('displayNameHint')}
        </span>
      </label>
      <label className="flex flex-col gap-1 text-sm">
        <span className="font-semibold">{t('wallet')}</span>
        <Input
          data-testid="wallet-input"
          value={wallet}
          onChange={(e) => setWallet(e.target.value)}
          placeholder={t('walletPlaceholder')}
          aria-invalid={walletInvalid || undefined}
          autoComplete="off"
          spellCheck={false}
        />
        <span
          className={walletInvalid ? 'text-xs text-destructive' : 'text-xs text-muted-foreground'}
        >
          {walletInvalid ? t('walletInvalid') : t('walletHint')}
        </span>
      </label>
      {error ? (
        <p role="alert" data-testid="profile-error" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
      <Button
        type="submit"
        disabled={!dirty || nameInvalid || walletInvalid || saving}
        data-testid="profile-save"
      >
        {saving ? tc('loading') : t('saveProfile')}
      </Button>
    </form>
  );
}

export function ProfileView() {
  const t = useTranslations('profile');
  const ts = useTranslations('status');
  const tc = useTranslations('common');
  const locale = useLocale();
  const { data: me, error, loading, reload } = useApi('/api/me', meResponseSchema);

  if (loading && !me) return <ListSkeleton rows={3} />;
  if (error && !me) {
    if (error.code === 'UNAUTHENTICATED') {
      return (
        <EmptyState
          title={t('signInTitle')}
          body={t('emptyBody')}
          action={
            <Button asChild data-testid="profile-sign-in">
              <Link href="/signin">{tc('signIn')}</Link>
            </Button>
          }
        />
      );
    }
    return <ApiErrorView error={error} title={t('loadErrorTitle')} onRetry={reload} />;
  }
  if (!me) return null;

  const needsWallet = !me.walletAddress && me.entries.some((e) => e.status === 'WINNER');

  return (
    <div className="flex flex-col gap-6" data-testid="profile-page">
      <OfflineBanner />
      <Card className="flex flex-col gap-1 p-4">
        <span className="text-sm text-muted-foreground">{t('publicName')}</span>
        <span className="text-xl font-bold" data-testid="public-name">
          {me.publicName}
        </span>
        <span className="text-xs text-muted-foreground">{t('publicNameHint')}</span>
        {me.email ? <span className="text-xs text-muted-foreground">{me.email}</span> : null}
      </Card>

      {me.isBanned ? (
        <p
          role="status"
          data-testid="banned-notice"
          className="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive"
        >
          {t('bannedNotice')}
        </p>
      ) : null}

      <ProfileForm me={me} onSaved={reload} />

      <section className="flex flex-col gap-3" data-testid="wallet-section">
        <h2 className="text-xl font-bold">{t('prizes')}</h2>
        {needsWallet ? (
          <p className="text-sm text-warning" data-testid="wallet-needed">
            {t('walletNeeded')}
          </p>
        ) : null}
        {me.payouts.length === 0 ? (
          <p className="text-sm text-muted-foreground" data-testid="no-payouts">
            {t('noPrizes')}
          </p>
        ) : (
          me.payouts.map((p) => (
            <Card
              key={p.tournamentId}
              className="flex flex-col gap-1 p-4"
              data-testid="payout-card"
              data-status={p.status}
            >
              <div className="flex items-center justify-between">
                <span className="text-lg font-bold text-primary">
                  {t('prizeAmount', { amount: p.amount, asset: p.asset })}
                </span>
                <Badge variant={p.status === 'PAID' ? 'success' : 'warning'}>
                  {p.status === 'PAID' ? t('payoutStatus.PAID') : t('payoutStatus.PENDING')}
                </Badge>
              </div>
              {p.status === 'PAID' && p.paidAt ? (
                <span className="text-xs text-muted-foreground">
                  {t('paidAt', { date: formatDate(p.paidAt, locale) })}
                </span>
              ) : null}
            </Card>
          ))
        )}
      </section>

      <section className="flex flex-col gap-3" data-testid="entries-section">
        <h2 className="text-xl font-bold">{t('myTournaments')}</h2>
        {me.entries.length === 0 ? (
          <EmptyState
            title={t('noEntries')}
            action={
              <Button asChild variant="outline">
                <Link href="/tournaments">{t('browseTournaments')}</Link>
              </Button>
            }
          />
        ) : (
          me.entries.map((e) => (
            <Card
              key={e.tournamentId}
              className="flex items-center justify-between gap-2 p-4"
              data-testid="entry-card"
            >
              <div className="flex flex-col gap-1">
                <StatusBadge
                  status={e.status}
                  label={ts(
                    e.status === 'ALIVE'
                      ? 'alive'
                      : e.status === 'WINNER'
                        ? 'winner'
                        : 'eliminated',
                  )}
                />
                {e.status === 'ELIMINATED' ? (
                  <span className="text-xs text-muted-foreground">
                    {e.eliminationReason === 'BAN'
                      ? t('eliminatedBan')
                      : t('eliminated', { round: e.eliminatedInRound ?? 0 })}
                  </span>
                ) : null}
              </div>
              <Button asChild variant="outline" size="sm">
                <Link href={`/tournaments/${e.tournamentId}`}>{t('openTournament')}</Link>
              </Button>
            </Card>
          ))
        )}
      </section>

      <Button
        variant="ghost"
        onClick={() => signOut({ callbackUrl: '/signin' })}
        data-testid="sign-out"
      >
        {tc('signOut')}
      </Button>
    </div>
  );
}
