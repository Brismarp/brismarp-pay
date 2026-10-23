import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { PlatformRolesController } from './platform-roles.controller';
import { PlatformRolesGuard } from './platform-roles.guard';
import { PlatformRolesService } from './platform-roles.service';

@Module({
  imports: [AuthModule],
  controllers: [PlatformRolesController],
  providers: [PlatformRolesService, PlatformRolesGuard],
  exports: [PlatformRolesService, PlatformRolesGuard],
})
export class PlatformRolesModule {}
