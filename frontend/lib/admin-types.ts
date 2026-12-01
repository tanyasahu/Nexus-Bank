/**
 * Types mirroring docs/modules/admin/technical-design.md §5 exactly.
 * Money is integer paise (named ...Paise). Dates are ISO strings or "YYYY-MM-DD".
 */

export type CustomerStatus = "ACTIVE" | "DEBIT_FROZEN" | "TOTAL_FROZEN" | "CLOSED";
export type Tier = "CLASSIC" | "PRIVILEGE" | "WEALTH";
export type KycStatusCode =
  | "NOT_STARTED" | "IN_PROGRESS" | "PENDING_REVIEW" | "ADDITIONAL_INFO_REQUESTED" | "APPROVED" | "REJECTED";

export interface AdminRef { id: string; name: string }
export interface CustomerRef { id: string; name: string; customerNumber: string | null }
export interface Page<T> { items: T[]; total: number; page: number; pageSize: number }

export interface AdminMe { id: string; name: string; role: { code: string; name: string }; permissions: string[] }
export interface NavCounts { kycPending: number | null; loanApplications: number | null; cardApplications: number | null }

// 5.1 Dashboard
export type MethodGroup = "UPI" | "IMPS" | "NEFT" | "RTGS" | "OTHER";
export interface AdminDashboard {
  generatedAt: string;
  businessDate: string;
  customers: { total: number; activated: number; newLast7Days: number; debitFrozen: number; totalFrozen: number; closed: number } | null;
  deposits: { activeBankAccounts: number; totalDepositsPaise: number; termDepositsPaise: number } | null;
  loans: { activeLoans: number; outstandingPrincipalPaise: number; overdueLoans: number } | null;
  payments: { todayCount: number; todayValuePaise: number; succeededToday: number; failedToday: number; successRatePct: number | null } | null;
  kyc: { pendingReview: number; additionalInfo: number; oldestPendingHours: number | null } | null;
  applications: {
    loans: { open: number; submitted: number; underReview: number; requestedPaise: number } | null;
    cards: { open: number; submitted: number; underReview: number } | null;
  } | null;
  admins: { active: number; suspended: number } | null;
  charts: {
    paymentVolume: { days: string[]; series: { method: MethodGroup; valuePaise: number[] }[] } | null;
    successByMethod: { method: MethodGroup; successRatePct: number | null; count: number; valuePaise: number }[] | null;
    newCustomers: { months: { month: string; count: number; partial: boolean }[] } | null;
    income: { month: string; feesPaise: number; loanInterestPaise: number; totalPaise: number } | null;
    failedByReason: { label: string; count: number }[] | null;
    recentFailed: {
      id: string; reference: string; createdAt: string; customer: CustomerRef; method: string;
      failureCode: string | null; reason: string | null; amountPaise: number;
    }[] | null;
  };
  workQueues: { key: "KYC" | "LOAN_APPLICATIONS" | "CARD_APPLICATIONS" | "OVERDUE_EMIS"; name: string; count: number; subline: string; href: string }[];
}

