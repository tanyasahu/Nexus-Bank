import { formatRupees } from './money';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const pad = (n: number) => String(n).padStart(2, '0');

/** Two-letter avatar text: first letters of the first two words, else the first two letters. */
export function initials(name: string): string {
  const words = (name ?? '').trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return '?';
  if (words.length === 1) {
    const w = words[0];
    const caps = w.match(/[A-Z]/g);
    if (caps && caps.length >= 2) return (caps[0] + caps[1]).toUpperCase();
    return w.slice(0, 2).toUpperCase();
  }
  return (words[0][0] + words[1][0]).toUpperCase();
}

const TONES = [
  { bg: '#EEF2FF', fg: '#2447C9' },
  { bg: '#E7F6EF', fg: '#0E6B4C' },
  { bg: '#FDF1E4', fg: '#8A4B00' },
] as const;

/** One of the design's avatar tones, stable per name. */
export function avatarTone(seed: string): { bg: string; fg: string } {
  let h = 0;
  for (const ch of seed ?? '') h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return TONES[h % TONES.length];
}

/** "02 Dec 2026, 10:21" (device local time). */
export const formatDateTime = (d: Date) => `${formatDate(d)}, ${formatTime(d)}`;
export const formatDate = (d: Date) => `${pad(d.getDate())} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
export const formatTime = (d: Date) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;

const dayStart = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();

/** History group heading: Today, Yesterday, else the date. */
export function dayLabel(d: Date, now: Date): string {
  const diff = Math.round((dayStart(now) - dayStart(d)) / 86_400_000);
  if (diff === 0) return 'Today';
  if (diff === 1) return 'Yesterday';
  return formatDate(d);
}

/** PIN prompt countdown, "4:32". */
export function countdown(until: Date, now: Date): { text: string; secondsLeft: number } {
  const secondsLeft = Math.max(0, Math.floor((until.getTime() - now.getTime()) / 1000));
  return { text: `${Math.floor(secondsLeft / 60)}:${pad(secondsLeft % 60)}`, secondsLeft };
}

/** Collect request expiry, "expires in 22 h". */
export function expiresIn(until: Date, now: Date): string {
  const mins = Math.floor((until.getTime() - now.getTime()) / 60_000);
  if (mins <= 0) return 'expired';
  if (mins >= 60) return `expires in ${Math.floor(mins / 60)} h`;
  return `expires in ${mins} min`;
}

/** "UPI limit ₹1,00,000 per day · ₹2,846 used today" (Pay artboard), plus the new-PIN cap when cooling. */
export function limitsLine(l: { dailyPaise: number; usedTodayPaise: number; perPaymentPaise?: number; coolingCapPaise?: number; coolingUsedPaise?: number }): string {
  let s = `UPI limit ${formatRupees(l.dailyPaise)} per day · ${formatRupees(l.usedTodayPaise)} used today`;
  if (l.coolingCapPaise) {
    const left = Math.max(0, l.coolingCapPaise - (l.coolingUsedPaise ?? 0));
    s += ` · New PIN: ${formatRupees(left)} of ${formatRupees(l.coolingCapPaise)} left for 24 hours`;
  }
  return s;
}

/** Client-side copy of the backend PIN rule (ADR-0044 §2); the backend still decides. */
export function pinProblem(pin: string): 'FORMAT' | 'WEAK' | null {
  if (!/^\d{6}$/.test(pin ?? '')) return 'FORMAT';
  const d = [...pin].map(Number);
  const steps = d.slice(1).map((x, i) => x - d[i]);
  if (steps.every((s) => s === 0) || steps.every((s) => s === 1) || steps.every((s) => s === -1)) return 'WEAK';
  return null;
}

/** "08/29" or "0829" → { month: 8, year: 29 }. */
export function parseExpiry(s: string): { month: number; year: number } | null {
  const m = /^(\d{2})\/?(\d{2})$/.exec((s ?? '').trim());
  if (!m) return null;
  const month = Number(m[1]);
  if (month < 1 || month > 12) return null;
  return { month, year: Number(m[2]) };
}

const TYPE_LABEL: Record<string, string> = { SAVINGS: 'Savings', CURRENT: 'Current', SALARY: 'Salary' };

/** "Savings •• 4821". */
export const accountLabel = (a: { type: string; accountNumberMasked: string }) =>
  `${TYPE_LABEL[a.type] ?? a.type} •• ${a.accountNumberMasked.slice(-4)}`;

/** Recent-payee chip text: a person's first name; merchants and longer names as they are. */
export function chipName(name: string): string {
  const words = (name ?? '').trim().split(/\s+/);
  return words.length === 2 && !/\./.test(name) ? words[0] : name.trim();
}
