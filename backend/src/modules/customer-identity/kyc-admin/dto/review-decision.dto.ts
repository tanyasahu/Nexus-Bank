import { IsNotEmpty, IsOptional, IsString } from 'class-validator';

export class ApproveDto {
  @IsString()
  @IsOptional()
  note?: string;
}

export class RejectDto {
  @IsString()
  @IsNotEmpty()
  reason!: string;
}

export class RequestInfoDto {
  @IsString()
  @IsNotEmpty()
  note!: string;
}
