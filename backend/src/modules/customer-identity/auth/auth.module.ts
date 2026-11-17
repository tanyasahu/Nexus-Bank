import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { KeycloakService } from './keycloak.service';

@Module({
  imports: [AuditModule],
  controllers: [AuthController],
  providers: [AuthService, KeycloakService],
  exports: [KeycloakService],
})
export class AuthModule {}
