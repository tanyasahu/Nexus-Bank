import { IsEmail, IsNotEmpty, IsString, MinLength } from 'class-validator';

export class SubmitRegistrationDto {
  @IsEmail()
  email!: string;

  @IsString()
  @IsNotEmpty()
  mobile!: string;

  @IsString()
  @IsNotEmpty()
  firstName!: string;

  @IsString()
  @IsNotEmpty()
  lastName!: string;

  @IsString()
  @MinLength(8)
  password!: string;

  @IsNotEmpty({ message: 'Consent is required to complete registration.' })
  consentAccepted!: boolean;
}
