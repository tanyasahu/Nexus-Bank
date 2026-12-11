/** Money is integer paise everywhere (TD §1). Formatting uses Indian digit grouping (1,00,000). */

const group = (whole: number) => {
  const s = String(whole);
  if (s.length <= 3) return s;
  const last3 = s.slice(-3);
  const rest = s.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ',');
  return `${rest},${last3}`;
};

/** "1,850.00" / "1850" / "340.11" → paise. null if empty, zero, negative, >2 decimals or not a number. */
export function parseAmountToPaise(input: string): number | null {
  const s = (input ?? '').trim().replace(/,/g, '');
  const m = /^(\d+)(?:\.(\d{1,2}))?$/.exec(s);
  if (!m) return null;
  const paise = Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0'));
  if (!Number.isSafeInteger(paise) || paise <= 0) return null;
  return paise;
}

export interface FormatOptions {
  /** Always show two decimals (receipts, PIN screen). Default: only when there are paise. */
  always?: boolean;
  sign?: '+' | '-';
}

export function formatRupees(paise: number, opts: FormatOptions = {}): string {
  const abs = Math.abs(Math.round(paise));
  const whole = Math.floor(abs / 100);
  const p = abs % 100;
  const decimals = opts.always || p !== 0 ? `.${String(p).padStart(2, '0')}` : '';
  const sign = opts.sign === '-' ? '−' : opts.sign === '+' ? '+' : '';
  return `${sign}₹${group(whole)}${decimals}`;
}

/** Balance card: big whole rupees, smaller paise. */
export function splitRupees(paise: number): { whole: string; paise: string } {
  const abs = Math.abs(Math.round(paise));
  return { whole: `₹${group(Math.floor(abs / 100))}`, paise: `.${String(abs % 100).padStart(2, '0')}` };
}

/** How a fixed amount appears in the amount field ("1,850.00"). */
export function formatAmountInput(paise: number): string {
  return `${group(Math.floor(paise / 100))}.${String(paise % 100).padStart(2, '0')}`;
}
