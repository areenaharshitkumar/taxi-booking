import { Controller, Get, Logger, ServiceUnavailableException } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiProperty, ApiTags } from '@nestjs/swagger';
import type { HealthResponse } from '@taxi/shared';
import { Public } from '../auth/access.decorators';
import { PlatformDb } from '../prisma/platform-db.service';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.module';

class HealthResponseDto implements HealthResponse {
  @ApiProperty({ enum: ['ok'], example: 'ok' })
  status!: 'ok';

  @ApiProperty({ example: '2026-12-12T10:00:00.000Z', description: 'Server time (UTC, ISO-8601)' })
  timestamp!: string;
}

@ApiTags('health')
@Public()
@Controller('health')
export class HealthController {
  private readonly logger = new Logger('Health');

  constructor(
    private readonly prisma: PrismaService,
    private readonly platformDb: PlatformDb,
    private readonly redis: RedisService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'Liveness check: is the API process running?' })
  @ApiOkResponse({ type: HealthResponseDto })
  getHealth(): HealthResponse {
    return { status: 'ok', timestamp: new Date().toISOString() };
  }

  @Get('ready')
  @ApiOperation({
    summary: 'Readiness check: can the API reach the database and Redis? (503 if not, no details)',
  })
  @ApiOkResponse({ type: HealthResponseDto })
  async getReady(): Promise<HealthResponse> {
    try {
      // Both database roles must be able to connect (SELECT 1 touches no table, so RLS does not matter).
      await this.prisma.$queryRaw`SELECT 1`;
      await this.platformDb.$queryRaw`SELECT 1`;
      await this.redis.ping();
    } catch (error) {
      this.logger.error(
        'Readiness check failed',
        error instanceof Error ? error.stack : String(error),
      );
      throw new ServiceUnavailableException();
    }
    return { status: 'ok', timestamp: new Date().toISOString() };
  }
}
