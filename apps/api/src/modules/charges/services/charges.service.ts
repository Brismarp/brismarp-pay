import { Inject, Injectable, NotFoundException, BadRequestException, ConflictException, UnauthorizedException } from '@nestjs/common';
import * as crypto from 'crypto';
import { PrismaService } from '../../../prisma/prisma.service';
import { LedgerService } from '../../ledger/services/ledger.service';
import { CardInput, PAYMENT_PROVIDER, PaymentProvider, ProviderPaymentResult, ProviderSettlement } from '../../../integrations/payment-providers/payment-provider.interface';
import { ChargeAccountingService } from '../../gl/charge-accounting.service';
import { CreateChargeDto } from '../dtos/create-charge.dto';
import { Charge, ChargeStatus, Prisma } from '@prisma/client';
import { RedisService } from '../../../infrastructure/redis/redis.service';
import { PaymentRecoveryQueue } from '../../../infrastructure/queues/payment-recovery.queue';
import { mapGetnetStatus } from '../../../integrations/payment-providers/getnet/getnet-status.mapper';

const PLACEHOLDER_FEE_BPS = 250;
const MAX_PAGE_SIZE = 100;
const DEFAULT_PAYMENT_STATE_TTL_SECONDS = 60 * 60 * 24;
const DEFAULT_PAYMENT_EXPIRATION_MINUTES = 30;
const DEFAULT_RECONCILIATION_BATCH_SIZE = 100;

export type ChargeActor = {
  userId: string | null;
  source: string;
};

/**
 * Transições permitidas. Depois que o dinheiro entrou no ledger (APPROVED e seguintes),
 * a cobrança nunca volta para um estado pré-liquidação — é isso que impede que um evento
 * fora de ordem (ex: PAYMENT_UPDATED → PENDING após a confirmação) seguido de nova
 * aprovação gere uma segunda liquidação.
 *
 * Estados de falha/expiração aceitam APPROVED porque o provider pode confirmar um
 * pagamento real depois da expiração local; dinheiro confirmado nunca é descartado.
 */
const ALLOWED_TRANSITIONS: Record<ChargeStatus, readonly ChargeStatus[]> = {
  PENDING: ['PROCESSING', 'APPROVED', 'DECLINED', 'FAILED', 'CANCELED', 'EXPIRED'],
  PROCESSING: ['PENDING', 'APPROVED', 'DECLINED', 'FAILED', 'CANCELED', 'EXPIRED'],
  DECLINED: ['APPROVED'],
  FAILED: ['APPROVED'],
  CANCELED: ['APPROVED'],
  EXPIRED: ['APPROVED'],
  APPROVED: ['PARTIALLY_REFUNDED', 'REFUNDED', 'CHARGEBACK'],
  PARTIALLY_REFUNDED: ['REFUNDED', 'CHARGEBACK'],
  CHARGEBACK: ['APPROVED', 'REFUNDED'], // APPROVED = disputa revertida a favor do lojista
  REFUNDED: [],
};

export function canTransition(from: ChargeStatus, to: ChargeStatus): boolean {
  return ALLOWED_TRANSITIONS[from]?.includes(to) ?? false;
}

/** Chaves de idempotência dos efeitos financeiros gravados em Transaction. */
const settlementKey = (chargeId: string) => `charge:${chargeId}:settlement`;
const fullRefundKey = (chargeId: string) => `charge:${chargeId}:refund:full`;

