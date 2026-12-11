'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import type { z } from 'zod';
import {
  adminTournamentCreateSchema,
  adminTournamentPatchSchema,
  type adminTournamentSchema,
} from '@kiskis/shared';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { adminFetch } from '@/lib/admin/api';
import { isoToLocalInput, localInputToIso } from '@/lib/admin/datetime';
import { Field, Select } from './ui';
import { useErrorText } from './use-error-text';

export type AdminTournament = z.infer<typeof adminTournamentSchema>;
type Errs = Partial<Record<'name' | 'sport' | 'prizePool' | 'startAt' | 'endAt', string>>;

/** Типизированная форма турнира (создание / правка). Правила: `sport` — только в DRAFT, `prizePool` — не в FINISHED. */
export function TournamentForm({
  tournament,
  onClose,
  onSaved,
}: {
  tournament: AdminTournament | null;
  onClose: () => void;
  onSaved: (t: AdminTournament) => void;
}) {
  const t = useTranslations('admin.tournaments');
  const c = useTranslations('common');
  const sp = useTranslations('sport');
  const errText = useErrorText();
  const [name, setName] = useState(tournament?.name ?? '');
  const [sport, setSport] = useState<string>(tournament?.sport ?? 'FOOTBALL');
  const [prizePool, setPrizePool] = useState(tournament?.prizePool ?? '');
  const [startAt, setStartAt] = useState(isoToLocalInput(tournament?.startAt));
  const [endAt, setEndAt] = useState(isoToLocalInput(tournament?.endAt));
  const [errs, setErrs] = useState<Errs>({});
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const sportLocked = tournament !== null && tournament.status !== 'DRAFT';
  const prizeLocked = tournament?.status === 'FINISHED';

  async function submit() {
    setErr(null);
    const body = {
      name,
      sport,
      prizePool,
      startAt: localInputToIso(startAt),
      endAt: localInputToIso(endAt),
    };
    const parsed = tournament
      ? adminTournamentPatchSchema.safeParse({
          name: body.name,
          ...(sportLocked ? {} : { sport: body.sport }),
          ...(prizeLocked ? {} : { prizePool: body.prizePool }),
          startAt: body.startAt,
          endAt: body.endAt,
        })
      : adminTournamentCreateSchema.safeParse(body);
    if (!parsed.success) {
      const fe: Errs = {};
      for (const i of parsed.error.issues) {
        const k = (i.path[0] ?? 'endAt') as keyof Errs;
        fe[k] = k === 'endAt' && i.path.length === 0 ? t('endBeforeStart') : t(`invalid.${k}`);
      }
      setErrs(fe);
      return;
    }
    setErrs({});
    setBusy(true);
    try {
      const saved = tournament
        ? await adminFetch<AdminTournament>(`/api/admin/tournaments/${tournament.id}`, {
            method: 'PATCH',
            body: parsed.data,
          })
        : await adminFetch<AdminTournament>('/api/admin/tournaments', {
            method: 'POST',
            body: parsed.data,
          });
      toast.success(c('saved'));
      onSaved(saved);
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
        data-testid="tournament-form"
        aria-describedby={undefined}
        className="max-h-[90vh] overflow-y-auto"
      >
        <DialogHeader>
          <DialogTitle>{tournament ? t('edit') : t('new')}</DialogTitle>
        </DialogHeader>
        <Field label={t('name')} error={errs.name}>
          {(p) => (
            <Input
              {...p}
              value={name}
              maxLength={120}
              onChange={(e) => setName(e.target.value)}
              data-testid="tournament-name"
            />
          )}
        </Field>
        <Field
          label={t('sport')}
          error={errs.sport}
          hint={sportLocked ? t('sportLocked') : undefined}
        >
          {(p) => (
            <Select
              {...p}
              value={sport}
              disabled={sportLocked}
              onChange={(e) => setSport(e.target.value)}
              data-testid="tournament-sport"
            >
              <option value="FOOTBALL">{sp('football')}</option>
              <option value="BASKETBALL">{sp('basketball')}</option>
            </Select>
          )}
        </Field>
        <Field
          label={t('prizePool')}
          error={errs.prizePool}
          hint={prizeLocked ? t('prizeLocked') : t('prizeHint')}
        >
          {(p) => (
            <Input
              {...p}
              inputMode="decimal"
              value={prizePool}
              disabled={prizeLocked}
              onChange={(e) => setPrizePool(e.target.value)}
              className="font-mono"
              data-testid="tournament-prize"
            />
          )}
        </Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t('startAt')} error={errs.startAt}>
            {(p) => (
              <Input
                {...p}
                type="datetime-local"
                value={startAt}
                onChange={(e) => setStartAt(e.target.value)}
                data-testid="tournament-start"
              />
            )}
          </Field>
          <Field label={t('endAt')} error={errs.endAt}>
            {(p) => (
              <Input
                {...p}
                type="datetime-local"
                value={endAt}
                onChange={(e) => setEndAt(e.target.value)}
                data-testid="tournament-end"
              />
            )}
          </Field>
        </div>
        <p className="text-xs text-muted-foreground">{t('utcNote')}</p>
        {err ? (
          <p role="alert" className="text-sm text-destructive" data-testid="tournament-form-error">
            {err}
          </p>
        ) : null}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {c('cancel')}
          </Button>
          <Button onClick={submit} disabled={busy} data-testid="tournament-submit">
            {c('save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
