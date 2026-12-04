import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';
import { businessDate } from '@aero-group/contracts';
export function nextPaymentMonth() {
  const [year, month, date] = businessDate().split('-').map(Number);
  const next = new Date(Date.UTC(year, month, 1));
  next.setUTCDate(Math.min(date, new Date(Date.UTC(year, month + 1, 0)).getUTCDate()));
  return next.toISOString().slice(0, 10);
}
export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}
export function money(value: unknown, showCurrency = true) {
  const raw = String(value ?? '0');
  const [whole, fraction] = raw.split('.');
  const formatted =
    whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',') +
    (fraction && fraction !== '00' ? '.' + fraction.padEnd(2, '0') : '');
  return `${showCurrency ? 'PKR ' : ''}${formatted}`;
}
// Stored percentages carry many decimal places; show "10%", "2.5%".
export function percent(value: unknown) {
  const number = Number(value ?? 0);
  return `${Number.isFinite(number) ? Number(number.toFixed(2)) : 0}%`;
}
export function day(value: unknown) {
  if (!value) return '—';
  const raw = String(value);
  const date = raw.slice(0, 10);
  return new Intl.DateTimeFormat('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    timeZone: 'Asia/Karachi',
  }).format(raw.length > 10 ? new Date(raw) : new Date(date + 'T00:00:00+05:00'));
}
