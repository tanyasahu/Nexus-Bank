import { AUDIT_CSV_COLUMNS, AUDIT_EXPORT_CAP, auditCsv, csvCell } from './audit-csv';

const row = (over: Record<string, unknown> = {}) => ({
  id: 'e1',
  createdAt: '2026-11-18T05:00:00.000Z',
  actorType: 'ADMIN',
  actorId: 'adm-priya-menon',
  actorName: 'Priya Menon',
  action: 'CUSTOMER_STATUS_CHANGED',
  customerId: 'c1',
  customerNumber: 'NX12345678',
  reason: 'Routine',
  metadata: { from: 'ACTIVE', to: 'DEBIT_FROZEN' },
  ...over,
});

describe('csvCell', () => {
  it('leaves plain text alone', () => expect(csvCell('hello')).toBe('hello'));
  it('quotes cells with commas, quotes and newlines, doubling quotes', () => {
    expect(csvCell('a,b')).toBe('"a,b"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell('line1\nline2')).toBe('"line1\nline2"');
    expect(csvCell('line1\r\nline2')).toBe('"line1\r\nline2"');
  });
  it('prefixes a single quote when the cell starts with = + - @ (formula injection)', () => {
    for (const c of ['=SUM(A1)', '+1', '-2', '@cmd']) expect(csvCell(c)).toBe(`'${c}`);
    expect(csvCell('=1,2')).toBe('"\'=1,2"');
  });
  it('renders null and undefined as empty', () => {
    expect(csvCell(null)).toBe('');
    expect(csvCell(undefined)).toBe('');
  });
});

describe('auditCsv', () => {
  it('has the header in the contract order', () => {
    expect(AUDIT_CSV_COLUMNS).toEqual(['id', 'createdAt', 'actorType', 'actorId', 'actorName', 'action', 'customerId', 'customerNumber', 'reason', 'metadata']);
    expect(auditCsv([]).text).toBe('id,createdAt,actorType,actorId,actorName,action,customerId,customerNumber,reason,metadata\r\n');
  });
  it('writes one line per row with metadata as a quoted JSON string', () => {
    const { text, truncated, rowCount } = auditCsv([row()]);
    expect(rowCount).toBe(1);
    expect(truncated).toBe(false);
    expect(text.split('\r\n')[1]).toBe('e1,2026-11-18T05:00:00.000Z,ADMIN,adm-priya-menon,Priya Menon,CUSTOMER_STATUS_CHANGED,c1,NX12345678,Routine,"{""from"":""ACTIVE"",""to"":""DEBIT_FROZEN""}"');
  });
  it('escapes a hostile reason and leaves null metadata empty', () => {
    const { text } = auditCsv([row({ reason: '=HYPERLINK("x")', metadata: null, customerId: null, customerNumber: null })]);
    expect(text.split('\r\n')[1]).toBe('e1,2026-11-18T05:00:00.000Z,ADMIN,adm-priya-menon,Priya Menon,CUSTOMER_STATUS_CHANGED,,,"\'=HYPERLINK(""x"")",');
  });
  it('caps at 10,000 rows and reports truncation', () => {
    expect(AUDIT_EXPORT_CAP).toBe(10_000);
    const rows = Array.from({ length: 10_001 }, (_, i) => row({ id: `e${i}` }));
    const r = auditCsv(rows);
    expect(r.truncated).toBe(true);
    expect(r.rowCount).toBe(10_000);
    expect(r.text.split('\r\n').length).toBe(10_002); // header + 10,000 + trailing empty
    expect(auditCsv(rows.slice(0, 10_000)).truncated).toBe(false);
  });
});
