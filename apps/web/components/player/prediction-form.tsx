'use client';

import { useMemo, useState } from 'react';
import { useTranslations } from 'next-intl';
import { CheckCircle2 } from 'lucide-react';
import {
  isSkillScoreAllowed,
  parseSkillScore,
  putPredictionsResponseSchema,
  type Pick as ApiPick,
  type PutPredictionsBody,
} from '@kiskis/shared';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { toast } from '@/components/ui/toast';
import { PickSelector, type Pick as UiPick } from '@/components/brand/pick-selector';
import { apiFetch, ApiClientError } from '@/lib/api/client';
import { formatDateTime } from '@/lib/format';
import { buildPredictionItems, isPredictable } from '@/lib/predictions';
import { useApiErrorText } from './api-error';
import { TeamLogo } from './team-logo';
import type { MyEntry, PublicRound } from './types';

const TO_UI: Record<ApiPick, UiPick> = { HOME: '1', DRAW: 'X', AWAY: '2' };

interface Row {
  pick: UiPick | null;
  home: string;
  away: string;
}

function initialRows(round: PublicRound, entry: MyEntry | null): Record<string, Row> {
  const rows: Record<string, Row> = {};
  for (const m of round.matches) {
    const p = entry?.predictions.find((x) => x.matchId === m.id);
    const sc = p?.skillScore ? parseSkillScore(p.skillScore) : null;
    rows[m.id] = {
      pick: p ? TO_UI[p.pick] : null,
      home: sc ? String(sc.home) : '',
      away: sc ? String(sc.away) : '',
    };
  }
  return rows;
}

