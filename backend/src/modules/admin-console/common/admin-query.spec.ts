import { BadRequestException } from '@nestjs/common';
import { maskMobile, parseBool, parseCsvEnum, parseDateRange, parsePaging, parseSort } from './admin-query';

describe('admin-query helpers (TD §1, ADR-0036 §1)', () => {
  it('paging defaults to page 1, size 20 and caps at 100', () => {
    expect(parsePaging({})).toEqual({ page: 1, pageSize: 20, skip: 0 });
    expect(parsePaging({ page: '3', pageSize: '50' })).toEqual({ page: 3, pageSize: 50, skip: 100 });
    expect(parsePaging({}, 25).pageSize).toBe(25);
  });
  it('paging rejects out-of-range or non-numeric values with 400', () => {
    expect(() => parsePaging({ pageSize: '101' })).toThrow(BadRequestException);
    expect(() => parsePaging({ pageSize: '0' })).toThrow(BadRequestException);
    expect(() => parsePaging({ page: '0' })).toThrow(BadRequestException);
    expect(() => parsePaging({ page: 'x' })).toThrow(BadRequestException);
  });
  it('sort only accepts whitelisted values', () => {
    expect(parseSort(undefined, ['a_desc', 'b_asc'] as const)).toBe('a_desc');
    expect(parseSort('b_asc', ['a_desc', 'b_asc'] as const)).toBe('b_asc');
    expect(() => parseSort('name; drop', ['a_desc'] as const)).toThrow(BadRequestException);
  });
  it('comma lists are validated against the allowed set', () => {
    expect(parseCsvEnum('A,B', ['A', 'B', 'C'] as const, 'status')).toEqual(['A', 'B']);
    expect(parseCsvEnum(undefined, ['A'] as const, 'status')).toBeUndefined();
    expect(() => parseCsvEnum('A,Z', ['A', 'B'] as const, 'status')).toThrow(BadRequestException);
  });
  it('booleans are true|false only', () => {
    expect(parseBool('true', 'x')).toBe(true);
    expect(parseBool('false', 'x')).toBe(false);
    expect(parseBool(undefined, 'x')).toBeUndefined();
    expect(() => parseBool('yes', 'x')).toThrow(BadRequestException);
  });
  it('IST date range is inclusive and half-open at the instant level', () => {
    const r = parseDateRange('2026-11-18', '2026-11-18');
    expect(r.gte!.toISOString()).toBe('2026-11-17T18:30:00.000Z');
    expect(r.lt!.toISOString()).toBe('2026-11-18T18:30:00.000Z');
    expect(parseDateRange(undefined, undefined)).toEqual({});
    expect(() => parseDateRange('18-11-2026', undefined)).toThrow(BadRequestException);
    expect(() => parseDateRange('2026-11-19', '2026-11-18')).toThrow(BadRequestException);
  });
  it('masks a mobile to its last four digits', () => {
    expect(maskMobile('9876504187')).toBe('XXXXXX4187');
    expect(maskMobile('+919876504187')).toBe('XXXXXX4187');
  });
});
