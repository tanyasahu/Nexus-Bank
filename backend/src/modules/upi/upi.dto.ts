import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsPositive, IsString, IsUUID, Matches, Max, MaxLength, Min } from 'class-validator';

/** Request bodies for the Module 08 UPI API (technical-design §5). */

export class SetHandleAccountDto {
  @IsUUID() accountId!: string;
}

export class PinStartDto {
  @IsUUID() accountId!: string;
  @IsString() @Matches(/^\d{4}$/, { message: 'Enter the last 4 digits of your debit card.' }) cardLast4!: string;
  @Type(() => Number) @IsInt() @Min(1) @Max(12) expiryMonth!: number;
  @Type(() => Number) @IsInt() @Min(0) @Max(2100) expiryYear!: number;
}

export class PinSetDto {
  @IsString() @MaxLength(100) challengeId!: string;
  @IsString() @Matches(/^\d{6}$/, { message: 'Enter the 6-digit code.' }) otp!: string;
  @IsString() @Matches(/^\d{6}$/, { message: 'Enter a 6-digit UPI PIN.' }) pin!: string;
}

export class CreateUpiPaymentDto {
  @IsString() fromAccountId!: string;
  @IsString() @MaxLength(80) payee!: string;
  @Type(() => Number) @IsInt() @IsPositive() amountPaise!: number;
  @IsOptional() @IsString() @MaxLength(60) note?: string;
  @IsIn(['MANUAL', 'QR']) source!: 'MANUAL' | 'QR';
}

export class AuthorizeUpiDto {
  @IsString() @Matches(/^\d{6}$/, { message: 'Enter your 6-digit UPI PIN.' }) pin!: string;
}

export class CreateCollectDto {
  @IsString() @MaxLength(80) payer!: string;
  @Type(() => Number) @IsInt() @IsPositive() amountPaise!: number;
  @IsOptional() @IsString() @MaxLength(60) note?: string;
  @IsOptional() @IsString() @MaxLength(80) requesterHandle?: string;
}

export class ApproveCollectDto {
  @IsString() fromAccountId!: string;
}
