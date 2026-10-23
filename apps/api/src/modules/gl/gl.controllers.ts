import { Body, Controller, Get, Param, Post, UseGuards } from '@nestjs/common';
import { IsString, MaxLength, MinLength } from 'class-validator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CompanyRolesGuard } from '../auth/guards/company-roles.guard';
import { CompanyRoles } from '../auth/guards/company-roles.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { MfaService } from '../auth/services/mfa.service';
import { PlatformRolesGuard, RequirePlatformRoles } from '../platform-roles/platform-roles.guard';
import { AuditChainService } from '../audit-chain/audit-chain.service';
import { GlReconciliationService } from './gl-reconciliation.service';

const cents = (value: bigint) => Number(value);

/**
 * Saldos do cliente no ledger de partidas dobradas. Só JWT (sem API Key): o
 * saldo sacável é informação da operação financeira da empresa.
 */
@Controller('companies/:companyId/balances')
@UseGuards(JwtAuthGuard, CompanyRolesGuard)
export class CompanyBalancesController {
  constructor(private readonly reconciliation: GlReconciliationService) {}

  @Get()
  @CompanyRoles('OWNER', 'ADMIN', 'FINANCE')
  async get(@Param('companyId') companyId: string) {
    const b = await this.reconciliation.companyBalances(companyId);
    return {
      currency: 'BRL',
      receivableCents: cents(b.receivable),
      availableCents: cents(b.available),
      reservedCents: cents(b.reserved),
      eligibleCents: cents(b.eligible),
      rule: 'Saldo elegível para saque: valores já liquidados pelo processador (data de crédito informada), menos estornos, chargebacks e reservas. Vendas a receber não entram.',
    };
  }
}

class StepUpDto {
  @IsString()
  @MinLength(6)
  @MaxLength(11)
  mfaCode: string;
}

/** Conciliação e verificação de auditoria: papéis financeiros com MFA ativo. */
@Controller('admin/ledger')
@UseGuards(JwtAuthGuard, PlatformRolesGuard)
export class AdminLedgerController {
  constructor(
    private readonly reconciliation: GlReconciliationService,
    private readonly audit: AuditChainService,
    private readonly mfa: MfaService,
  ) {}

  @Get('reconciliation')
  @RequirePlatformRoles('RECONCILIATION_ANALYST', 'AUDITOR')
  async reconciliationReport() {
    const rows = await this.reconciliation.compareAll();
    return rows.map((r) => ({
      companyId: r.companyId,
      statementCents: cents(r.statementMinor),
      ledgerClientCents: cents(r.glClientMinor),
      differenceCents: cents(r.differenceMinor),
      reconciled: r.differenceMinor === 0n,
    }));
  }

  /** Saldo de abertura (uma vez por empresa). Lançamento financeiro: exige confirmação por MFA. */
  @Post('opening-balances')
  @RequirePlatformRoles('RECONCILIATION_ANALYST')
  async openingBalances(@CurrentUser() user: { id: string }, @Body() dto: StepUpDto) {
    await this.mfa.requireStepUp(user.id, dto.mfaCode);
    return this.reconciliation.postOpeningBalances(user.id);
  }

  @Get('audit-chain/verify')
  @RequirePlatformRoles('AUDITOR', 'RECONCILIATION_ANALYST')
  verifyAuditChain() {
    return this.audit.verify();
  }
}
