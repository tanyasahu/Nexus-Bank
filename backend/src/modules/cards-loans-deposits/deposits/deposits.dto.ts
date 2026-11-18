import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsUUID, Max, Min } from 'class-validator';

const MAX_PAISE = 10_000_000_000_000; // ₹1,000 crore — a JSON-safe sanity bound, not a product rule

export class DepositQuoteDto {
  @IsIn(['REGULAR_FD', 'TAX_SAVER_FD', 'RECURRING']) product!: 'REGULAR_FD' | 'TAX_SAVER_FD' | 'RECURRING';
  @IsOptional() @IsIn(['CUMULATIVE', 'QUARTERLY']) payout?: 'CUMULATIVE' | 'QUARTERLY';
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(MAX_PAISE) amountPaise?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(MAX_PAISE) instalmentPaise?: number;
  @Type(() => Number) @IsInt() @Min(0) @Max(1200) tenureMonths!: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(3653) tenureDays?: number;
}

export class OpenDepositDto extends DepositQuoteDto {
  @IsUUID() fundingAccountId!: string;
}

export class EmptyDto {}
