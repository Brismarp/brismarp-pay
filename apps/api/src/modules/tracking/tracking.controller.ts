import { Body, Controller, Delete, Get, Param, Put, UseGuards } from '@nestjs/common';
import { IsBoolean, IsObject, IsOptional, IsString, MaxLength } from 'class-validator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CompanyRolesGuard } from '../auth/guards/company-roles.guard';
import { CompanyRoles } from '../auth/guards/company-roles.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { parseProvider } from './tracking-providers';
import { TrackingService } from './tracking.service';

export class SaveTrackingIntegrationDto {
  /** Conferido campo a campo no serviço, conforme a plataforma. */
  @IsOptional()
  @IsObject()
  settings?: Record<string, unknown>;

  /** Em branco mantém o token já salvo. */
  @IsOptional()
  @IsString()
  @MaxLength(500)
  secret?: string;

  @IsOptional()
  @IsBoolean()
  enabled?: boolean;
}

/** Pixels e UTMs da empresa. Só configuração nesta fase: nenhum evento é enviado. */
@Controller('companies/:companyId/tracking-integrations')
@UseGuards(JwtAuthGuard, CompanyRolesGuard)
export class TrackingController {
  constructor(private readonly tracking: TrackingService) {}

  @Get()
  @CompanyRoles('OWNER', 'ADMIN', 'DEVELOPER', 'VIEWER')
  list(@Param('companyId') companyId: string) {
    return this.tracking.list(companyId);
  }

  @Put(':provider')
  @CompanyRoles('OWNER', 'ADMIN', 'DEVELOPER')
  save(
    @Param('companyId') companyId: string,
    @Param('provider') provider: string,
    @Body() dto: SaveTrackingIntegrationDto,
    @CurrentUser() user: { id: string },
  ) {
    return this.tracking.save(companyId, parseProvider(provider), dto, user.id);
  }

  @Delete(':provider')
  @CompanyRoles('OWNER', 'ADMIN', 'DEVELOPER')
  remove(@Param('companyId') companyId: string, @Param('provider') provider: string, @CurrentUser() user: { id: string }) {
    return this.tracking.remove(companyId, parseProvider(provider), user.id);
  }
}
