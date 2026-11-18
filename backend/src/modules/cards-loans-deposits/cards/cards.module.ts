import { Module } from '@nestjs/common';
import { BankingModule } from '../../banking/banking.module';
import { AuditModule } from '../../customer-identity/audit/audit.module';
import { ApplicationsModule } from '../applications/applications.module';
import { ProductActionsModule } from '../product-actions/product-actions.module';
import { CardApplicationsService } from './card-applications.service';
import { CardPinHandler } from './card-pin.handler';
import { CardPurchaseService } from './card-purchase.service';
import { CardStatementsService } from './card-statements.service';
import { CardsComingUp, CardsJobs, DebitCardIssuer } from './cards.jobs';
import { CardsController } from './cards.controller';
import { CardsService } from './cards.service';

/** Module 03 — Cards (cards-loans-deposits TD §5.2; ADR-0019, ADR-0020). */
@Module({
  imports: [BankingModule, AuditModule, ProductActionsModule, ApplicationsModule],
  controllers: [CardsController],
  providers: [CardsService, CardPurchaseService, CardStatementsService, CardPinHandler, CardApplicationsService, DebitCardIssuer, CardsJobs, CardsComingUp],
  exports: [CardsService, CardApplicationsService],
})
export class CardsModule {}
