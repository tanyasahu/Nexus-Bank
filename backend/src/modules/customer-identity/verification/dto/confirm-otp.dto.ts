import { IsNotEmpty, IsString, IsUUID } from 'class-validator';

export class SendOtpDto {
  @IsUUID()
  customerId!: string;
}

export class ConfirmOtpDto {
  @IsUUID()
  customerId!: string;

  @IsString()
  @IsNotEmpty()
  otp!: string;
}
