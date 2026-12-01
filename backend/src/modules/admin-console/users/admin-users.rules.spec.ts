import { adminIdFor, keycloakUsernameFor, leavesNoIamAdmin, normaliseAdminName } from './admin-users.rules';

describe('normaliseAdminName', () => {
  it('trims and collapses inner whitespace', () => {
    expect(normaliseAdminName('  Anita   Rao ')).toBe('Anita Rao');
  });
  it('accepts letters, spaces and . \' -', () => {
    for (const ok of ['Jo', 'Anita Rao', "Conor O'Brien", 'Mary-Jane K. Rao', 'Zoë Müller']) expect(normaliseAdminName(ok)).toBe(ok);
  });
  it('rejects too short, too long, digits and other symbols (null)', () => {
    for (const bad of ['A', '', '   ', 'x'.repeat(61), 'Anita 2', 'Anita_Rao', 'Anita@Rao', '<b>', 'A\u0000B']) expect(normaliseAdminName(bad)).toBeNull();
  });
  it('accepts exactly 60 characters', () => {
    expect(normaliseAdminName('a'.repeat(60))).toBe('a'.repeat(60));
  });
});

describe('adminIdFor', () => {
  it('is adm- plus the lower-case name with spaces as hyphens', () => {
    expect(adminIdFor('Anita Rao')).toBe('adm-anita-rao');
    expect(adminIdFor("Conor O'Brien")).toBe("adm-conor-o'brien");
  });
});

describe('leavesNoIamAdmin (ADR-0030 §3)', () => {
  const u = (id: string, roleCode: string, status: 'ACTIVE' | 'SUSPENDED' = 'ACTIVE') => ({ id, roleCode, status });
  const users = [u('a', 'IAM_ADMINISTRATOR'), u('b', 'IAM_ADMINISTRATOR'), u('c', 'CREDIT_MANAGER')];

  it('is false while another active IAM administrator remains', () => {
    expect(leavesNoIamAdmin(users, 'a', { status: 'SUSPENDED' })).toBe(false);
    expect(leavesNoIamAdmin(users, 'a', { roleCode: 'CREDIT_MANAGER' })).toBe(false);
  });
  it('is true when the target is the only active IAM administrator and loses the role or access', () => {
    const one = [u('a', 'IAM_ADMINISTRATOR'), u('b', 'IAM_ADMINISTRATOR', 'SUSPENDED'), u('c', 'CREDIT_MANAGER')];
    expect(leavesNoIamAdmin(one, 'a', { status: 'SUSPENDED' })).toBe(true);
    expect(leavesNoIamAdmin(one, 'a', { roleCode: 'OPERATIONS_MANAGER' })).toBe(true);
  });
  it('is false when the target is not an active IAM administrator (nothing to lose)', () => {
    const one = [u('a', 'IAM_ADMINISTRATOR'), u('c', 'CREDIT_MANAGER')];
    expect(leavesNoIamAdmin(one, 'c', { status: 'SUSPENDED' })).toBe(false);
  });
  it('after one of two is suspended the second suspension is refused (the concurrent case, serialised by the row lock)', () => {
    const after = [u('a', 'IAM_ADMINISTRATOR', 'SUSPENDED'), u('b', 'IAM_ADMINISTRATOR')];
    expect(leavesNoIamAdmin(after, 'b', { status: 'SUSPENDED' })).toBe(true);
  });
  it('promoting someone to IAM administrator is never a loss', () => {
    expect(leavesNoIamAdmin(users, 'c', { roleCode: 'IAM_ADMINISTRATOR' })).toBe(false);
  });
});

describe('keycloakUsernameFor (Module 07 TD §7 slug)', () => {
  it('lower-cases and turns runs of non-alphanumerics into one dot', () => {
    expect(keycloakUsernameFor('Priya Menon')).toBe('priya.menon');
    expect(keycloakUsernameFor("Conor  O'Brien")).toBe('conor.o.brien');
    expect(keycloakUsernameFor('Mary-Jane K. Rao')).toBe('mary.jane.k.rao');
  });
  it('drops accents instead of turning letters into dots, and trims dots', () => {
    expect(keycloakUsernameFor('Zoë Müller')).toBe('zoe.muller');
    expect(keycloakUsernameFor(' .Anita Rao. ')).toBe('anita.rao');
  });
});
