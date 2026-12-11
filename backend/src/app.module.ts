import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { PrismaModule } from './prisma/prisma.module';
import { AuthModule } from './modules/customer-identity/auth/auth.module';
import { RegistrationModule } from './modules/customer-identity/registration/registration.module';
import { VerificationModule } from './modules/customer-identity/verification/verification.module';
import { KycModule } from './modules/customer-identity/kyc/kyc.module';
import { KycAdminModule } from './modules/customer-identity/kyc-admin/kyc-admin.module';
import { AdminRbacModule } from './modules/customer-identity/admin-rbac/admin-rbac.module';
import { CustomerStatusModule } from './modules/customer-identity/customer-status/customer-status.module';
import { AdminUsersModule } from './modules/admin-console/users/admin-users.module';
import { AuditLogModule } from './modules/admin-console/audit/audit-log.module';
import { AdminConsoleModule } from './modules/admin-console/admin-console.module';
import { ActivationModule } from './modules/customer-identity/activation/activation.module';
import { AuditModule } from './modules/customer-identity/audit/audit.module';
import { SessionMiddleware } from './modules/customer-identity/common/middleware/session.middleware';
import { EventEmitterModule } from '@nestjs/event-emitter';
import { BankingModule } from './modules/banking/banking.module';
import { LoansModule } from './modules/cards-loans-deposits/loans/loans.module';
import { CardsModule } from './modules/cards-loans-deposits/cards/cards.module';
import { DepositsModule } from './modules/cards-loans-deposits/deposits/deposits.module';
import { ProductsModule } from './modules/cards-loans-deposits/products/products.module';
import { UpiModule } from './modules/upi/upi.module';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    EventEmitterModule.forRoot(),
    BankingModule,
    PrismaModule,
    AuditModule,
    ActivationModule,
    AuthModule,
    RegistrationModule,
    VerificationModule,
    KycModule,
    KycAdminModule,
    AdminRbacModule,
    CustomerStatusModule,
    AdminUsersModule,
    AuditLogModule,
    AdminConsoleModule,
    LoansModule, // before Deposits: loans.collectDue registers ahead of RD collection (TD §6)
    CardsModule,
    DepositsModule,
    ProductsModule,
    UpiModule, // Module 08: simulated UPI (ADR-0043)
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(SessionMiddleware).forRoutes('*');
  }
}
