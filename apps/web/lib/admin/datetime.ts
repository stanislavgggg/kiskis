/** Админка работает в UTC (контракт: даты ISO 8601 UTC). `datetime-local` ↔ ISO. */
export function isoToLocalInput(iso: string | null | undefined): string {
  return iso ? iso.slice(0, 16) : '';
}
export function localInputToIso(v: string): string {
  return v ? `${v}:00.000Z` : '';
}
export function formatUtc(iso: string | null | undefined): string {
  return iso ? `${iso.slice(0, 10)} ${iso.slice(11, 16)}` : '—';
}
