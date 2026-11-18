/**
 * Typed client for the Module 03 customer API (cards, loans, deposits).
 * Mirrors docs/modules/cards-loans-deposits/technical-design.md §5 exactly —
 * change the contract there first. Money is integer paise (`...Paise`), rates
 * are integer basis points (`...Bps`), date-only fields are "YYYY-MM-DD" (IST
 * business dates) and timestamps are ISO-8601.
 *
 * Every route is behind the backend's ActivatedGuard: a 401/403 from here is
 * the source of truth (ADR-0003). Unknown and not-owned ids both come back as
 * 404 (TD §1).
 *
 * Card bills are NOT here: they are Module 02 payments of kind CARD_BILL
 * (TD §5.2 / §9.3) — see `banking.quote` / `banking.createPayment`.
 */
import { request } from "./api";
import { download, type AccountType, type ActivityItem, type ComingUpItem } from "./banking-api";
import { newIdempotencyKey } from "./money";

// ---------------------------------------------------------------- shared (§5.1)

export type ProductActionKind = "DEPOSIT_OPEN" | "DEPOSIT_PREMATURE" | "LOAN_PREAPPROVED" | "LOAN_FORECLOSE" | "CARD_PIN_CHANGE";

/** Step 1 of every OTP-gated product action (ADR-0025 §2). `devOtp` is sandbox-only: no SMS is sent (SOW §7). */
export interface ProductActionCreated {
  actionId: string;
  status: "AWAITING_OTP";
  otpExpiresAt: string | null;
  devOtp: string | null;
}

/**
 * Confirm response. 200 with status FAILED when the 3rd OTP was wrong
 * (`failureCode: "OTP_FAILED"`) or a rule failed on re-validation at confirm
 * (e.g. INSUFFICIENT_FUNDS, INVALID_STATE). DONE/FAILED actions return their
 * stored response on any later confirm (TD §4.3).
 */
export interface ProductActionResult<R> {
  actionId: string;
  kind: ProductActionKind;
  status: "DONE" | "FAILED";
  failureCode: string | null;
  result: R | null;
}

export type { ComingUpItem };

export interface ProductsSummary {
  cards: { debitCount: number; creditCount: number };
  creditCard: {
    cardId: string;
    panLast4: string;
    holderName: string;
    /** "MM/YY" */
    expiry: string;
    toPayPaise: number;
    payByDate: string | null;
    overdue: boolean;
  } | null;
  loans: {
    loanId: string;
    productName: string;
    rateBps: number;
    principalPaise: number;
    outstandingPrincipalPaise: number;
    paidPercent: number;
    nextEmiPaise: number | null;
    nextEmiDate: string | null;
    overdue: boolean;
  }[];
  deposits: {
    fixedCount: number;
    recurringCount: number;
    principalInvestedPaise: number;
    interestEarnedPaise: number;
    maturityValuePaise: number;
    averageRateBps: number;
    nextMaturityDate: string | null;
  };
  /** Module 03 items only; the overview's comingUp is the merged list. */
  comingUp: ComingUpItem[];
}

export interface SandboxScore {
  score: number;
  label: "Sandbox score";
  note: string;
}

// ---------------------------------------------------------------- cards (§5.2)

export type CardKind = "DEBIT" | "CREDIT";
export type CardProductCode = "PLATINUM_DEBIT" | "BUSINESS_DEBIT" | "SIGNATURE_CREDIT";
export type CardStatus = "ACTIVE" | "LOCKED" | "BLOCKED";
export type CardChannel = "ATM" | "POS" | "ONLINE" | "CONTACTLESS";
export type BlockReason = "LOST" | "STOLEN" | "DAMAGED";

export interface ChannelAmounts {
  atmPaise: number;
  posPaise: number;
  onlinePaise: number;
  contactlessPaise: number;
}

export interface CardSummary {
  id: string;
  kind: CardKind;
  product: CardProductCode;
  productName: string;
  status: CardStatus;
  /** The only card-number data that exists (ADR-0019 §2). Render as "•••• •••• •••• 4417". */
  panLast4: string;
  holderName: string;
  /** "MM/YY" */
  expiry: string;
  network: "SANDBOX";
  /** DEBIT only. */
  linkedAccount: { id: string; type: AccountType; accountNumberMasked: string } | null;
  /** CREDIT only. */
  credit: {
    limitPaise: number;
    availablePaise: number;
    outstandingPaise: number;
    toPayPaise: number;
    minimumDuePaise: number | null;
    dueDate: string | null;
    overdue: boolean;
  } | null;
}

