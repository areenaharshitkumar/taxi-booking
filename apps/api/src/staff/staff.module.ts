import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { RolePermissionsService } from './role-permissions.service';
import { StaffController } from './staff.controller';
import { StaffService } from './staff.service';

/** Staff and role permissions of a company (Phase 6, ADR-0015 §4–5). */
@Module({
  imports: [AuthModule],
  controllers: [StaffController],
  providers: [StaffService, RolePermissionsService],
})
export class StaffModule {}
