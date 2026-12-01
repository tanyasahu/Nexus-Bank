/** Audit log CSV export (TD §5.11, ADR-0031 §6). Pure, so it is unit-tested without a database. */

export const AUDIT_EXPORT_CAP = 10_000;

export const AUDIT_CSV_COLUMNS = ['id', 'createdAt', 'actorType', 'actorId', 'actorName', 'action', 'customerId', 'customerNumber', 'reason', 'metadata'] as const;

export interface AuditCsvRow {
  id: string;
  createdAt: string;
  actorType: string;
  actorId: string | null;
  actorName: string;
  action: string;
  customerId: string | null;
  customerNumber: string | null;
  reason: string | null;
  metadata: unknown;
}

/**
 * One cell. A leading = + - @ is prefixed with ' so a spreadsheet won't run it
 * as a formula; cells with a comma, quote or line break are quoted.
 */
export function csvCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  let s = typeof value === 'string' ? value : JSON.stringify(value);
  if (/^[=+\-@]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** Header plus up to the cap; given the cap + 1 rows it reports truncation. Lines end CRLF. */
export function auditCsv(rows: AuditCsvRow[]): { text: string; rowCount: number; truncated: boolean } {
  const truncated = rows.length > AUDIT_EXPORT_CAP;
  const kept = truncated ? rows.slice(0, AUDIT_EXPORT_CAP) : rows;
  const lines = [AUDIT_CSV_COLUMNS.join(',')];
  for (const r of kept) lines.push(AUDIT_CSV_COLUMNS.map((c) => csvCell(r[c])).join(','));
  return { text: `${lines.join('\r\n')}\r\n`, rowCount: kept.length, truncated };
}
