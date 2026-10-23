import { BadRequestException, ConflictException, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ChargesService, canTransition } from './charges.service';
import { PrismaService } from '../../../prisma/prisma.service';
import { LedgerService } from '../../ledger/services/ledger.service';
import { PAYMENT_PROVIDER } from '../../../integrations/payment-providers/payment-provider.interface';
import { ChargeMethodDto } from '../dtos/create-charge.dto';
import { RedisService } from '../../../infrastructure/redis/redis.service';
import { PaymentRecoveryQueue } from '../../../infrastructure/queues/payment-recovery.queue';
import { ChargeAccountingService } from '../../gl/charge-accounting.service';

function createTxMock() {
  const currentCharge = {
    id: 'charge-new',
    companyId: 'company-1',
    amountCents: 5_000,
    status: 'PROCESSING',
    providerName: 'mock',
    providerPaymentId: 'mock_123',
    createdAt: new Date(),
    updatedAt: new Date(),
    expiresAt: null,
  };
  return {
    charge: {
      create: jest.fn(),
      update: jest.fn().mockResolvedValue(currentCharge),
      findUniqueOrThrow: jest.fn().mockResolvedValue(currentCharge),
    },
    chargeEvent: { create: jest.fn() },
    transaction: { create: jest.fn(), findFirst: jest.fn(), findMany: jest.fn().mockResolvedValue([]) },
    refund: {
      create: jest.fn().mockResolvedValue({ id: 'refund-provider' }),
      update: jest.fn().mockImplementation(async ({ where }: any) => ({ id: where.id })),
      findMany: jest.fn().mockResolvedValue([]),
    },
    auditLog: { create: jest.fn() },
  };
}

