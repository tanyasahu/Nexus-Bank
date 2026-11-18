import { Module } from '@nestjs/common';
import { BankingModule } from '../../banking/banking.module';
import { AdminCustomerViewService } from './admin-customer.view';
import { CustomerStatusController } from './customer-status.controller';

/** Admin status route (TD §5.2). CustomerStatusService itself is provided and exported by BankingModule. */
@Module({
  imports: [BankingModule],
  controllers: [CustomerStatusController],
  providers: [AdminCustomerViewService],
  exports: [AdminCustomerViewService],
})
export class CustomerStatusModule {}