/** Форма прогноза раунда: 1/X/2 (X скрыт для BASKETBALL) + опциональный skillScore. */
export function PredictionForm({
  round,
  entry,
  locked,
  onSaved,
}: {
  round: PublicRound;
  entry: MyEntry | null;
  /** Приём закрыт (дедлайн по серверному времени, статус раунда, выбыл или нет участия). */
  locked: boolean;
  onSaved: () => void;
}) {
  const t = useTranslations('predict');
  const apiErrorText = useApiErrorText();
  const [rows, setRows] = useState(() => initialRows(round, entry));
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [justSaved, setJustSaved] = useState(false);

  const saved = useMemo(() => new Set(entry?.predictions.map((p) => p.matchId) ?? []), [entry]);

  const validity = (matchId: string, sport: 'FOOTBALL' | 'BASKETBALL'): string | null => {
    const r = rows[matchId];
    if (!r || (r.home === '' && r.away === '')) return null;
    if (r.home === '' || r.away === '' || !/^\d{1,3}$/.test(r.home) || !/^\d{1,3}$/.test(r.away)) {
      return t('skillScoreInvalid');
    }
    if (!isSkillScoreAllowed(`${r.home}-${r.away}`, sport)) return t('skillScoreBasketballTie');
    return null;
  };

  const update = (id: string, patch: Partial<Row>) => {
    setJustSaved(false);
    setFormError(null);
    setRows((prev) => ({ ...prev, [id]: { ...prev[id]!, ...patch } }));
  };

  const save = async () => {
    for (const m of round.matches) {
      if (rows[m.id]?.pick && isPredictable(m) && validity(m.id, m.sport)) return;
    }
    const items: PutPredictionsBody['predictions'] = buildPredictionItems(round.matches, rows);
    if (items.length === 0) {
      setFormError(t('nothingToSave'));
      return;
    }
    setSaving(true);
    setFormError(null);
    try {
      await apiFetch(`/api/rounds/${round.id}/predictions`, putPredictionsResponseSchema, {
        method: 'PUT',
        body: { predictions: items },
      });
      setJustSaved(true);
      toast.success(t('accepted'));
      onSaved();
    } catch (e) {
      setFormError(apiErrorText(e instanceof ApiClientError ? e : { code: 'UNKNOWN' }));
      // Состояние могло измениться (дедлайн/выбывание) — перечитываем.
      if (e instanceof ApiClientError && e.status >= 400 && e.status < 500) onSaved();
    } finally {
      setSaving(false);
    }
  };

  const anyInvalid = round.matches.some((m) => validity(m.id, m.sport) !== null);

  return (
    <div className="flex flex-col gap-4" data-testid="prediction-form" data-locked={locked}>
      {round.matches.map((m) => {
        const row = rows[m.id]!;
        const predictable = isPredictable(m);
        const disabled = locked || !predictable || saving;
        const err = validity(m.id, m.sport);
        return (
          <Card
            key={m.id}
            className="flex flex-col gap-3 p-4"
            data-testid="match-card"
            data-match-id={m.id}
          >
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <span>{m.league}</span>
              <span>{formatDateTime(m.startsAt)}</span>
            </div>
            <div className="flex items-center justify-between gap-2 text-base font-semibold">
              <span className="flex min-w-0 flex-1 items-center gap-2 text-left">
                <TeamLogo name={m.home} url={m.homeLogoUrl} />
                <span className="truncate">{m.home}</span>
              </span>
              <span className="text-xs text-muted-foreground">{t('vs')}</span>
              <span className="flex min-w-0 flex-1 items-center justify-end gap-2 text-right">
                <span className="truncate">{m.away}</span>
                <TeamLogo name={m.away} url={m.awayLogoUrl} />
              </span>
            </div>
            {!predictable ? (
              <p className="text-sm text-muted-foreground" data-testid="match-unavailable">
                {m.status === 'CANCELLED' ? t('cancelled') : t('matchUnavailable')}
              </p>
            ) : (
              <>
                <PickSelector
                  value={row.pick}
                  onChange={(v) => update(m.id, { pick: v })}
                  allowDraw={m.sport !== 'BASKETBALL'}
                  labels={{ home: t('home'), draw: t('draw'), away: t('away') }}
                  groupLabel={t('pickLabel')}
                  disabled={disabled}
                />
                <fieldset className="flex flex-col gap-1" disabled={disabled}>
                  <legend className="text-xs text-muted-foreground">{t('skillScore')}</legend>
                  <div className="flex items-center gap-2">
                    <Input
                      inputMode="numeric"
                      aria-label={t(
                        m.sport === 'BASKETBALL' ? 'skillPointsHome' : 'skillScoreHome',
                        { team: m.home },
                      )}
                      aria-invalid={err ? true : undefined}
                      data-testid="skill-home"
                      value={row.home}
                      maxLength={3}
                      onChange={(e) => update(m.id, { home: e.target.value.trim() })}
                      className="text-center"
                    />
                    <span aria-hidden>–</span>
                    <Input
                      inputMode="numeric"
                      aria-label={t(
                        m.sport === 'BASKETBALL' ? 'skillPointsAway' : 'skillScoreAway',
                        { team: m.away },
                      )}
                      aria-invalid={err ? true : undefined}
                      data-testid="skill-away"
                      value={row.away}
                      maxLength={3}
                      onChange={(e) => update(m.id, { away: e.target.value.trim() })}
                      className="text-center"
                    />
                  </div>
                  <p className={err ? 'text-xs text-destructive' : 'text-xs text-muted-foreground'}>
                    {err ?? t('skillScoreHint')}
                  </p>
                </fieldset>
                {saved.has(m.id) ? (
                  <p
                    className="flex items-center gap-1 text-xs text-success"
                    data-testid="pick-saved"
                  >
                    <CheckCircle2 aria-hidden className="h-3.5 w-3.5" />
                    {t('acceptedBadge')}
                  </p>
                ) : locked ? (
                  <p className="text-xs text-muted-foreground" data-testid="no-pick">
                    {t('noPickClosed')}
                  </p>
                ) : null}
              </>
            )}
          </Card>
        );
      })}
      {locked ? (
        <p className="text-sm text-muted-foreground" data-testid="picks-closed">
          {t('closedBody')}
        </p>
      ) : (
        <div className="flex flex-col gap-2">
          {formError ? (
            <p role="alert" data-testid="predict-error" className="text-sm text-destructive">
              {formError}
            </p>
          ) : null}
          {justSaved ? (
            <p role="status" data-testid="predict-accepted" className="text-sm text-success">
              {t('accepted')} {t('changeHint')}
            </p>
          ) : null}
          <Button onClick={save} disabled={saving || anyInvalid} data-testid="save-picks" size="lg">
            {saving ? t('saving') : t('save')}
          </Button>
        </div>
      )}
    </div>
  );
}
