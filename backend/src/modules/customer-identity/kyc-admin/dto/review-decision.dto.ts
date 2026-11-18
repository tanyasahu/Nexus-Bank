import { Transform } from 'class-transformer';
import { IsOptional, IsString, Length, MaxLength } from 'class-validator';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

export class ApproveDto {
  @IsString()
  @IsOptional()
  @MaxLength(500)
  note?: string;
}

export class RejectDto {
  @Transform(trim)
  @IsString()
  @Length(3, 500)
  reason!: string;
}

export class RequestInfoDto {
  @Transform(trim)
  @IsString()
  @Length(3, 500)
  note!: string;
}
