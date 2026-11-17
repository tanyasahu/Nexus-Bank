import { IsEmail, IsIn, IsNotEmpty, IsOptional, IsString } from 'class-validator';

/**
 * Draft create/update — idempotent per draft, keyed by email+mobile until a
 * real draft id scheme is introduced. Autosave after each completed step
 * (ADR-0006 §1), not every keystroke.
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
  @IsIn(['CONTACT', 'PASSWORD', 'CONSENT'])
  step!: string;
}
