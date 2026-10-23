import { Body, Controller, Get, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { IsEnum, IsIn, IsInt, IsOptional, IsString, MaxLength } from 'class-validator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CompanyRolesGuard } from '../auth/guards/company-roles.guard';
import { CompanyRoles } from '../auth/guards/company-roles.decorator';
import { RequireOperationalCompany } from '../auth/guards/require-operational-company.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { AffiliationDecision, MarketplaceService, PRODUCT_CATEGORIES } from './marketplace.service';

enum AffiliationModeDto {
  AUTO = 'AUTO',
  APPROVAL = 'APPROVAL',
}

enum ProductStatusDto {
  DRAFT = 'DRAFT',
  PUBLISHED = 'PUBLISHED',
  ARCHIVED = 'ARCHIVED',
}

/** Formato e limites; as regras de negócio (faixas, https) ficam no serviço. */
export class CreateProductDto {
  @IsString() @MaxLength(120) name: string;
  @IsString() @MaxLength(2000) description: string;
  @IsIn([...PRODUCT_CATEGORIES]) category: string;
  @IsInt() priceCents: number;
  @IsOptional() @IsString() @MaxLength(500) coverUrl?: string | null;
  @IsOptional() @IsString() @MaxLength(500) salesPageUrl?: string | null;
  @IsInt() commissionBps: number;
  @IsEnum(AffiliationModeDto) affiliationMode: AffiliationModeDto;
}

export class UpdateProductDto {
  @IsOptional() @IsString() @MaxLength(120) name?: string;
  @IsOptional() @IsString() @MaxLength(2000) description?: string;
  @IsOptional() @IsIn([...PRODUCT_CATEGORIES]) category?: string;
  @IsOptional() @IsInt() priceCents?: number;
  @IsOptional() @IsString() @MaxLength(500) coverUrl?: string | null;
  @IsOptional() @IsString() @MaxLength(500) salesPageUrl?: string | null;
  @IsOptional() @IsInt() commissionBps?: number;
  @IsOptional() @IsEnum(AffiliationModeDto) affiliationMode?: AffiliationModeDto;
  @IsOptional() @IsEnum(ProductStatusDto) status?: ProductStatusDto;
}

export class DecideAffiliationDto {
  @IsIn(['APPROVE', 'REJECT', 'REVOKE']) decision: AffiliationDecision;
}

const READ_ROLES = ['OWNER', 'ADMIN', 'FINANCE', 'OPERATOR', 'DEVELOPER', 'VIEWER'] as const;

@Controller('companies/:companyId')
@UseGuards(JwtAuthGuard, CompanyRolesGuard)
export class MarketplaceController {
  constructor(private readonly marketplace: MarketplaceService) {}

  @Get('products')
  @CompanyRoles(...READ_ROLES)
  listMine(@Param('companyId') companyId: string) {
    return this.marketplace.listMine(companyId);
  }

  @Post('products')
  @CompanyRoles('OWNER', 'ADMIN')
  @RequireOperationalCompany()
  create(@Param('companyId') companyId: string, @Body() dto: CreateProductDto, @CurrentUser() user: { id: string }) {
    return this.marketplace.create(companyId, dto, user.id);
  }

  @Patch('products/:productId')
  @CompanyRoles('OWNER', 'ADMIN')
  @RequireOperationalCompany()
  update(
    @Param('companyId') companyId: string,
    @Param('productId') productId: string,
    @Body() dto: UpdateProductDto,
    @CurrentUser() user: { id: string },
  ) {
    return this.marketplace.update(companyId, productId, dto, user.id);
  }

  @Get('marketplace')
  @CompanyRoles(...READ_ROLES)
  showcase(@Param('companyId') companyId: string, @Query('q') q?: string, @Query('category') category?: string) {
    return this.marketplace.showcase(companyId, { q: q?.slice(0, 80), category });
  }

  @Post('marketplace/:productId/affiliate')
  @CompanyRoles('OWNER', 'ADMIN')
  @RequireOperationalCompany()
  requestAffiliation(@Param('companyId') companyId: string, @Param('productId') productId: string, @CurrentUser() user: { id: string }) {
    return this.marketplace.requestAffiliation(companyId, productId, user.id);
  }

  @Get('affiliations')
  @CompanyRoles(...READ_ROLES)
  listMyAffiliations(@Param('companyId') companyId: string) {
    return this.marketplace.listMyAffiliations(companyId);
  }

  @Get('affiliation-requests')
  @CompanyRoles(...READ_ROLES)
  listRequests(@Param('companyId') companyId: string) {
    return this.marketplace.listRequests(companyId);
  }

  @Post('affiliation-requests/:affiliationId/decision')
  @CompanyRoles('OWNER', 'ADMIN')
  @RequireOperationalCompany()
  decide(
    @Param('companyId') companyId: string,
    @Param('affiliationId') affiliationId: string,
    @Body() dto: DecideAffiliationDto,
    @CurrentUser() user: { id: string },
  ) {
    return this.marketplace.decide(companyId, affiliationId, dto.decision, user.id);
  }
}
