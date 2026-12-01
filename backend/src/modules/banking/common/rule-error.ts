import { HttpException, HttpStatus } from '@nestjs/common';

/**
 * A business-rule refusal (limit exceeded, insufficient funds, bad IFSC...).
 * Always 422 with a machine-readable `code` so the UI can show plain-language
 * text (technical-design.md §1).
 */
export class BankingRuleError extends HttpException {
  constructor(
    public readonly code: string,
    message: string,
    extra: Record<string, unknown> = {},
  ) {
    super(
      { statusCode: HttpStatus.UNPROCESSABLE_ENTITY, error: 'Unprocessable Entity', code, message, ...extra },
      HttpStatus.UNPROCESSABLE_ENTITY,
    );
  }
}

/** Ledger refusals caused by the customer's status (ADR-0029). */
export const FREEZE_CODES = ['DEBIT_FROZEN', 'ACCOUNT_FROZEN'] as const;

export const isFreezeError = (e: unknown): boolean => e instanceof BankingRuleError && (FREEZE_CODES as readonly string[]).includes(e.code);

/** Failure code stored on payments, EMI and RD attempts when a freeze stopped them (TD §2). */
export const ACCOUNT_RESTRICTED = 'ACCOUNT_RESTRICTED';
