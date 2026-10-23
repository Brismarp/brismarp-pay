import { BadRequestException } from '@nestjs/common';
import { ClientAccounts, PlatformAccounts } from './chart-of-accounts';
import { ChargeAccountingService } from './charge-accounting.service';
import { assertBalanced, GlService, Posting } from './gl.service';
import { eligibleFromAvailable } from './gl-reconciliation.service';

const usdtAccount = { ...PlatformAccounts.asaasCash(), code: 'provedor:x:usdt', currency: 'USDT' as const };

function txMock(existing: any = null, accountOverride?: Partial<any>) {
  const accounts: any[] = [];
  return {
    accounts,
    glTransaction: {
      findUnique: jest.fn().mockResolvedValue(existing),
      create: jest.fn(async ({ data }: any) => ({ id: 'gl-tx-1', ...data })),
    },
    glAccount: {
      createMany: jest.fn(async ({ data }: any) => {
        for (const d of data) if (!accounts.find((a) => a.code === d.code)) accounts.push({ id: `acc:${d.code}`, ...d, ...accountOverride });
      }),
      findMany: jest.fn(async ({ where }: any) => accounts.filter((a) => where.code.in.includes(a.code))),
    },
  };
}

/** Soma por moeda: débitos positivos, créditos negativos — tem que dar zero. */
function totals(postings: Posting[]) {
  const map: Record<string, bigint> = {};
  for (const p of postings) map[p.account.currency] = (map[p.account.currency] ?? 0n) + (p.side === 'DEBIT' ? p.amountMinor : -p.amountMinor);
  return map;
}

