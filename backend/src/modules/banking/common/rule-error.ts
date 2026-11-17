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
