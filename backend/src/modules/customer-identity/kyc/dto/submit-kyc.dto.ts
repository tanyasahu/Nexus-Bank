import { IsUUID } from 'class-validator';

/** Finalizes whatever draft KycSubmission the customer has in progress. */
export class SubmitKycDto {
  @IsUUID()
  customerId!: string;
}