// 5.2 Customers
export interface AdminCustomerListItem {
  id: string; customerNumber: string | null; name: string; email: string; mobileMasked: string;
  tier: Tier | null; relationshipValuePaise: number; status: CustomerStatus; kycStatus: KycStatusCode;
  activated: boolean; createdAt: string; lastLoginAt: string | null;
}
export interface CustomerListResponse extends Page<AdminCustomerListItem> {
  counts: { total: number; active: number; debitFrozen: number; totalFrozen: number; closed: number };
}
export interface CloseBlocker {
  code: "BALANCE_NOT_ZERO" | "HOLD_PRESENT" | "ACTIVE_LOAN" | "ACTIVE_DEPOSIT" | "PAYMENT_IN_FLIGHT" | "OPEN_APPLICATION";
  message: string; count?: number; amountPaise?: number;
}
export interface AdminCustomer {
  id: string; customerNumber: string | null; name: string; firstName: string; lastName: string; email: string;
  mobile: string; upiId: string | null; createdAt: string; emailVerified: boolean; mobileVerified: boolean;
  kycStatus: KycStatusCode; activated: boolean; status: CustomerStatus; statusReason: string | null;
  statusChangedAt: string | null; statusChangedBy: AdminRef | null; tier: Tier | null;
  relationshipValuePaise: number; rm: { name: string } | null;
  summary: { accounts: number; activeCards: number; activeLoans: number; activeDeposits: number };
  allowedTransitions: CustomerStatus[];
  closeBlockers: CloseBlocker[];
}
export type StatusChangeResult = AdminCustomer & { closed?: { accountsClosed: number; cardsBlocked: number; schedulesCancelled: number } };
export interface CustomerHoldings {
  accounts: AdminAccountRow[]; cards: AdminCardRow[]; loans: AdminLoanRow[]; deposits: AdminDepositRow[];
}
export interface CustomerKyc {
  kycStatus: KycStatusCode;
  submissions: {
    id: string; status: KycStatusCode; submittedAt: string; reviewedAt: string | null; reviewedBy: AdminRef | null;
    reviewerNote: string | null; autoChecks: { passed: number; total: number } | null;
  }[];
}

// 5.3 Accounts
export interface AdminAccountRow {
  id: string; accountNumber: string; customer: CustomerRef; type: "SAVINGS" | "CURRENT" | "SALARY";
  status: "ACTIVE" | "CLOSED"; isPrimary: boolean; balancePaise: number; availablePaise: number;
  holdPaise: number; overdraftLimitPaise: number; openedAt: string;
}
export interface AccountListResponse extends Page<AdminAccountRow> {
  counts: { total: number; active: number; closed: number; totalBalancePaise: number };
}
export type AdminAccountDetail = AdminAccountRow & { ifsc: string; branch: string; interestRateBps: number; customerStatus: CustomerStatus };
export interface AdminPosting {
  id: string; journalEntryId: string; reference: string; journalType: string; valueDate: string; createdAt: string;
  description: string; narration: string; amountPaise: number; balanceAfterPaise: number;
}

// 5.4 Payments and ledger
export type PaymentStatus = "AWAITING_OTP" | "PROCESSING" | "SUCCESS" | "FAILED";
export interface AdminPayment {
  id: string; reference: string; utr: string | null; createdAt: string; completedAt: string | null;
  customer: CustomerRef; fromAccountNumber: string; kind: "TRANSFER" | "UPI" | "BILL" | "CARD_BILL";
  mode: "INTERNAL" | "NEFT" | "IMPS" | "RTGS" | "UPI" | "BILLPAY"; payeeName: string; status: PaymentStatus;
  failureCode: string | null; failureReason: string | null; amountPaise: number; feePaise: number; remarks: string | null;
}
export interface PaymentListResponse extends Page<AdminPayment> {
  counts: { all: number; awaitingOtp: number; processing: number; success: number; failed: number };
}
export interface AdminAuditEntry {
  id: string; createdAt: string; actorType: "CUSTOMER" | "ADMIN" | "SYSTEM"; actorId: string | null; actorName: string;
  actorRole: string | null; action: string; actionLabel: string; reason: string | null; customer: CustomerRef | null;
  metadata: Record<string, unknown> | null;
}
export interface AdminJournalRow {
  id: string; reference: string; type: string; description: string; category: string | null; valueDate: string;
  createdAt: string; amountPaise: number; postingCount: number; customers: CustomerRef[];
}
export interface AdminJournalDetail extends AdminJournalRow {
  sumPaise: number; balanced: boolean; payment: { id: string; reference: string } | null;
  postings: {
    id: string;
    account: { id: string; label: string; type: string; systemCode: string | null; customer: CustomerRef | null };
    amountPaise: number; balanceAfterPaise: number; narration: string;
  }[];
}
export type AdminPaymentDetail = AdminPayment & {
  toAccountNumber: string | null; upiId: string | null; billerName: string | null; consumerNumber: string | null;
  cardLast4: string | null; scheduledTransferId: string | null; journal: AdminJournalDetail | null; audit: AdminAuditEntry[];
};