@Injectable()
export class ChargesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ledgerService: LedgerService,
    private readonly chargeAccounting: ChargeAccountingService,
    private readonly redis: RedisService,
    private readonly recoveryQueue: PaymentRecoveryQueue,
    @Inject(PAYMENT_PROVIDER) private readonly paymentProvider: PaymentProvider,
  ) {}

  /** `card` só vem do checkout transparente e só segue para o processador: nada dele é gravado. */
  async create(companyId: string, actor: ChargeActor, dto: CreateChargeDto, card?: CardInput) {
    const customer = await this.prisma.customer.findFirst({ where: { id: dto.customerId, companyId } });
    if (!customer) throw new BadRequestException('Cliente informado não pertence a esta empresa.');

    const idempotencyKey = dto.idempotencyKey ?? crypto.randomUUID();
    const redisKey = `idempotency:${companyId}:${idempotencyKey}`;
    const existingRedis = await this.redis.getJson<{ chargeId: string }>(redisKey);
    if (existingRedis) return this.getOwned(companyId, existingRedis.chargeId);

    const existing = await this.prisma.charge.findUnique({ where: { idempotencyKey } });
    if (existing) {
      if (existing.companyId !== companyId) throw new ConflictException('Idempotency key já utilizada por outra empresa.');
      await this.redis.setJson(redisKey, { chargeId: existing.id }, this.paymentStateTtlSeconds());
      return existing;
    }

    const lockKey = `lock:${redisKey}`;
    const lockToken = crypto.randomUUID();
    const lock = await this.redis.setIfAbsent(lockKey, lockToken, 30);
    if (!lock) {
      const replay = await this.prisma.charge.findUnique({ where: { idempotencyKey } });
      if (replay && replay.companyId === companyId) return replay;
      throw new ConflictException('Pagamento com esta chave está sendo processado.');
    }

    try {
      const charge = await this.prisma.$transaction(async tx => {
        const created = await tx.charge.create({
          data: {
            companyId,
            customerId: customer.id,
            method: dto.method,
            status: 'PROCESSING',
            amountCents: dto.amountCents,
            installments: dto.installments ?? 1,
            idempotencyKey,
            metadata: dto.metadata as any,
            providerName: this.paymentProvider.name,
            expiresAt: this.expiresAtForMethod(dto.method),
          },
        });
        await tx.chargeEvent.create({
          data: {
            chargeId: created.id,
            fromStatus: null,
            toStatus: 'PROCESSING',
            source: actor.source,
            metadata: { phase: 'intent-created' } as any,
          },
        });
        return created;
      }, { isolationLevel: 'Serializable' });

      await this.redis.setJson(`payment:${charge.id}`, {
        paymentId: charge.id,
        companyId,
        status: 'PROCESSING',
        amountCents: charge.amountCents,
        provider: this.paymentProvider.name,
        createdAt: charge.createdAt,
        expiresAt: charge.expiresAt,
      }, this.paymentStateTtlSeconds());
      await this.redis.setJson(redisKey, { chargeId: charge.id }, this.paymentStateTtlSeconds());

      try {
        const providerResult = await this.paymentProvider.createPayment({
          companyId,
          amountCents: dto.amountCents,
          currency: 'BRL',
          method: dto.method,
          installments: dto.installments,
          customer: {
            externalId: customer.id,
            name: customer.name,
            document: customer.document,
            email: customer.email ?? undefined,
          },
          idempotencyKey,
          metadata: dto.metadata,
          card,
        });
        const status = this.mapProviderStatus(providerResult.status);
        const updated = await this.transition(
          charge.id,
          status,
          `provider:${this.paymentProvider.name}`,
          providerResult.raw,
          providerResult.providerPaymentId,
          actor.source,
        );
        if (['PENDING', 'PROCESSING'].includes(updated.status)) await this.recoveryQueue.schedule(updated.id);
        // Falha só na liquidação não derruba a cobrança criada: o worker tenta de novo (refreshSettlements).
        await this.recordProviderSettlement(updated.id, providerResult.settlement).catch((settlementError) =>
          console.error(JSON.stringify({ event: 'charge.settlement_record_failed', chargeId: updated.id, error: settlementError instanceof Error ? settlementError.message : 'unknown' })),
        );
      } catch (error) {
        await this.transition(
          charge.id,
          'FAILED',
          `provider:${this.paymentProvider.name}:error`,
          { message: error instanceof Error ? error.message : 'unknown' },
          undefined,
          actor.source,
        );
      }

      await this.prisma.auditLog.create({
        data: {
          actorUserId: actor.userId,
          companyId,
          action: 'charge.create',
          entity: 'Charge',
          entityId: charge.id,
          metadata: { method: dto.method, amountCents: dto.amountCents, asynchronous: true } as any,
        },
      });
      return this.getOwned(companyId, charge.id);
    } finally {
      await this.redis.releaseIfOwner(lockKey, lockToken);
    }
  }

  async getStatus(companyId: string, chargeId: string) {
    const cached = await this.redis.getJson<any>(`payment:${chargeId}`);
    if (cached && cached.companyId === companyId) return cached;
    const charge = await this.getOwned(companyId, chargeId);
    const state = this.stateFromCharge(charge);
    await this.redis.setJson(`payment:${charge.id}`, state, this.paymentStateTtlSeconds());
    return state;
  }

  async simulatePixConfirmation(companyId: string, chargeId: string, actor: ChargeActor) {
    if (this.paymentProvider.name !== 'mock') {
      throw new BadRequestException(
        'Simulação disponível apenas com o provider interno. Com Asaas, a confirmação chega pelo webhook ou pelo sandbox da Asaas.',
      );
    }
    const charge = await this.getOwned(companyId, chargeId);
    if (charge.method !== 'PIX' && charge.method !== 'BOLETO') throw new BadRequestException('Simulação disponível apenas para PIX/Boleto.');
    if (!['PENDING', 'PROCESSING'].includes(charge.status)) throw new BadRequestException(`Cobrança não está pendente (status atual: ${charge.status}).`);
    return this.transition(chargeId, 'APPROVED', 'sandbox-simulation', { simulated: true }, undefined, actor.source);
  }

  async cancel(companyId: string, chargeId: string, actor: ChargeActor) {
    const charge = await this.getOwned(companyId, chargeId);
    if (!['PENDING', 'PROCESSING'].includes(charge.status)) throw new BadRequestException(`Cobrança com status "${charge.status}" não pode ser cancelada.`);
    if (charge.providerPaymentId) await this.paymentProvider.cancelPayment(charge.providerPaymentId);
    return this.transition(chargeId, 'CANCELED', actor.source, { cancelled: true }, undefined, actor.source);
  }

  /**
   * Estorno total ou parcial pedido pelo lojista.
   *
   * - Lock por cobrança antes da chamada externa: duas requisições não pedem dois estornos.
   * - A reserva `pending` é gravada antes do provider: se a conexão cair depois que o provider
   *   aceitou, a cobrança fica bloqueada para conciliação em vez de estornar de novo.
   * - Idempotency-Key é opcional (compatibilidade com integrações existentes). Quando enviada,
   *   um replay devolve o resultado do estorno original.
   */
  async refund(
    companyId: string,
    chargeId: string,
    actor: ChargeActor,
    reason?: string,
    requestedAmountCents?: number,
    idempotencyKey?: string,
  ) {
    const providedKey = idempotencyKey?.trim() || undefined;
    if (providedKey && (providedKey.length < 8 || providedKey.length > 200)) {
      throw new BadRequestException('O header Idempotency-Key deve ter de 8 a 200 caracteres.');
    }

    const lockKey = `lock:refund:${chargeId}`;
    const lockToken = crypto.randomUUID();
    const lock = await this.redis.setIfAbsent(lockKey, lockToken, 120);
    if (!lock) throw new ConflictException('Já existe um estorno desta cobrança em andamento.');

    try {
      const charge = await this.getOwned(companyId, chargeId);
      if (providedKey) {
        const replay = await this.prisma.refund.findUnique({ where: { idempotencyKey: providedKey } });
        if (replay) {
          if (replay.chargeId !== chargeId) throw new ConflictException('Idempotency-Key já utilizada em outro estorno.');
          if (replay.status === 'succeeded') return charge;
          throw new ConflictException('Este estorno já foi iniciado e requer reconciliação antes de uma nova tentativa.');
        }
      }

      if (charge.status === 'REFUNDED') throw new ConflictException('Cobrança já estornada.');
      if (!['APPROVED', 'PARTIALLY_REFUNDED'].includes(charge.status)) {
        throw new BadRequestException(`Somente cobranças aprovadas podem ser estornadas (status atual: ${charge.status}).`);
      }
      if (!charge.providerPaymentId) {
        throw new BadRequestException('Cobrança sem identificador do provider não pode ser estornada.');
      }

      const pending = await this.prisma.refund.findFirst({ where: { chargeId, status: 'pending' } });
      if (pending) throw new ConflictException('Há um estorno pendente de confirmação para esta cobrança.');
      const refundedCents = await this.succeededRefundCents(chargeId);
      const remainingCents = charge.amountCents - refundedCents;
      const amountCents = requestedAmountCents ?? remainingCents;
      if (!Number.isSafeInteger(amountCents) || amountCents <= 0 || amountCents > remainingCents) {
        throw new BadRequestException(`O valor deve ser entre 1 e ${remainingCents} centavos, saldo bruto ainda estornável.`);
      }

      const reservation = await this.prisma.refund.create({
        data: {
          chargeId,
          amountCents,
          reason: reason?.trim() || null,
          status: 'pending',
          idempotencyKey: providedKey ?? null,
        },
      });

      try {
        await this.paymentProvider.refundPayment({ providerPaymentId: charge.providerPaymentId, amountCents, reason });
      } catch (error) {
        // Recusa definitiva do provider (4xx): nada foi estornado, a reserva não pode travar a cobrança.
        // Falha de rede ou 5xx é ambígua: a reserva fica pending para conciliação.
        if (error instanceof BadRequestException || error instanceof UnauthorizedException) {
          await this.prisma.refund.update({ where: { id: reservation.id }, data: { status: 'failed' } });
        }
        throw error;
      }

      let updated: Charge;
      try {
        updated = await this.recordManualRefund(chargeId, reservation.id, amountCents, actor, reason);
      } catch (error) {
        // O provider já estornou e o banco divergiu: fica registrado para conciliação.
        // O webhook de estorno, quando chegar, aplica o débito pelo caminho idempotente.
        await this.prisma.auditLog.create({
          data: {
            actorUserId: actor.userId,
            companyId,
            action: 'charge.refund_ledger_pending',
            entity: 'Charge',
            entityId: chargeId,
            metadata: { refundId: reservation.id, amountCents, error: error instanceof Error ? error.message : 'unknown' } as any,
          },
        });
        throw error;
      }

      await this.redis.setJson(`payment:${updated.id}`, this.stateFromCharge(updated), this.paymentStateTtlSeconds());
      await this.prisma.auditLog.create({
        data: {
          actorUserId: actor.userId,
          companyId,
          action: 'charge.refund',
          entity: 'Charge',
          entityId: chargeId,
          metadata: { refundId: reservation.id, amountCents, reason: reason ?? null, idempotencyKey: providedKey ?? null } as any,
        },
      });
      return updated;
    } finally {
      await this.redis.releaseIfOwner(lockKey, lockToken);
    }
  }

  private async succeededRefundCents(chargeId: string, client: Prisma.TransactionClient = this.prisma) {
    const rows = await client.refund.findMany({ where: { chargeId, status: 'succeeded' }, select: { amountCents: true } });
    return rows.reduce((sum, row) => sum + row.amountCents, 0);
  }

  /** Grava o estorno confirmado pelo provider: Refund, Transaction e débito proporcional do líquido. */
  private async recordManualRefund(chargeId: string, refundId: string, amountCents: number, actor: ChargeActor, reason?: string) {
    return this.prisma.$transaction(async (tx) => {
      const current = await tx.charge.findUniqueOrThrow({ where: { id: chargeId } });
      if (current.status === 'REFUNDED') {
        // O webhook de estorno total chegou antes e já debitou o líquido restante.
        await tx.refund.update({ where: { id: refundId }, data: { status: 'succeeded' } });
        return current;
      }
      if (!['APPROVED', 'PARTIALLY_REFUNDED'].includes(current.status)) {
        throw new ConflictException(`Cobrança mudou de status durante o estorno (status atual: ${current.status}).`);
      }

      const refundedBefore = await this.succeededRefundCents(chargeId, tx);
      const settlement = await tx.transaction.findFirst({ where: { chargeId, type: 'charge' }, orderBy: { createdAt: 'desc' } });
      const totalNetCents =
        settlement?.netAmountCents ?? current.amountCents - Math.round((current.amountCents * PLACEHOLDER_FEE_BPS) / 10000);
      const cumulativeAfter = refundedBefore + amountCents;
      // Débito proporcional: a soma dos estornos parciais fecha exatamente no líquido total.
      const netBefore = Math.round((totalNetCents * refundedBefore) / current.amountCents);
      const netAfter = Math.round((totalNetCents * cumulativeAfter) / current.amountCents);
      const netRefundCents = netAfter - netBefore;
      const nextStatus = cumulativeAfter >= current.amountCents ? 'REFUNDED' : 'PARTIALLY_REFUNDED';

      const refund = await tx.refund.update({ where: { id: refundId }, data: { status: 'succeeded' } });
      await tx.transaction.create({
        data: {
          companyId: current.companyId,
          chargeId,
          type: 'refund',
          amountCents,
          feeCents: 0,
          netAmountCents: netRefundCents,
          status: nextStatus,
          idempotencyKey: `charge:${chargeId}:refund:${refundId}`,
        },
      });
      await this.chargeAccounting.onReversal(tx, {
        kind: 'refund',
        companyId: current.companyId,
        chargeId,
        grossCents: amountCents,
        netCents: netRefundCents,
        settled: Boolean(current.settledAt),
        idempotencyKey: `gl:charge:${chargeId}:refund:${refundId}`,
        createdBy: actor.source,
      });
      if (netRefundCents > 0) {
        await this.ledgerService.append(tx, {
          companyId: current.companyId,
          type: 'REFUND',
          amountCents: netRefundCents,
          referenceType: 'refund',
          referenceId: refund.id,
          description:
            nextStatus === 'REFUNDED' && refundedBefore === 0
              ? 'Estorno de cobrança aprovada (líquido)'
              : `Estorno parcial de cobrança aprovada (${amountCents} centavos)`,
          performedBy: actor.source,
        });
      }
      const next = await tx.charge.update({ where: { id: chargeId }, data: { status: nextStatus } });
      await tx.chargeEvent.create({
        data: {
          chargeId,
          fromStatus: current.status,
          toStatus: nextStatus,
          source: actor.source,
          metadata: { refundId: refund.id, amountCents, reason: reason ?? null } as any,
        },
      });
      return next;
    }, { isolationLevel: 'Serializable' });
  }

  /** Processa um job individual da fila de recuperação. Erros são relançados para o retry do BullMQ. */
  async recoverPendingCharge(chargeId: string) {
    const charge = await this.prisma.charge.findUnique({ where: { id: chargeId } });
    if (!charge || !['PENDING', 'PROCESSING'].includes(charge.status)) return { ignored: true, chargeId };

    if (charge.expiresAt && charge.expiresAt.getTime() <= Date.now()) {
      const expired = await this.transition(charge.id, 'EXPIRED', 'system:expiration', { expiredAt: new Date().toISOString() });
      return { expired: true, charge: expired };
    }

    if (!charge.providerPaymentId) throw new Error(`Cobrança ${charge.id} não possui providerPaymentId para recuperação.`);

    const providerResult = await this.paymentProvider.getPayment(charge.providerPaymentId);
    const updated = await this.transition(
      charge.id,
      this.mapProviderStatus(providerResult.status),
      `recovery:${this.paymentProvider.name}`,
      providerResult.raw,
      providerResult.providerPaymentId,
    );

    if (['PENDING', 'PROCESSING'].includes(updated.status)) await this.recoveryQueue.schedule(updated.id);
    await this.recordProviderSettlement(updated.id, providerResult.settlement);
    return updated;
  }

  /** Expira cobranças pendentes que ultrapassaram a janela configurada. */
  async expirePendingCharges() {
    const expiredCandidates = await this.prisma.charge.findMany({
      where: {
        status: { in: ['PENDING', 'PROCESSING'] },
        expiresAt: { not: null, lte: new Date() },
      },
      select: { id: true },
      take: this.reconciliationBatchSize(),
    });

    let expired = 0;
    for (const candidate of expiredCandidates) {
      const result = await this.recoverPendingCharge(candidate.id);
      if ((result as any)?.expired) expired += 1;
    }
    return { scanned: expiredCandidates.length, expired };
  }

  /** Consulta periodicamente o provider e aplica o mesmo fluxo de transição/webhook. */
  async reconcilePendingPayments(limit = this.reconciliationBatchSize()) {
    const expiration = await this.expirePendingCharges();
    const pending = await this.prisma.charge.findMany({
      where: {
        status: { in: ['PENDING', 'PROCESSING'] },
        providerPaymentId: { not: null },
        OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
      },
      orderBy: { updatedAt: 'asc' },
      select: { id: true },
      take: Math.max(1, Math.min(limit, this.reconciliationBatchSize())),
    });

    let processed = 0;
    let failed = 0;
    for (const item of pending) {
      try {
        await this.recoverPendingCharge(item.id);
        processed += 1;
      } catch {
        failed += 1;
      }
    }
    return { expiration, scanned: pending.length, processed, failed };
  }

  async queueMetrics() {
    return this.recoveryQueue.metrics();
  }

  /**
   * Aplica um evento de webhook. A deduplicação por evento fica no controller
   * (IncomingWebhookEvent.processed, gravado só após sucesso). Aqui o lock é curto
   * e por cobrança: serializa eventos simultâneos da mesma cobrança e é liberado
   * sempre — uma falha nunca deixa o evento marcado como visto.
   */
  async applyProviderWebhook(providerPaymentId: string, status: ChargeStatus, eventKey: string, metadata: any, settlement?: ProviderSettlement) {
    const lockKey = `lock:webhook:${this.paymentProvider.name}:${providerPaymentId}`;
    const lockToken = crypto.randomUUID();
    const lock = await this.redis.setIfAbsent(lockKey, lockToken, 30);
    if (!lock) {
      // Resposta não-2xx: o provider reenvia e o evento é aplicado depois.
      throw new ConflictException('Outro evento desta cobrança está em processamento.');
    }
    try {
      const charge = await this.prisma.charge.findFirst({ where: { providerPaymentId } });
      if (!charge) throw new NotFoundException('Cobrança do provider não encontrada.');
      if (charge.status === status) {
        await this.recordProviderSettlement(charge.id, settlement);
        return { duplicate: true, charge };
      }
      const updated = await this.transition(charge.id, status, 'webhook', { ...metadata, eventKey }, providerPaymentId, 'system');
      await this.recordProviderSettlement(charge.id, settlement);
      return updated;
    } finally {
      await this.redis.releaseIfOwner(lockKey, lockToken);
    }
  }

  async list(companyId: string, params: any) {
    const page = Math.max(params.page ?? 1, 1);
    const pageSize = Math.min(params.pageSize ?? 20, MAX_PAGE_SIZE);
    const where: any = {
      companyId,
      ...(params.status ? { status: params.status } : {}),
      ...(params.method ? { method: params.method } : {}),
      ...(params.customerId ? { customerId: params.customerId } : {}),
    };
    const [items, total] = await this.prisma.$transaction([
      this.prisma.charge.findMany({
        where,
        include: {
          customer: { select: { id: true, name: true, document: true } },
          events: {
            where: { toStatus: { in: ['FAILED', 'DECLINED'] } },
            orderBy: { createdAt: 'desc' },
            take: 1,
            select: { metadata: true },
          },
        },
        orderBy: { [params.sortBy ?? 'createdAt']: params.sortOrder ?? 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.charge.count({ where }),
    ]);
    return {
      items: items.map(({ events, ...charge }) => ({
        ...charge,
        failureMessage: failureMessageFromMetadata(events[0]?.metadata),
      })),
      total,
      page,
      pageSize,
      totalPages: Math.ceil(total / pageSize),
    };
  }

  async getWithTimeline(companyId: string, chargeId: string) {
    const charge = await this.getOwned(companyId, chargeId);
    const [events, transactions, refunds] = await Promise.all([
      this.prisma.chargeEvent.findMany({ where: { chargeId }, orderBy: { createdAt: 'asc' } }),
      this.prisma.transaction.findMany({ where: { chargeId }, orderBy: { createdAt: 'asc' } }),
      this.prisma.refund.findMany({
        where: { chargeId },
        select: { id: true, amountCents: true, status: true, reason: true, createdAt: true },
        orderBy: { createdAt: 'asc' },
      }),
    ]);
    return { ...charge, events, transactions, refunds };
  }

  private async transition(
    chargeId: string,
    status: ChargeStatus,
    source: string,
    metadata: any,
    providerPaymentId?: string,
    actorSource = 'system',
  ) {
    const outcome: { rejectedFrom: ChargeStatus | null } = { rejectedFrom: null };
    const updated = await this.prisma.$transaction(async tx => {
      const current = await tx.charge.findUniqueOrThrow({ where: { id: chargeId } });
      if (current.status === status && (!providerPaymentId || current.providerPaymentId === providerPaymentId)) return current;
      if (current.status !== status && !canTransition(current.status, status)) {
        outcome.rejectedFrom = current.status;
        return current;
      }
      const next = await tx.charge.update({
        where: { id: chargeId },
        data: { status, ...(providerPaymentId ? { providerPaymentId } : {}) },
      });
      await tx.chargeEvent.create({ data: { chargeId, fromStatus: current.status, toStatus: status, source, metadata: metadata as any } });
      if (current.status !== status) {
        await this.applyLedgerEffects(tx, current.status, next, actorSource, source);
      }
      return next;
    }, { isolationLevel: 'Serializable' });

    if (outcome.rejectedFrom) {
      // Transição ignorada (ex: evento fora de ordem). Fica registrada para investigação.
      await this.prisma.auditLog.create({
        data: {
          actorUserId: null,
          companyId: updated.companyId,
          action: 'charge.transition_rejected',
          entity: 'Charge',
          entityId: chargeId,
          metadata: { from: outcome.rejectedFrom, to: status, source } as any,
        },
      });
      return updated;
    }

    await this.redis.setJson(`payment:${updated.id}`, this.stateFromCharge(updated), this.paymentStateTtlSeconds());
    return updated;
  }

  /**
   * Efeitos financeiros de uma transição de status, dentro da mesma transação do banco.
   * Cada efeito grava Transaction com idempotencyKey única: repetir o mesmo efeito
   * falha no índice único em vez de duplicar saldo.
   */
  private async applyLedgerEffects(
    tx: Prisma.TransactionClient,
    from: ChargeStatus,
    charge: Charge,
    actorSource: string,
    source: string,
  ) {
    switch (charge.status) {
      case 'APPROVED':
        if (from === 'CHARGEBACK') return this.reverseChargeback(tx, charge);
        return this.settleApprovedCharge(tx, charge.companyId, charge.id, charge.amountCents, actorSource);
      case 'REFUNDED':
        return this.debitOutstandingNet(tx, charge, 'refund', source);
      case 'CHARGEBACK':
        return this.debitOutstandingNet(tx, charge, 'chargeback', source);
      case 'PARTIALLY_REFUNDED':
        // O status do provider não traz o valor estornado de forma confiável.
        // Nada é lançado por estimativa: fica sinalizado para revisão/conciliação.
        await tx.auditLog.create({
          data: {
            actorUserId: null,
            companyId: charge.companyId,
            action: 'ledger.review_required',
            entity: 'Charge',
            entityId: charge.id,
            metadata: { reason: 'partial_refund_amount_unknown', source } as any,
          },
        });
        return;
      default:
        return;
    }
  }

  /** Líquido ainda creditado ao lojista por esta cobrança (liquidação − débitos + reversões). */
  private async outstandingNet(tx: Prisma.TransactionClient, chargeId: string) {
    const rows = await tx.transaction.findMany({ where: { chargeId } });
    const settlement = rows.find((row) => row.type === 'charge');
    if (!settlement) return { outstanding: 0, chargebacks: 0, reversals: 0, chargebackNet: 0 };
    let outstanding = settlement.netAmountCents;
    let chargebacks = 0;
    let reversals = 0;
    let chargebackNet = 0;
    for (const row of rows) {
      if (row.type === 'refund') outstanding -= row.netAmountCents;
      if (row.type === 'chargeback') {
        outstanding -= row.netAmountCents;
        chargebackNet += row.netAmountCents;
        chargebacks += 1;
      }
      if (row.type === 'chargeback_reversal') {
        outstanding += row.netAmountCents;
        chargebackNet -= row.netAmountCents;
        reversals += 1;
      }
    }
    return { outstanding: Math.max(outstanding, 0), chargebacks, reversals, chargebackNet: Math.max(chargebackNet, 0) };
  }

  /** Estorno ou chargeback informado pelo provider: debita o líquido que ainda está com o lojista. */
  private async debitOutstandingNet(
    tx: Prisma.TransactionClient,
    charge: Charge,
    kind: 'refund' | 'chargeback',
    source: string,
  ) {
    const { outstanding, chargebacks } = await this.outstandingNet(tx, charge.id);
    if (outstanding <= 0) return;

    const idempotencyKey = kind === 'refund' ? fullRefundKey(charge.id) : `charge:${charge.id}:chargeback:${chargebacks + 1}`;
    let referenceId: string = charge.id;
    const grossCents = kind === 'refund' ? charge.amountCents - (await this.succeededRefundCents(charge.id, tx)) : charge.amountCents;
    if (kind === 'refund') {
      const refund = await tx.refund.create({
        data: { chargeId: charge.id, amountCents: grossCents, reason: 'Estorno informado pelo provider', status: 'succeeded' },
      });
      referenceId = refund.id;
    }
    await tx.transaction.create({
      data: {
        companyId: charge.companyId,
        chargeId: charge.id,
        type: kind,
        amountCents: grossCents,
        feeCents: 0,
        netAmountCents: outstanding,
        status: charge.status,
        idempotencyKey,
      },
    });
    await this.ledgerService.append(tx, {
      companyId: charge.companyId,
      type: kind === 'refund' ? 'REFUND' : 'CHARGEBACK',
      amountCents: outstanding,
      referenceType: kind,
      referenceId,
      description: kind === 'refund' ? 'Estorno informado pelo provider (líquido)' : 'Chargeback aberto (líquido)',
      performedBy: source,
    });
    await this.chargeAccounting.onReversal(tx, {
      kind,
      companyId: charge.companyId,
      chargeId: charge.id,
      grossCents,
      netCents: outstanding,
      settled: Boolean(charge.settledAt),
      idempotencyKey: `gl:${idempotencyKey}`,
      createdBy: source,
    });
  }

  /** Disputa revertida a favor do lojista: devolve o que o chargeback debitou. */
  private async reverseChargeback(tx: Prisma.TransactionClient, charge: Charge) {
    const { chargebackNet, reversals } = await this.outstandingNet(tx, charge.id);
    if (chargebackNet <= 0) return;
    // Bruto a recuperar = bruto dos chargebacks − bruto já revertido. O líquido segue em netAmountCents.
    const rows = await tx.transaction.findMany({ where: { chargeId: charge.id, type: { in: ['chargeback', 'chargeback_reversal'] } } });
    const grossCents = Math.max(
      rows.reduce((sum, row) => sum + (row.type === 'chargeback' ? row.amountCents : -row.amountCents), 0),
      chargebackNet,
    );
    const reversalKey = `charge:${charge.id}:chargeback-reversal:${reversals + 1}`;
    await this.chargeAccounting.onChargebackReversal(tx, {
      companyId: charge.companyId,
      chargeId: charge.id,
      grossCents,
      netCents: chargebackNet,
      settled: Boolean(charge.settledAt),
      idempotencyKey: `gl:${reversalKey}`,
    });
    await tx.transaction.create({
      data: {
        companyId: charge.companyId,
        chargeId: charge.id,
        type: 'chargeback_reversal',
        amountCents: grossCents,
        feeCents: 0,
        netAmountCents: chargebackNet,
        status: charge.status,
        idempotencyKey: reversalKey,
      },
    });
    await this.ledgerService.append(tx, {
      companyId: charge.companyId,
      type: 'CREDIT',
      amountCents: chargebackNet,
      referenceType: 'chargeback_reversal',
      referenceId: charge.id,
      description: 'Chargeback revertido a favor do lojista',
      performedBy: 'system',
    });
  }

  private stateFromCharge(charge: any) {
    return {
      paymentId: charge.id,
      companyId: charge.companyId,
      status: charge.status,
      amountCents: charge.amountCents,
      provider: charge.providerName,
      providerPaymentId: charge.providerPaymentId,
      createdAt: charge.createdAt,
      updatedAt: charge.updatedAt,
      expiresAt: charge.expiresAt,
    };
  }

  private async settleApprovedCharge(tx: any, companyId: string, chargeId: string, amountCents: number, actorSource: string) {
    // Uma cobrança é liquidada no máximo uma vez. A checagem evita o erro no caminho
    // comum; o índice único em idempotencyKey garante a regra sob concorrência.
    const existing = await tx.transaction.findFirst({ where: { chargeId, type: 'charge' } });
    if (existing) return;
    const feeCents = Math.round((amountCents * PLACEHOLDER_FEE_BPS) / 10000);
    const netAmountCents = amountCents - feeCents;
    await tx.transaction.create({
      data: { companyId, chargeId, type: 'charge', amountCents, feeCents, netAmountCents, status: 'APPROVED', idempotencyKey: settlementKey(chargeId) },
    });
    await this.ledgerService.append(tx, {
      companyId,
      type: 'CREDIT',
      amountCents,
      referenceType: 'charge',
      referenceId: chargeId,
      description: 'Cobrança aprovada',
      performedBy: actorSource,
    });
    if (feeCents > 0) {
      await this.ledgerService.append(tx, {
        companyId,
        type: 'FEE',
        amountCents: feeCents,
        referenceType: 'charge',
        referenceId: chargeId,
        description: 'Taxa sobre cobrança aprovada',
        performedBy: 'system',
      });
    }
    await this.chargeAccounting.onApproved(tx, { companyId, chargeId, grossCents: amountCents, feeCents, createdBy: actorSource });
  }

  /** Grava o que o processador informou sobre a liquidação e liquida no ledger quando o crédito já existe. */
  async recordProviderSettlement(chargeId: string, settlement?: ProviderSettlement) {
    if (settlement) {
      const data: Prisma.ChargeUpdateInput = {};
      if (settlement.netValueCents !== undefined) data.providerNetValueCents = settlement.netValueCents;
      if (settlement.paidAt) data.providerPaidAt = new Date(settlement.paidAt);
      if (settlement.estimatedCreditDate) data.providerEstimatedCreditAt = new Date(settlement.estimatedCreditDate);
      if (settlement.creditDate) data.providerCreditedAt = new Date(settlement.creditDate);
      if (Object.keys(data).length > 0) await this.prisma.charge.update({ where: { id: chargeId }, data });
    }
    return this.settleIfCredited(chargeId);
  }

  /**
   * Liquidação no ledger, uma vez por cobrança: com creditDate já alcançado, o
   * líquido que ainda está "a receber" passa a "disponível" (sacável) e os
   * recebíveis no processador viram caixa. Sem creditDate nada é liberado.
   */
  async settleIfCredited(chargeId: string, now: Date = new Date()) {
    return this.prisma.$transaction(async (tx) => {
      const charge = await tx.charge.findUniqueOrThrow({ where: { id: chargeId } });
      if (charge.settledAt || !charge.providerCreditedAt || charge.providerCreditedAt > now) return null;
      if (!['APPROVED', 'PARTIALLY_REFUNDED', 'REFUNDED', 'CHARGEBACK'].includes(charge.status)) return null;
      const approval = await tx.transaction.findFirst({ where: { chargeId, type: 'charge' } });
      if (!approval) return null;

      const { outstanding } = await this.outstandingNet(tx, chargeId);
      const platformGross = await this.chargeAccounting.processorReceivableFor(tx, chargeId);
      // Tarifa do processador só é conhecida com certeza quando não houve estorno nem chargeback antes do crédito.
      const processorFee =
        charge.providerNetValueCents !== null && platformGross === charge.amountCents ? charge.amountCents - charge.providerNetValueCents : 0;

      await this.chargeAccounting.onSettled(tx, {
        companyId: charge.companyId,
        chargeId,
        clientNetCents: outstanding,
        platformGrossCents: platformGross,
        processorFeeCents: processorFee,
      });
      const settled = await tx.charge.update({ where: { id: chargeId }, data: { settledAt: now } });
      await tx.auditLog.create({
        data: {
          actorUserId: null,
          companyId: charge.companyId,
          action: 'charge.settled',
          entity: 'Charge',
          entityId: chargeId,
          metadata: { clientNetCents: outstanding, platformGrossCents: platformGross, processorFeeCents: processorFee, creditedAt: charge.providerCreditedAt.toISOString() } as any,
        },
      });
      return settled;
    }, { isolationLevel: 'Serializable' });
  }

  /**
   * Rotina do worker: liquida cobranças cujo crédito já chegou e consulta o
   * processador sobre as aprovadas que ainda não têm data de crédito.
   */
  async refreshSettlements(limit = this.reconciliationBatchSize()) {
    const now = new Date();
    const due = await this.prisma.charge.findMany({
      where: { settledAt: null, providerCreditedAt: { lte: now } },
      select: { id: true },
      take: limit,
    });
    let settled = 0;
    for (const c of due) if (await this.settleIfCredited(c.id, now)) settled += 1;

    let refreshed = 0;
    let failed = 0;
    if (this.paymentProvider.name !== 'mock') {
      const unknown = await this.prisma.charge.findMany({
        where: {
          settledAt: null,
          providerCreditedAt: null,
          status: { in: ['APPROVED', 'PARTIALLY_REFUNDED'] },
          providerName: this.paymentProvider.name,
          providerPaymentId: { not: null },
          OR: [{ providerEstimatedCreditAt: null }, { providerEstimatedCreditAt: { lte: now } }],
        },
        orderBy: { updatedAt: 'asc' },
        select: { id: true, providerPaymentId: true },
        take: limit,
      });
      for (const c of unknown) {
        try {
          const result = await this.paymentProvider.getPayment(c.providerPaymentId!);
          await this.recordProviderSettlement(c.id, result.settlement);
          refreshed += 1;
        } catch {
          failed += 1;
        }
      }
    }
    return { settled, refreshed, failed };
  }

  private mapProviderStatus(status: ProviderPaymentResult['status']): ChargeStatus {
    return this.paymentProvider.name === 'getnet' ? mapGetnetStatus(status) : status as ChargeStatus;
  }

  private expiresAtForMethod(method: string): Date | undefined {
    if (method !== 'PIX' && method !== 'BOLETO') return undefined;
    const minutes = Number(process.env.PAYMENT_EXPIRATION_MINUTES ?? DEFAULT_PAYMENT_EXPIRATION_MINUTES);
    if (!Number.isFinite(minutes) || minutes <= 0) return undefined;
    return new Date(Date.now() + minutes * 60_000);
  }

  private paymentStateTtlSeconds(): number {
    const configured = Number(process.env.PAYMENT_STATE_TTL_SECONDS ?? DEFAULT_PAYMENT_STATE_TTL_SECONDS);
    return Number.isFinite(configured) && configured >= 60 ? Math.floor(configured) : DEFAULT_PAYMENT_STATE_TTL_SECONDS;
  }

  private reconciliationBatchSize(): number {
    const configured = Number(process.env.RECONCILIATION_BATCH_SIZE ?? DEFAULT_RECONCILIATION_BATCH_SIZE);
    return Number.isFinite(configured) && configured >= 1 ? Math.min(Math.floor(configured), 1000) : DEFAULT_RECONCILIATION_BATCH_SIZE;
  }

  private async getOwned(companyId: string, chargeId: string) {
    const charge = await this.prisma.charge.findFirst({ where: { id: chargeId, companyId } });
    if (!charge) throw new NotFoundException('Cobrança não encontrada.');
    return charge;
  }
}

export function failureMessageFromMetadata(metadata: unknown): string | null {
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) return null;
  const message = (metadata as { message?: unknown }).message;
  if (typeof message !== 'string') return null;
  const trimmed = message.trim();
  return trimmed.length > 0 ? trimmed : null;
}
