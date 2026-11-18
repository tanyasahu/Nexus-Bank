import { BadRequestException } from '@nestjs/common';
import { istStartOfDay } from '../../banking/common/money';

/** Shared list-query parsing for the admin console (TD §1, ADR-0036 §1). Every failure is a 400. */

const bad = (message: string) => new BadRequestException(message);

const intParam = (raw: unknown, name: string, min: number, max: number, dflt: number): number => {
  if (raw === undefined || raw === '') return dflt;
  if (typeof raw !== 'string' || !/^\d+$/.test(raw)) throw bad(`${name} must be a whole number.`);
  const n = Number(raw);
  if (n < min || n > max) throw bad(`${name} must be between ${min} and ${max}.`);
  return n;
};

export function parsePaging(q: { page?: unknown; pageSize?: unknown }, defaultSize = 20) {
  const page = intParam(q.page, 'page', 1, 1_000_000, 1);
  const pageSize = intParam(q.pageSize, 'pageSize', 1, 100, defaultSize);
  return { page, pageSize, skip: (page - 1) * pageSize };
}

export function parseSort<T extends string>(raw: unknown, allowed: readonly T[]): T {
  if (raw === undefined || raw === '') return allowed[0];
  if (typeof raw !== 'string' || !(allowed as readonly string[]).includes(raw)) throw bad(`sort must be one of: ${allowed.join(', ')}.`);
  return raw as T;
}

export function parseCsvEnum<T extends string>(raw: unknown, allowed: readonly T[], name: string): T[] | undefined {
  if (raw === undefined || raw === '') return undefined;
  if (typeof raw !== 'string') throw bad(`${name} is invalid.`);
  const parts = raw.split(',').map((s) => s.trim()).filter(Boolean);
  for (const p of parts) if (!(allowed as readonly string[]).includes(p)) throw bad(`${name} has an unknown value "${p}".`);
  return parts.length ? (parts as T[]) : undefined;
}

export function parseBool(raw: unknown, name: string): boolean | undefined {
  if (raw === undefined || raw === '') return undefined;
  if (raw === 'true') return true;
  if (raw === 'false') return false;
  throw bad(`${name} must be true or false.`);
}

export function parseString(raw: unknown, name: string, max = 100): string | undefined {
  if (raw === undefined) return undefined;
  if (typeof raw !== 'string') throw bad(`${name} is invalid.`);
  const t = raw.trim();
  if (t.length > max) throw bad(`${name} is too long.`);
  return t || undefined;
}

export function parseInt64(raw: unknown, name: string): bigint | undefined {
  if (raw === undefined || raw === '') return undefined;
  if (typeof raw !== 'string' || !/^\d{1,15}$/.test(raw)) throw bad(`${name} must be a non-negative whole number of paise.`);
  return BigInt(raw);
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const validDate = (s: string, name: string) => {
  if (!DATE_RE.test(s) || Number.isNaN(Date.parse(`${s}T00:00:00Z`)) || new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) !== s) {
    throw bad(`${name} must be a date as YYYY-MM-DD.`);
  }
};

/** Inclusive IST dates -> half-open instants: >= istStart(from), < istStart(to + 1 day) (TD §1). */
export function parseDateRange(from: unknown, to: unknown): { gte?: Date; lt?: Date } {
  const out: { gte?: Date; lt?: Date } = {};
  if (from !== undefined && from !== '') {
    if (typeof from !== 'string') throw bad('from is invalid.');
    validDate(from, 'from');
    out.gte = istStartOfDay(new Date(`${from}T12:00:00+05:30`));
  }
  if (to !== undefined && to !== '') {
    if (typeof to !== 'string') throw bad('to is invalid.');
    validDate(to, 'to');
    out.lt = new Date(istStartOfDay(new Date(`${to}T12:00:00+05:30`)).getTime() + 24 * 3600_000);
  }
  if (out.gte && out.lt && out.gte >= out.lt) throw bad('from must not be after to.');
  return out;
}

/** Same range as a Prisma DateTime filter, or undefined when neither bound is given. */
export const rangeFilter = (r: { gte?: Date; lt?: Date }) => (r.gte || r.lt ? r : undefined);

export const maskMobile = (mobile: string) => `XXXXXX${mobile.replace(/\D/g, '').slice(-4)}`;

export const escapeLike = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);