// 5.5 Cards
export interface AdminCardRow {
  id: string; customer: CustomerRef; kind: "DEBIT" | "CREDIT"; product: string; status: "ACTIVE" | "LOCKED" | "BLOCKED";
  panLast4: string; expiry: string; accountNumber: string; issuedAt: string; blockedAt: string | null;
  blockReason: string | null; creditLimitPaise: number | null; outstandingPaise: number | null;
}
export interface CardListResponse extends Page<AdminCardRow> {
  counts: { total: number; active: number; locked: number; blocked: number; debit: number; credit: number };
}
export type AdminCardDetail = AdminCardRow & {
  holderName: string;
  controls: {
    onlineEnabled: boolean; internationalEnabled: boolean; contactlessEnabled: boolean;
    atmLimitPaise: number; posLimitPaise: number; onlineLimitPaise: number; contactlessLimitPaise: number;
  };
  pinSet: boolean; replacesCardId: string | null; applicationReference: string | null;
  recentTransactions: {
    id: string; createdAt: string; merchant: string; channel: string; amountPaise: number; status: string;
    declineCode: string | null; declineText: string | null; international: boolean;
  }[];
  statements: { periodStart: string; periodEnd: string; dueDate: string; statementBalancePaise: number; minimumDuePaise: number }[];
};

// 5.6 Loans
export interface AdminLoanRow {
  id: string; loanNumber: string; customer: CustomerRef; productCode: string; productName: string; principalPaise: number;
  outstandingPrincipalPaise: number; rateBps: number; tenureMonths: number; emiPaise: number; status: "ACTIVE" | "CLOSED";
  closeReason: "REPAID" | "FORECLOSED" | null; disbursedOn: string; nextDueDate: string | null; overdue: boolean;
  daysPastDue: number; overdueAmountPaise: number;
}
export interface LoanListResponse extends Page<AdminLoanRow> {
  counts: { total: number; active: number; closed: number; overdue: number }; outstandingPrincipalPaise: number;
}
export interface LoanAging {
  asOf: string;
  buckets: { key: "1-30" | "31-60" | "61-90" | "90+"; label: string; loans: number; overduePaise: number }[];
}
export type AdminLoanDetail = AdminLoanRow & {
  applicationId: string; applicationReference: string; processingFeePaise: number; emiDay: number; repaymentAccountNumber: string;
  instalments: { seq: number; dueDate: string; emiPaise: number; principalPaise: number; interestPaise: number; status: string; paidOn: string | null }[];
  repayments: { id: string; attemptedOn: string; kind: "EMI" | "FORECLOSURE"; amountPaise: number; status: "SUCCESS" | "FAILED"; failureCode: string | null; failureText: string | null }[];
};

// 5.7 Deposits
export interface AdminDepositRow {
  id: string; depositNumber: string; customer: CustomerRef; product: "REGULAR_FD" | "TAX_SAVER_FD" | "RECURRING";
  payout: "CUMULATIVE" | "QUARTERLY"; principalPaise: number; paidInPaise: number; rateBps: number; openedOn: string;
  maturityDate: string; projectedMaturityPaise: number; status: "ACTIVE" | "MATURED" | "CLOSED_PREMATURE"; linkedAccountNumber: string;
}
export interface DepositListResponse extends Page<AdminDepositRow> {
  counts: { total: number; active: number; matured: number; closedPremature: number; activePrincipalPaise: number };
}
export type AdminDepositDetail = AdminDepositRow & {
  tenureMonths: number; tenureExtraDays: number; instalmentPaise: number | null; accruedInterestPaise: number;
  interestCreditedPaise: number; interestPaidOutPaise: number; closedOn: string | null; closingPayoutPaise: number | null;
  instalments: { seq: number; dueDate: string; amountPaise: number; status: string; paidOn: string | null }[];
};

