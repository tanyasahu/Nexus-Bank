import { formatRupees, parseAmountToPaise, splitRupees, formatAmountInput } from '../../src/lib/money';

describe('parseAmountToPaise', () => {
  it.each([
    ['1850', 185000],
    ['1,850.00', 185000],
    ['1,850.5', 185050],
    ['340.11', 34011],
    ['0.01', 1],
    ['  600 ', 60000],
    ['1,00,000', 10000000],
  ])('%s -> %d paise', (input, paise) => {
    expect(parseAmountToPaise(input)).toBe(paise);
  });

  it.each(['', ' ', '0', '0.00', '-5', '1.234', 'abc', '12a', '1..2', '.', '₹100'])('rejects %p', (input) => {
    expect(parseAmountToPaise(input)).toBeNull();
  });

  it('does not lose paise to floating point', () => {
    expect(parseAmountToPaise('1234567.89')).toBe(123456789);
    expect(parseAmountToPaise('0.29')).toBe(29);
  });
});

describe('formatRupees', () => {
  it('uses Indian digit grouping', () => {
    expect(formatRupees(10000000)).toBe('₹1,00,000');
    expect(formatRupees(124856042)).toBe('₹12,48,560.42');
    expect(formatRupees(128400)).toBe('₹1,284');
    expect(formatRupees(60000)).toBe('₹600');
  });

  it('shows paise only when present, unless always is set', () => {
    expect(formatRupees(34011)).toBe('₹340.11');
    expect(formatRupees(250000, { always: true })).toBe('₹2,500.00');
    expect(formatRupees(5, { always: true })).toBe('₹0.05');
  });

  it('adds a sign when asked', () => {
    expect(formatRupees(250000, { sign: '-' })).toBe('−₹2,500');
    expect(formatRupees(250000, { sign: '+' })).toBe('+₹2,500');
  });
});

describe('splitRupees', () => {
  it('splits whole rupees and paise for the balance card', () => {
    expect(splitRupees(124856042)).toEqual({ whole: '₹12,48,560', paise: '.42' });
    expect(splitRupees(100)).toEqual({ whole: '₹1', paise: '.00' });
  });
});

describe('formatAmountInput', () => {
  it('shows a fixed QR amount the way the amount field does', () => {
    expect(formatAmountInput(185000)).toBe('1,850.00');
    expect(formatAmountInput(34011)).toBe('340.11');
  });
});
