import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { KeycloakClient } from './keycloak.client';
import { KeycloakIdentityProvider, KeycloakService } from './keycloak.service';

@Module({
  imports: [AuditModule],
  controllers: [AuthController],
  providers: [AuthService, KeycloakService, KeycloakIdentityProvider, KeycloakClient],
  exports: [KeycloakService, KeycloakIdentityProvider, KeycloakClient],
})
export class AuthModule {}