// 5.8 KYC
export interface KycQueueItem {
  submissionId: string; customer: { id: string; name: string; customerNumber: string | null; email: string };
  status: KycStatusCode; submittedAt: string; ageHours: number; autoChecks: { passed: number; total: number } | null;
  reasonInQueue: string; reviewedBy: AdminRef | null;
}
export interface KycQueueResponse extends Page<KycQueueItem> {
  counts: { pendingReview: number; additionalInfo: number; approvedToday: number; rejectedToday: number };
}
export interface KycDetail {
  submissionId: string; status: KycStatusCode; submittedAt: string;
  customer: { id: string; name: string; customerNumber: string | null; email: string; mobile: string; kycStatus: KycStatusCode; activated: boolean };
  personalInfo: Record<string, unknown>; address: Record<string, unknown>; documents: Record<string, unknown>; nominee: Record<string, unknown> | null;
  checks: { code: "NAME_MATCH" | "DOCUMENT_FORMAT" | "FACE_MATCH" | "ADDRESS_CONSISTENCY" | "RISK_FLAG"; label: string; passed: boolean; reason: string | null }[];
  autoChecks: { passed: number; total: number; faceMatchPercent: number; riskFlags: string[] } | null;
  reviewerNote: string | null; reviewedBy: AdminRef | null; reviewedAt: string | null;
  previousSubmissions: { id: string; status: KycStatusCode; submittedAt: string; reviewedAt: string | null; reviewerNote: string | null }[];
}

// 5.9 Applications (cards-loans-deposits TD §5.6 + Module 06 deltas)
export type ApplicationStatus = "SUBMITTED" | "UNDER_REVIEW" | "APPROVED" | "DECLINED" | "DISBURSED";
export interface AdminApplication {
  id: string; reference: string; type: "LOAN" | "CREDIT_CARD"; channel: "STANDARD" | "PRE_APPROVED";
  productCode: string; productName: string; amountPaise: number | null; tenureMonths: number | null; rateBps: number | null;
  emiPaise: number | null; status: ApplicationStatus; submittedAt: string;
  timeline: { status: ApplicationStatus; at: string }[]; customerMessage: string | null; loanId: string | null;
  cardId: string | null; approvedLimitPaise: number | null;
  customer: { id: string; name: string; customerNumber: string | null };
  employmentType: string | null; monthlyIncomePaise: number | null; sandboxScore: number; ageYears: number;
  existingEmiPaise: number; foirBps: number | null; recommendation: "APPROVE" | "REFER" | "DECLINE";
  recommendationReasons: string[]; recommendedLimitPaise: number | null;
  decidedBy: { id: string; name: string; role: string } | null; decisionNote: string | null; overridden: boolean | null;
  disbursalAccountMasked: string | null;
}
export interface ApplicationListResponse {
  items: AdminApplication[]; total: number; page?: number; pageSize?: number;
  counts: { submitted: number; underReview: number; approvedToday: number; declinedToday: number };
}

// 5.10 Roles and admin users
export interface RoleView { code: string; name: string; description: string; permissions: string[]; userCount: number; activeUserCount: number }
export interface PermissionView { code: string; module: string; label: string; description: string }
export interface AdminUserView {
  id: string; name: string; role: { code: string; name: string }; status: "ACTIVE" | "SUSPENDED";
  statusReason: string | null; createdAt: string; lastActionAt: string | null;
}
export interface UserListResponse extends Page<AdminUserView> { counts: { total: number; active: number; suspended: number } }

// 5.11 Audit
export interface AuditFilters {
  from?: string; to?: string; actorType?: string; actorId?: string; action?: string; customerId?: string; q?: string;
}