export interface CardControls {
  onlineEnabled: boolean;
  internationalEnabled: boolean;
  contactlessEnabled: boolean;
  limits: ChannelAmounts;
  maxLimits: ChannelAmounts;
  contactlessPerTxnCapPaise: number;
}

export interface CardDetail extends CardSummary {
  issuedAt: string;
  pinSetAt: string | null;
  replacesCardId: string | null;
  /** Last 4 digits of the card this one replaced (TD §5.2 revision b). */
  replacesCardLast4: string | null;
  controls: CardControls;
  /** Per account, so it carries across block/replace (TD §7). */
  usageToday: ChannelAmounts;
}

export interface CardProductInfo {
  code: string;
  name: string;
  kind: CardKind;
  joiningFeePaise: number;
  interestText: string;
  available: boolean;
  unavailableReason: string | null;
}

export interface DemoMerchant {
  name: string;
  channel: CardChannel;
  international: boolean;
}

export interface CardTransaction {
  id: string;
  date: string;
  merchant: string;
  channel: CardChannel;
  international: boolean;
  amountPaise: number;
  status: "APPROVED" | "DECLINED";
  declineCode: string | null;
  declineText: string | null;
}

export interface CardActivityItem {
  id: string;
  date: string;
  kind: "PURCHASE" | "DECLINED" | "FEE" | "PAYMENT" | "OTHER";
  description: string;
  /** Signed: negative = spend. */
  amountPaise: number;
  reference: string | null;
  status: "APPROVED" | "DECLINED" | "POSTED";
}

export interface ControlsPatch {
  onlineEnabled?: boolean;
  internationalEnabled?: boolean;
  contactlessEnabled?: boolean;
  limits?: Partial<ChannelAmounts>;
}

export interface SimulatePurchaseRequest {
  /** 2–40 characters. */
  merchant: string;
  /** 100 .. 100000000 paise. */
  amountPaise: number;
  channel: CardChannel;
  international: boolean;
}

export interface SimulatePurchaseResult {
  transactionId: string;
  status: "APPROVED" | "DECLINED";
  declineCode: string | null;
  declineText: string | null;
  amountPaise: number;
  reference: string | null;
  availableAfterPaise: number | null;
}

export interface CardStatement {
  id: string;
  periodStart: string;
  periodEnd: string;
  statementDate: string;
  dueDate: string;
  statementBalancePaise: number;
  minimumDuePaise: number;
  paidSincePaise: number;
  status: "PAID" | "PARTIAL" | "UNPAID" | "OVERDUE";
}

// ---------------------------------------------------------------- applications (§5.3)

export type ApplicationStatus = "SUBMITTED" | "UNDER_REVIEW" | "APPROVED" | "DECLINED" | "DISBURSED";
export type EmploymentType = "SALARIED" | "SELF_EMPLOYED" | "STUDENT" | "OTHER";
export type LoanProductCode = "PL" | "HL" | "VL" | "ED";

export interface ApplicationSummary {
  id: string;
  reference: string;
  type: "LOAN" | "CREDIT_CARD";
  channel: "STANDARD" | "PRE_APPROVED";
  productCode: LoanProductCode | "CC_SIGNATURE";
  productName: string;
  amountPaise: number | null;
  tenureMonths: number | null;
  rateBps: number | null;
  emiPaise: number | null;
  status: ApplicationStatus;
  submittedAt: string;
  /** STANDARD: Submitted, Under review, Approved|Declined, (Disbursed). PRE_APPROVED: Approved, Disbursed. */
  timeline: { status: ApplicationStatus; at: string }[];
  /** Only when DECLINED: the standard text (ADR-0021 §7). */
  customerMessage: string | null;
  loanId: string | null;
  cardId: string | null;
  approvedLimitPaise: number | null;
}

export interface CardApplicationRequest {
  productCode: "CC_SIGNATURE";
  employmentType: EmploymentType;
  /** ≥ 100000 paise. */
  monthlyIncomePaise: number;
  consent: true;
}

export interface LoanApplicationRequest {
  productCode: LoanProductCode;
  amountPaise: number;
  tenureMonths: number;
  purpose: string;
  employmentType: EmploymentType;
  monthlyIncomePaise: number;
  disbursalAccountId: string;
  consent: true;
}

// ---------------------------------------------------------------- loans (§5.4)

