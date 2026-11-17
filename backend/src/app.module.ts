import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { PrismaModule } from './prisma/prisma.module';
import { AuthModule } from './modules/customer-identity/auth/auth.module';
import { RegistrationModule } from './modules/customer-identity/registration/registration.module';
import { VerificationModule } from './modules/customer-identity/verification/verification.module';
import { KycModule } from './modules/customer-identity/kyc/kyc.module';
import { KycAdminModule } from './modules/customer-identity/kyc-admin/kyc-admin.module';
import { AdminRbacModule } from './modules/customer-identity/admin-rbac/admin-rbac.module';
import { ActivationModule } from './modules/customer-identity/activation/activation.module';
import { AuditModule } from './modules/customer-identity/audit/audit.module';
import { SessionMiddleware } from './modules/customer-identity/common/middleware/session.middleware';
import { EventEmitterModule } from '@nestjs/event-emitter';
import { BankingModule } from './modules/banking/banking.module';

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
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(SessionMiddleware).forRoutes('*');
  }
}
