import { Body, Controller, Get, Headers, Param, ParseUUIDPipe, Post, Query, UseGuards } from '@nestjs/common';
import { Type } from 'class-transformer';
import { Equals, IsBoolean, IsIn, IsInt, IsString, IsUUID, Length, Max, Min, IsOptional } from 'class-validator';
import { EmploymentType } from '@prisma/client';
import { CurrentCustomer } from '../../customer-identity/common/decorators/current-customer.decorator';
import { ActivatedGuard } from '../../customer-identity/common/guards/activated.guard';
import { IdempotencyService, requireIdempotencyKey } from '../../banking/common/idempotency.service';
import { LOAN_PRODUCT_CODES, LoanProductCode } from './loan-products';
import { LoansService } from './loans.service';

const EMPLOYMENT: EmploymentType[] = ['SALARIED', 'SELF_EMPLOYED', 'STUDENT', 'OTHER'];

export class EmiQuery {
  @Type(() => Number) @IsInt() @Min(100) @Max(100_000_000_000) amountPaise!: number;
  @Type(() => Number) @IsInt() @Min(1) @Max(360) tenureMonths!: number;
  @Type(() => Number) @IsInt() @Min(1) @Max(5_000) rateBps!: number;
}

export class EligibilityQuery {
  @IsIn(LOAN_PRODUCT_CODES) productCode!: LoanProductCode;
  @Type(() => Number) @IsInt() @Min(1) @Max(100_000_000_000) monthlyIncomePaise!: number;
  @Type(() => Number) @IsInt() tenureMonths!: number;
}

export class ApplyLoanDto {
  @IsIn(LOAN_PRODUCT_CODES) productCode!: LoanProductCode;
  @IsInt() amountPaise!: number;
  @IsInt() tenureMonths!: number;
  @IsString() @Length(3, 200) purpose!: string;
  @IsIn(EMPLOYMENT) employmentType!: EmploymentType;
  @IsInt() @Min(100_000) @Max(100_000_000_000) monthlyIncomePaise!: number;
  @IsUUID() disbursalAccountId!: string;
  /** Checked in the service → 422 CONSENT_REQUIRED (TD §5.3). */
  @IsBoolean() consent!: boolean;
}

export class PreApprovedDto {
  @IsInt() amountPaise!: number;
  @IsInt() tenureMonths!: number;
  @IsUUID() disbursalAccountId!: string;
}

export class ForecloseDto {
  @IsUUID() fromAccountId!: string;
}

export class PageQuery {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize?: number;
}

/** TD §5.4 (+ the loan submit of §5.3). Static routes are declared before `:id`. */
@Controller('loans')
@UseGuards(ActivatedGuard)
export class LoansController {
  constructor(
    private readonly loans: LoansService,
    private readonly idempotency: IdempotencyService,
  ) {}

  @Get('products')
  products() {
    return this.loans.products();
  }

  @Get('pre-approved')
  preApproved(@CurrentCustomer() customerId: string) {
    return this.loans.preApproved(customerId);
  }

  @Post('pre-approved')
  createPreApproved(@CurrentCustomer() customerId: string, @Body() dto: PreApprovedDto, @Headers('idempotency-key') idem?: string) {
    const key = requireIdempotencyKey(idem);
    return this.idempotency.run(customerId, key, 'loans/pre-approved', () => this.loans.createPreApproved(customerId, dto, key));
  }

  @Get('emi')
  emi(@Query() q: EmiQuery) {
    return this.loans.emi(q.amountPaise, q.tenureMonths, q.rateBps);
  }

  @Get('eligibility')
  eligibility(@CurrentCustomer() customerId: string, @Query() q: EligibilityQuery) {
    return this.loans.eligibility(customerId, q.productCode, q.monthlyIncomePaise, q.tenureMonths);
  }

  @Post('applications')
  apply(@CurrentCustomer() customerId: string, @Body() dto: ApplyLoanDto, @Headers('idempotency-key') idem?: string) {
    const key = requireIdempotencyKey(idem);
    return this.idempotency.run(customerId, key, 'loans/applications', () => this.loans.apply(customerId, dto, key));
  }

  @Get()
  list(@CurrentCustomer() customerId: string) {
    return this.loans.list(customerId);
  }

  @Get(':id')
  get(@CurrentCustomer() customerId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.loans.get(customerId, id);
  }

  @Get(':id/schedule')
  schedule(@CurrentCustomer() customerId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.loans.schedule(customerId, id);
  }

  @Get(':id/repayments')
  repayments(@CurrentCustomer() customerId: string, @Param('id', ParseUUIDPipe) id: string, @Query() q: PageQuery) {
    return this.loans.repayments(customerId, id, q.page ?? 1, q.pageSize ?? 20);
  }

  @Get(':id/foreclosure-quote')
  quote(@CurrentCustomer() customerId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.loans.foreclosureQuote(customerId, id);
  }

  @Post(':id/foreclose')
  foreclose(@CurrentCustomer() customerId: string, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ForecloseDto, @Headers('idempotency-key') idem?: string) {
    const key = requireIdempotencyKey(idem);
    return this.idempotency.run(customerId, key, `loans/${id}/foreclose`, () => this.loans.createForeclose(customerId, id, dto.fromAccountId, key));
  }
}
