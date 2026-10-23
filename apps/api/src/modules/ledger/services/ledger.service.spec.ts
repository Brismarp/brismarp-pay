import { Test } from '@nestjs/testing';
import { LedgerService } from './ledger.service';
import { PrismaService } from '../../../prisma/prisma.service';

function createTxMock() {
  return {
    ledgerEntry: {
      findFirst: jest.fn(),
      create: jest.fn((args) => ({ id: 'entry-new', ...args.data })),
    },
  };
}

describe('LedgerService', () => {
  let ledgerService: LedgerService;
  let prisma: { ledgerEntry: { findFirst: jest.Mock } };

  beforeEach(async () => {
    prisma = { ledgerEntry: { findFirst: jest.fn() } };

    const moduleRef = await Test.createTestingModule({
      providers: [LedgerService, { provide: PrismaService, useValue: prisma }],
    }).compile();

    ledgerService = moduleRef.get(LedgerService);
  });

  describe('append', () => {
    it('primeiro lançamento de uma empresa nova parte de saldo zero', async () => {
      const tx = createTxMock();
      tx.ledgerEntry.findFirst.mockResolvedValue(null);

      const entry = await ledgerService.append(tx as any, {
        companyId: 'company-1',
        type: 'CREDIT',
        amountCents: 10_000,
        referenceType: 'charge',
        description: 'Primeira cobrança aprovada',
        performedBy: 'system',
      });

      expect(entry.balanceAfterCents).toBe(10_000n);
    });

    it('CREDIT soma ao saldo anterior', async () => {
      const tx = createTxMock();
      tx.ledgerEntry.findFirst.mockResolvedValue({ balanceAfterCents: 5_000n });

      const entry = await ledgerService.append(tx as any, {
        companyId: 'company-1',
        type: 'CREDIT',
        amountCents: 3_000,
        referenceType: 'charge',
        description: 'Cobrança aprovada',
        performedBy: 'system',
      });

      expect(entry.balanceAfterCents).toBe(8_000n);
    });

    it('DEBIT subtrai do saldo anterior', async () => {
      const tx = createTxMock();
      tx.ledgerEntry.findFirst.mockResolvedValue({ balanceAfterCents: 5_000n });

      const entry = await ledgerService.append(tx as any, {
        companyId: 'company-1',
        type: 'DEBIT',
        amountCents: 2_000,
        referenceType: 'payout',
        description: 'Transferência solicitada',
        performedBy: 'user:user-1',
      });

      expect(entry.balanceAfterCents).toBe(3_000n);
    });

    it('FEE é tratado como débito no cálculo de saldo', async () => {
      const tx = createTxMock();
      tx.ledgerEntry.findFirst.mockResolvedValue({ balanceAfterCents: 10_000n });

      const entry = await ledgerService.append(tx as any, {
        companyId: 'company-1',
        type: 'FEE',
        amountCents: 250,
        referenceType: 'charge',
        description: 'Taxa sobre cobrança',
        performedBy: 'system',
      });

      expect(entry.balanceAfterCents).toBe(9_750n);
    });

    it('saldo acumulado acima do limite de Int 32 bits não estoura (BIGINT)', async () => {
      const tx = createTxMock();
      tx.ledgerEntry.findFirst.mockResolvedValue({ balanceAfterCents: 2_147_483_000n });

      const entry = await ledgerService.append(tx as any, {
        companyId: 'company-1',
        type: 'CREDIT',
        amountCents: 1_000_000,
        referenceType: 'charge',
        description: 'Cobrança grande',
        performedBy: 'system',
      });

      expect(entry.balanceAfterCents).toBe(2_148_483_000n);
    });

    it('busca o último lançamento SEMPRE escopado pela empresa (isolamento de tenant)', async () => {
      const tx = createTxMock();
      tx.ledgerEntry.findFirst.mockResolvedValue(null);

      await ledgerService.append(tx as any, {
        companyId: 'company-42',
        type: 'CREDIT',
        amountCents: 100,
        referenceType: 'charge',
        description: 'teste',
        performedBy: 'system',
      });

      expect(tx.ledgerEntry.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({ where: { companyId: 'company-42' } }),
      );
    });
  });

  describe('getCurrentBalance', () => {
    it('retorna zero quando a empresa não tem nenhum lançamento', async () => {
      prisma.ledgerEntry.findFirst.mockResolvedValue(null);
      const balance = await ledgerService.getCurrentBalance('company-1');
      expect(balance).toBe(0);
    });

    it('retorna o balanceAfterCents do último lançamento', async () => {
      prisma.ledgerEntry.findFirst.mockResolvedValue({ balanceAfterCents: 42_000n });
      const balance = await ledgerService.getCurrentBalance('company-1');
      expect(balance).toBe(42_000);
    });

    it('converte saldo BIGINT para number na resposta da API', async () => {
      prisma.ledgerEntry.findFirst.mockResolvedValue({ balanceAfterCents: 3_000_000_000n });
      const balance = await ledgerService.getCurrentBalance('company-1');
      expect(balance).toBe(3_000_000_000);
      expect(typeof balance).toBe('number');
    });
  });
});