export interface LoanProduct {
  code: LoanProductCode;
  name: string;
  tagline: string;
  rateFromBps: number;
  maxAmountPaise: number;
  minAmountPaise: number;
  minTenureMonths: number;
  maxTenureMonths: number;
  processingFee: { kind: "PERCENT" | "FLAT" | "NIL"; bps: number | null; amountPaise: number | null };
  feeText: string;
  tenureText: string;
}

export interface PreApprovedOffer {
  eligible: boolean;
  /** Why not eligible; null when eligible (TD §5.4 revision b). */
  ineligibleReason: "SCORE_TOO_LOW" | "ACTIVE_PREAPPROVED_LOAN" | null;
  maxAmountPaise: number | null;
  minAmountPaise: number;
  rateBps: number | null;
  minTenureMonths: number;
  maxTenureMonths: number;
  feeBps: number;
}

/** TD §5.4 EmiRow: first 12 rows of the repayment schedule. */
export interface EmiPreviewRow {
  seq: number;
  emiPaise: number;
  principalPaise: number;
  interestPaise: number;
  closingPrincipalPaise: number;
}

export interface EmiResult {
  emiPaise: number;
  totalInterestPaise: number;
  totalPayablePaise: number;
  schedulePreview: EmiPreviewRow[];
}

export interface Eligibility {
  sandboxScore: number;
  offeredRateBps: number;
  existingEmiPaise: number;
  maxEmiPaise: number;
  maxEligibleAmountPaise: number;
  productMaxAmountPaise: number;
}

export interface PreApprovedResult {
  applicationId: string;
  reference: string;
  loanId: string;
  creditedPaise: number;
  feePaise: number;
}

export interface LoanSummary {
  id: string;
  loanNumber: string;
  productCode: LoanProductCode;
  productName: string;
  rateBps: number;
  principalPaise: number;
  outstandingPrincipalPaise: number;
  paidPercent: number;
  emiPaise: number;
  nextEmiDate: string | null;
  instalmentsPaid: number;
  tenureMonths: number;
  status: "ACTIVE" | "CLOSED";
  overdue: boolean;
  disbursedOn: string;
}

export interface LoanDetail extends LoanSummary {
  repaymentAccount: { id: string; accountNumberMasked: string };
  applicationReference: string;
  processingFeePaise: number;
  closeReason: "REPAID" | "FORECLOSED" | null;
  closedOn: string | null;
  totalInterestPaise: number;
}

export type InstalmentStatus = "SCHEDULED" | "OVERDUE" | "PAID" | "CANCELLED";

export interface LoanScheduleRow {
  seq: number;
  dueDate: string;
  emiPaise: number;
  principalPaise: number;
  interestPaise: number;
  closingPrincipalPaise: number;
  status: InstalmentStatus;
}

export interface LoanRepayment {
  id: string;
  kind: "EMI" | "FORECLOSURE";
  attemptedOn: string;
  amountPaise: number;
  principalPaise: number;
  interestPaise: number;
  status: "SUCCESS" | "FAILED";
  failureCode: string | null;
  reference: string | null;
}

export interface ForeclosureQuote {
  asOf: string;
  outstandingPrincipalPaise: number;
  dueUnpaidInterestPaise: number;
  brokenPeriodDays: number;
  brokenPeriodInterestPaise: number;
  totalPaise: number;
  feePaise: 0;
}

export interface ForeclosureResult {
  loanId: string;
  paidPaise: number;
  reference: string;
}

// ---------------------------------------------------------------- deposits (§5.5)

export type DepositProductCode = "REGULAR_FD" | "TAX_SAVER_FD" | "RECURRING";
export type InterestPayout = "CUMULATIVE" | "QUARTERLY";
export type DepositStatus = "ACTIVE" | "MATURED" | "CLOSED_PREMATURE";

export interface DepositProductInfo {
  /** Includes "SWEEP_FD" (available: false). */
  code: DepositProductCode | "SWEEP_FD";
  name: string;
  payoutOptions: InterestPayout[];
  minAmountPaise: number;
  maxAmountPaise: number | null;
  tenureText: string;
  rateText: string;
  prematureAllowed: boolean;
  available: boolean;
  unavailableReason: string | null;
}

export interface DepositRateSlab {
  product: DepositProductCode;
  fromDays?: number;
  toDays?: number;
  fromMonths?: number;
  toMonths?: number;
  rateBps: number;
}

