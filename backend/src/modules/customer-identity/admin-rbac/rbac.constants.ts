/**
 * Admin roles, permissions and seeded users (ADR-0026 §3–4, ADR-0035; Module 06
 * technical-design §4). Authoritative in code: AdminBootstrapService writes
 * roles to the database on every boot (users are created only if missing).
 */

export const PERMISSIONS = {
  DASHBOARD_VIEW: 'dashboard.view',
  CUSTOMERS_VIEW: 'customers.view',
  CUSTOMERS_STATUS: 'customers.status',
  CUSTOMERS_CLOSE: 'customers.close',
  ACCOUNTS_VIEW: 'accounts.view',
  TRANSACTIONS_VIEW: 'transactions.view',
  CARDS_VIEW: 'cards.view',
  LOANS_VIEW: 'loans.view',
  DEPOSITS_VIEW: 'deposits.view',
  KYC_REVIEW: 'kyc.review',
  LOANS_APPROVE: 'loans.approve',
  CARDS_APPROVE: 'cards.approve',
  AUDIT_VIEW: 'audit.view',
  AUDIT_EXPORT: 'audit.export',
  USERS_MANAGE: 'users.manage',
  PRODUCTS_PUBLISH: 'products.publish', // reserved, no screen in this phase
  SANDBOX_CONTROL: 'sandbox.control', // every role: demo/test tool, removed before production
} as const;

export type Permission = (typeof PERMISSIONS)[keyof typeof PERMISSIONS];
const P = PERMISSIONS;

export interface AdminRoleDef {
  code: string;
  name: string;
  description: string;
  permissions: Permission[];
}

/** TD §4.1, in matrix column order. */
export const ADMIN_ROLES: ReadonlyArray<AdminRoleDef> = [
  {
    code: 'OPERATIONS_MANAGER',
    name: 'Operations Manager',
    description: 'Day-to-day view of customers, accounts and payments; restricts and closes customers.',
    permissions: [
      P.DASHBOARD_VIEW, P.CUSTOMERS_VIEW, P.CUSTOMERS_STATUS, P.CUSTOMERS_CLOSE, P.ACCOUNTS_VIEW, P.TRANSACTIONS_VIEW,
      P.CARDS_VIEW, P.LOANS_VIEW, P.DEPOSITS_VIEW, P.AUDIT_VIEW, P.SANDBOX_CONTROL,
    ],
  },
  {
    code: 'COMPLIANCE_OFFICER',
    name: 'Compliance Officer',
    description: 'Reviews KYC, restricts customers, reads and exports the audit log.',
    permissions: [
      P.DASHBOARD_VIEW, P.CUSTOMERS_VIEW, P.CUSTOMERS_STATUS, P.ACCOUNTS_VIEW, P.TRANSACTIONS_VIEW, P.KYC_REVIEW,
      P.AUDIT_VIEW, P.AUDIT_EXPORT, P.SANDBOX_CONTROL,
    ],
  },
  {
    code: 'CREDIT_MANAGER',
    name: 'Credit Manager',
    description: 'Reviews and decides loan and card applications.',
    permissions: [
      P.DASHBOARD_VIEW, P.CUSTOMERS_VIEW, P.CARDS_VIEW, P.LOANS_VIEW, P.DEPOSITS_VIEW, P.LOANS_APPROVE, P.CARDS_APPROVE, P.SANDBOX_CONTROL,
    ],
  },
  {
    code: 'PRODUCT_MANAGER',
    name: 'Product Manager',
    description: 'Owns the product catalog. No admin screens in this phase.',
    permissions: [P.PRODUCTS_PUBLISH, P.SANDBOX_CONTROL],
  },
  {
    code: 'IAM_ADMINISTRATOR',
    name: 'IAM Administrator',
    description: 'Manages admin users and reviews the audit log.',
    permissions: [P.DASHBOARD_VIEW, P.AUDIT_VIEW, P.USERS_MANAGE, P.SANDBOX_CONTROL],
  },
];

export interface PermissionDef {
  code: Permission;
  module: string;
  label: string;
  description: string;
}

/** TD §4.1 permission catalog, in matrix row order. */
export const PERMISSION_CATALOG: ReadonlyArray<PermissionDef> = [
  { code: P.DASHBOARD_VIEW, module: 'Dashboard', label: 'View dashboard', description: 'Sees the operations overview.' },
  { code: P.CUSTOMERS_VIEW, module: 'Customers', label: 'View customers', description: 'Searches customers and opens their profiles.' },
  { code: P.CUSTOMERS_STATUS, module: 'Customers', label: 'Freeze and restore customers', description: 'Applies and lifts a debit or total freeze.' },
  { code: P.CUSTOMERS_CLOSE, module: 'Customers', label: 'Close customers', description: 'Closes a customer with nothing outstanding. Cannot be undone.' },
  { code: P.ACCOUNTS_VIEW, module: 'Accounts', label: 'View accounts', description: 'Reads accounts and their postings.' },
  { code: P.TRANSACTIONS_VIEW, module: 'Transactions', label: 'View transactions', description: 'Reads payments and ledger entries.' },
  { code: P.CARDS_VIEW, module: 'Cards', label: 'View cards', description: 'Reads cards and card transactions.' },
  { code: P.CARDS_APPROVE, module: 'Cards', label: 'Approve card applications', description: 'Decides credit card applications.' },
  { code: P.LOANS_VIEW, module: 'Loans', label: 'View loans', description: 'Reads loans, instalments and overdue EMIs.' },
  { code: P.LOANS_APPROVE, module: 'Loans', label: 'Approve loan applications', description: 'Decides loan applications.' },
  { code: P.DEPOSITS_VIEW, module: 'Deposits', label: 'View deposits', description: 'Reads fixed and recurring deposits.' },
  { code: P.KYC_REVIEW, module: 'KYC & Compliance', label: 'Review KYC', description: 'Approves, rejects or asks for more KYC information.' },
  { code: P.AUDIT_VIEW, module: 'Audit', label: 'View audit log', description: 'Reads the append-only audit log.' },
  { code: P.AUDIT_EXPORT, module: 'Audit', label: 'Export audit log', description: 'Downloads the audit log as CSV.' },
  { code: P.USERS_MANAGE, module: 'Users & roles', label: 'Manage admin users', description: 'Adds, suspends and changes the role of admin users.' },
  { code: P.PRODUCTS_PUBLISH, module: 'Products', label: 'Publish products (reserved, no screen)', description: 'Reserved for a later phase.' },
  { code: P.SANDBOX_CONTROL, module: 'Sandbox', label: 'Control the sandbox clock', description: 'Advances the sandbox clock and runs jobs. Demo tool only.' },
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
