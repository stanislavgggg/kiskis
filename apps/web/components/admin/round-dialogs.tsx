'use client';

import { useMemo, useState } from 'react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import type { z } from 'zod';
import {
  adminRoundCreateSchema,
  adminRoundPatchSchema,
  type adminMatchSchema,
  type adminRoundSchema,
} from '@kiskis/shared';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { adminFetch, type Page } from '@/lib/admin/api';
import { formatUtc, isoToLocalInput, localInputToIso } from '@/lib/admin/datetime';
import { buildRoundCandidates } from '@/lib/admin/round-candidates';
import { useAsync } from '@/lib/admin/use-async';
import { Field, ListSkeleton, StatusPill } from './ui';
import { useErrorText } from './use-error-text';

export type AdminRound = z.infer<typeof adminRoundSchema>;
type AdminMatch = z.infer<typeof adminMatchSchema>;

export const MAX_ROUND_MATCHES = 5;

type Mode =
  | { kind: 'create'; nextIndex: number }
  | { kind: 'lock'; round: AdminRound }
  | { kind: 'postpone'; round: AdminRound };

/** Создание слота раунда / смена lockAt (PENDING) / перенос (postpone). */
export function RoundLockDialog({
  tournamentId,
  mode,
  onClose,
  onSaved,
}: {
  tournamentId: string;
  mode: Mode;
  onClose: () => void;
  onSaved: () => void;
}) {
  const t = useTranslations('admin.rounds');
  const c = useTranslations('common');
  const errText = useErrorText();
  const round = mode.kind === 'create' ? null : mode.round;
  const [index, setIndex] = useState(mode.kind === 'create' ? String(mode.nextIndex) : '');
  const [lockAt, setLockAt] = useState(
    isoToLocalInput(mode.kind === 'postpone' ? '' : round?.lockAt),
  );
  const [fieldErr, setFieldErr] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit() {
    setErr(null);
    const iso = localInputToIso(lockAt);
    const parsed =
      mode.kind === 'create'
        ? adminRoundCreateSchema.safeParse({ index: Number(index), lockAt: iso })
        : adminRoundPatchSchema.safeParse(
            mode.kind === 'postpone' ? { postpone: true, lockAt: iso } : { lockAt: iso },
          );
    if (!parsed.success) {
      setFieldErr(t('invalidLockAt'));
      return;
    }
    setFieldErr(null);
    setBusy(true);
    try {
      if (mode.kind === 'create')
        await adminFetch(`/api/admin/tournaments/${tournamentId}/rounds`, {
          method: 'POST',
          body: parsed.data,
        });
      else
        await adminFetch(`/api/admin/rounds/${mode.round.id}`, {
          method: 'PATCH',
          body: parsed.data,
        });
      toast.success(c('saved'));
      onSaved();
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy(false);
    }
  }

  const title =
    mode.kind === 'create' ? t('add') : mode.kind === 'lock' ? t('editLock') : t('postpone');
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        closeLabel={c('close')}
        data-testid="round-lock-form"
        aria-describedby={undefined}
      >
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {mode.kind === 'postpone' ? (
            <DialogDescription>{t('postponeHint')}</DialogDescription>
          ) : null}
        </DialogHeader>
        {mode.kind === 'create' ? (
          <Field label={t('index')}>
            {(p) => (
              <Input
                {...p}
                type="number"
                min={1}
                value={index}
                onChange={(e) => setIndex(e.target.value)}
                className="font-mono"
                data-testid="round-index"
              />
            )}
          </Field>
        ) : null}
        <Field label={t('lockAt')} error={fieldErr} hint={t('utcNote')}>
          {(p) => (
            <Input
              {...p}
              type="datetime-local"
              value={lockAt}
              onChange={(e) => setLockAt(e.target.value)}
              data-testid="round-lockAt"
            />
          )}
        </Field>
        {err ? (
          <p role="alert" className="text-sm text-destructive" data-testid="round-lock-error">
            {err}
          </p>
        ) : null}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {c('cancel')}
          </Button>
          <Button onClick={submit} disabled={busy} data-testid="round-lock-submit">
            {mode.kind === 'postpone' ? t('postpone') : c('save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Состав раунда: 1–5 матчей того же спорта (PUT /api/admin/rounds/:id/matches). */
export function RoundMatchesDialog({
  round,
  sport,
  onClose,
  onSaved,
}: {
  round: AdminRound;
  sport: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const t = useTranslations('admin.rounds');
  const c = useTranslations('common');
  const errText = useErrorText();
  const [selected, setSelected] = useState<string[]>(round.matchIds);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const { data, loading } = useAsync(async () => {
    const [free, own] = await Promise.all([
      adminFetch<Page<AdminMatch>>('/api/admin/matches', {
        query: { sport, unassigned: 'true', limit: 200 },
      }),
      adminFetch<Page<AdminMatch>>('/api/admin/matches', {
        query: { roundId: round.id, limit: 200 },
      }),
    ]);
    return buildRoundCandidates(own.items, free.items);
  }, [round.id, sport]);

  const candidates = useMemo(() => data ?? [], [data]);

  function toggle(id: string) {
    setSelected((cur) =>
      cur.includes(id)
        ? cur.filter((x) => x !== id)
        : cur.length >= MAX_ROUND_MATCHES
          ? cur
          : [...cur, id],
    );
  }

  async function submit() {
    setErr(null);
    if (selected.length < 1) {
      setErr(t('pickAtLeastOne'));
      return;
    }
    setBusy(true);
    try {
      await adminFetch(`/api/admin/rounds/${round.id}/matches`, {
        method: 'PUT',
        body: { matchIds: selected },
      });
      toast.success(c('saved'));
      onSaved();
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        closeLabel={c('close')}
        data-testid="round-matches-form"
        aria-describedby={undefined}
        className="max-h-[90vh] overflow-y-auto"
      >
        <DialogHeader>
          <DialogTitle>{t('matchesTitle', { index: round.index })}</DialogTitle>
          <DialogDescription>{t('maxFiveMatches')}</DialogDescription>
        </DialogHeader>
        <p className="text-sm font-semibold" data-testid="round-matches-count">
          {t('selectedCount', { count: selected.length, max: MAX_ROUND_MATCHES })}
        </p>
        {loading ? (
          <ListSkeleton rows={3} />
        ) : candidates.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t('noCandidates')}</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {candidates.map((m) => {
              const on = selected.includes(m.id);
              const tooLate = new Date(m.startsAt) < new Date(round.lockAt);
              return (
                <li key={m.id}>
                  <label className="flex min-h-touch cursor-pointer items-center gap-3 rounded-lg border px-3 py-2 has-[:checked]:border-primary">
                    <input
                      type="checkbox"
                      checked={on}
                      disabled={!on && selected.length >= MAX_ROUND_MATCHES}
                      onChange={() => toggle(m.id)}
                      className="h-5 w-5 accent-[hsl(var(--primary))]"
                      data-testid={`round-match-${m.id}`}
                    />
                    <span className="flex flex-col text-sm">
                      <span className="flex flex-wrap items-center gap-2 font-semibold">
                        {m.home} — {m.away}
                        <StatusPill status={m.status} />
                      </span>
                      <span className="text-xs text-muted-foreground">
                        {m.league} · {formatUtc(m.startsAt)} UTC
                      </span>
                      {tooLate ? (
                        <span className="text-xs text-warning">{t('startsBeforeLock')}</span>
                      ) : null}
                    </span>
                  </label>
                </li>
              );
            })}
          </ul>
        )}
        {err ? (
          <p role="alert" className="text-sm text-destructive" data-testid="round-matches-error">
            {err}
          </p>
        ) : null}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {c('cancel')}
          </Button>
          <Button onClick={submit} disabled={busy} data-testid="round-matches-submit">
            {c('save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
