import { IsNotEmpty, IsString } from 'class-validator';

export class ConfirmOtpDto {
  @IsString()
  @IsNotEmpty()
  otp!: string;
}
