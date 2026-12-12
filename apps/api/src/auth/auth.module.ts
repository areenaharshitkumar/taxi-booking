import { Module } from '@nestjs/common';
import { TenantResolverService } from '../tenancy/tenant-resolver.service';
import { AccessGuard } from './access.guard';
import { AccessTokenService } from './access-token.service';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { PasswordService } from './password/password.service';
import { PlatformAuthController } from './platform/platform-auth.controller';
import { PlatformAuthService } from './platform/platform-auth.service';
import { RolesService } from './roles.service';
import { SessionService } from './session.service';

@Module({
  controllers: [AuthController, PlatformAuthController],
  providers: [
    AccessGuard,
    AccessTokenService,
    AuthService,
    PasswordService,
    PlatformAuthService,
    RolesService,
    SessionService,
    TenantResolverService,
  ],
  exports: [
    AccessGuard,
    AuthService,
    PasswordService,
    PlatformAuthService,
    RolesService,
    SessionService,
    TenantResolverService,
  ],
})
export class AuthModule {}
