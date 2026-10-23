import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { PlatformRolesModule } from '../platform-roles/platform-roles.module';
import { ChargeAccountingService } from './charge-accounting.service';
import { AdminLedgerController, CompanyBalancesController } from './gl.controllers';
import { GlReconciliationService } from './gl-reconciliation.service';
import { GlService } from './gl.service';

@Module({
  imports: [AuthModule, PlatformRolesModule],
  controllers: [CompanyBalancesController, AdminLedgerController],
  providers: [GlService, ChargeAccountingService, GlReconciliationService],
  exports: [GlService, ChargeAccountingService, GlReconciliationService],
})
export class GlModule {}