export interface DepositQuoteRequest {
  product: DepositProductCode;
  payout?: InterestPayout;
  /** FD */
  amountPaise?: number;
  /** RD */
  instalmentPaise?: number;
  tenureMonths: number;
  /** FD only */
  tenureDays?: number;
}

export interface DepositQuote {
  rateBps: number;
  openedOn: string;
  maturityDate: string;
  /** QUARTERLY payout: = principal (interest is paid out along the way). */
  projectedMaturityPaise: number;
  projectedInterestPaise: number;
  quarterlyPayoutEstimatePaise: number | null;
  taxSaverRemainingThisFyPaise: number | null;
}

export interface DepositSummary {
  id: string;
  depositNumber: string;
  product: DepositProductCode;
  productName: string;
  payout: InterestPayout;
  rateBps: number;
  principalPaise: number;
  paidInPaise: number;
  instalmentPaise: number | null;
  progress: { done: number; total: number; unit: "months" | "days" | "instalments" };
  openedOn: string;
  maturityDate: string;
  projectedMaturityPaise: number;
  status: DepositStatus;
}

export interface DepositsList {
  summary: {
    fixedCount: number;
    recurringCount: number;
    principalInvestedPaise: number;
    maturityValuePaise: number;
    averageRateBps: number;
    nextMaturityDate: string | null;
    interestEarnedPaise: number;
  };
  items: DepositSummary[];
}

export interface DepositDetail extends DepositSummary {
  linkedAccount: { id: string; accountNumberMasked: string };
  accruedInterestPaise: number;
  interestCreditedPaise: number;
  interestPaidOutPaise: number;
  prematureAllowed: boolean;
  lockedUntil: string | null;
  closedOn: string | null;
  closingPayoutPaise: number | null;
  instalments: { seq: number; dueDate: string; amountPaise: number; status: "SCHEDULED" | "OVERDUE" | "PAID" | "FORFEITED" }[] | null;
  transactions: ActivityItem[];
}

export interface OpenDepositRequest {
  product: DepositProductCode;
  payout?: InterestPayout;
  amountPaise?: number;
  instalmentPaise?: number;
  tenureMonths: number;
  tenureDays?: number;
  fundingAccountId: string;
}

export interface PrematureQuote {
  asOf: string;
  daysHeld: number;
  appliedRateBps: number;
  recomputedInterestPaise: number;
  interestAlreadyCreditedPaise: number;
  interestAlreadyPaidOutPaise: number;
  payoutPaise: number;
}

export interface PrematureResult {
  depositId: string;
  payoutPaise: number;
  creditedToAccountMasked: string;
}

// ---------------------------------------------------------------- client

const json = (method: string, body?: unknown, headers: Record<string, string> = {}): RequestInit => ({
  method,
  body: body === undefined ? undefined : JSON.stringify(body),
  headers,
});

const idem = (key: string) => ({ "Idempotency-Key": key });

const qs = (params: Record<string, string | number | boolean | undefined>) => {
  const p = Object.entries(params).filter(([, v]) => v !== undefined && v !== "");
  return p.length ? `?${new URLSearchParams(p.map(([k, v]) => [k, String(v)])).toString()}` : "";
};

export interface ItemsPage<T> {
  items: T[];
  total: number;
}

