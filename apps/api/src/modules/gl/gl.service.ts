import { BadRequestException, Injectable } from '@nestjs/common';
import { GlSide, Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { AccountDef } from './chart-of-accounts';

export interface Posting {
  account: AccountDef;
  side: GlSide;
  /** Unidade mínima da moeda da conta (BRL: centavos). Sempre positivo. */
  amountMinor: bigint;
}

export interface PostInput {
  idempotencyKey: string;
  kind: string;
  description: string;
  createdBy: string;
  companyId?: string | null;
  referenceType?: string;
  referenceId?: string;
  postings: Posting[];
}

/** Valida partidas dobradas antes de ir ao banco (o banco checa de novo no commit). */
export function assertBalanced(postings: Posting[]) {
  if (postings.length < 2) throw new BadRequestException('Lançamento contábil exige ao menos duas partidas.');
  const totals = new Map<string, bigint>();
  for (const p of postings) {
    if (p.amountMinor <= 0n) throw new BadRequestException('Partida contábil com valor zero ou negativo.');
    const signed = p.side === 'DEBIT' ? p.amountMinor : -p.amountMinor;
    totals.set(p.account.currency, (totals.get(p.account.currency) ?? 0n) + signed);
  }
  for (const [currency, total] of totals) {
    if (total !== 0n) throw new BadRequestException(`Lançamento contábil não fecha em ${currency} (diferença ${total}).`);
  }
}

/**
 * Único ponto que grava no ledger de partidas dobradas. Sempre dentro da
 * transação de quem chama, para o lançamento existir só se a operação existir.
 */
@Injectable()
export class GlService {
  constructor(private readonly prisma: PrismaService) {}

  async post(tx: Prisma.TransactionClient, input: PostInput) {
    const postings = input.postings.filter((p) => p.amountMinor !== 0n);
    assertBalanced(postings);

    const existing = await tx.glTransaction.findUnique({ where: { idempotencyKey: input.idempotencyKey } });
    if (existing) return { transaction: existing, replayed: true };

    const accounts = await this.ensureAccounts(tx, postings.map((p) => p.account));
    const transaction = await tx.glTransaction.create({
      data: {
        idempotencyKey: input.idempotencyKey,
        kind: input.kind,
        description: input.description,
        createdBy: input.createdBy,
        companyId: input.companyId ?? null,
        referenceType: input.referenceType,
        referenceId: input.referenceId,
        entries: {
          create: postings.map((p) => ({
            accountId: accounts.get(p.account.code)!,
            side: p.side,
            amountMinor: p.amountMinor,
            currency: p.account.currency,
          })),
        },
      },
    });
    return { transaction, replayed: false };
  }

  /** Cria as contas que faltarem (ON CONFLICT DO NOTHING) e devolve código → id. */
  async ensureAccounts(tx: Prisma.TransactionClient, defs: AccountDef[]) {
    const unique = [...new Map(defs.map((d) => [d.code, d])).values()];
    await tx.glAccount.createMany({
      data: unique.map((d) => ({
        code: d.code,
        name: d.name,
        kind: d.kind,
        normalSide: d.normalSide,
        currency: d.currency,
        companyId: d.companyId,
        allowNegative: d.allowNegative,
      })),
      skipDuplicates: true,
    });
    const rows = await tx.glAccount.findMany({
      where: { code: { in: unique.map((d) => d.code) } },
      select: { id: true, code: true, kind: true, normalSide: true, currency: true, allowNegative: true },
    });
    for (const def of unique) {
      const row = rows.find((r) => r.code === def.code);
      if (!row) throw new Error(`Conta contábil ${def.code} não foi criada.`);
      if (row.kind !== def.kind || row.normalSide !== def.normalSide || row.currency !== def.currency || row.allowNegative !== def.allowNegative) {
        throw new Error(`Conta contábil ${def.code} existe com outra definição.`);
      }
    }
    return new Map(rows.map((r) => [r.code, r.id]));
  }

  /** Saldos por código (unidade mínima, lado normal). Conta inexistente = 0. */
  async balances(codes: string[], client: Prisma.TransactionClient = this.prisma) {
    const rows = await client.glAccount.findMany({ where: { code: { in: codes } }, select: { code: true, balanceMinor: true } });
    return new Map(codes.map((code) => [code, rows.find((r) => r.code === code)?.balanceMinor ?? 0n]));
  }
}
