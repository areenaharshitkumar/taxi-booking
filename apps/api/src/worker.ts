import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { loadConfig, loadRootEnvFile } from './config/env';
import { WorkerModule } from './jobs/worker.module';

/**
 * The background worker (ADR-0014 §8): a separate process next to the API. Started by `npm run dev`
 * (development) or `node dist/worker.js` (production). Stop with Ctrl + C.
 */
async function bootstrap(): Promise<void> {
  loadRootEnvFile();
  const config = loadConfig();
  const app = await NestFactory.createApplicationContext(WorkerModule.register(config), {
    logger: ['log', 'warn', 'error'],
  });
  app.enableShutdownHooks();
  new Logger('Worker').log('Started. Stop with Ctrl + C.');
}

bootstrap().catch((error: unknown) => {
  console.error('Worker failed to start.');
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
