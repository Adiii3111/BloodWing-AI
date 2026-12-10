// Formatting helpers shared by the UI.

const DAY_NAMES = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

/** Simulation minutes → "D3 Wed 09:30". Day 1 is the first Monday. */
export function simTime(t: number): string {
  if (!Number.isFinite(t)) return '—';
  const day = Math.floor(t / 1440);
  const m = Math.round(t - day * 1440);
  const hh = Math.floor(m / 60) % 24;
  const mm = m % 60;
  return `D${day + 1} ${DAY_NAMES[((day % 7) + 7) % 7]} ${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

export function clock(t: number): string {
  if (!Number.isFinite(t)) return '—';
  const m = ((Math.round(t) % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

export function fmt(x: number | undefined | null, digits = 1): string {
  if (x === undefined || x === null || !Number.isFinite(x)) return '—';
  return x.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

export function fmtInt(x: number | undefined | null): string {
  return fmt(x, 0);
}

export function usd(x: number | undefined, digits = 0): string {
  if (x === undefined || !Number.isFinite(x)) return '—';
  return `$${fmt(x, digits)}`;
}

export function minutes(x: number | undefined): string {
  if (x === undefined || !Number.isFinite(x)) return '—';
  if (Math.abs(x) < 120) return `${fmt(x, 0)} min`;
  return `${fmt(x / 60, 1)} h`;
}

export function pct(x: number | undefined, digits = 1): string {
  if (x === undefined || !Number.isFinite(x)) return '—';
  return `${fmt(x, digits)}%`;
}
