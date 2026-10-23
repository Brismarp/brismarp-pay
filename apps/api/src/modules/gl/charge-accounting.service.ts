import { BadRequestException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { ClientAccounts, PlatformAccounts } from './chart-of-accounts';
import { GlService, Posting } from './gl.service';

const big = (cents: number) => BigInt(Math.round(cents));
const dr = (account: Posting['account'], cents: number): Posting => ({ account, side: 'DEBIT', amountMinor: big(cents) });
const cr = (account: Posting['account'], cents: number): Posting => ({ account, side: 'CREDIT', amountMinor: big(cents) });

/**
 * Lançamentos de partidas dobradas dos eventos de cobrança. Roda na mesma
 * transação que grava o extrato antigo (LedgerEntry): o lado do cliente aqui
 * (a_receber + disponível + reservado) sempre soma o saldo do extrato.
 *
 * Antes da liquidação o dinheiro está no processador (recebíveis) e é devido ao
 * cliente como "a receber". Na liquidação (creditDate da Asaas) vira caixa da
 * plataforma e saldo disponível do cliente — o único sacável.
 */
@Injectable()
export class ChargeAccountingService {
  constructor(private readonly gl: GlService) {}

  /** Cobrança aprovada: bruto a receber, menos a tarifa da Brismarp. */
  async onApproved(tx: Prisma.TransactionClient, p: { companyId: string; chargeId: string; grossCents: number; feeCents: number; createdBy: string }) {
    const receivable = ClientAccounts.receivable(p.companyId);
    const postings = [dr(PlatformAccounts.processorReceivables(), p.grossCents), cr(receivable, p.grossCents)];
    if (p.feeCents > 0) postings.push(dr(receivable, p.feeCents), cr(PlatformAccounts.feeRevenue(), p.feeCents));
    return this.gl.post(tx, {
      idempotencyKey: `gl:charge:${p.chargeId}:approved`,
      kind: 'charge.approved',
      description: 'Cobrança aprovada (bruto a receber e tarifa)',
      createdBy: p.createdBy,
      companyId: p.companyId,
      referenceType: 'charge',
      referenceId: p.chargeId,
      postings,
    });
  }

  /**
   * Estorno ou chargeback: o cliente perde o líquido, o processador devolve o bruto
   * ao pagador e a diferença (tarifa) sai da receita da Brismarp — a mesma regra
   * do extrato. Liquidada, a cobrança debita o disponível e o caixa; não liquidada,
   * o a receber e os recebíveis.
   */
  async onReversal(
    tx: Prisma.TransactionClient,
    p: { kind: 'refund' | 'chargeback'; companyId: string; chargeId: string; grossCents: number; netCents: number; settled: boolean; idempotencyKey: string; createdBy: string },
  ) {
    if (p.netCents > p.grossCents) throw new BadRequestException('Débito líquido maior que o bruto devolvido.');
    const client = p.settled ? ClientAccounts.available(p.companyId) : ClientAccounts.receivable(p.companyId);
    const platform = p.settled ? PlatformAccounts.asaasCash() : PlatformAccounts.processorReceivables();
    return this.gl.post(tx, {
      idempotencyKey: p.idempotencyKey,
      kind: `charge.${p.kind}`,
      description: p.kind === 'refund' ? 'Estorno de cobrança' : 'Chargeback aberto',
      createdBy: p.createdBy,
      companyId: p.companyId,
      referenceType: 'charge',
      referenceId: p.chargeId,
      postings: [dr(client, p.netCents), dr(PlatformAccounts.feeRevenue(), p.grossCents - p.netCents), cr(platform, p.grossCents)],
    });
  }

  /** Disputa revertida a favor do lojista: o inverso exato do chargeback. */
  async onChargebackReversal(
    tx: Prisma.TransactionClient,
    p: { companyId: string; chargeId: string; grossCents: number; netCents: number; settled: boolean; idempotencyKey: string },
  ) {
    if (p.netCents > p.grossCents) throw new BadRequestException('Crédito líquido maior que o bruto recuperado.');
    const client = p.settled ? ClientAccounts.available(p.companyId) : ClientAccounts.receivable(p.companyId);
    const platform = p.settled ? PlatformAccounts.asaasCash() : PlatformAccounts.processorReceivables();
    return this.gl.post(tx, {
      idempotencyKey: p.idempotencyKey,
      kind: 'charge.chargeback_reversal',
      description: 'Chargeback revertido a favor do lojista',
      createdBy: 'system',
      companyId: p.companyId,
      referenceType: 'charge',
      referenceId: p.chargeId,
      postings: [dr(platform, p.grossCents), cr(client, p.netCents), cr(PlatformAccounts.feeRevenue(), p.grossCents - p.netCents)],
    });
  }

  /**
   * Liquidação informada pelo processador: o líquido do cliente passa a disponível
   * e os recebíveis viram caixa (descontada a tarifa do processador, quando conhecida).
   */
  async onSettled(
    tx: Prisma.TransactionClient,
    p: { companyId: string; chargeId: string; clientNetCents: number; platformGrossCents: number; processorFeeCents: number },
  ) {
    const postings: Posting[] = [];
    if (p.clientNetCents > 0) {
      postings.push(dr(ClientAccounts.receivable(p.companyId), p.clientNetCents), cr(ClientAccounts.available(p.companyId), p.clientNetCents));
    }
    if (p.platformGrossCents > 0) {
      const fee = Math.min(Math.max(p.processorFeeCents, 0), p.platformGrossCents);
      postings.push(dr(PlatformAccounts.asaasCash(), p.platformGrossCents - fee));
      if (fee > 0) postings.push(dr(PlatformAccounts.processorFeeExpense(), fee));
      postings.push(cr(PlatformAccounts.processorReceivables(), p.platformGrossCents));
    }
    if (postings.filter((x) => x.amountMinor > 0n).length < 2) return null;
    return this.gl.post(tx, {
      idempotencyKey: `gl:charge:${p.chargeId}:settled`,
      kind: 'charge.settled',
      description: 'Cobrança liquidada pelo processador',
      createdBy: 'system',
      companyId: p.companyId,
      referenceType: 'charge',
      referenceId: p.chargeId,
      postings,
    });
  }

  /** Recebíveis no processador ainda em aberto para esta cobrança (bruto). */
  async processorReceivableFor(tx: Prisma.TransactionClient, chargeId: string) {
    const entries = await tx.glEntry.findMany({
      where: {
        account: { code: PlatformAccounts.processorReceivables().code },
        transaction: { referenceType: 'charge', referenceId: chargeId },
      },
      select: { side: true, amountMinor: true },
    });
    const total = entries.reduce((sum, e) => sum + (e.side === 'DEBIT' ? e.amountMinor : -e.amountMinor), 0n);
    return Number(total);
  }
}
