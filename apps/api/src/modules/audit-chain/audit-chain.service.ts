import { Injectable } from '@nestjs/common';
import { createHash } from 'crypto';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';

export const AUDIT_GENESIS_HASH = 'GENESIS';

export interface AuditEventInput {
  action: string;
  actorType: 'user' | 'system';
  actorUserId?: string | null;
  companyId?: string | null;
  entityType: string;
  entityId?: string | null;
  payload?: Record<string, unknown>;
}

/** JSON com chaves ordenadas: o mesmo conteúdo sempre gera o mesmo hash. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value ?? null);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`;
}

export function auditEventHash(prevHash: string, event: AuditEventInput, createdAtIso: string): string {
  const body = canonicalJson({
    action: event.action,
    actorType: event.actorType,
    actorUserId: event.actorUserId ?? null,
    companyId: event.companyId ?? null,
    entityType: event.entityType,
    entityId: event.entityId ?? null,
    payload: event.payload ?? {},
    createdAt: createdAtIso,
  });
  return createHash('sha256').update(`${prevHash}\n${body}`).digest('hex');
}

/** Número fixo da trava consultiva que serializa a cadeia (pg_advisory_xact_lock). */
const AUDIT_CHAIN_LOCK = 724_190_331;

/**
 * Trilha de auditoria append-only com encadeamento de hashes. O banco bloqueia
 * UPDATE e DELETE; a verificação percorre a cadeia e aponta o primeiro elo quebrado.
 */
@Injectable()
export class AuditChainService {
  constructor(private readonly prisma: PrismaService) {}

  /** Grava dentro da transação de quem chama: o evento só existe se a operação existir. */
  async append(tx: Prisma.TransactionClient, event: AuditEventInput) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(${AUDIT_CHAIN_LOCK})`;
    const last = await tx.auditEvent.findFirst({ orderBy: { sequence: 'desc' }, select: { hash: true } });
    const prevHash = last?.hash ?? AUDIT_GENESIS_HASH;
    const createdAt = new Date();
    const hash = auditEventHash(prevHash, event, createdAt.toISOString());
    return tx.auditEvent.create({
      data: {
        action: event.action,
        actorType: event.actorType,
        actorUserId: event.actorUserId ?? null,
        companyId: event.companyId ?? null,
        entityType: event.entityType,
        entityId: event.entityId ?? null,
        payload: (event.payload ?? {}) as Prisma.InputJsonValue,
        prevHash,
        hash,
        createdAt,
      },
    });
  }

  /** Recalcula a cadeia inteira em lotes. Devolve o primeiro elo que não confere. */
  async verify(batchSize = 500) {
    let prevHash = AUDIT_GENESIS_HASH;
    let checked = 0;
    let cursor: bigint | undefined;
    for (;;) {
      const rows = await this.prisma.auditEvent.findMany({
        where: cursor === undefined ? {} : { sequence: { gt: cursor } },
        orderBy: { sequence: 'asc' },
        take: batchSize,
      });
      if (rows.length === 0) break;
      for (const row of rows) {
        const expected = auditEventHash(
          prevHash,
          {
            action: row.action,
            actorType: row.actorType as 'user' | 'system',
            actorUserId: row.actorUserId,
            companyId: row.companyId,
            entityType: row.entityType,
            entityId: row.entityId,
            payload: row.payload as Record<string, unknown>,
          },
          row.createdAt.toISOString(),
        );
        if (row.prevHash !== prevHash || row.hash !== expected) {
          return { valid: false, checked, brokenAt: { sequence: row.sequence.toString(), id: row.id } };
        }
        prevHash = row.hash;
        checked += 1;
      }
      cursor = rows[rows.length - 1].sequence;
    }
    return { valid: true, checked, brokenAt: null };
  }
}
