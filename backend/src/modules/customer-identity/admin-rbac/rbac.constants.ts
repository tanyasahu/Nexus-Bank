/**
 * Admin roles, permissions and seeded users (ADR-0026 §3–4). Authoritative in
 * code: AdminBootstrapService writes these to the database on every boot.
 */

export const PERMISSIONS = {
  KYC_REVIEW: 'kyc.review',
  LOANS_APPROVE: 'loans.approve',
  CARDS_APPROVE: 'cards.approve',
  PRODUCTS_PUBLISH: 'products.publish', // seeded now; no route until Module 06
  USERS_MANAGE: 'users.manage', // seeded now; no route until Module 06
  SANDBOX_CONTROL: 'sandbox.control', // every role: demo/test tool, removed before production
} as const;

export type Permission = (typeof PERMISSIONS)[keyof typeof PERMISSIONS];

export const ADMIN_ROLES: ReadonlyArray<{ code: string; name: string; permissions: Permission[] }> = [
  { code: 'OPERATIONS_MANAGER', name: 'Operations Manager', permissions: [PERMISSIONS.SANDBOX_CONTROL] },
  { code: 'COMPLIANCE_OFFICER', name: 'Compliance Officer', permissions: [PERMISSIONS.KYC_REVIEW, PERMISSIONS.SANDBOX_CONTROL] },
  {
    code: 'CREDIT_MANAGER',
    name: 'Credit Manager',
    permissions: [PERMISSIONS.LOANS_APPROVE, PERMISSIONS.CARDS_APPROVE, PERMISSIONS.SANDBOX_CONTROL],
  },
  { code: 'PRODUCT_MANAGER', name: 'Product Manager', permissions: [PERMISSIONS.PRODUCTS_PUBLISH, PERMISSIONS.SANDBOX_CONTROL] },
  { code: 'IAM_ADMINISTRATOR', name: 'IAM Administrator', permissions: [PERMISSIONS.USERS_MANAGE, PERMISSIONS.SANDBOX_CONTROL] },
];

/** Fictional sandbox admins, one per role (ADR-0026 §4). */
export const ADMIN_USERS: ReadonlyArray<{ id: string; name: string; roleCode: string }> = [
  { id: 'adm-priya-menon', name: 'Priya Menon', roleCode: 'OPERATIONS_MANAGER' },
  { id: 'adm-neha-kulkarni', name: 'Neha Kulkarni', roleCode: 'COMPLIANCE_OFFICER' },
  { id: 'adm-karan-malhotra', name: 'Karan Malhotra', roleCode: 'CREDIT_MANAGER' },
  { id: 'adm-rhea-kapadia', name: 'Rhea Kapadia', roleCode: 'PRODUCT_MANAGER' },
  { id: 'adm-vivek-rao', name: 'Vivek Rao', roleCode: 'IAM_ADMINISTRATOR' },
];

/** `loginKey`: the name lower-cased, trimmed, inner whitespace collapsed to one space (ADR-0026 §2). */
export const loginKeyFor = (name: string) => name.trim().replace(/\s+/g, ' ').toLowerCase();
