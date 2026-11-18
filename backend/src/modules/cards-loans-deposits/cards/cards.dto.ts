import { Type } from 'class-transformer';
import { IsBoolean, IsIn, IsInt, IsOptional, IsString, Length, Max, Min, ValidateNested } from 'class-validator';

export class LimitsPatchDto {
  @IsOptional() @IsInt() atmPaise?: number;
  @IsOptional() @IsInt() posPaise?: number;
  @IsOptional() @IsInt() onlinePaise?: number;
  @IsOptional() @IsInt() contactlessPaise?: number;
}

export class ControlsPatchDto {
  @IsOptional() @IsBoolean() onlineEnabled?: boolean;
  @IsOptional() @IsBoolean() internationalEnabled?: boolean;
  @IsOptional() @IsBoolean() contactlessEnabled?: boolean;
  @IsOptional() @ValidateNested() @Type(() => LimitsPatchDto) limits?: LimitsPatchDto;
}

export class BlockCardDto {
  @IsIn(['LOST', 'STOLEN', 'DAMAGED']) reason!: 'LOST' | 'STOLEN' | 'DAMAGED';
}

export class SimulatePurchaseDto {
  @IsString() @Length(2, 40) merchant!: string;
  @IsInt() @Min(100) @Max(100_000_000) amountPaise!: number;
  @IsIn(['ATM', 'POS', 'ONLINE', 'CONTACTLESS']) channel!: 'ATM' | 'POS' | 'ONLINE' | 'CONTACTLESS';
  @IsBoolean() international!: boolean;
}

export class CardApplicationDto {
  /** Any string: an unknown/unavailable product is a 422 PRODUCT_UNAVAILABLE, not a 400. */
  @IsString() productCode!: string;
  @IsIn(['SALARIED', 'SELF_EMPLOYED', 'STUDENT', 'OTHER']) employmentType!: 'SALARIED' | 'SELF_EMPLOYED' | 'STUDENT' | 'OTHER';
  @IsInt() @Min(100_000) monthlyIncomePaise!: number;
  /** Must be true; anything else is 422 CONSENT_REQUIRED. */
  @IsOptional() @IsBoolean() consent?: boolean;
}
