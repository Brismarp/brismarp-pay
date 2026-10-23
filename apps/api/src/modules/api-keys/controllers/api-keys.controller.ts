import { Body, Controller, Delete, Get, Param, Post, Req, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { CompanyRolesGuard } from '../../auth/guards/company-roles.guard';
import { CompanyRoles } from '../../auth/guards/company-roles.decorator';
import { RequireOperationalCompany } from '../../auth/guards/require-operational-company.decorator';
import { ApiKeysService } from '../services/api-keys.service';
import { CreateApiKeyDto } from '../dtos/create-api-key.dto';

type CompanyRequest = { companyContext?: { role?: string } };

/**
 * Rotas administrativas de API Keys (OWNER/ADMIN/DEVELOPER).
 * O segredo completo só é devolvido na geração ou rotação.
 * DEVELOPER só emite e gerencia chaves de SANDBOX (ver ApiKeysService).
 */
@Controller('companies/:companyId/api-keys')
@UseGuards(JwtAuthGuard, CompanyRolesGuard)
export class ApiKeysController {
  constructor(private readonly apiKeysService: ApiKeysService) {}

  @Post()
  @CompanyRoles('OWNER', 'ADMIN', 'DEVELOPER')
  @RequireOperationalCompany()
  create(@Param('companyId') companyId: string, @Body() dto: CreateApiKeyDto, @Req() req: CompanyRequest) {
    return this.apiKeysService.generate(companyId, dto, req.companyContext?.role);
  }

  @Get()
  @CompanyRoles('OWNER', 'ADMIN', 'DEVELOPER', 'VIEWER')
  list(@Param('companyId') companyId: string) {
    return this.apiKeysService.list(companyId);
  }

  @Delete(':apiKeyId')
  @CompanyRoles('OWNER', 'ADMIN', 'DEVELOPER')
  revoke(@Param('companyId') companyId: string, @Param('apiKeyId') apiKeyId: string, @Req() req: CompanyRequest) {
    return this.apiKeysService.revoke(companyId, apiKeyId, req.companyContext?.role);
  }

  @Post(':apiKeyId/rotate')
  @CompanyRoles('OWNER', 'ADMIN', 'DEVELOPER')
  @RequireOperationalCompany()
  rotate(@Param('companyId') companyId: string, @Param('apiKeyId') apiKeyId: string, @Req() req: CompanyRequest) {
    return this.apiKeysService.rotate(companyId, apiKeyId, req.companyContext?.role);
  }
}
