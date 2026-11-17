import { IsBoolean, IsEmail, IsNotEmpty, IsOptional, IsString } from 'class-validator';

/**
 * Draft create/update — idempotent per draft, keyed by email+mobile until a
 * real draft id scheme is introduced. Autosave after each completed step
 * (ADR-0006 §1), not every keystroke.
 *
 * `step` is whatever the frontend's current step label is (the register
 * page uses "1"/"2") — stored as-is on `Customer.registrationStep` for
 * resume purposes; this backend does not enforce a fixed enum of step
 * names since the frontend owns the step sequence/labels.
 */
export class SaveDraftDto {
  @IsEmail()
  email!: string;

  @IsString()
  @IsNotEmpty()
  mobile!: string;

  @IsString()
  @IsOptional()
  firstName?: string;

  @IsString()
  @IsOptional()
  lastName?: string;

  @IsString()
  @IsNotEmpty()
  step!: string;

  // Not persisted until submit() (no consent column on a draft row) —
  // accepted here only so step-2 autosave payloads don't get rejected by
  // the whitelist validation pipe.
  @IsBoolean()
  @IsOptional()
  consentAccepted?: boolean;
}
