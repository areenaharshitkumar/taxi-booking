import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { CategoriesService } from './categories.service';
import {
  FleetController,
  VehicleCategoriesController,
  VehicleDocumentsController,
  VehiclesController,
} from './fleet.controller';
import { FleetLimits } from './fleet-rules';
import { VehiclesService } from './vehicles.service';

/** Vehicle categories, vehicles and their documents (Phase 7, ADR-0016). Plan module "fleet". */
@Module({
  imports: [AuthModule],
  controllers: [
    VehicleCategoriesController,
    VehiclesController,
    VehicleDocumentsController,
    FleetController,
  ],
  providers: [CategoriesService, VehiclesService, FleetLimits],
  exports: [FleetLimits],
})
export class FleetModule {}
