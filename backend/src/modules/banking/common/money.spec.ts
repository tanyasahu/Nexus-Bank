import { depositAccountNumber, newAccountNumber, newCreditCardAccountNumber } from './money';

// cards-loans-deposits technical-design §2, §7, §9.2 item 2: CREDIT_CARD and
// DEPOSIT ledger accounts get non-numeric numbers, so they can never match a
// numeric payee / account-number lookup.
describe('ledger account numbering', () => {
  it('bank accounts stay numeric: "50" + 10 digits', () => {
    expect(newAccountNumber()).toMatch(/^50\d{10}$/);
  });

  it('CREDIT_CARD ledger accounts: "CC-" + 8 digits', () => {
    const n = newCreditCardAccountNumber();
    expect(n).toMatch(/^CC-\d{8}$/);
    expect(n).not.toMatch(/^[0-9 ]+$/);
  });

  it('DEPOSIT ledger accounts: "DP-" + the deposit number', () => {
    expect(depositAccountNumber('0042187733')).toBe('DP-0042187733');
    expect(depositAccountNumber('0081000001')).toBe('DP-0081000001');
  });
});
