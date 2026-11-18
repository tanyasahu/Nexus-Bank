import { Application, ApplicationType, Prisma } from '@prisma/client';

/**
 * Type-specific approval (TD §5.6). LoansModule registers LOAN (disburse in
 * the same tx → DISBURSED); CardsModule registers CREDIT_CARD (issue the card
 * + joining fee → APPROVED). ApplicationAdminService owns locking, state
 * checks, note, idempotency and audit.
 *
 *   @Inject(APPLICATION_APPROVERS) approvers: Registry<ApplicationApprover>
 */
export const APPLICATION_APPROVERS = 'APPLICATION_APPROVERS';

export interface ApproveInput {
  creditLimitPaise?: number;
  now: Date;
}

export interface ApproveOutcome {
  /** Final status written to the application. */
  status: 'APPROVED' | 'DISBURSED';
  /** Extra application columns, e.g. { loanId, disbursedAt } or { cardId, approvedLimitPaise }. */
  data: Prisma.ApplicationUncheckedUpdateInput;
  /** Merged into the APPLICATION_APPROVED audit metadata (e.g. { creditLimitPaise }). */
  auditMetadata?: Record<string, unknown>;
  /** Notifications / system audit after commit. */
  afterCommit?: () => Promise<void>;
}

export interface ApplicationApprover {
  type: ApplicationType;
  /** Take the per-customer advisory lock before the application row (cards: CARD_EXISTS). */
  customerLock: boolean;
  /** Runs inside the decision tx after the application row is locked and checked. */
  approve(tx: Prisma.TransactionClient, app: Application, input: ApproveInput): Promise<ApproveOutcome>;
}
