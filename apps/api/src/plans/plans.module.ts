import { Global, Module } from '@nestjs/common';
import { PlanAccessService } from './plan-access.service';
import { TenantAccountController } from './tenant-account.controller';

/** Plans as seen by a company: module checks (AccessGuard), its own plan, audit log and support access. */
@Global()
@Module({
  controllers: [TenantAccountController],
  providers: [PlanAccessService],
  exports: [PlanAccessService],
})
export class PlansModule {}
