'use client';

import { useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { ImagePlus, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import type { z } from 'zod';
import {
  LOGO_UPLOAD,
  adminMatchCreateSchema,
  adminMatchImportSchema,
  adminMatchOverrideSchema,
  adminMatchPatchSchema,
  type adminMatchImportResponseSchema,
  type adminMatchSchema,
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
import { AdminApiError, adminFetch, uploadLogo } from '@/lib/admin/api';
import { isoToLocalInput, localInputToIso } from '@/lib/admin/datetime';
import { Field, Select } from './ui';
import { useErrorText } from './use-error-text';

export type AdminMatch = z.infer<typeof adminMatchSchema>;
type ImportResult = z.infer<typeof adminMatchImportResponseSchema>;

function LogoUpload({
  label,
  value,
  onChange,
  testId,
}: {
  label: string;
  value: string;
  onChange: (url: string) => void;
  testId: string;
}) {
  const t = useTranslations('admin.matches');
  const errText = useErrorText();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function pick(file: File | undefined) {
    if (!file) return;
    setErr(null);
    // Клиентская проверка = те же ограничения, что на сервере (SVG запрещён — XSS).
    if (
      !(LOGO_UPLOAD.mimeTypes as readonly string[]).includes(file.type) ||
      file.size > LOGO_UPLOAD.maxBytes
    ) {
      setErr(t('logoRules'));
      return;
    }
    setBusy(true);
    try {
      onChange(await uploadLogo(file));
    } catch (e) {
      setErr(
        e instanceof AdminApiError && e.code === 'VALIDATION_ERROR' ? t('logoRules') : errText(e),
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <Field label={label} error={err} hint={t('logoRules')}>
      {() => (
        <div className="flex items-center gap-3">
          {value ? (
            <img
              src={value}
              alt=""
              className="h-11 w-11 rounded-full border bg-secondary object-contain"
              data-testid={`${testId}-preview`}
            />
          ) : (
            <span className="flex h-11 w-11 items-center justify-center rounded-full border border-dashed text-muted-foreground">
              <ImagePlus aria-hidden className="h-5 w-5" />
            </span>
          )}
          <input
            ref={input}
            type="file"
            accept={LOGO_UPLOAD.mimeTypes.join(',')}
            className="sr-only"
            onChange={(e) => {
              void pick(e.target.files?.[0]);
              e.target.value = '';
            }}
            data-testid={`${testId}-file`}
          />
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={() => input.current?.click()}
            data-testid={`${testId}-upload`}
          >
            {busy ? <Loader2 aria-hidden className="h-4 w-4 animate-spin" /> : null}
            {t('uploadLogo')}
          </Button>
          {value ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => onChange('')}
              data-testid={`${testId}-clear`}
            >
              {t('removeLogo')}
            </Button>
          ) : null}
        </div>
      )}
    </Field>
  );
}

/** Ручная форма матча (создание) и правка полей (PATCH). Результат/статус — только через cancel/override. */
export function MatchFormDialog({
  match,
  onClose,
  onSaved,
}: {
  match: AdminMatch | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const t = useTranslations('admin.matches');
  const c = useTranslations('common');
  const sp = useTranslations('sport');
  const errText = useErrorText();
  const [sport, setSport] = useState<string>(match?.sport ?? 'FOOTBALL');
  const [league, setLeague] = useState(match?.league ?? '');
  const [home, setHome] = useState(match?.home ?? '');
  const [away, setAway] = useState(match?.away ?? '');
  const [startsAt, setStartsAt] = useState(isoToLocalInput(match?.startsAt));
  const [homeLogo, setHomeLogo] = useState(match?.homeLogoUrl ?? '');
  const [awayLogo, setAwayLogo] = useState(match?.awayLogoUrl ?? '');
  const [errs, setErrs] = useState<Record<string, string>>({});
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit() {
    setErr(null);
    const base = { sport, league, home, away, startsAt: localInputToIso(startsAt) };
    const parsed = match
      ? adminMatchPatchSchema.safeParse({
          ...base,
          homeLogoUrl: homeLogo || null,
          awayLogoUrl: awayLogo || null,
        })
      : adminMatchCreateSchema.safeParse({
          ...base,
          ...(homeLogo ? { homeLogoUrl: homeLogo } : {}),
          ...(awayLogo ? { awayLogoUrl: awayLogo } : {}),
        });
    if (!parsed.success) {
      const fe: Record<string, string> = {};
      for (const i of parsed.error.issues) fe[String(i.path[0])] = t('invalidField');
      setErrs(fe);
      return;
    }
    setErrs({});
    setBusy(true);
    try {
      if (match)
        await adminFetch(`/api/admin/matches/${match.id}`, { method: 'PATCH', body: parsed.data });
      else await adminFetch('/api/admin/matches', { method: 'POST', body: parsed.data });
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
        data-testid="match-form"
        aria-describedby={undefined}
        className="max-h-[90vh] overflow-y-auto"
      >
        <DialogHeader>
          <DialogTitle>{match ? t('edit') : t('newManual')}</DialogTitle>
        </DialogHeader>
        <Field label={t('sport')} error={errs.sport}>
          {(p) => (
            <Select
              {...p}
              value={sport}
              onChange={(e) => setSport(e.target.value)}
              data-testid="match-sport"
            >
              <option value="FOOTBALL">{sp('football')}</option>
              <option value="BASKETBALL">{sp('basketball')}</option>
            </Select>
          )}
        </Field>
        <Field label={t('league')} error={errs.league}>
          {(p) => (
            <Input
              {...p}
              value={league}
              maxLength={120}
              onChange={(e) => setLeague(e.target.value)}
              data-testid="match-league"
            />
          )}
        </Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t('team1')} error={errs.home}>
            {(p) => (
              <Input
                {...p}
                value={home}
                maxLength={120}
                onChange={(e) => setHome(e.target.value)}
                data-testid="match-home"
              />
            )}
          </Field>
          <Field label={t('team2')} error={errs.away}>
            {(p) => (
              <Input
                {...p}
                value={away}
                maxLength={120}
                onChange={(e) => setAway(e.target.value)}
                data-testid="match-away"
              />
            )}
          </Field>
        </div>
        <Field label={t('startDateTime')} error={errs.startsAt} hint={t('utcNote')}>
          {(p) => (
            <Input
              {...p}
              type="datetime-local"
              value={startsAt}
              onChange={(e) => setStartsAt(e.target.value)}
              data-testid="match-startsAt"
            />
          )}
        </Field>
        <LogoUpload
          label={t('homeLogo')}
          value={homeLogo}
          onChange={setHomeLogo}
          testId="match-home-logo"
        />
        <LogoUpload
          label={t('awayLogo')}
          value={awayLogo}
          onChange={setAwayLogo}
          testId="match-away-logo"
        />
        {err ? (
          <p role="alert" className="text-sm text-destructive" data-testid="match-form-error">
            {err}
          </p>
        ) : null}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {c('cancel')}
          </Button>
          <Button onClick={submit} disabled={busy} data-testid="match-submit">
            {c('save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Импорт из SportsProvider: sport, league?, from, to. */
export function MatchImportDialog({
  onClose,
  onDone,
}: {
  onClose: () => void;
  onDone: () => void;
}) {
  const t = useTranslations('admin.matches');
  const c = useTranslations('common');
  const sp = useTranslations('sport');
  const errText = useErrorText();
  const [sport, setSport] = useState('FOOTBALL');
  const [league, setLeague] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [errs, setErrs] = useState<Record<string, string>>({});
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ImportResult | null>(null);

  async function submit() {
    setErr(null);
    const parsed = adminMatchImportSchema.safeParse({
      sport,
      ...(league.trim() ? { league: league.trim() } : {}),
      from: localInputToIso(from),
      to: localInputToIso(to),
    });
    if (
      !parsed.success ||
      (parsed.success && new Date(parsed.data.to) < new Date(parsed.data.from))
    ) {
      const fe: Record<string, string> = {};
      if (parsed.success) fe.to = t('rangeInvalid');
      else for (const i of parsed.error.issues) fe[String(i.path[0])] = t('invalidField');
      setErrs(fe);
      return;
    }
    setErrs({});
    setBusy(true);
    try {
      setResult(
        await adminFetch<ImportResult>('/api/admin/matches/import', {
          method: 'POST',
          body: parsed.data,
        }),
      );
      onDone();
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
        data-testid="match-import"
        aria-describedby={undefined}
      >
        <DialogHeader>
          <DialogTitle>{t('import')}</DialogTitle>
          <DialogDescription>{t('syncNote')}</DialogDescription>
        </DialogHeader>
        <Field label={t('sport')}>
          {(p) => (
            <Select
              {...p}
              value={sport}
              onChange={(e) => setSport(e.target.value)}
              data-testid="import-sport"
            >
              <option value="FOOTBALL">{sp('football')}</option>
              <option value="BASKETBALL">{sp('basketball')}</option>
            </Select>
          )}
        </Field>
        <Field label={t('leagueOptional')}>
          {(p) => (
            <Input
              {...p}
              value={league}
              maxLength={120}
              onChange={(e) => setLeague(e.target.value)}
              data-testid="import-league"
            />
          )}
        </Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t('from')} error={errs.from}>
            {(p) => (
              <Input
                {...p}
                type="datetime-local"
                value={from}
                onChange={(e) => setFrom(e.target.value)}
                data-testid="import-from"
              />
            )}
          </Field>
          <Field label={t('to')} error={errs.to}>
            {(p) => (
              <Input
                {...p}
                type="datetime-local"
                value={to}
                onChange={(e) => setTo(e.target.value)}
                data-testid="import-to"
              />
            )}
          </Field>
        </div>
        {result ? (
          <p className="text-sm text-success" role="status" data-testid="import-result">
            {t('importResult', {
              created: result.created,
              updated: result.updated,
              skipped: result.skippedOverridden + result.skippedLocked,
            })}
          </p>
        ) : null}
        {err ? (
          <p role="alert" className="text-sm text-destructive" data-testid="import-error">
            {err}
          </p>
        ) : null}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {c('close')}
          </Button>
          <Button onClick={submit} disabled={busy} data-testid="import-submit">
            {busy ? <Loader2 aria-hidden className="h-4 w-4 animate-spin" /> : null}
            {t('importRun')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Override результата. «Draw» недоступен для баскетбола. */
export function MatchOverrideDialog({
  match,
  onClose,
  onSaved,
}: {
  match: AdminMatch;
  onClose: () => void;
  onSaved: () => void;
}) {
  const t = useTranslations('admin.matches');
  const c = useTranslations('common');
  const errText = useErrorText();
  const basketball = match.sport === 'BASKETBALL';
  const [status, setStatus] = useState<string>(
    match.status === 'CANCELLED' ? 'SCHEDULED' : match.status,
  );
  const [winner, setWinner] = useState<string>(
    match.winner && !(basketball && match.winner === 'DRAW') ? match.winner : 'HOME',
  );
  const [homeScore, setHomeScore] = useState(match.homeScore?.toString() ?? '');
  const [awayScore, setAwayScore] = useState(match.awayScore?.toString() ?? '');
  const [errs, setErrs] = useState<Record<string, string>>({});
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const finished = status === 'FINISHED';

  async function submit() {
    setErr(null);
    const body: Record<string, unknown> = { status };
    if (finished) {
      body.winner = winner;
      if (homeScore !== '' || awayScore !== '') {
        body.homeScore = homeScore === '' ? undefined : Number(homeScore);
        body.awayScore = awayScore === '' ? undefined : Number(awayScore);
      }
    }
    const parsed = adminMatchOverrideSchema.safeParse(body);
    const fe: Record<string, string> = {};
    if (!parsed.success)
      for (const i of parsed.error.issues)
        fe[String(i.path[0])] = i.path[0] === 'winner' ? t('scoreMismatch') : t('invalidField');
    if (finished && basketball && winner === 'DRAW') fe.winner = t('drawUnavailable');
    if (Object.keys(fe).length > 0 || !parsed.success) {
      setErrs(fe);
      return;
    }
    setErrs({});
    setBusy(true);
    try {
      await adminFetch(`/api/admin/matches/${match.id}/override`, {
        method: 'POST',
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

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        closeLabel={c('close')}
        data-testid="match-override"
        aria-describedby={undefined}
      >
        <DialogHeader>
          <DialogTitle>{t('override')}</DialogTitle>
          <DialogDescription>
            {match.home} — {match.away}
          </DialogDescription>
        </DialogHeader>
        <Field label={t('status')}>
          {(p) => (
            <Select
              {...p}
              value={status}
              onChange={(e) => setStatus(e.target.value)}
              data-testid="override-status"
            >
              <option value="SCHEDULED">{t('statusScheduled')}</option>
              <option value="LIVE">{t('statusLive')}</option>
              <option value="FINISHED">{t('statusFinished')}</option>
            </Select>
          )}
        </Field>
        {finished ? (
          <>
            <Field label={t('overrideWinner')} error={errs.winner}>
              {(p) => (
                <Select
                  {...p}
                  value={winner}
                  onChange={(e) => setWinner(e.target.value)}
                  data-testid="override-winner"
                >
                  <option value="HOME">1 · {match.home}</option>
                  {basketball ? null : <option value="DRAW">X · {t('draw')}</option>}
                  <option value="AWAY">2 · {match.away}</option>
                </Select>
              )}
            </Field>
            {basketball ? (
              <p className="text-xs text-muted-foreground">{t('drawUnavailable')}</p>
            ) : null}
            <div className="grid grid-cols-2 gap-3">
              <Field label={t('homeScore')} error={errs.homeScore}>
                {(p) => (
                  <Input
                    {...p}
                    type="number"
                    min={0}
                    value={homeScore}
                    onChange={(e) => setHomeScore(e.target.value)}
                    className="font-mono"
                    data-testid="override-homeScore"
                  />
                )}
              </Field>
              <Field label={t('awayScore')} error={errs.awayScore}>
                {(p) => (
                  <Input
                    {...p}
                    type="number"
                    min={0}
                    value={awayScore}
                    onChange={(e) => setAwayScore(e.target.value)}
                    className="font-mono"
                    data-testid="override-awayScore"
                  />
                )}
              </Field>
            </div>
          </>
        ) : null}
        {err ? (
          <p role="alert" className="text-sm text-destructive" data-testid="override-error">
            {err}
          </p>
        ) : null}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {c('cancel')}
          </Button>
          <Button onClick={submit} disabled={busy} data-testid="override-submit">
            {t('overrideApply')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
