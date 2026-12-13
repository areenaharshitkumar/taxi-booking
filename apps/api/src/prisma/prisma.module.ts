import { Global, Module } from '@nestjs/common';
import { PlatformDb } from './platform-db.service';
import { PrismaService } from './prisma.service';

/**
 * Two database clients (ADR-0013):
 *   PrismaService - role taxi_app, used ONLY through TenantDb (RLS-scoped tenant transactions)
 *   PlatformDb    - role taxi_platform, platform data only
 */
@Global()
@Module({ providers: [PrismaService, PlatformDb], exports: [PrismaService, PlatformDb] })
export class PrismaModule {}
