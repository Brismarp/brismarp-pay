import { Body, Controller, Get, Headers, Ip, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CompanyRolesGuard } from '../auth/guards/company-roles.guard';
import { CompanyRoles } from '../auth/guards/company-roles.decorator';
import { RequireOperationalCompany } from '../auth/guards/require-operational-company.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { CheckoutMethod, CheckoutService } from './checkout.service';

const METHODS: CheckoutMethod[] = ['PIX', 'BOLETO', 'CREDIT_CARD'];

export class CheckoutLinkDto {
  @IsUUID() productId: string;
  @IsString() @MaxLength(80) name: string;
  @IsOptional() @IsBoolean() active?: boolean;
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(3) @IsIn(METHODS, { each: true }) methods: CheckoutMethod[];
  @IsInt() maxInstallments: number;
  @IsOptional() @IsString() @MaxLength(120) headline?: string | null;
  @IsOptional() @IsString() @MaxLength(240) subheadline?: string | null;
  @IsString() @MaxLength(7) accentColor: string;
  @IsOptional() @IsString() @MaxLength(500) logoUrl?: string | null;
  @IsOptional() @IsString() @MaxLength(500) bannerUrl?: string | null;
  @IsOptional() @IsString() @MaxLength(240) guaranteeText?: string | null;
  @IsOptional() @IsString() @MaxLength(500) successUrl?: string | null;
  @IsBoolean() collectPhone: boolean;
}

export class UpdateCheckoutLinkDto {
  @IsOptional() @IsUUID() productId?: string;
  @IsOptional() @IsString() @MaxLength(80) name?: string;
  @IsOptional() @IsBoolean() active?: boolean;
  @IsOptional() @IsArray() @ArrayMinSize(1) @ArrayMaxSize(3) @IsIn(METHODS, { each: true }) methods?: CheckoutMethod[];
  @IsOptional() @IsInt() maxInstallments?: number;
  @IsOptional() @IsString() @MaxLength(120) headline?: string | null;
  @IsOptional() @IsString() @MaxLength(240) subheadline?: string | null;
  @IsOptional() @IsString() @MaxLength(7) accentColor?: string;
  @IsOptional() @IsString() @MaxLength(500) logoUrl?: string | null;
  @IsOptional() @IsString() @MaxLength(500) bannerUrl?: string | null;
  @IsOptional() @IsString() @MaxLength(240) guaranteeText?: string | null;
  @IsOptional() @IsString() @MaxLength(500) successUrl?: string | null;
  @IsOptional() @IsBoolean() collectPhone?: boolean;
}

class BuyerDto {
  @IsString() @MaxLength(120) name: string;
  @IsString() @MaxLength(160) email: string;
  @IsString() @MaxLength(20) document: string;
  @IsOptional() @IsString() @MaxLength(20) phone?: string;
}

class CardDto {
  @IsString() @MaxLength(80) holderName: string;
  @IsString() @MaxLength(23) number: string;
  @IsString() @MaxLength(2) expiryMonth: string;
  @IsString() @MaxLength(4) expiryYear: string;
  @IsString() @MaxLength(4) cvv: string;
  @IsString() @MaxLength(9) postalCode: string;
  @IsString() @MaxLength(10) addressNumber: string;
}

export class CheckoutOrderDto {
  @IsString() @MaxLength(64) idempotencyKey: string;
  @IsIn(METHODS) method: CheckoutMethod;
  @IsOptional() @IsInt() installments?: number;
  @IsOptional() @IsString() @MaxLength(32) ref?: string;
  @ValidateNested() @Type(() => BuyerDto) buyer: BuyerDto;
  @IsOptional() @ValidateNested() @Type(() => CardDto) card?: CardDto;
}

const READ_ROLES = ['OWNER', 'ADMIN', 'FINANCE', 'OPERATOR', 'DEVELOPER', 'VIEWER'] as const;

/** Links de checkout da empresa. */
@Controller('companies/:companyId/checkout-links')
@UseGuards(JwtAuthGuard, CompanyRolesGuard)
export class CheckoutLinksController {
  constructor(private readonly checkout: CheckoutService) {}

  @Get()
  @CompanyRoles(...READ_ROLES)
  list(@Param('companyId') companyId: string) {
    return this.checkout.list(companyId);
  }

  @Post()
  @CompanyRoles('OWNER', 'ADMIN')
  @RequireOperationalCompany()
  create(@Param('companyId') companyId: string, @Body() dto: CheckoutLinkDto, @CurrentUser() user: { id: string }) {
    return this.checkout.create(companyId, dto, user.id);
  }

  @Patch(':linkId')
  @CompanyRoles('OWNER', 'ADMIN')
  @RequireOperationalCompany()
  update(
    @Param('companyId') companyId: string,
    @Param('linkId') linkId: string,
    @Body() dto: UpdateCheckoutLinkDto,
    @CurrentUser() user: { id: string },
  ) {
    return this.checkout.update(companyId, linkId, dto, user.id);
  }
}

/**
 * Rotas públicas do checkout (sem login). Limites por IP mais apertados que o global,
 * e o pedido nunca devolve nem registra dados de cartão.
 */
@Controller('public/checkout')
export class PublicCheckoutController {
  constructor(private readonly checkout: CheckoutService) {}

  @Get(':slug')
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  get(@Param('slug') slug: string) {
    return this.checkout.getPublic(slug);
  }

  @Post(':slug/orders')
  @Throttle({ default: { limit: 6, ttl: 60_000 } })
  createOrder(@Param('slug') slug: string, @Body() dto: CheckoutOrderDto, @Ip() ip: string) {
    return this.checkout.createOrder(slug, dto, ip);
  }

  @Get('orders/:orderId')
  @Throttle({ default: { limit: 40, ttl: 60_000 } })
  getOrder(@Param('orderId') orderId: string, @Headers('x-order-token') token?: string) {
    return this.checkout.getOrder(orderId, token);
  }
}
