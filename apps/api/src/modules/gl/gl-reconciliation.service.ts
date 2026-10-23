import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditChainService } from '../audit-chain/audit-chain.service';
import { ClientAccounts, PlatformAccounts } from './chart-of-accounts';
import { GlService } from './gl.service';

/**
 * Saldo sacável: só o que o processador já liquidou (conta "disponível") e não
 * está reservado. Saldo a receber nunca é elegível. Disponível negativo (dívida
 * por estorno ou chargeback) conta como zero.
 */
export function eligibleFromAvailable(availableMinor: bigint): bigint {
  return availableMinor > 0n ? availableMinor : 0n;
}

@Injectable()
export class GlReconciliationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly gl: GlService,
    private readonly audit: AuditChainService,
  ) {}

  async companyBalances(companyId: string) {
    const codes = [ClientAccounts.receivable(companyId).code, ClientAccounts.available(companyId).code, ClientAccounts.reserved(companyId).code];
    const b = await this.gl.balances(codes);
    const receivable = b.get(codes[0])!;
    const available = b.get(codes[1])!;
    const reserved = b.get(codes[2])!;
    return { receivable, available, reserved, eligible: eligibleFromAvailable(available) };
  }

  /** Extrato antigo (LedgerEntry) contra o lado do cliente no ledger de partidas dobradas. */
  async compareCompany(companyId: string, client: Prisma.TransactionClient = this.prisma) {
    const last = await client.ledgerEntry.findFirst({ where: { companyId }, orderBy: { createdAt: 'desc' }, select: { balanceAfterCents: true } });
    const statement = last?.balanceAfterCents ?? 0n;
    const codes = [ClientAccounts.receivable(companyId).code, ClientAccounts.available(companyId).code, ClientAccounts.reserved(companyId).code];
    const balances = await this.gl.balances(codes, client);
    const gl = [...balances.values()].reduce((a, b) => a + b, 0n);
    return { companyId, statementMinor: statement, glClientMinor: gl, differenceMinor: statement - gl };
  }

  async compareAll() {
    const companies = await this.prisma.company.findMany({ select: { id: true } });
    const rows = [];
    for (const c of companies) rows.push(await this.compareCompany(c.id));
    return rows;
  }

  /**
   * Saldo de abertura, uma única vez por empresa: a diferença entre o extrato
   * antigo e o ledger novo entra como "a receber" (nunca disponível — só a
   * liquidação libera saque), contra a conta de suspensão de abertura.
   */
  async postOpeningBalances(actorUserId: string) {
    const companies = await this.prisma.company.findMany({ select: { id: true } });
    const summary: Array<{ companyId: string; postedMinor: string; skipped?: string }> = [];
    for (const { id: companyId } of companies) {
      const result = await this.prisma.$transaction(
        async (tx) => {
          const key = `gl:opening:${companyId}`;
          if (await tx.glTransaction.findUnique({ where: { idempotencyKey: key } })) return { companyId, postedMinor: '0', skipped: 'abertura já lançada' };
          const { differenceMinor } = await this.compareCompany(companyId, tx);
          if (differenceMinor === 0n) return { companyId, postedMinor: '0', skipped: 'sem diferença' };
          const amount = differenceMinor > 0n ? differenceMinor : -differenceMinor;
          const receivable = ClientAccounts.receivable(companyId);
          const suspense = PlatformAccounts.openingSuspense();
          await this.gl.post(tx, {
            idempotencyKey: key,
            kind: 'opening_balance',
            description: 'Saldo de abertura migrado do extrato (a receber até a liquidação ser conciliada)',
            createdBy: `user:${actorUserId}`,
            companyId,
            referenceType: 'company',
            referenceId: companyId,
            postings:
              differenceMinor > 0n
                ? [{ account: suspense, side: 'DEBIT', amountMinor: amount }, { account: receivable, side: 'CREDIT', amountMinor: amount }]
                : [{ account: receivable, side: 'DEBIT', amountMinor: amount }, { account: suspense, side: 'CREDIT', amountMinor: amount }],
          });
          await this.audit.append(tx, {
            action: 'gl.opening_balance_posted',
            actorType: 'user',
            actorUserId,
            companyId,
            entityType: 'Company',
            entityId: companyId,
            payload: { amountMinor: differenceMinor.toString(), account: receivable.code },
          });
          return { companyId, postedMinor: differenceMinor.toString() };
        },
        { isolationLevel: 'Serializable' },
      );
      summary.push(result);
    }
    return summary;
  }
}
