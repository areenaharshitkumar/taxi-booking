import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { CategoriesService } from './categories.service';
import { DriverPortalService } from './driver-portal.service';
import {
  DriverPortalController,
  DriversController,
  DriverUnavailabilityController,
} from './drivers.controller';
import { DriversService } from './drivers.service';
import {
  FleetController,
  VehicleCategoriesController,
  VehicleDocumentsController,
  VehiclesController,
} from './fleet.controller';
import { FleetLimits } from './fleet-rules';
import { VehiclesService } from './vehicles.service';

/**
 * Vehicle categories, vehicles, documents, drivers, leave and the driver area (Phase 7, ADR-0016).
 * Plan module "fleet"; the driver area needs "portals".
 */
@Module({
  imports: [AuthModule],
  controllers: [
    VehicleCategoriesController,
    VehiclesController,
    VehicleDocumentsController,
    FleetController,
    DriversController,
    DriverUnavailabilityController,
    DriverPortalController,
  ],
  providers: [CategoriesService, VehiclesService, DriversService, DriverPortalService, FleetLimits],
  exports: [FleetLimits],
})
export class FleetModule {}
