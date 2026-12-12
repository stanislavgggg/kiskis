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
import { CheckCircle2, Clock, Wallet, XCircle } from 'lucide-react';
import { Badge, StatusBadge } from '@/components/ui/badge';
import { GridCell, GridRow, LineGrid } from '@/components/ui/grid';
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

type FormKind = 'name' | 'wallet';

/** Одна форма на одно поле: ник (шапка) или кошелёк (вкладка Wallet) — PATCH только своего поля. */
function ProfileForm({
  me,
  kind,
  disabled,
  onSaved,
}: {
  me: MeResponse;
  kind: FormKind;
  disabled: boolean;
  onSaved: () => void;
}) {
  const t = useTranslations('profile');
  const tc = useTranslations('common');
  const apiErrorText = useApiErrorText();
  const initial = (kind === 'name' ? me.displayName : me.walletAddress) ?? '';
  const [value, setValue] = useState(initial);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setValue(initial);
  }, [initial]);

  const trimmed = value.trim();
  const invalid =
    trimmed !== '' &&
    !(kind === 'name' ? displayNameSchema : walletAddressSchema).safeParse(trimmed).success;
  // Пустой кошелёк не отправляем (контракт: walletAddress — валидный адрес); пустой ник — сброс.
  const dirty = trimmed !== initial && (kind === 'name' || trimmed !== '');

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!dirty || invalid || disabled) return;
    const body: Partial<PatchMeBody> =
      kind === 'name'
        ? { displayName: trimmed === '' ? null : trimmed }
        : { walletAddress: trimmed };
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

  const isName = kind === 'name';
  return (
    <form
      onSubmit={submit}
      className="flex flex-col gap-4"
      data-testid={isName ? 'profile-form' : 'wallet-form'}
      noValidate
    >
      <label className="flex flex-col gap-1 text-sm">
        <span className="font-semibold">{isName ? t('displayName') : t('wallet')}</span>
        <Input
          data-testid={isName ? 'display-name-input' : 'wallet-input'}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder={isName ? undefined : t('walletPlaceholder')}
          aria-invalid={invalid || undefined}
          autoComplete={isName ? 'nickname' : 'off'}
          spellCheck={false}
          maxLength={isName ? 24 : undefined}
          disabled={disabled}
        />
        {isName ? (
          <span className="text-xs text-muted-foreground" data-testid="public-name-hint">
            {t('publicNameHint')}
          </span>
        ) : null}
        <span className={invalid ? 'text-xs text-destructive' : 'text-xs text-muted-foreground'}>
          {invalid
            ? isName
              ? t('displayNameInvalid')
              : t('walletInvalid')
            : isName
              ? t('displayNameHint')
              : t('walletHint')}
        </span>
      </label>
      {error ? (
        <p role="alert" data-testid="profile-error" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
      <Button
        type="submit"
        className="w-full sm:w-auto sm:self-start"
        disabled={!dirty || invalid || saving || disabled}
        data-testid={isName ? 'profile-save' : 'wallet-save'}
      >
        {saving ? tc('loading') : isName ? t('saveProfile') : t('saveWallet')}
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
  const won = me.entries.filter((e) => e.status === 'WINNER').length;
  const out = me.entries.filter((e) => e.status === 'ELIMINATED').length;
  const initial = (me.publicName.match(/[A-Za-z0-9]/)?.[0] ?? '?').toUpperCase();
  const stats = [
    { key: 'played', value: played, label: t('statPlayed') },
    { key: 'alive', value: alive, label: t('statAlive') },
    { key: 'won', value: won, label: t('statWon') },
    { key: 'out', value: out, label: t('statOut') },
  ];

  return (
    <div className="flex flex-col gap-6" data-testid="profile-page">
      <OfflineBanner />
      <LineGrid className="grid-cols-1">
        <GridCell className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex min-w-0 items-center gap-4">
            <span
              aria-hidden
              data-testid="header-avatar"
              className="flex h-14 w-14 shrink-0 items-center justify-center border bg-secondary text-xl font-bold text-foreground sm:h-16 sm:w-16 sm:text-2xl"
            >
              {initial}
            </span>
            <div className="flex min-w-0 flex-col">
              <h2 className="truncate text-2xl font-bold" data-testid="public-name">
                {me.publicName}
              </h2>
              {me.email ? (
                <span
                  className="truncate text-sm text-muted-foreground"
                  data-testid="profile-email"
                >
                  {me.email}
                </span>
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
        </GridCell>
        {me.isBanned ? (
          <GridCell
            role="status"
            data-testid="banned-notice"
            className="flex items-center gap-2 border border-destructive bg-destructive/10 text-sm text-destructive md:p-5"
          >
            <XCircle aria-hidden className="h-4 w-4 shrink-0" />
            {t('bannedNotice')}
          </GridCell>
        ) : null}
        {editing ? (
          <GridCell aria-label={t('editProfile')}>
            <ProfileForm me={me} kind="name" disabled={me.isBanned} onSaved={reload} />
          </GridCell>
        ) : null}
      </LineGrid>

      {needsWallet ? (
        <div
          role="status"
          data-testid="wallet-needed"
          className="flex flex-col gap-3 border border-warning bg-warning/10 p-4 text-sm text-warning sm:flex-row sm:items-center sm:justify-between"
        >
          <span className="flex items-center gap-2">
            <Wallet aria-hidden className="h-5 w-5 shrink-0" />
            {t('walletNeeded')}
          </span>
          <Button
            variant="secondary"
            size="sm"
            className="w-full sm:w-auto"
            onClick={() => setTab('wallet')}
            data-testid="wallet-needed-action"
          >
            {t('walletNeededAction')}
          </Button>
        </div>
      ) : null}

      <Tabs value={tab} onValueChange={setTab}>
        <div className="-mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0">
          <TabsList>
            <TabsTrigger value="overview" data-testid="tab-overview">
              {t('tabOverview')}
            </TabsTrigger>
            <TabsTrigger value="wallet" data-testid="tab-wallet">
              {t('tabWallet')}
            </TabsTrigger>
          </TabsList>
        </div>

        <TabsContent value="overview" className="mt-6">
          {played === 0 ? (
            <EmptyState
              title={t('noEntries')}
              body={t('noEntriesBody')}
              action={
                <Button asChild variant="outline">
                  <Link href="/tournaments">{t('browseTournaments')}</Link>
                </Button>
              }
            />
          ) : (
            <div className="flex flex-col gap-6" data-testid="overview-section">
              <LineGrid className="grid-cols-2 md:grid-cols-4">
                {stats.map((s) => (
                  <GridCell key={s.key} className="flex flex-col gap-1">
                    <span className="text-5xl font-bold tabular-nums" data-testid={`stat-${s.key}`}>
                      {s.value}
                    </span>
                    <span className="text-sm text-muted-foreground">{s.label}</span>
                  </GridCell>
                ))}
              </LineGrid>
              <section className="flex flex-col gap-3" data-testid="entries-section">
                <h3 className="text-xl font-bold">{t('myTournaments')}</h3>
                <LineGrid className="grid-cols-1">
                  {me.entries.map((e) => (
                    <GridRow
                      key={e.tournamentId}
                      className="items-start justify-between gap-3 p-4 md:items-center"
                      data-testid="entry-card"
                    >
                      <div className="flex min-w-0 flex-col gap-1">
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
                      <Button asChild variant="outline" size="sm" className="w-full md:w-auto">
                        <Link href={`/tournaments/${e.tournamentId}`}>{t('openTournament')}</Link>
                      </Button>
                    </GridRow>
                  ))}
                </LineGrid>
              </section>
            </div>
          )}
        </TabsContent>

        <TabsContent value="wallet" className="mt-6">
          <div className="flex flex-col gap-6" data-testid="wallet-section">
            <LineGrid className="grid-cols-1">
              <GridCell className="flex flex-col gap-4">
                {me.walletAddress ? (
                  <p
                    className="break-all font-mono text-sm text-muted-foreground"
                    data-testid="wallet-address"
                  >
                    {me.walletAddress}
                  </p>
                ) : null}
                <ProfileForm me={me} kind="wallet" disabled={me.isBanned} onSaved={reload} />
              </GridCell>
            </LineGrid>
            <section className="flex flex-col gap-3">
              <h3 className="text-xl font-bold">{t('prizes')}</h3>
              {me.payouts.length === 0 ? (
                <p className="text-sm text-muted-foreground" data-testid="no-payouts">
                  {t('noPrizes')}
                </p>
              ) : (
                <LineGrid className="grid-cols-1">
                  {me.payouts.map((p) => (
                    <GridRow
                      key={p.tournamentId}
                      className="items-start justify-between gap-2 p-4 md:items-center"
                      data-testid="payout-card"
                      data-status={p.status}
                    >
                      <div className="flex flex-col gap-1">
                        <span className="text-lg font-bold tabular-nums">
                          {t('prizeAmount', { amount: p.amount, asset: p.asset })}
                        </span>
                        {p.status === 'PAID' && p.paidAt ? (
                          <span className="text-xs text-muted-foreground">
                            {t('paidAt', { date: formatDate(p.paidAt, locale) })}
                          </span>
                        ) : null}
                      </div>
                      <Badge variant={p.status === 'PAID' ? 'success' : 'warning'}>
                        {p.status === 'PAID' ? (
                          <CheckCircle2 aria-hidden className="h-3.5 w-3.5" />
                        ) : (
                          <Clock aria-hidden className="h-3.5 w-3.5" />
                        )}
                        {p.status === 'PAID' ? t('payoutStatus.PAID') : t('payoutStatus.PENDING')}
                      </Badge>
                    </GridRow>
                  ))}
                </LineGrid>
              )}
            </section>
          </div>
        </TabsContent>
      </Tabs>

      <Button
        variant="secondary"
        className="w-full sm:w-auto sm:self-start"
        onClick={() => signOut({ callbackUrl: '/signin' })}
        data-testid="sign-out"
      >
        {tc('signOut')}
      </Button>
    </div>
  );
}
