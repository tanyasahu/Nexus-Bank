import {
  accountLabel,
  avatarTone,
  chipName,
  countdown,
  dayLabel,
  expiresIn,
  formatDateTime,
  formatTime,
  initials,
  limitsLine,
  parseExpiry,
  pinProblem,
} from '../../src/lib/format';

const at = (d: number, h = 10, m = 21) => new Date(2026, 11, d, h, m);

describe('initials', () => {
  it.each([
    ['Aarav Kapoor', 'AK'],
    ['SHARMA PRINTERS AND STATIONERS', 'SP'],
    ['BigBasket', 'BB'],
    ['Chai Co.', 'CC'],
    ['meera', 'ME'],
    ['', '?'],
  ])('%p -> %p', (name, out) => expect(initials(name)).toBe(out));
});

describe('avatarTone', () => {
  it('is stable for a name and one of the design tones', () => {
    expect(avatarTone('Meera Iyer')).toEqual(avatarTone('Meera Iyer'));
    expect(['#EEF2FF', '#E7F6EF', '#FDF1E4']).toContain(avatarTone('Chai Co.').bg);
  });
});

describe('dates', () => {
  it('formats the receipt date like the design', () => {
    expect(formatDateTime(at(2))).toBe('02 Dec 2026, 10:21');
    expect(formatTime(at(2, 9, 5))).toBe('09:05');
  });
  it('groups history by day', () => {
    const now = at(2, 12);
    expect(dayLabel(at(2, 1), now)).toBe('Today');
    expect(dayLabel(at(1, 23), now)).toBe('Yesterday');
    expect(dayLabel(at(28), now)).toBe('28 Dec 2026');
  });
});

describe('countdown (PIN expiry)', () => {
  it('shows m:ss and never goes below zero', () => {
    const now = new Date(2026, 11, 2, 10, 0, 0);
    expect(countdown(new Date(2026, 11, 2, 10, 4, 32), now)).toEqual({ text: '4:32', secondsLeft: 272 });
    expect(countdown(new Date(2026, 11, 2, 10, 0, 5), now)).toEqual({ text: '0:05', secondsLeft: 5 });
    expect(countdown(new Date(2026, 11, 2, 9, 59), now)).toEqual({ text: '0:00', secondsLeft: 0 });
  });
});

describe('expiresIn (collect requests)', () => {
  it('rounds to hours, then minutes', () => {
    const now = new Date(2026, 11, 2, 10, 0);
    expect(expiresIn(new Date(2026, 11, 3, 8, 10), now)).toBe('expires in 22 h');
    expect(expiresIn(new Date(2026, 11, 2, 10, 40), now)).toBe('expires in 40 min');
    expect(expiresIn(new Date(2026, 11, 2, 9, 0), now)).toBe('expired');
  });
});

describe('limitsLine', () => {
  it('matches the design line', () => {
    expect(limitsLine({ perPaymentPaise: 10000000, dailyPaise: 10000000, usedTodayPaise: 284600 })).toBe(
      'UPI limit ₹1,00,000 per day · ₹2,846 used today',
    );
  });
  it('adds the cooling cap when the PIN is new', () => {
    expect(
      limitsLine({ perPaymentPaise: 10000000, dailyPaise: 10000000, usedTodayPaise: 0, coolingCapPaise: 500000, coolingUsedPaise: 100000 }),
    ).toBe('UPI limit ₹1,00,000 per day · ₹0 used today · New PIN: ₹4,000 of ₹5,000 left for 24 hours');
  });
});

describe('pinProblem (mirrors backend ADR-0044 §2)', () => {
  it.each(['123456', '654321', '000000', '999999'])('%s is weak', (p) => expect(pinProblem(p)).toBe('WEAK'));
  it.each(['12345', '1234567', 'abcdef', ''])('%p is the wrong format', (p) => expect(pinProblem(p)).toBe('FORMAT'));
  it.each(['482915', '112233', '135790'])('%s is fine', (p) => expect(pinProblem(p)).toBeNull());
});

describe('accountLabel', () => {
  it('reads like the design ("Savings •• 4821")', () => {
    expect(accountLabel({ type: 'SAVINGS', accountNumberMasked: 'XXXX XXXX 4821' })).toBe('Savings •• 4821');
    expect(accountLabel({ type: 'CURRENT', accountNumberMasked: 'XXXX XXXX 7730' })).toBe('Current •• 7730');
  });
});

describe('parseExpiry (MM/YY)', () => {
  it('reads month and 2-digit year', () => {
    expect(parseExpiry('08/29')).toEqual({ month: 8, year: 29 });
    expect(parseExpiry('0829')).toEqual({ month: 8, year: 29 });
    expect(parseExpiry('12/30')).toEqual({ month: 12, year: 30 });
  });
  it.each(['13/29', '00/29', '8/2', 'ab/cd', ''])('rejects %p', (s) => expect(parseExpiry(s)).toBeNull());
});

describe('chipName (recent payee chips: "BigBasket", "Priya", "Chai Co.")', () => {
  it.each([
    ['BigBasket', 'BigBasket'],
    ['Priya Sharma', 'Priya'],
    ['Chai Co.', 'Chai Co.'],
    ['SHARMA PRINTERS AND STATIONERS', 'SHARMA PRINTERS AND STATIONERS'],
  ])('%p -> %p', (name, out) => expect(chipName(name)).toBe(out));
});
