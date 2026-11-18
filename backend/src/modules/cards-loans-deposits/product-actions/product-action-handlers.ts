import { Prisma, ProductAction, ProductActionKind } from '@prisma/client';

/**
 * Shared OTP-gated product actions (cards-loans-deposits TD §1 "OTP", §3.5,
 * §4.3; ADR-0025 §2). Cards, loans and deposits each register a handler for
 * their kinds; ProductActionsService owns the create / confirm / resend
 * protocol so the exactly-once rules live in one place.
 *
 *   @Inject(PRODUCT_ACTION_HANDLERS) handlers: Registry<ProductActionHandler>
 *   onModuleInit() { this.handlers.register(this) }
 */
export const PRODUCT_ACTION_HANDLERS = 'PRODUCT_ACTION_HANDLERS';

export interface ConfirmBody {
  otp: string;
  newPin?: string;
  confirmPin?: string;
}

export interface ProductActionHandler {
  kind: ProductActionKind;
  /** Take the per-customer advisory lock first (TD §4.2: DEPOSIT_OPEN, LOAN_PREAPPROVED). */
  customerLock: boolean;
  /**
   * Optional check run BEFORE the OTP is verified (CARD_PIN_CHANGE validates
   * the PINs, TD §4.3 step 3). Throw a BankingRuleError to refuse.
   */
  preValidate?(action: ProductAction, body: ConfirmBody): void;
  /**
   * Steps 4.5–4.6: lock the target entity, re-validate every rule against
   * the state now, and post through LedgerService in `tx`. Returns the
   * kind-specific `result` (stored verbatim). A BankingRuleError rolls back
   * and marks the action FAILED(<code>).
   */
  execute(tx: Prisma.TransactionClient, action: ProductAction, body: ConfirmBody): Promise<Record<string, unknown>>;
  /**
   * ADR-0037: the primary audit row(s) for the action, written in the SAME
   * transaction as execute(), so the change and its audit row commit together.
   */
  auditInTx?(tx: Prisma.TransactionClient, action: ProductAction, result: Record<string, unknown>): Promise<void>;
  /** Optional side effects after commit (notifications). Failures here are logged, not surfaced. */
  afterDone?(action: ProductAction, result: Record<string, unknown>): Promise<void>;
}
