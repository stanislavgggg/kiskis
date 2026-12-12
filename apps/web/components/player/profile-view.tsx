'use client';

import { useEffect, useRef, useState } from 'react';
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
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
  const nameRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    nameRef.current?.focus();
  }, []);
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
          ref={nameRef}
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

const tabTrigger =
  'rounded-none border-b-2 border-transparent bg-transparent px-4 data-[state=active]:border-primary data-[state=active]:bg-transparent';

export function ProfileView() {
  const t = useTranslations('profile');
  const ts = useTranslations('status');
  const tc = useTranslations('common');
  const locale = useLocale();
  const { data: me, error, loading, reload } = useApi('/api/me', meResponseSchema);
  const [editing, setEditing] = useState(false);
  const [tab, setTab] = useState('overview');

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
  const played = me.entries.length;
  const alive = me.entries.filter((e) => e.status === 'ALIVE').length;
  const out = me.entries.filter((e) => e.status === 'ELIMINATED').length;
  const initial = (me.publicName.match(/[A-Za-z0-9]/)?.[0] ?? '?').toUpperCase();

  return (
    <div className="flex flex-col gap-6" data-testid="profile-page">
      <OfflineBanner />
      <header className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-4">
          <span
            aria-hidden
            className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full bg-secondary text-xl font-bold text-primary sm:h-16 sm:w-16 sm:text-2xl"
          >
            {initial}
          </span>
          <div className="flex min-w-0 flex-col">
            <h1 className="truncate text-xl font-bold" data-testid="public-name">
              {me.publicName}
            </h1>
            {me.email ? (
              <span className="truncate text-sm text-muted-foreground">{me.email}</span>
            ) : null}
          </div>
        </div>
        <Button
          variant="outline"
          className="w-full sm:w-auto"
          aria-expanded={editing}
          onClick={() => setEditing((v) => !v)}
          data-testid="edit-profile"
        >
          {t('editProfile')}
        </Button>
      </header>

      {me.isBanned ? (
        <p
          role="status"
          data-testid="banned-notice"
          className="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive"
        >
          {t('bannedNotice')}
        </p>
      ) : null}

      {editing ? (
        <section className="border-y border-line py-4" aria-label={t('editProfile')}>
          <ProfileForm me={me} onSaved={reload} />
        </section>
      ) : null}

      <Tabs value={tab} onValueChange={setTab}>
        <div className="-mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0">
          <TabsList className="w-max min-w-full justify-start gap-0 rounded-none border-b border-line bg-transparent p-0">
            <TabsTrigger value="overview" className={tabTrigger} data-testid="tab-overview">
              {t('tabOverview')}
            </TabsTrigger>
            <TabsTrigger value="wallet" className={tabTrigger} data-testid="tab-wallet">
              {t('tabWallet')}
            </TabsTrigger>
            {played > 0 ? (
              <TabsTrigger value="picks" className={tabTrigger} data-testid="tab-picks">
                {t('tabPicks')}
              </TabsTrigger>
            ) : null}
          </TabsList>
        </div>

        <TabsContent value="overview" className="mt-6">
          {played === 0 ? (
            <EmptyState
              title={t('noEntries')}
              action={
                <Button asChild variant="outline">
                  <Link href="/tournaments">{t('browseTournaments')}</Link>
                </Button>
              }
            />
          ) : (
            <section className="flex flex-col gap-4" data-testid="overview-section">
              <h2 className="text-xl font-bold">{t('myTournaments')}</h2>
              <p className="text-base tabular-nums">
                <span className="text-3xl font-bold" data-testid="stat-played">
                  {played}
                </span>{' '}
                <span className="text-muted-foreground">{t('statPlayed', { count: played })}</span>
              </p>
              <p className="text-sm tabular-nums text-muted-foreground">
                {t('statBreakdown', { alive, out })}
              </p>
              <Button asChild variant="outline" className="w-full sm:w-auto sm:self-start">
                <Link href="/tournaments">{t('browseTournaments')}</Link>
              </Button>
            </section>
          )}
        </TabsContent>

        <TabsContent value="wallet" className="mt-6">
          <section className="flex flex-col gap-4" data-testid="wallet-section">
            <div className="flex flex-col gap-1">
              <h2 className="text-xl font-bold">{t('wallet')}</h2>
              <p className="break-all font-mono text-sm" data-testid="wallet-address">
                {me.walletAddress ?? t('walletNotSet')}
              </p>
              <p className="text-sm text-muted-foreground">{t('walletHint')}</p>
              {needsWallet ? (
                <p className="text-sm text-warning" data-testid="wallet-needed">
                  {t('walletNeeded')}
                </p>
              ) : null}
              <Button
                variant="outline"
                className="mt-2 w-full sm:w-auto sm:self-start"
                onClick={() => setEditing(true)}
                data-testid="wallet-edit"
              >
                {t('editProfile')}
              </Button>
            </div>
            <h2 className="mt-2 text-xl font-bold">{t('prizes')}</h2>
            {me.payouts.length === 0 ? (
              <p className="text-sm text-muted-foreground" data-testid="no-payouts">
                {t('noPrizes')}
              </p>
            ) : (
              <ul className="flex flex-col">
                {me.payouts.map((p) => (
                  <li
                    key={p.tournamentId}
                    className="flex flex-col gap-1 border-b border-line py-3"
                    data-testid="payout-card"
                    data-status={p.status}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-lg font-bold tabular-nums text-gold">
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
                  </li>
                ))}
              </ul>
            )}
          </section>
        </TabsContent>

        {played > 0 ? (
          <TabsContent value="picks" className="mt-6">
            <section className="flex flex-col" data-testid="entries-section">
              <h2 className="mb-2 text-xl font-bold">{t('myTournaments')}</h2>
              <ul className="flex flex-col">
                {me.entries.map((e) => (
                  <li
                    key={e.tournamentId}
                    className="flex items-center justify-between gap-2 border-b border-line py-3"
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
                  </li>
                ))}
              </ul>
            </section>
          </TabsContent>
        ) : null}
      </Tabs>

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
