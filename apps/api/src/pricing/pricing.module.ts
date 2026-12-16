import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { PricingSettingsService, TaxConfigService } from './company-pricing.service';
import {
  PricingRulesController,
  PricingSettingsController,
  QuotesController,
  RoutesController,
  TaxConfigController,
} from './pricing.controller';
import { PricingRulesService } from './pricing-rules.service';
import { QuotesService } from './quotes.service';
import { RoutesService } from './routes.service';

/**
 * Company pricing settings, pricing rules and versions, GST, the route table and the staff fare calculator
 * (Phase 8, ADR-0017). Plan module "pricing"; the calculator also needs "bookings" (quote.create).
 */
@Module({
  imports: [AuthModule],
  controllers: [
    PricingSettingsController,
    PricingRulesController,
    TaxConfigController,
    RoutesController,
    QuotesController,
  ],
  providers: [
    PricingSettingsService,
    PricingRulesService,
    TaxConfigService,
    RoutesService,
    QuotesService,
  ],
})
export class PricingModule {}
