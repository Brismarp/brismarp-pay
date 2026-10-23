import { BadRequestException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { LedgerService } from '../../ledger/services/ledger.service';

const DEFAULT_PERIOD_DAYS = 30;
const MAX_SERIES_DAYS = 366;
const DAY_MS = 24 * 60 * 60 * 1000;
/** Brasília não tem horário de verão desde 2019: o dia local é sempre UTC-3. */
const BRT_OFFSET_MS = 3 * 60 * 60 * 1000;

const localDay = (date: Date) => new Date(date.getTime() - BRT_OFFSET_MS).toISOString().slice(0, 10);

interface DailyRow {
  day: string;
  created: number;
  approved: number;
  declined: number;
  approved_cents: bigint | number;
}

@Injectable()
export class DashboardService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ledgerService: LedgerService,
  ) {}

  async getSummary(companyId: string, from?: Date, to?: Date) {
    const periodEnd = to ?? new Date();
    const periodStart = from ?? new Date(periodEnd.getTime() - DEFAULT_PERIOD_DAYS * 24 * 60 * 60 * 1000);

    const dateFilter = { gte: periodStart, lte: periodEnd };

    // Todas as consultas abaixo são agregações reais sobre as tabelas Charge/Transaction/LedgerEntry.
    // Nenhum valor é fixo ou simulado — se não houver dados no período, os números retornam zero.
    const [
      availableBalanceCents,
      volumeApproved,
      chargeCountsByStatus,
      feesSum,
      chargebackCount,
      refundCount,
      recentCharges,
      pendingCharges,
    ] = await Promise.all([
      this.ledgerService.getCurrentBalance(companyId),

      this.prisma.charge.aggregate({
        where: { companyId, status: 'APPROVED', createdAt: dateFilter },
        _sum: { amountCents: true },
      }),

      this.prisma.charge.groupBy({
        by: ['status'],
        where: { companyId, createdAt: dateFilter },
        _count: { _all: true },
      }),

      this.prisma.transaction.aggregate({
        where: { companyId, createdAt: dateFilter },
        _sum: { feeCents: true },
      }),

      this.prisma.charge.count({
        where: { companyId, status: 'CHARGEBACK', createdAt: dateFilter },
      }),

      this.prisma.refund.count({
        where: { charge: { companyId }, createdAt: dateFilter },
      }),

      this.prisma.charge.findMany({
        where: { companyId },
        include: { customer: { select: { name: true } } },
        orderBy: { createdAt: 'desc' },
        take: 10,
      }),

      this.prisma.charge.aggregate({
        where: { companyId, status: 'PENDING' },
        _sum: { amountCents: true },
        _count: { _all: true },
      }),
    ]);

    const totalChargesInPeriod = chargeCountsByStatus.reduce((acc, row) => acc + row._count._all, 0);
    const approvedInPeriod = chargeCountsByStatus.find((r) => r.status === 'APPROVED')?._count._all ?? 0;
    const declinedOrFailed = chargeCountsByStatus
      .filter((r) => ['DECLINED', 'FAILED'].includes(r.status))
      .reduce((acc, row) => acc + row._count._all, 0);
    const decidedTotal = approvedInPeriod + declinedOrFailed;

    return {
      period: { from: periodStart.toISOString(), to: periodEnd.toISOString() },
      balance: {
        availableCents: availableBalanceCents,
        pendingCents: pendingCharges._sum.amountCents ?? 0,
        pendingCount: pendingCharges._count._all,
      },
      volumeProcessedCents: volumeApproved._sum.amountCents ?? 0,
      transactionCount: totalChargesInPeriod,
      approvalRate: decidedTotal > 0 ? approvedInPeriod / decidedTotal : null,
      feesChargedCents: feesSum._sum.feeCents ?? 0,
      chargebackCount,
      refundCount,
      statusBreakdown: chargeCountsByStatus.map((row) => ({ status: row.status, count: row._count._all })),
      recentCharges: recentCharges.map((c) => ({
        id: c.id,
        customerName: c.customer?.name ?? null,
        method: c.method,
        status: c.status,
        amountCents: c.amountCents,
        createdAt: c.createdAt,
      })),
    };
  }

  /**
   * Série diária do período para os gráficos da visão geral, com os mesmos critérios
   * do resumo: cobranças pela data de criação, volume só das aprovadas. Dias sem
   * cobrança voltam com zero, para o gráfico não pular datas.
   */
  async getTimeseries(companyId: string, from?: Date, to?: Date) {
    const periodEnd = to ?? new Date();
    const periodStart = from ?? new Date(periodEnd.getTime() - DEFAULT_PERIOD_DAYS * DAY_MS);
    if (periodStart > periodEnd) throw new BadRequestException('O início do período precisa ser anterior ao fim.');
    if (periodEnd.getTime() - periodStart.getTime() > MAX_SERIES_DAYS * DAY_MS) {
      throw new BadRequestException(`O período do gráfico vai até ${MAX_SERIES_DAYS} dias.`);
    }

    const [rows, byMethod] = await Promise.all([
      this.prisma.$queryRaw<DailyRow[]>(Prisma.sql`
        SELECT to_char(("createdAt" AT TIME ZONE 'UTC') AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM-DD') AS day,
               count(*)::int AS created,
               (count(*) FILTER (WHERE status = 'APPROVED'))::int AS approved,
               (count(*) FILTER (WHERE status IN ('DECLINED', 'FAILED')))::int AS declined,
               coalesce(sum("amountCents") FILTER (WHERE status = 'APPROVED'), 0)::bigint AS approved_cents
        FROM "Charge"
        WHERE "companyId" = ${companyId} AND "createdAt" >= ${periodStart} AND "createdAt" <= ${periodEnd}
        GROUP BY 1
        ORDER BY 1`),
      this.prisma.charge.groupBy({
        by: ['method'],
        where: { companyId, status: 'APPROVED', createdAt: { gte: periodStart, lte: periodEnd } },
        _sum: { amountCents: true },
        _count: { _all: true },
      }),
    ]);

    const byDay = new Map(rows.map((row) => [row.day, row]));
    const days = [];
    for (let day = localDay(periodStart), last = localDay(periodEnd); day <= last; ) {
      const row = byDay.get(day);
      days.push({
        date: day,
        createdCount: row?.created ?? 0,
        approvedCount: row?.approved ?? 0,
        declinedCount: row?.declined ?? 0,
        approvedCents: Number(row?.approved_cents ?? 0),
      });
      day = new Date(Date.parse(`${day}T00:00:00Z`) + DAY_MS).toISOString().slice(0, 10);
    }

    return {
      period: { from: periodStart.toISOString(), to: periodEnd.toISOString() },
      days,
      byMethod: byMethod
        .map((row) => ({ method: row.method, approvedCents: row._sum.amountCents ?? 0, approvedCount: row._count._all }))
        .sort((a, b) => b.approvedCents - a.approvedCents),
    };
  }
}