describe('Ledger de partidas dobradas', () => {
  describe('assertBalanced', () => {
    const a = ClientAccounts.receivable('c1');
    const b = PlatformAccounts.processorReceivables();

    it('aceita débitos iguais aos créditos', () => {
      expect(() => assertBalanced([{ account: b, side: 'DEBIT', amountMinor: 100n }, { account: a, side: 'CREDIT', amountMinor: 100n }])).not.toThrow();
    });
    it('recusa diferença de um centavo', () => {
      expect(() => assertBalanced([{ account: b, side: 'DEBIT', amountMinor: 100n }, { account: a, side: 'CREDIT', amountMinor: 99n }])).toThrow(BadRequestException);
    });
    it('recusa BRL contra USDT sem conversão (cada moeda fecha sozinha)', () => {
      expect(() => assertBalanced([{ account: usdtAccount, side: 'DEBIT', amountMinor: 100n }, { account: a, side: 'CREDIT', amountMinor: 100n }])).toThrow(/não fecha/);
    });
    it('recusa partida única e valor zero', () => {
      expect(() => assertBalanced([{ account: a, side: 'DEBIT', amountMinor: 100n }])).toThrow(/duas partidas/);
      expect(() => assertBalanced([{ account: b, side: 'DEBIT', amountMinor: 0n }, { account: a, side: 'CREDIT', amountMinor: 0n }])).toThrow(/zero/);
    });
  });

  describe('GlService.post', () => {
    const postings: Posting[] = [
      { account: PlatformAccounts.processorReceivables(), side: 'DEBIT', amountMinor: 12_900n },
      { account: ClientAccounts.receivable('c1'), side: 'CREDIT', amountMinor: 12_900n },
    ];

    it('cria as contas que faltam e grava os lançamentos na moeda de cada conta', async () => {
      const tx = txMock();
      const result = await new GlService({} as any).post(tx as any, { idempotencyKey: 'k1', kind: 't', description: 'd', createdBy: 'system', postings });
      expect(result.replayed).toBe(false);
      expect(tx.glAccount.createMany).toHaveBeenCalledWith(expect.objectContaining({ skipDuplicates: true }));
      const entries = tx.glTransaction.create.mock.calls[0][0].data.entries.create;
      expect(entries).toEqual([
        { accountId: 'acc:plataforma:recebiveis_processador', side: 'DEBIT', amountMinor: 12_900n, currency: 'BRL' },
        { accountId: 'acc:cliente:c1:a_receber', side: 'CREDIT', amountMinor: 12_900n, currency: 'BRL' },
      ]);
    });

    it('mesma chave de idempotência devolve a transação existente sem gravar de novo', async () => {
      const tx = txMock({ id: 'gl-tx-existente' });
      const result = await new GlService({} as any).post(tx as any, { idempotencyKey: 'k1', kind: 't', description: 'd', createdBy: 'system', postings });
      expect(result).toEqual({ transaction: { id: 'gl-tx-existente' }, replayed: true });
      expect(tx.glTransaction.create).not.toHaveBeenCalled();
    });

    it('recusa conta existente com definição diferente (ex.: reserva que aceitaria saldo negativo)', async () => {
      const tx = txMock(null, { allowNegative: true });
      const reserved: Posting[] = [
        { account: ClientAccounts.available('c1'), side: 'DEBIT', amountMinor: 1n },
        { account: ClientAccounts.reserved('c1'), side: 'CREDIT', amountMinor: 1n },
      ];
      await expect(new GlService({} as any).post(tx as any, { idempotencyKey: 'k2', kind: 't', description: 'd', createdBy: 'system', postings: reserved })).rejects.toThrow(/outra definição/);
    });
  });

  describe('ChargeAccountingService', () => {
    let captured: any[];
    const gl = { post: jest.fn(async (_tx: any, input: any) => { captured.push(input); return { replayed: false }; }) };
    const service = new ChargeAccountingService(gl as any);
    beforeEach(() => { captured = []; gl.post.mockClear(); });

    it('aprovação: bruto a receber contra recebíveis, tarifa sai do a receber para a receita', async () => {
      await service.onApproved({} as any, { companyId: 'c1', chargeId: 'ch1', grossCents: 10_000, feeCents: 250, createdBy: 'system' });
      const p: Posting[] = captured[0].postings;
      expect(totals(p)).toEqual({ BRL: 0n });
      expect(p.map((x) => [x.account.code, x.side, x.amountMinor])).toEqual([
        ['plataforma:recebiveis_processador', 'DEBIT', 10_000n],
        ['cliente:c1:a_receber', 'CREDIT', 10_000n],
        ['cliente:c1:a_receber', 'DEBIT', 250n],
        ['plataforma:receita_tarifas', 'CREDIT', 250n],
      ]);
      expect(captured[0].idempotencyKey).toBe('gl:charge:ch1:approved');
    });

    it('estorno antes da liquidação debita o a receber; depois, o disponível e o caixa', async () => {
      await service.onReversal({} as any, { kind: 'refund', companyId: 'c1', chargeId: 'ch1', grossCents: 10_000, netCents: 9_750, settled: false, idempotencyKey: 'r1', createdBy: 'x' });
      await service.onReversal({} as any, { kind: 'refund', companyId: 'c1', chargeId: 'ch1', grossCents: 10_000, netCents: 9_750, settled: true, idempotencyKey: 'r2', createdBy: 'x' });
      for (const call of captured) expect(totals(call.postings)).toEqual({ BRL: 0n });
      expect(captured[0].postings.map((x: Posting) => x.account.code)).toEqual(['cliente:c1:a_receber', 'plataforma:receita_tarifas', 'plataforma:recebiveis_processador']);
      expect(captured[1].postings.map((x: Posting) => x.account.code)).toEqual(['cliente:c1:disponivel', 'plataforma:receita_tarifas', 'plataforma:caixa_asaas']);
    });

    it('recusa débito líquido maior que o bruto', async () => {
      await expect(service.onReversal({} as any, { kind: 'chargeback', companyId: 'c1', chargeId: 'ch1', grossCents: 100, netCents: 101, settled: false, idempotencyKey: 'x', createdBy: 'x' })).rejects.toThrow(BadRequestException);
    });

    it('reversão de chargeback é o inverso exato', async () => {
      await service.onChargebackReversal({} as any, { companyId: 'c1', chargeId: 'ch1', grossCents: 10_000, netCents: 9_750, settled: true, idempotencyKey: 'cr1' });
      const p: Posting[] = captured[0].postings;
      expect(totals(p)).toEqual({ BRL: 0n });
      expect(p.map((x) => [x.account.code, x.side])).toEqual([
        ['plataforma:caixa_asaas', 'DEBIT'],
        ['cliente:c1:disponivel', 'CREDIT'],
        ['plataforma:receita_tarifas', 'CREDIT'],
      ]);
    });

    it('liquidação: a receber vira disponível e recebíveis viram caixa menos a tarifa do processador', async () => {
      await service.onSettled({} as any, { companyId: 'c1', chargeId: 'ch1', clientNetCents: 9_750, platformGrossCents: 10_000, processorFeeCents: 99 });
      const p: Posting[] = captured[0].postings;
      expect(totals(p)).toEqual({ BRL: 0n });
      expect(p.map((x) => [x.account.code, x.side, x.amountMinor])).toEqual([
        ['cliente:c1:a_receber', 'DEBIT', 9_750n],
        ['cliente:c1:disponivel', 'CREDIT', 9_750n],
        ['plataforma:caixa_asaas', 'DEBIT', 9_901n],
        ['plataforma:despesa_tarifas_processador', 'DEBIT', 99n],
        ['plataforma:recebiveis_processador', 'CREDIT', 10_000n],
      ]);
    });

    it('liquidação sem nada a mover não grava lançamento', async () => {
      await expect(service.onSettled({} as any, { companyId: 'c1', chargeId: 'ch1', clientNetCents: 0, platformGrossCents: 0, processorFeeCents: 0 })).resolves.toBeNull();
      expect(gl.post).not.toHaveBeenCalled();
    });
  });

  describe('saldo elegível', () => {
    it('é o disponível; dívida (negativo) conta como zero', () => {
      expect(eligibleFromAvailable(15_000n)).toBe(15_000n);
      expect(eligibleFromAvailable(0n)).toBe(0n);
      expect(eligibleFromAvailable(-500n)).toBe(0n);
    });
  });
});