describe('ChargesService', () => {
  let service: ChargesService;
  let prisma: any;
  let ledgerService: { append: jest.Mock };
  let paymentProvider: {
    name: string;
    createPayment: jest.Mock;
    getPayment: jest.Mock;
    cancelPayment: jest.Mock;
    refundPayment: jest.Mock;
  };
  let redis: {
    getJson: jest.Mock;
    setJson: jest.Mock;
    setIfAbsent: jest.Mock;
    releaseIfOwner: jest.Mock;
  };
  let recoveryQueue: { schedule: jest.Mock; metrics: jest.Mock };
  let chargeAccounting: {
    onApproved: jest.Mock;
    onReversal: jest.Mock;
    onChargebackReversal: jest.Mock;
    onSettled: jest.Mock;
    processorReceivableFor: jest.Mock;
  };

  beforeEach(async () => {
    const tx = createTxMock();

    prisma = {
      customer: { findFirst: jest.fn() },
      charge: { findUnique: jest.fn(), findFirst: jest.fn(), findMany: jest.fn(), count: jest.fn(), update: jest.fn() },
      refund: { findFirst: jest.fn(), findMany: jest.fn().mockResolvedValue([]), findUnique: jest.fn().mockResolvedValue(null), create: jest.fn().mockResolvedValue({ id: 'refund-1' }), update: jest.fn() },
      auditLog: { create: jest.fn() },
      $transaction: jest.fn(async (fnOrArray: any) => {
        if (typeof fnOrArray === 'function') return fnOrArray(tx);
        return Promise.all(fnOrArray);
      }),
      __tx: tx,
    };

    ledgerService = { append: jest.fn().mockResolvedValue({}) };
    paymentProvider = {
      name: 'mock',
      createPayment: jest.fn(),
      getPayment: jest.fn(),
      cancelPayment: jest.fn(),
      refundPayment: jest.fn().mockResolvedValue(undefined),
    };
    redis = {
      getJson: jest.fn().mockResolvedValue(null),
      setJson: jest.fn().mockResolvedValue(undefined),
      setIfAbsent: jest.fn().mockResolvedValue('OK'),
      releaseIfOwner: jest.fn().mockResolvedValue(1),
    };
    chargeAccounting = {
      onApproved: jest.fn(),
      onReversal: jest.fn(),
      onChargebackReversal: jest.fn(),
      onSettled: jest.fn(),
      processorReceivableFor: jest.fn().mockResolvedValue(0),
    };
    recoveryQueue = {
      schedule: jest.fn().mockResolvedValue(undefined),
      metrics: jest.fn().mockResolvedValue({ name: 'payment-recovery' }),
    };

    const moduleRef = await Test.createTestingModule({
      providers: [
        ChargesService,
        { provide: PrismaService, useValue: prisma },
        { provide: LedgerService, useValue: ledgerService },
        { provide: PAYMENT_PROVIDER, useValue: paymentProvider },
        { provide: RedisService, useValue: redis },
        { provide: PaymentRecoveryQueue, useValue: recoveryQueue },
        { provide: ChargeAccountingService, useValue: chargeAccounting },
      ],
    }).compile();

    service = moduleRef.get(ChargesService);
  });

  const actor = { userId: 'user-1', source: 'user:user-1' };

  const validDto = {
    method: ChargeMethodDto.CREDIT_CARD,
    amountCents: 5_000,
    customerId: 'customer-1',
    idempotencyKey: 'idem-key-1',
  };

  it('rejeita cobrança para cliente que não pertence à empresa autenticada', async () => {
    prisma.customer.findFirst.mockResolvedValue(null);

    await expect(service.create('company-1', actor, validDto)).rejects.toThrow(BadRequestException);
    expect(paymentProvider.createPayment).not.toHaveBeenCalled();
  });

  it('idempotência: reenviar a mesma chave retorna a cobrança existente, sem chamar o provider de novo', async () => {
    prisma.customer.findFirst.mockResolvedValue({ id: 'customer-1', name: 'Ana', document: '123' });
    prisma.charge.findUnique.mockResolvedValue({ id: 'charge-existing', companyId: 'company-1', idempotencyKey: 'idem-key-1' });

    const result = await service.create('company-1', actor, validDto);

    expect(result.id).toBe('charge-existing');
    expect(paymentProvider.createPayment).not.toHaveBeenCalled();
    expect(redis.setJson).toHaveBeenCalledWith('idempotency:company-1:idem-key-1', { chargeId: 'charge-existing' }, expect.any(Number));
  });

  it('rejeita replay de idempotency key pertencente a outra empresa', async () => {
    prisma.customer.findFirst.mockResolvedValue({ id: 'customer-1', name: 'Ana', document: '123' });
    prisma.charge.findUnique.mockResolvedValue({ id: 'charge-existing', companyId: 'company-OUTRA', idempotencyKey: 'idem-key-1' });

    await expect(service.create('company-1', actor, validDto)).rejects.toThrow(ConflictException);
  });

  it('cobrança aprovada gera Transaction e lançamento de ledger com taxa deduzida', async () => {
    prisma.customer.findFirst.mockResolvedValue({ id: 'customer-1', name: 'Ana', document: '123' });
    prisma.charge.findUnique.mockResolvedValue(null);
    paymentProvider.createPayment.mockResolvedValue({ providerPaymentId: 'mock_123', status: 'APPROVED', raw: {} });
    prisma.__tx.charge.create.mockResolvedValue({ id: 'charge-new', status: 'PROCESSING', companyId: 'company-1', amountCents: 5_000, createdAt: new Date(), updatedAt: new Date() });
    prisma.__tx.charge.update.mockResolvedValue({ id: 'charge-new', status: 'APPROVED', companyId: 'company-1', amountCents: 5_000, providerName: 'mock', providerPaymentId: 'mock_123', createdAt: new Date(), updatedAt: new Date() });
    prisma.charge.findFirst.mockResolvedValue({ id: 'charge-new', companyId: 'company-1', status: 'APPROVED' });

    await service.create('company-1', actor, validDto);

    expect(prisma.__tx.transaction.create).toHaveBeenCalledTimes(1);
    const txArgs = prisma.__tx.transaction.create.mock.calls[0][0].data;
    expect(txArgs.amountCents).toBe(5_000);
    expect(txArgs.feeCents).toBeGreaterThan(0);
    expect(txArgs.netAmountCents).toBe(5_000 - txArgs.feeCents);
    expect(ledgerService.append).toHaveBeenCalledWith(prisma.__tx, expect.objectContaining({ type: 'CREDIT', amountCents: txArgs.amountCents }));
    expect(ledgerService.append).toHaveBeenCalledWith(prisma.__tx, expect.objectContaining({ type: 'FEE', amountCents: txArgs.feeCents }));
    expect(chargeAccounting.onApproved).toHaveBeenCalledWith(
      prisma.__tx,
      expect.objectContaining({ companyId: 'company-1', chargeId: 'charge-new', grossCents: 5_000, feeCents: txArgs.feeCents }),
    );
  });

  it('cobrança PIX pendente recebe expiresAt e não gera lançamento até ser confirmada', async () => {
    prisma.customer.findFirst.mockResolvedValue({ id: 'customer-1', name: 'Ana', document: '123' });
    prisma.charge.findUnique.mockResolvedValue(null);
    paymentProvider.createPayment.mockResolvedValue({ providerPaymentId: 'mock_pix_1', status: 'PENDING', raw: {} });
    prisma.__tx.charge.create.mockResolvedValue({ id: 'charge-pix', status: 'PROCESSING', companyId: 'company-1', amountCents: 5_000, createdAt: new Date(), updatedAt: new Date() });
    prisma.__tx.charge.update.mockResolvedValue({ id: 'charge-pix', status: 'PENDING', companyId: 'company-1', amountCents: 5_000, providerName: 'mock', providerPaymentId: 'mock_pix_1', createdAt: new Date(), updatedAt: new Date() });
    prisma.charge.findFirst.mockResolvedValue({ id: 'charge-pix', companyId: 'company-1', status: 'PENDING' });

    await service.create('company-1', actor, { ...validDto, method: ChargeMethodDto.PIX });

    expect(prisma.__tx.charge.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ expiresAt: expect.any(Date) }) }));
    expect(prisma.__tx.transaction.create).not.toHaveBeenCalled();
    expect(ledgerService.append).not.toHaveBeenCalled();
    expect(recoveryQueue.schedule).toHaveBeenCalledWith('charge-pix');
  });

  it('getStatus prioriza o estado Redis quando o tenant corresponde', async () => {
    redis.getJson.mockResolvedValue({ paymentId: 'charge-1', companyId: 'company-1', status: 'PENDING' });

    await expect(service.getStatus('company-1', 'charge-1')).resolves.toEqual(expect.objectContaining({ status: 'PENDING' }));
    expect(prisma.charge.findFirst).not.toHaveBeenCalled();
  });

  describe('webhook do provider', () => {
    const settledCharge = {
      id: 'charge-1', companyId: 'company-1', amountCents: 5_000, status: 'APPROVED',
      providerName: 'asaas', providerPaymentId: 'provider-1', expiresAt: null,
    };

    function chargeAt(status: string) {
      prisma.charge.findFirst.mockResolvedValue({ ...settledCharge, status });
      prisma.__tx.charge.findUniqueOrThrow.mockResolvedValue({ ...settledCharge, status });
    }

    function updatesTo(status: string) {
      prisma.__tx.charge.update.mockResolvedValue({ ...settledCharge, status });
    }

    it('com outro evento da mesma cobrança em andamento, recusa sem tocar na cobrança (provider reenvia)', async () => {
      redis.setIfAbsent.mockResolvedValue(null);

      await expect(service.applyProviderWebhook('provider-1', 'APPROVED' as any, 'event-1', {})).rejects.toThrow(ConflictException);
      expect(prisma.charge.findFirst).not.toHaveBeenCalled();
    });

    it('libera o lock quando a cobrança ainda não existe, para o reenvio ser aplicado (sem perder o evento)', async () => {
      prisma.charge.findFirst.mockResolvedValue(null);

      await expect(service.applyProviderWebhook('provider-x', 'APPROVED' as any, 'event-2', {})).rejects.toThrow(NotFoundException);
      expect(redis.releaseIfOwner).toHaveBeenCalledWith('lock:webhook:mock:provider-x', expect.any(String));
    });

    it('ignora regressão APPROVED → PENDING (evento fora de ordem) e registra auditoria', async () => {
      chargeAt('APPROVED');

      await service.applyProviderWebhook('provider-1', 'PENDING' as any, 'event-3', {});

      expect(prisma.__tx.charge.update).not.toHaveBeenCalled();
      expect(prisma.__tx.transaction.create).not.toHaveBeenCalled();
      expect(ledgerService.append).not.toHaveBeenCalled();
      expect(prisma.auditLog.create).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ action: 'charge.transition_rejected' }) }),
      );
    });

    it('nunca liquida duas vezes: aprovação de cobrança já liquidada não gera novo crédito', async () => {
      chargeAt('EXPIRED');
      updatesTo('APPROVED');
      prisma.__tx.transaction.findFirst.mockResolvedValue({ id: 'tx-settlement', type: 'charge' });

      await service.applyProviderWebhook('provider-1', 'APPROVED' as any, 'event-4', {});

      expect(prisma.__tx.charge.update).toHaveBeenCalled();
      expect(prisma.__tx.transaction.create).not.toHaveBeenCalled();
      expect(ledgerService.append).not.toHaveBeenCalled();
    });

    it('liquidação grava Transaction com chave de idempotência única', async () => {
      chargeAt('PENDING');
      updatesTo('APPROVED');

      await service.applyProviderWebhook('provider-1', 'APPROVED' as any, 'event-5', {});

      expect(prisma.__tx.transaction.create).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ type: 'charge', idempotencyKey: 'charge:charge-1:settlement' }) }),
      );
    });

    it('estorno informado pelo provider debita o líquido no ledger', async () => {
      chargeAt('APPROVED');
      updatesTo('REFUNDED');
      prisma.__tx.transaction.findMany.mockResolvedValue([{ type: 'charge', netAmountCents: 4_875 }]);

      await service.applyProviderWebhook('provider-1', 'REFUNDED' as any, 'event-6', {});

      expect(prisma.__tx.refund.create).toHaveBeenCalled();
      expect(prisma.__tx.transaction.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ type: 'refund', netAmountCents: 4_875, idempotencyKey: 'charge:charge-1:refund:full' }),
        }),
      );
      expect(ledgerService.append).toHaveBeenCalledWith(prisma.__tx, expect.objectContaining({ type: 'REFUND', amountCents: 4_875 }));
      expect(chargeAccounting.onReversal).toHaveBeenCalledWith(
        prisma.__tx,
        expect.objectContaining({ kind: 'refund', grossCents: 5_000, netCents: 4_875, settled: false, idempotencyKey: 'gl:charge:charge-1:refund:full' }),
      );
    });

    it('estorno de cobrança já liquidada debita o saldo disponível, não o a receber', async () => {
      prisma.charge.findFirst.mockResolvedValue({ ...settledCharge, status: 'APPROVED', settledAt: new Date('2026-10-01') });
      prisma.__tx.charge.findUniqueOrThrow.mockResolvedValue({ ...settledCharge, status: 'APPROVED', settledAt: new Date('2026-10-01') });
      updatesTo('REFUNDED');
      prisma.__tx.charge.update.mockResolvedValue({ ...settledCharge, status: 'REFUNDED', settledAt: new Date('2026-10-01') });
      prisma.__tx.transaction.findMany.mockResolvedValue([{ type: 'charge', netAmountCents: 4_875 }]);

      await service.applyProviderWebhook('provider-1', 'REFUNDED' as any, 'event-6b', {});

      expect(chargeAccounting.onReversal).toHaveBeenCalledWith(prisma.__tx, expect.objectContaining({ kind: 'refund', settled: true }));
    });

    it('estorno do provider sem liquidação anterior não debita nada', async () => {
      chargeAt('APPROVED');
      updatesTo('REFUNDED');
      prisma.__tx.transaction.findMany.mockResolvedValue([]);

      await service.applyProviderWebhook('provider-1', 'REFUNDED' as any, 'event-7', {});

      expect(ledgerService.append).not.toHaveBeenCalled();
    });

    it('chargeback aberto debita o líquido', async () => {
      chargeAt('APPROVED');
      updatesTo('CHARGEBACK');
      prisma.__tx.transaction.findMany.mockResolvedValue([{ type: 'charge', netAmountCents: 4_875 }]);

      await service.applyProviderWebhook('provider-1', 'CHARGEBACK' as any, 'event-8', {});

      expect(prisma.__tx.transaction.create).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ type: 'chargeback', idempotencyKey: 'charge:charge-1:chargeback:1' }) }),
      );
      expect(ledgerService.append).toHaveBeenCalledWith(prisma.__tx, expect.objectContaining({ type: 'CHARGEBACK', amountCents: 4_875 }));
    });

    it('chargeback revertido devolve o débito sem liquidar a cobrança de novo', async () => {
      chargeAt('CHARGEBACK');
      updatesTo('APPROVED');
      prisma.__tx.transaction.findMany.mockResolvedValue([
        { type: 'charge', netAmountCents: 4_875 },
        { type: 'chargeback', netAmountCents: 4_875 },
      ]);

      await service.applyProviderWebhook('provider-1', 'APPROVED' as any, 'event-9', {});

      expect(prisma.__tx.transaction.create).toHaveBeenCalledTimes(1);
      expect(prisma.__tx.transaction.create).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ type: 'chargeback_reversal', netAmountCents: 4_875 }) }),
      );
      expect(ledgerService.append).toHaveBeenCalledTimes(1);
      expect(ledgerService.append).toHaveBeenCalledWith(prisma.__tx, expect.objectContaining({ type: 'CREDIT', amountCents: 4_875 }));
    });

    it('estorno parcial sem valor confiável não lança nada e sinaliza revisão', async () => {
      chargeAt('APPROVED');
      updatesTo('PARTIALLY_REFUNDED');

      await service.applyProviderWebhook('provider-1', 'PARTIALLY_REFUNDED' as any, 'event-10', {});

      expect(ledgerService.append).not.toHaveBeenCalled();
      expect(prisma.__tx.auditLog.create).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ action: 'ledger.review_required' }) }),
      );
    });
  });

  describe('liquidação (saldo disponível só com crédito informado)', () => {
    const credited = {
      id: 'charge-1', companyId: 'company-1', amountCents: 5_000, status: 'APPROVED',
      providerNetValueCents: 4_901, providerCreditedAt: new Date('2026-10-20T03:00:00Z'), settledAt: null,
    };

    it('com data de crédito alcançada, move o líquido para disponível uma única vez', async () => {
      prisma.__tx.charge.findUniqueOrThrow.mockResolvedValue(credited);
      prisma.__tx.transaction.findFirst.mockResolvedValue({ id: 'tx-approval', type: 'charge' });
      prisma.__tx.transaction.findMany.mockResolvedValue([{ type: 'charge', netAmountCents: 4_875 }]);
      chargeAccounting.processorReceivableFor.mockResolvedValue(5_000);
      prisma.__tx.charge.update.mockResolvedValue({ ...credited, settledAt: new Date() });

      const result = await service.settleIfCredited('charge-1', new Date('2026-10-21T12:00:00Z'));

      expect(result).not.toBeNull();
      expect(chargeAccounting.onSettled).toHaveBeenCalledWith(prisma.__tx, {
        companyId: 'company-1',
        chargeId: 'charge-1',
        clientNetCents: 4_875,
        platformGrossCents: 5_000,
        processorFeeCents: 99,
      });
      expect(prisma.__tx.charge.update).toHaveBeenCalledWith(expect.objectContaining({ data: { settledAt: expect.any(Date) } }));
    });

    it('sem data de crédito nada é liberado (saldo elegível continua zero)', async () => {
      prisma.__tx.charge.findUniqueOrThrow.mockResolvedValue({ ...credited, providerCreditedAt: null });
      await expect(service.settleIfCredited('charge-1')).resolves.toBeNull();
      expect(chargeAccounting.onSettled).not.toHaveBeenCalled();
    });

    it('data de crédito no futuro ainda não libera', async () => {
      prisma.__tx.charge.findUniqueOrThrow.mockResolvedValue({ ...credited, providerCreditedAt: new Date('2026-12-01T03:00:00Z') });
      await expect(service.settleIfCredited('charge-1', new Date('2026-10-21T12:00:00Z'))).resolves.toBeNull();
      expect(chargeAccounting.onSettled).not.toHaveBeenCalled();
    });

    it('cobrança já liquidada não liquida de novo', async () => {
      prisma.__tx.charge.findUniqueOrThrow.mockResolvedValue({ ...credited, settledAt: new Date('2026-10-20') });
      await expect(service.settleIfCredited('charge-1')).resolves.toBeNull();
      expect(chargeAccounting.onSettled).not.toHaveBeenCalled();
    });

    it('com estorno antes do crédito, a tarifa do processador não é estimada', async () => {
      prisma.__tx.charge.findUniqueOrThrow.mockResolvedValue({ ...credited, status: 'PARTIALLY_REFUNDED' });
      prisma.__tx.transaction.findFirst.mockResolvedValue({ id: 'tx-approval', type: 'charge' });
      prisma.__tx.transaction.findMany.mockResolvedValue([
        { type: 'charge', netAmountCents: 4_875 },
        { type: 'refund', netAmountCents: 975 },
      ]);
      chargeAccounting.processorReceivableFor.mockResolvedValue(4_000);
      prisma.__tx.charge.update.mockResolvedValue({ ...credited, settledAt: new Date() });

      await service.settleIfCredited('charge-1', new Date('2026-10-21T12:00:00Z'));

      expect(chargeAccounting.onSettled).toHaveBeenCalledWith(prisma.__tx, expect.objectContaining({ clientNetCents: 3_900, platformGrossCents: 4_000, processorFeeCents: 0 }));
    });

    it('webhook com o mesmo status grava a data de crédito informada', async () => {
      prisma.charge.findFirst.mockResolvedValue({ id: 'charge-1', status: 'APPROVED', companyId: 'company-1' });
      prisma.__tx.charge.findUniqueOrThrow.mockResolvedValue({ ...credited, providerCreditedAt: null });

      await service.applyProviderWebhook('provider-1', 'APPROVED' as any, 'evt-received', {}, {
        netValueCents: 4_901,
        creditDate: '2026-10-21T03:00:00.000Z',
      });

      expect(prisma.charge.update).toHaveBeenCalledWith({
        where: { id: 'charge-1' },
        data: { providerNetValueCents: 4_901, providerCreditedAt: new Date('2026-10-21T03:00:00.000Z') },
      });
    });
  });

  describe('canTransition', () => {
    it.each([
      ['APPROVED', 'PENDING'],
      ['APPROVED', 'PROCESSING'],
      ['APPROVED', 'EXPIRED'],
      ['APPROVED', 'CANCELED'],
      ['REFUNDED', 'APPROVED'],
      ['REFUNDED', 'CHARGEBACK'],
      ['PARTIALLY_REFUNDED', 'APPROVED'],
    ])('bloqueia %s → %s', (from, to) => {
      expect(canTransition(from as any, to as any)).toBe(false);
    });

    it.each([
      ['PENDING', 'APPROVED'],
      ['EXPIRED', 'APPROVED'],
      ['APPROVED', 'REFUNDED'],
      ['APPROVED', 'CHARGEBACK'],
      ['CHARGEBACK', 'APPROVED'],
    ])('permite %s → %s', (from, to) => {
      expect(canTransition(from as any, to as any)).toBe(true);
    });
  });

  it('recupera cobrança pendente consultando o provider e liquida uma aprovação uma única vez', async () => {
    prisma.charge.findUnique.mockResolvedValue({
      id: 'charge-1', companyId: 'company-1', amountCents: 5_000, status: 'PENDING',
      providerName: 'mock', providerPaymentId: 'provider-1', expiresAt: null,
    });
    prisma.__tx.charge.findUniqueOrThrow.mockResolvedValue({
      id: 'charge-1', companyId: 'company-1', amountCents: 5_000, status: 'PENDING',
      providerName: 'mock', providerPaymentId: 'provider-1', expiresAt: null,
    });
    prisma.__tx.charge.update.mockResolvedValue({
      id: 'charge-1', companyId: 'company-1', amountCents: 5_000, status: 'APPROVED',
      providerName: 'mock', providerPaymentId: 'provider-1', expiresAt: null,
    });
    paymentProvider.getPayment.mockResolvedValue({ providerPaymentId: 'provider-1', status: 'APPROVED', raw: {} });

    await service.recoverPendingCharge('charge-1');

    expect(paymentProvider.getPayment).toHaveBeenCalledWith('provider-1');
    expect(prisma.__tx.transaction.create).toHaveBeenCalledTimes(1);
    expect(ledgerService.append).toHaveBeenCalledTimes(2);
  });

  describe('cancel', () => {
    it('permite cancelar cobrança PENDING', async () => {
      prisma.charge.findFirst.mockResolvedValue({ id: 'charge-1', status: 'PENDING', providerPaymentId: 'mock_1' });
      prisma.__tx.charge.update.mockResolvedValue({ id: 'charge-1', status: 'CANCELED', companyId: 'company-1', amountCents: 5_000 });

      await service.cancel('company-1', 'charge-1', actor);

      expect(paymentProvider.cancelPayment).toHaveBeenCalledWith('mock_1');
      expect(prisma.__tx.chargeEvent.create).toHaveBeenCalled();
    });

    it('rejeita cancelar cobrança já aprovada (deve usar estorno, não cancelamento)', async () => {
      prisma.charge.findFirst.mockResolvedValue({ id: 'charge-1', status: 'APPROVED' });

      await expect(service.cancel('company-1', 'charge-1', actor)).rejects.toThrow(BadRequestException);
      expect(paymentProvider.cancelPayment).not.toHaveBeenCalled();
    });
  });

  describe('refund', () => {
    const approvedCharge = {
      id: 'charge-1',
      companyId: 'company-1',
      amountCents: 5_000,
      status: 'APPROVED',
      providerPaymentId: 'mock_123',
    };

    it('estorna o saldo restante, lança REFUND do líquido e marca REFUNDED', async () => {
      prisma.charge.findFirst.mockResolvedValue(approvedCharge);
      prisma.refund.findUnique.mockResolvedValue(null);
      prisma.refund.findFirst.mockResolvedValue(null);
      prisma.refund.findMany.mockResolvedValue([]);
      prisma.refund.create.mockResolvedValue({ id: 'refund-1' });
      prisma.__tx.charge.findUniqueOrThrow.mockResolvedValue(approvedCharge);
      prisma.__tx.transaction.findFirst.mockResolvedValue({ netAmountCents: 4_875 });
      prisma.__tx.refund.update.mockResolvedValue({ id: 'refund-1', status: 'succeeded' });
      prisma.__tx.charge.update.mockResolvedValue({ ...approvedCharge, status: 'REFUNDED' });

      await service.refund('company-1', 'charge-1', actor, 'cliente pediu', undefined, 'refund-key-full-01');

      expect(paymentProvider.refundPayment).toHaveBeenCalledWith({
        providerPaymentId: 'mock_123',
        amountCents: 5_000,
        reason: 'cliente pediu',
      });
      expect(prisma.refund.create).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ amountCents: 5_000, status: 'pending', idempotencyKey: 'refund-key-full-01' }) }),
      );
      expect(ledgerService.append).toHaveBeenCalledWith(
        prisma.__tx,
        expect.objectContaining({ type: 'REFUND', amountCents: 4_875 }),
      );
      expect(prisma.__tx.charge.update).toHaveBeenCalledWith(
        expect.objectContaining({ data: { status: 'REFUNDED' } }),
      );
    });

    it('permite estorno parcial, calcula a parcela líquida e mantém saldo reembolsável', async () => {
      prisma.charge.findFirst.mockResolvedValue(approvedCharge);
      prisma.refund.findUnique.mockResolvedValue(null);
      prisma.refund.findFirst.mockResolvedValue(null);
      prisma.refund.findMany.mockResolvedValue([]);
      prisma.refund.create.mockResolvedValue({ id: 'refund-partial-1' });
      prisma.__tx.charge.findUniqueOrThrow.mockResolvedValue(approvedCharge);
      prisma.__tx.transaction.findFirst.mockResolvedValue({ netAmountCents: 4_875 });
      prisma.__tx.refund.update.mockResolvedValue({ id: 'refund-partial-1', status: 'succeeded' });
      prisma.__tx.charge.update.mockResolvedValue({ ...approvedCharge, status: 'PARTIALLY_REFUNDED' });

      await service.refund('company-1', 'charge-1', actor, 'devolução parcial', 2_000, 'refund-key-part-001');

      expect(paymentProvider.refundPayment).toHaveBeenCalledWith({
        providerPaymentId: 'mock_123', amountCents: 2_000, reason: 'devolução parcial',
      });
      expect(ledgerService.append).toHaveBeenCalledWith(
        prisma.__tx,
        expect.objectContaining({ type: 'REFUND', amountCents: 1_950 }),
      );
      expect(prisma.__tx.charge.update).toHaveBeenCalledWith(
        expect.objectContaining({ data: { status: 'PARTIALLY_REFUNDED' } }),
      );
    });

    it('devolve a cobrança sem repetir o provider quando a chave já foi concluída', async () => {
      prisma.charge.findFirst.mockResolvedValue(approvedCharge);
      prisma.refund.findUnique.mockResolvedValue({ id: 'refund-1', chargeId: 'charge-1', status: 'succeeded' });

      await service.refund('company-1', 'charge-1', actor, undefined, undefined, 'refund-key-replay-1');

      expect(paymentProvider.refundPayment).not.toHaveBeenCalled();
      expect(prisma.refund.create).not.toHaveBeenCalled();
    });

    it('rejeita valor superior ao saldo bruto ainda estornável', async () => {
      prisma.charge.findFirst.mockResolvedValue({ ...approvedCharge, status: 'PARTIALLY_REFUNDED' });
      prisma.refund.findUnique.mockResolvedValue(null);
      prisma.refund.findFirst.mockResolvedValue(null);
      prisma.refund.findMany.mockResolvedValue([{ amountCents: 3_000 }]);

      await expect(service.refund('company-1', 'charge-1', actor, undefined, 2_001, 'refund-key-over-01'))
        .rejects.toThrow(BadRequestException);
      expect(paymentProvider.refundPayment).not.toHaveBeenCalled();
      expect(prisma.refund.create).not.toHaveBeenCalled();
    });

    it('preserva uma reserva pendente se o resultado externo do provider for ambíguo', async () => {
      prisma.charge.findFirst.mockResolvedValue(approvedCharge);
      prisma.refund.findUnique.mockResolvedValue(null);
      prisma.refund.findFirst.mockResolvedValue(null);
      prisma.refund.findMany.mockResolvedValue([]);
      prisma.refund.create.mockResolvedValue({ id: 'refund-pending-1' });
      paymentProvider.refundPayment.mockRejectedValue(new Error('timeout de rede'));

      await expect(service.refund('company-1', 'charge-1', actor, undefined, 1_000, 'refund-key-timeout-01'))
        .rejects.toThrow('timeout de rede');
      expect(prisma.refund.create).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ status: 'pending', amountCents: 1_000 }) }),
      );
      expect(prisma.__tx.charge.update).not.toHaveBeenCalled();
    });

    it('rejeita estorno de cobrança pendente', async () => {
      prisma.charge.findFirst.mockResolvedValue({ ...approvedCharge, status: 'PENDING' });

      await expect(service.refund('company-1', 'charge-1', actor, undefined, undefined, 'refund-key-pending-1')).rejects.toThrow(BadRequestException);
      expect(paymentProvider.refundPayment).not.toHaveBeenCalled();
    });

    it('rejeita segundo estorno da mesma cobrança', async () => {
      prisma.charge.findFirst.mockResolvedValue({ ...approvedCharge, status: 'REFUNDED' });

      await expect(service.refund('company-1', 'charge-1', actor, undefined, undefined, 'refund-key-done-001')).rejects.toThrow(ConflictException);
      expect(paymentProvider.refundPayment).not.toHaveBeenCalled();
    });

    it('com outro estorno da mesma cobrança em andamento, não chama o provider', async () => {
      prisma.charge.findFirst.mockResolvedValue(approvedCharge);
      redis.setIfAbsent.mockResolvedValue(null);

      await expect(service.refund('company-1', 'charge-1', actor)).rejects.toThrow(ConflictException);
      expect(paymentProvider.refundPayment).not.toHaveBeenCalled();
    });

    it('se o webhook de estorno chegou antes, devolve a cobrança estornada sem novo lançamento', async () => {
      prisma.charge.findFirst.mockResolvedValue(approvedCharge);
      prisma.refund.findFirst.mockResolvedValue(null);
      prisma.__tx.charge.findUniqueOrThrow.mockResolvedValue({ ...approvedCharge, status: 'REFUNDED' });

      const result = await service.refund('company-1', 'charge-1', actor);

      expect(result.status).toBe('REFUNDED');
      expect(prisma.__tx.refund.update).toHaveBeenCalledWith({ where: { id: 'refund-1' }, data: { status: 'succeeded' } });
      expect(prisma.__tx.transaction.create).not.toHaveBeenCalled();
      expect(ledgerService.append).not.toHaveBeenCalled();
      expect(redis.releaseIfOwner).toHaveBeenCalledWith('lock:refund:charge-1', expect.any(String));
    });

    it('aceita estorno sem Idempotency-Key (compatível com integrações existentes)', async () => {
      prisma.charge.findFirst.mockResolvedValue(approvedCharge);
      prisma.__tx.charge.findUniqueOrThrow.mockResolvedValue(approvedCharge);
      prisma.__tx.transaction.findFirst.mockResolvedValue({ netAmountCents: 4_875 });
      prisma.__tx.charge.update.mockResolvedValue({ ...approvedCharge, status: 'REFUNDED' });

      const result = await service.refund('company-1', 'charge-1', actor);

      expect(result.status).toBe('REFUNDED');
      expect(prisma.refund.create).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ status: 'pending', idempotencyKey: null }) }),
      );
      expect(prisma.__tx.transaction.create).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ idempotencyKey: 'charge:charge-1:refund:refund-1' }) }),
      );
    });

    it('rejeita Idempotency-Key curta demais antes de qualquer efeito', async () => {
      await expect(service.refund('company-1', 'charge-1', actor, undefined, undefined, 'abc')).rejects.toThrow(BadRequestException);
      expect(redis.setIfAbsent).not.toHaveBeenCalled();
      expect(paymentProvider.refundPayment).not.toHaveBeenCalled();
    });

    it('recusa definitiva do provider libera a reserva; falha ambígua a mantém pendente', async () => {
      prisma.charge.findFirst.mockResolvedValue(approvedCharge);
      paymentProvider.refundPayment.mockRejectedValueOnce(new BadRequestException('saldo insuficiente no provider'));
      await expect(service.refund('company-1', 'charge-1', actor)).rejects.toThrow(BadRequestException);
      expect(prisma.refund.update).toHaveBeenCalledWith({ where: { id: 'refund-1' }, data: { status: 'failed' } });

      prisma.refund.update.mockClear();
      paymentProvider.refundPayment.mockRejectedValueOnce(new ServiceUnavailableException('timeout'));
      await expect(service.refund('company-1', 'charge-1', actor)).rejects.toThrow(ServiceUnavailableException);
      expect(prisma.refund.update).not.toHaveBeenCalled();
    });

    it('falha no ledger depois do estorno no provider fica registrada para conciliação', async () => {
      prisma.charge.findFirst.mockResolvedValue(approvedCharge);
      prisma.refund.findFirst.mockResolvedValue(null);
      prisma.__tx.charge.findUniqueOrThrow.mockRejectedValue(new Error('serialization failure'));

      await expect(service.refund('company-1', 'charge-1', actor)).rejects.toThrow('serialization failure');
      expect(paymentProvider.refundPayment).toHaveBeenCalled();
      expect(prisma.auditLog.create).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ action: 'charge.refund_ledger_pending' }) }),
      );
    });
  });

  describe('simulatePixConfirmation', () => {
    it('aprova PIX pendente via simulação de sandbox', async () => {
      prisma.charge.findFirst.mockResolvedValue({
        id: 'charge-pix',
        method: 'PIX',
        status: 'PENDING',
        companyId: 'company-1',
        amountCents: 5_000,
      });
      prisma.__tx.charge.findUniqueOrThrow.mockResolvedValue({
        id: 'charge-pix',
        status: 'PENDING',
        companyId: 'company-1',
        amountCents: 5_000,
      });
      prisma.__tx.charge.update.mockResolvedValue({
        id: 'charge-pix',
        status: 'APPROVED',
        companyId: 'company-1',
        amountCents: 5_000,
      });

      await service.simulatePixConfirmation('company-1', 'charge-pix', actor);

      expect(prisma.__tx.charge.update).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ status: 'APPROVED' }) }),
      );
    });

    it('rejeita simulação de cartão já aprovado', async () => {
      prisma.charge.findFirst.mockResolvedValue({
        id: 'charge-1',
        method: 'CREDIT_CARD',
        status: 'APPROVED',
      });

      await expect(service.simulatePixConfirmation('company-1', 'charge-1', actor)).rejects.toThrow(
        BadRequestException,
      );
    });

    it('bloqueia simulação quando o provider não é o mock interno', async () => {
      paymentProvider.name = 'asaas';
      await expect(service.simulatePixConfirmation('company-1', 'charge-pix', actor)).rejects.toThrow(
        BadRequestException,
      );
      expect(prisma.charge.findFirst).not.toHaveBeenCalled();
    });
  });
});
