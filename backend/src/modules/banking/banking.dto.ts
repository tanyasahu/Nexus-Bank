import { Type } from 'class-transformer';
import { BANK_ACCOUNT_TYPES, BankAccountType } from './common/account-types';
import { IsBoolean, IsIn, IsInt, IsOptional, IsPositive, IsString, IsUUID, Matches, Max, MaxLength, Min } from 'class-validator';

const MODES = ['INTERNAL', 'NEFT', 'IMPS', 'RTGS'] as const;

export class OpenAccountDto {
  @IsIn([...BANK_ACCOUNT_TYPES])
  type!: BankAccountType;
}

export class PreferencesDto {
  @IsOptional() @IsBoolean() comfortMode?: boolean;
  @IsOptional() @IsBoolean() comfortPrompted?: boolean;
}

export class AddBeneficiaryDto {
  @IsIn(['INTERNAL', 'EXTERNAL']) kind!: 'INTERNAL' | 'EXTERNAL';
  @IsOptional() @IsString() @MaxLength(80) name?: string;
  @IsOptional() @IsString() @MaxLength(40) nickname?: string;
  @IsString() @Matches(/^[0-9 ]{6,24}$/, { message: 'Account number must contain only digits.' }) accountNumber!: string;
  @IsOptional() @IsString() @MaxLength(11) ifsc?: string;
}

/** One DTO for all payment kinds; the service enforces per-kind requirements. */
export class PaymentDto {
  @IsIn(['TRANSFER', 'UPI', 'BILL', 'CARD_BILL']) kind!: 'TRANSFER' | 'UPI' | 'BILL' | 'CARD_BILL';
  @IsString() fromAccountId!: string;
  @IsOptional() @IsString() beneficiaryId?: string;
  @IsOptional() @IsString() toOwnAccountId?: string;
  @IsOptional() @IsIn(MODES) mode?: (typeof MODES)[number];
  @IsOptional() @IsString() @MaxLength(80) upiId?: string;
  @IsOptional() @IsString() billerId?: string;
  @IsOptional() @IsString() @MaxLength(30) consumerNumber?: string;
  /** CARD_BILL only (required there, rejected for other kinds — checked in the controller). */
  @IsOptional() @IsUUID() cardId?: string;
  @Type(() => Number) @IsInt() @IsPositive() amountPaise!: number;
  @IsOptional() @IsString() @MaxLength(60) remarks?: string;
}

export class OtpDto {
  @IsString() @Matches(/^\d{6}$/, { message: 'Enter the 6-digit code.' }) otp!: string;
}

export class CreateScheduleDto {
  @IsString() fromAccountId!: string;
  @IsString() beneficiaryId!: string;
  @IsIn(MODES) mode!: (typeof MODES)[number];
  @Type(() => Number) @IsInt() @IsPositive() amountPaise!: number;
  @IsIn(['ONCE', 'MONTHLY', 'QUARTERLY']) frequency!: 'ONCE' | 'MONTHLY' | 'QUARTERLY';
  @IsString() @Matches(/^\d{4}-\d{2}-\d{2}$/) startDate!: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(120) runsTotal?: number;
  @IsOptional() @IsString() @MaxLength(60) remarks?: string;
}

export class UpdateScheduleDto {
  @IsOptional() @Type(() => Number) @IsInt() @IsPositive() amountPaise?: number;
  @IsOptional() @IsIn(['PAUSED', 'ACTIVE', 'CANCELLED']) status?: 'PAUSED' | 'ACTIVE' | 'CANCELLED';
}

export class AdvanceClockDto {
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(400) days?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(24 * 400) hours?: number;
}
