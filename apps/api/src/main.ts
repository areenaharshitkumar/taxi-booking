import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { configureApp, SWAGGER_PATH } from './bootstrap';
import { loadConfig, loadRootEnvFile } from './config/env';

async function bootstrap(): Promise<void> {
  loadRootEnvFile();
  const config = loadConfig();

  const app = await NestFactory.create(AppModule.register(config));
  configureApp(app, config);
  await app.listen(config.API_PORT, config.API_HOST);

  const base = `http://${config.API_HOST === '127.0.0.1' ? 'localhost' : config.API_HOST}:${config.API_PORT}`;
  const logger = new Logger('Bootstrap');
  logger.log(`API running: ${base}/api/v1/health`);
  if (config.SWAGGER_ENABLED) {
    logger.log(`API docs:    ${base}/${SWAGGER_PATH}`);
  }
}

bootstrap().catch((error: unknown) => {
  console.error('API failed to start.');
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
