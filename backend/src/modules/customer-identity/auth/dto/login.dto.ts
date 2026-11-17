import { IsNotEmpty, IsString } from 'class-validator';

export class LoginDto {
  @IsString()
  @IsNotEmpty()
  customerIdOrMobile!: string;

  @IsString()
  @IsNotEmpty()
  password!: string;
}
