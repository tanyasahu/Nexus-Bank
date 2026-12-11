import { buildUpiQr, parseUpiQr } from '../../src/lib/qr';

describe('parseUpiQr (same format as backend upi-rules.ts)', () => {
  it('reads payee, name, amount and note', () => {
    expect(parseUpiQr('upi://pay?pa=chaico@nxbk&pn=Chai%20Co.&am=340.11&cu=INR&tn=Tea')).toEqual({
      handle: 'chaico@nxbk',
      name: 'Chai Co.',
      amountPaise: 34011,
      note: 'Tea',
    });
  });

  it('allows no amount and no note; lower-cases the handle', () => {
    expect(parseUpiQr('UPI://pay?pa=Meera.Iyer@NXBK&pn=Meera')).toEqual({ handle: 'meera.iyer@nxbk', name: 'Meera', amountPaise: null, note: null });
  });

  it('reads whole-rupee and one-decimal amounts', () => {
    expect(parseUpiQr('upi://pay?pa=a.b@nxbk&am=600')?.amountPaise).toBe(60000);
    expect(parseUpiQr('upi://pay?pa=a.b@nxbk&am=12.5')?.amountPaise).toBe(1250);
  });

  it.each([
    'https://example.com',
    'upi://collect?pa=a.b@nxbk',
    'upi://pay?pn=NoHandle',
    'upi://pay?pa=not-a-handle',
    'upi://pay?pa=a.b@nxbk&cu=USD',
    'upi://pay?pa=a.b@nxbk&am=1.234',
    'upi://pay?pa=a.b@nxbk&am=0',
    'upi://pay?pa=a.b@nxbk&am=-5',
    '',
  ])('rejects %p', (text) => {
    expect(parseUpiQr(text)).toBeNull();
  });
});

describe('buildUpiQr', () => {
  it('builds the upi:// string with encoded fields', () => {
    expect(buildUpiQr({ handle: 'aarav.kapoor@nxbk', name: 'Aarav Kapoor' })).toBe('upi://pay?pa=aarav.kapoor%40nxbk&pn=Aarav%20Kapoor&cu=INR');
    expect(buildUpiQr({ handle: 'aarav.kapoor@nxbk', name: 'Aarav Kapoor', amountPaise: 60005, note: 'Dinner split' })).toBe(
      'upi://pay?pa=aarav.kapoor%40nxbk&pn=Aarav%20Kapoor&am=600.05&cu=INR&tn=Dinner%20split',
    );
  });

  it('round-trips through parseUpiQr', () => {
    const qr = buildUpiQr({ handle: '9845012214@nxbk', name: 'Aarav & Co', amountPaise: 185000, note: 'a=b&c' });
    expect(parseUpiQr(qr)).toEqual({ handle: '9845012214@nxbk', name: 'Aarav & Co', amountPaise: 185000, note: 'a=b&c' });
  });
});
