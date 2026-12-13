import {
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { type Job, Queue, Worker } from 'bullmq';
import Redis from 'ioredis';
import { APP_CONFIG, type AppConfig } from '../config/env';
import {
  SUBSCRIPTION_CHECK_JOB,
  SubscriptionCheckService,
} from '../subscriptions/subscription-check.service';

/** Queue of platform-wide background jobs. Keys live under the "p:" (platform) prefix of 07 §3. */
export const PLATFORM_QUEUE = 'platform';
export const QUEUE_PREFIX = 'p:bull';
/** How often the worker looks whether the daily check is due (ADR-0014 §8). */
export const TICK_EVERY_MS = 5 * 60_000;
export const TICK_SCHEDULER_ID = 'subscription-check-tick';

/**
 * Runs in the WORKER process only (src/worker.ts), never in the API: registers the 5-minute tick with BullMQ
 * and processes it. BullMQ makes sure one tick is handled by one worker, retries a failed tick, and keeps the
 * schedule in Redis.
 */
@Injectable()
export class PlatformQueueWorker implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger('Worker');
  private connection?: Redis;
  private queue?: Queue;
  private worker?: Worker;

  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly subscriptions: SubscriptionCheckService,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    // BullMQ needs blocking commands without a retry limit on its connection.
    this.connection = new Redis(this.config.REDIS_URL, { maxRetriesPerRequest: null });
    const options = { connection: this.connection, prefix: QUEUE_PREFIX };
    this.queue = new Queue(PLATFORM_QUEUE, options);
    await this.queue.upsertJobScheduler(
      TICK_SCHEDULER_ID,
      { every: TICK_EVERY_MS },
      {
        name: SUBSCRIPTION_CHECK_JOB,
        opts: {
          removeOnComplete: 100,
          removeOnFail: 500,
          attempts: 3,
          backoff: { type: 'exponential', delay: 30_000 },
        },
      },
    );
    this.worker = new Worker(PLATFORM_QUEUE, (job) => this.process(job), {
      ...options,
      concurrency: 1,
    });
    this.worker.on('failed', (job, error) => {
      this.logger.error(`Job ${job?.name ?? '?'} failed: ${error.message}`, error.stack);
    });
    this.logger.log(
      `Worker running: subscription check looked at every ${TICK_EVERY_MS / 60_000} minutes`,
    );
  }

  async process(job: Job): Promise<unknown> {
    if (job.name === SUBSCRIPTION_CHECK_JOB) return this.subscriptions.tick();
    throw new Error(`Unknown job "${job.name}"`);
  }

  async onApplicationShutdown(): Promise<void> {
    await this.worker?.close();
    await this.queue?.close();
    if (this.connection && this.connection.status !== 'end') await this.connection.quit();
  }
}
