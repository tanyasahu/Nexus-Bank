/**
 * Audit action catalog: code to label (TD §7). It is not a gate: a code that is
 * not listed is still shown (code with _ as spaces, sentence case) and filterable.
 */
export const AUDIT_ACTION_LABELS: Readonly<Record<string, string>> = {
  // Module 01
  REGISTRATION_SUBMITTED: 'Registration submitted',
  EMAIL_VERIFIED: 'Email verified',
  MOBILE_VERIFIED: 'Mobile verified',
  KYC_SUBMITTED: 'KYC submitted',
  KYC_APPROVED: 'KYC approved',
  KYC_REJECTED: 'KYC rejected',
  KYC_ADDITIONAL_INFO_REQUESTED: 'KYC information requested',
  ACTIVATION_CHANGED: 'Activation changed',
  LOGIN_SUCCESS: 'Signed in',
  LOGOUT: 'Signed out',
  PASSWORD_RESET_REQUESTED: 'Password reset requested',
  // Module 02
  ACCOUNT_OPENED: 'Account opened',
  BENEFICIARY_ADDED: 'Payee added',
  BENEFICIARY_REMOVED: 'Payee removed',
  PAYMENT_EXECUTED: 'Payment executed',
  PAYMENT_FAILED: 'Payment failed',
  PAYMENT_SETTLED: 'Payment settled',
  SCHEDULE_CREATED: 'Scheduled transfer created',
  SCHEDULE_UPDATED: 'Scheduled transfer updated',
  SCHEDULE_AUTH_FAILED: 'Scheduled transfer authorisation failed',
  INTEREST_CREDITED: 'Interest credited',
  SANDBOX_CLOCK_ADVANCED: 'Sandbox clock advanced',
  SANDBOX_JOBS_RUN: 'Sandbox jobs run',
  // Module 03
  APPLICATION_SUBMITTED: 'Application submitted',
  APPLICATION_REVIEW_STARTED: 'Application review started',
  APPLICATION_APPROVED: 'Application approved',
  APPLICATION_DECLINED: 'Application declined',
  APPLICATION_STATUS_CHANGED: 'Application status changed',
  CARD_ISSUED: 'Card issued',
  CARD_BLOCKED: 'Card blocked',
  CARD_CONTROLS_CHANGED: 'Card controls changed',
  CARD_PIN_CHANGED: 'Card PIN changed',
  CARD_PURCHASE_SIMULATED: 'Card purchase simulated',
  CARD_STATEMENT_GENERATED: 'Card statement generated',
  CARD_OVERDUE: 'Card payment overdue',
  LOAN_DISBURSED: 'Loan disbursed',
  LOAN_PREAPPROVED_ACCEPTED: 'Pre-approved loan accepted',
  LOAN_FORECLOSED: 'Loan foreclosed',
  LOAN_CLOSED: 'Loan closed',
  EMI_COLLECTED: 'EMI collected',
  EMI_FAILED: 'EMI failed',
  DEPOSIT_OPENED: 'Deposit opened',
  DEPOSIT_INTEREST_CREDITED: 'Deposit interest credited',
  DEPOSIT_MATURED: 'Deposit matured',
  DEPOSIT_PREMATURE_WITHDRAWN: 'Deposit withdrawn early',
  RD_INSTALMENT_COLLECTED: 'RD instalment collected',
  RD_INSTALMENT_FAILED: 'RD instalment failed',
  PRODUCT_ACTION_FAILED: 'Product action failed',
  PRODUCT_ACTION_OTP_FAILED: 'Product action code failed',
  // Module 06
  CUSTOMER_STATUS_CHANGED: 'Customer status changed',
  ACCOUNT_CLOSED: 'Account closed',
  SCHEDULED_TRANSFER_CANCELLED: 'Scheduled transfer cancelled',
  ADMIN_USER_CREATED: 'Admin user added',
  ADMIN_USER_ROLE_CHANGED: 'Admin role changed',
  ADMIN_USER_SUSPENDED: 'Admin suspended',
  ADMIN_USER_REACTIVATED: 'Admin reactivated',
  AUDIT_LOG_EXPORTED: 'Audit log exported',
};

const sentenceCase = (code: string) => {
  const s = code.replace(/_/g, ' ').toLowerCase();
  return s.charAt(0).toUpperCase() + s.slice(1);
};

export const actionLabel = (code: string) => AUDIT_ACTION_LABELS[code] ?? sentenceCase(code);
