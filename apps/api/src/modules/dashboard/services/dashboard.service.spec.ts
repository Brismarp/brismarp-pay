import { BadRequestException } from '@nestjs/common';
import { DashboardService } from './dashboard.service';

function setup(rows: any[] = [], byMethod: any[] = []) {
  const prisma: any = {
    $queryRaw: jest.fn().mockResolvedValue(rows),
    charge: { groupBy: jest.fn().mockResolvedValue(byMethod) },
  };
  return { prisma, service: new DashboardService(prisma, {} as any) };
}

describe('DashboardService.getTimeseries', () => {
  it('preenche com zero os dias sem cobrança, no dia de Brasília', async () => {
    const { service } = setup([{ day: '2026-10-02', created: 3, approved: 2, declined: 1, approved_cents: 15000n }]);
    // 01/10 00:30 em Brasília até 03/10 23:00 em Brasília.
    const { days } = await service.getTimeseries('co1', new Date('2026-10-01T03:30:00Z'), new Date('2026-10-04T02:00:00Z'));
    expect(days.map((d) => d.date)).toEqual(['2026-10-01', '2026-10-02', '2026-10-03']);
    expect(days[1]).toEqual({ date: '2026-10-02', createdCount: 3, approvedCount: 2, declinedCount: 1, approvedCents: 15000 });
    expect(days[0].approvedCents).toBe(0);
  });

  it('usa a data local, não a UTC: 22h de Brasília continua no mesmo dia', async () => {
    const { service } = setup();
    const { days } = await service.getTimeseries('co1', new Date('2026-10-01T12:00:00Z'), new Date('2026-10-02T01:00:00Z'));
    expect(days.map((d) => d.date)).toEqual(['2026-10-01']);
  });

  it('ordena os meios de pagamento pelo volume aprovado', async () => {
    const { service, prisma } = setup([], [
      { method: 'BOLETO', _sum: { amountCents: 4000 }, _count: { _all: 1 } },
      { method: 'PIX', _sum: { amountCents: 9000 }, _count: { _all: 3 } },
    ]);
    const { byMethod } = await service.getTimeseries('co1', new Date('2026-10-01T03:00:00Z'), new Date('2026-10-02T03:00:00Z'));
    expect(byMethod).toEqual([
      { method: 'PIX', approvedCents: 9000, approvedCount: 3 },
      { method: 'BOLETO', approvedCents: 4000, approvedCount: 1 },
    ]);
    expect(prisma.charge.groupBy).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ companyId: 'co1', status: 'APPROVED' }) }));
  });

  it('recusa período invertido ou maior que um ano', async () => {
    const { service } = setup();
    await expect(service.getTimeseries('co1', new Date('2026-10-02'), new Date('2026-10-01'))).rejects.toThrow(BadRequestException);
    await expect(service.getTimeseries('co1', new Date('2025-01-01'), new Date('2026-10-01'))).rejects.toThrow(/366 dias/);
  });
});
