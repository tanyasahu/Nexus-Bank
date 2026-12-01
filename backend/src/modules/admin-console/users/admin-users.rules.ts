/** Pure rules for admin user management (ADR-0030; TD §3.2, §5.10). */

const NAME_RE = /^[\p{L}][\p{L} .'-]*$/u;

/** Trimmed, single-spaced name if it is 2–60 characters of letters, spaces and . ' -; otherwise null. */
export function normaliseAdminName(raw: string): string | null {
  if (typeof raw !== 'string') return null;
  const name = raw.trim().replace(/\s+/g, ' ');
  if (name.length < 2 || name.length > 60) return null;
  return NAME_RE.test(name) ? name : null;
}

/** "adm-" + lower-case name, spaces as hyphens (ADR-0030 §2). */
export const adminIdFor = (name: string) => `adm-${name.trim().replace(/\s+/g, ' ').toLowerCase().replace(/ /g, '-')}`;

export interface AdminLite {
  id: string;
  roleCode: string;
  status: 'ACTIVE' | 'SUSPENDED';
}

const IAM = 'IAM_ADMINISTRATOR';

/**
 * Would applying `next` to `targetId` leave no ACTIVE IAM Administrator?
 * (LAST_IAM_ADMIN). Only a change that takes the role or access away from an
 * active IAM Administrator can do that.
 */
export function leavesNoIamAdmin(users: AdminLite[], targetId: string, next: { roleCode?: string; status?: 'ACTIVE' | 'SUSPENDED' }): boolean {
  const after = users.map((u) => (u.id === targetId ? { ...u, ...(next.roleCode ? { roleCode: next.roleCode } : {}), ...(next.status ? { status: next.status } : {}) } : u));
  const before = users.some((u) => u.roleCode === IAM && u.status === 'ACTIVE');
  const remains = after.some((u) => u.roleCode === IAM && u.status === 'ACTIVE');
  return before && !remains;
}

/**
 * Keycloak username for an admin (Module 07 TD §7, ADR-0039 §2): lower case,
 * accents dropped, each run of non-alphanumerics one `.`, no leading or
 * trailing dot. "Priya Menon" → "priya.menon".
 */
export const keycloakUsernameFor = (name: string) =>
  name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '.')
    .replace(/^\.+|\.+$/g, '');
