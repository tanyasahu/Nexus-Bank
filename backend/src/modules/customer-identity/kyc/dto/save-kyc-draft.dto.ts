import { IsNotEmpty, IsObject, IsOptional, IsString } from 'class-validator';

/**
 * `step` is the frontend's current step label ("1".."5" — see
 * app/onboarding/kyc/[step]/page.tsx) — stored as-is for resume purposes,
 * not validated against a fixed enum, since the frontend owns the step
 * sequence (same approach as registration/dto/save-draft.dto.ts).
 */
export class SaveKycDraftDto {
  @IsString()
  @IsNotEmpty()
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
