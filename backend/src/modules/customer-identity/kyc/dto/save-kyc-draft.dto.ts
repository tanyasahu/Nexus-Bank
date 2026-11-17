import { IsIn, IsObject, IsOptional, IsUUID } from 'class-validator';

export class SaveKycDraftDto {
  @IsUUID()
  customerId!: string;

  @IsIn(['PERSONAL_INFO', 'ADDRESS', 'DOCUMENTS', 'NOMINEE', 'REVIEW'])
  step!: string;

  @IsObject()
  @IsOptional()
  personalInfo?: Record<string, unknown>;

  @IsObject()
  @IsOptional()
  address?: Record<string, unknown>;

  @IsObject()
  @IsOptional()
  documents?: Record<string, unknown>;

  @IsObject()
  @IsOptional()
  nominee?: Record<string, unknown>;
}
