import { Global, Module } from '@nestjs/common';
import { SubscriptionCheckService } from './subscription-check.service';

/** The daily subscription check (ADR-0014 §7). Run by the worker; available in the API for tests. */
@Global()
@Module({ providers: [SubscriptionCheckService], exports: [SubscriptionCheckService] })
export class SubscriptionsModule {}
