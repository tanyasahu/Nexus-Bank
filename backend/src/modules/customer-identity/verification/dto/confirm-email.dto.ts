import { IsNotEmpty, IsString, IsUUID } from 'class-validator';

export class SendEmailDto {
  @IsUUID()
  customerId!: string;
}

export class ConfirmEmailDto {
  @IsUUID()
  customerId!: string;

  @IsString()
  @IsNotEmpty()
  token!: string;
}