export const products = {
  // §5.1
  summary: () => request<ProductsSummary>("/products/summary"),
  sandboxScore: () => request<SandboxScore>("/products/sandbox-score"),
  /** One key per confirm attempt; PIN fields only for CARD_PIN_CHANGE (never stored or logged). */
  confirmAction: <R>(id: string, body: { otp: string; newPin?: string; confirmPin?: string }, idempotencyKey = newIdempotencyKey()) =>
    request<ProductActionResult<R>>(`/product-actions/${id}/confirm`, json("POST", body, idem(idempotencyKey))),
  resendActionOtp: (id: string) =>
    request<{ otpExpiresAt: string | null; devOtp: string | null }>(`/product-actions/${id}/resend-otp`, json("POST")),

  cards: {
    products: () => request<CardProductInfo[]>("/cards/products"),
    demoMerchants: () => request<DemoMerchant[]>("/cards/demo-merchants"),
    list: (includeBlocked = false) => request<CardSummary[]>(`/cards${qs({ includeBlocked })}`),
    get: (id: string) => request<CardDetail>(`/cards/${id}`),
    transactions: (id: string, page = 1, pageSize = 20) =>
      request<ItemsPage<CardTransaction>>(`/cards/${id}/transactions${qs({ page, pageSize })}`),
    activity: (id: string, page = 1, pageSize = 20) =>
      request<ItemsPage<CardActivityItem>>(`/cards/${id}/activity${qs({ page, pageSize })}`),
    lock: (id: string) => request<CardDetail>(`/cards/${id}/lock`, json("POST")),
    unlock: (id: string) => request<CardDetail>(`/cards/${id}/unlock`, json("POST")),
    updateControls: (id: string, patch: ControlsPatch) => request<CardDetail>(`/cards/${id}/controls`, json("PATCH", patch)),
    /** Generate the key once per user action and reuse it on retry. */
    block: (id: string, reason: BlockReason, idempotencyKey: string) =>
      request<{ blockedCardId: string; replacement: CardDetail }>(`/cards/${id}/block`, json("POST", { reason }, idem(idempotencyKey))),
    requestPinChange: (id: string, idempotencyKey: string) =>
      request<ProductActionCreated>(`/cards/${id}/pin/request`, json("POST", undefined, idem(idempotencyKey))),
    simulatePurchase: (id: string, body: SimulatePurchaseRequest, idempotencyKey: string) =>
      request<SimulatePurchaseResult>(`/cards/${id}/simulate-purchase`, json("POST", body, idem(idempotencyKey))),
    statements: (id: string) => request<CardStatement[]>(`/cards/${id}/statements`),
    downloadStatement: (id: string, statementId: string) =>
      download(`/cards/${id}/statements/${statementId}.pdf`, "card-statement.pdf"),
    apply: (body: CardApplicationRequest, idempotencyKey: string) =>
      request<ApplicationSummary>("/cards/applications", json("POST", body, idem(idempotencyKey))),
  },

  applications: {
    list: () => request<ApplicationSummary[]>("/applications"),
    get: (id: string) => request<ApplicationSummary>(`/applications/${id}`),
  },

  loans: {
    products: () => request<LoanProduct[]>("/loans/products"),
    preApproved: () => request<PreApprovedOffer>("/loans/pre-approved"),
    emi: (p: { amountPaise: number; tenureMonths: number; rateBps: number }) => request<EmiResult>(`/loans/emi${qs(p)}`),
    eligibility: (p: { productCode: LoanProductCode; monthlyIncomePaise: number; tenureMonths: number }) =>
      request<Eligibility>(`/loans/eligibility${qs(p)}`),
    acceptPreApproved: (body: { amountPaise: number; tenureMonths: number; disbursalAccountId: string }, idempotencyKey: string) =>
      request<ProductActionCreated>("/loans/pre-approved", json("POST", body, idem(idempotencyKey))),
    apply: (body: LoanApplicationRequest, idempotencyKey: string) =>
      request<ApplicationSummary>("/loans/applications", json("POST", body, idem(idempotencyKey))),
    list: () => request<LoanSummary[]>("/loans"),
    get: (id: string) => request<LoanDetail>(`/loans/${id}`),
    schedule: (id: string) => request<{ rows: LoanScheduleRow[] }>(`/loans/${id}/schedule`),
    repayments: (id: string, page = 1, pageSize = 20) =>
      request<ItemsPage<LoanRepayment>>(`/loans/${id}/repayments${qs({ page, pageSize })}`),
    foreclosureQuote: (id: string) => request<ForeclosureQuote>(`/loans/${id}/foreclosure-quote`),
    foreclose: (id: string, fromAccountId: string, idempotencyKey: string) =>
      request<ProductActionCreated>(`/loans/${id}/foreclose`, json("POST", { fromAccountId }, idem(idempotencyKey))),
  },

  deposits: {
    products: () => request<DepositProductInfo[]>("/deposits/products"),
    rates: () => request<DepositRateSlab[]>("/deposits/rates"),
    quote: (q: DepositQuoteRequest) => request<DepositQuote>(`/deposits/quote${qs({ ...q })}`),
    list: () => request<DepositsList>("/deposits"),
    get: (id: string) => request<DepositDetail>(`/deposits/${id}`),
    open: (body: OpenDepositRequest, idempotencyKey: string) =>
      request<ProductActionCreated>("/deposits", json("POST", body, idem(idempotencyKey))),
    prematureQuote: (id: string) => request<PrematureQuote>(`/deposits/${id}/premature-quote`),
    withdraw: (id: string, idempotencyKey: string) =>
      request<ProductActionCreated>(`/deposits/${id}/premature-withdrawal`, json("POST", {}, idem(idempotencyKey))),
  },
};
