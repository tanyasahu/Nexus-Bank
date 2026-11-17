import { IsEmail, IsOptional, IsString, ValidateIf } from 'class-validator';

export class ForgotPasswordDto {
  @ValidateIf((dto) => !dto.mobile)
  @IsEmail()
  email?: string;

  @ValidateIf((dto) => !dto.email)
  @IsString()
  mobile?: string;
}
