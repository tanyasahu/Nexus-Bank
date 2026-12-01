import { IsNotEmpty, IsOptional, IsString } from 'class-validator';

/**
 * `token` is optional (Module 07 TD §4.4): keycloak mode ignores it, and
 * sandbox mode answers 400 "Invalid verification token." when it's missing.
 */
export class ConfirmEmailDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  token?: string;
}
