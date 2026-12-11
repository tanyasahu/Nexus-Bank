/**
 * UPI QR strings, same format as the backend (backend/src/modules/upi/upi-rules.ts, TD §5):
 * `upi://pay?pa=<handle>&pn=<name>&am=<rupees.paise>&cu=INR&tn=<note>`.
 * Parsing is done by hand: React Native's URLSearchParams is incomplete.
 */

export interface UpiQr {
  handle: string;
  name: string;
  amountPaise: number | null;
  note: string | null;
}

const HANDLE_RE = /^[a-z0-9._-]{2,}@[a-z]{2,}$/;

const decode = (v: string) => {
  try {
    return decodeURIComponent(v.replace(/\+/g, ' '));
  } catch {
    return null;
  }
};

function params(query: string): Map<string, string> | null {
  const out = new Map<string, string>();
  for (const part of query.split('&')) {
    if (!part) continue;
    const i = part.indexOf('=');
    const k = decode(i < 0 ? part : part.slice(0, i));
    const v = decode(i < 0 ? '' : part.slice(i + 1));
    if (k === null || v === null) return null;
    if (!out.has(k)) out.set(k, v);
  }
  return out;
}

/** null when the text isn't a valid INR UPI payment QR. */
export function parseUpiQr(text: string): UpiQr | null {
  const m = /^upi:\/\/pay\?(.*)$/i.exec((text ?? '').trim());
  if (!m) return null;
  const p = params(m[1]);
  if (!p) return null;
  const handle = (p.get('pa') ?? '').trim().toLowerCase();
  if (!HANDLE_RE.test(handle)) return null;
  const cu = p.get('cu');
  if (cu !== undefined && cu.toUpperCase() !== 'INR') return null;
  let amountPaise: number | null = null;
  const am = p.get('am');
  if (am !== undefined && am !== '') {
    if (!/^\d+(\.\d{1,2})?$/.test(am)) return null;
    const [r, d = ''] = am.split('.');
    amountPaise = Number(r) * 100 + Number(d.padEnd(2, '0'));
    if (amountPaise <= 0) return null;
  }
  return { handle, name: p.get('pn') ?? '', amountPaise, note: p.get('tn') || null };
}

export function buildUpiQr(i: { handle: string; name: string; amountPaise?: number | null; note?: string | null }): string {
  const parts = [`pa=${encodeURIComponent(i.handle)}`, `pn=${encodeURIComponent(i.name)}`];
  if (i.amountPaise) parts.push(`am=${Math.floor(i.amountPaise / 100)}.${String(i.amountPaise % 100).padStart(2, '0')}`);
  parts.push('cu=INR');
  if (i.note) parts.push(`tn=${encodeURIComponent(i.note)}`);
  return `upi://pay?${parts.join('&')}`;
}
