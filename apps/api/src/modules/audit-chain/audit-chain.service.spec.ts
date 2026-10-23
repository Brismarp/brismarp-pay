import { AuditChainService, AUDIT_GENESIS_HASH, auditEventHash, canonicalJson } from './audit-chain.service';

function memoryChain() {
  const rows: any[] = [];
  const tx = {
    $executeRaw: jest.fn().mockResolvedValue(1),
    auditEvent: {
      findFirst: jest.fn(async () => (rows.length ? { hash: rows[rows.length - 1].hash } : null)),
      create: jest.fn(async ({ data }: any) => {
        const row = { id: `ae${rows.length + 1}`, sequence: BigInt(rows.length + 1), ...data };
        rows.push(row);
        return row;
      }),
    },
  };
  const prisma = {
    auditEvent: {
      findMany: jest.fn(async ({ where }: any) => rows.filter((r) => !where?.sequence || r.sequence > where.sequence.gt).slice(0, 500)),
    },
  };
  return { rows, tx, service: new AuditChainService(prisma as any) };
}

describe('AuditChainService', () => {
  it('JSON canônico independe da ordem das chaves', () => {
    expect(canonicalJson({ b: 1, a: { d: 2, c: 3 } })).toBe(canonicalJson({ a: { c: 3, d: 2 }, b: 1 }));
  });

  it('encadeia: o primeiro parte do gênese e cada um guarda o hash do anterior', async () => {
    const { rows, tx, service } = memoryChain();
    await service.append(tx as any, { action: 'a', actorType: 'system', entityType: 'X' });
    await service.append(tx as any, { action: 'b', actorType: 'user', actorUserId: 'u1', entityType: 'X', payload: { v: 1 } });

    expect(tx.$executeRaw).toHaveBeenCalledTimes(2);
    expect(rows[0].prevHash).toBe(AUDIT_GENESIS_HASH);
    expect(rows[1].prevHash).toBe(rows[0].hash);
    expect(rows[1].hash).toBe(
      auditEventHash(rows[0].hash, { action: 'b', actorType: 'user', actorUserId: 'u1', entityType: 'X', payload: { v: 1 } }, rows[1].createdAt.toISOString()),
    );
  });

  it('verificação passa na cadeia íntegra e aponta o elo adulterado', async () => {
    const { rows, tx, service } = memoryChain();
    for (const action of ['a', 'b', 'c']) await service.append(tx as any, { action, actorType: 'system', entityType: 'X' });

    await expect(service.verify()).resolves.toEqual({ valid: true, checked: 3, brokenAt: null });

    rows[1].payload = { valor: 'alterado' };
    await expect(service.verify()).resolves.toEqual({ valid: false, checked: 1, brokenAt: { sequence: '2', id: 'ae2' } });
  });
});
