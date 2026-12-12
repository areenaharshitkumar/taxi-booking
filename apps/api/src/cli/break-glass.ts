/**
 * BREAK-GLASS (FR-AUTH-14b): resets a Super Admin's 2-step login when their phone AND all recovery
 * codes are lost. Server command line only; there is no web endpoint for this on purpose.
 *
 *   npm run admin:break-glass -- --email someone@example.com --confirm
 *
 * It ends all their sessions, writes an audit-log entry and emails every Super Admin.
 * The admin then sets up 2-step login again at the next login. Procedure: docs/RUNBOOK_BREAK_GLASS.md
 */
import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../app.module';
import { PlatformAuthService } from '../auth/platform/platform-auth.service';
import { loadConfig, loadRootEnvFile } from '../config/env';

function argument(name: string): string | undefined {
  const index = process.argv.indexOf(`--${name}`);
  return index === -1 ? undefined : process.argv[index + 1];
}

async function main(): Promise<void> {
  const email = argument('email')?.trim().toLowerCase();
  if (!email || !process.argv.includes('--confirm')) {
    console.error('Usage: npm run admin:break-glass -- --email <super-admin-email> --confirm');
    process.exit(2);
  }
  loadRootEnvFile();
  const config = loadConfig();
  const app = await NestFactory.createApplicationContext(AppModule.register(config), {
    logger: ['error', 'warn'],
  });
  try {
    const result = await app.get(PlatformAuthService).breakGlassReset(email);
    process.stdout.write(
      `2-step login reset for ${email}. Sessions ended. ${result.notified} Super Admin(s) notified by email.\n`,
    );
  } finally {
    await app.close();
  }
}

main().catch((error: unknown) => {
  console.error('Break-glass failed:', error instanceof Error ? error.message : error);
  process.exit(1);
});
