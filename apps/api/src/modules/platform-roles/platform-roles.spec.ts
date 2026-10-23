import { BadRequestException, ConflictException, ExecutionContext, ForbiddenException } from '@nestjs/common';
import { PlatformRolesGuard } from './platform-roles.guard';
import { PlatformRolesService } from './platform-roles.service';

function serviceWith(target: any, active: any = null) {
  const tx: any = {
    user: { findUnique: jest.fn().mockResolvedValue(target) },
    platformRoleAssignment: {
      findFirst: jest.fn().mockResolvedValue(active),
      create: jest.fn(async ({ data }: any) => ({ id: 'pra1', ...data })),
    },
  };
  const prisma: any = { $transaction: jest.fn(async (fn: any) => fn(tx)) };
  const audit = { append: jest.fn() };
  return { tx, audit, service: new PlatformRolesService(prisma, audit as any) };
}

describe('PlatformRolesService', () => {
  it('ninguém atribui papel a si mesmo', async () => {
    const { service } = serviceWith({ id: 'u1', twoFactorEnabled: true });
    await expect(service.grant('u1', 'u1', 'WITHDRAWAL_APPROVER', 'motivo válido')).rejects.toThrow(ForbiddenException);
  });

  it('o titular precisa ter MFA ativo', async () => {
    const { service } = serviceWith({ id: 'u2', twoFactorEnabled: false });
    await expect(service.grant('u1', 'u2', 'WITHDRAWAL_APPROVER', 'motivo válido')).rejects.toThrow(BadRequestException);
  });

  it('não duplica papel ativo', async () => {
    const { service } = serviceWith({ id: 'u2', twoFactorEnabled: true }, { id: 'pra0' });
    await expect(service.grant('u1', 'u2', 'AUDITOR', 'motivo válido')).rejects.toThrow(ConflictException);
  });

  it('atribui e grava na auditoria encadeada', async () => {
    const { tx, audit, service } = serviceWith({ id: 'u2', twoFactorEnabled: true });
    await service.grant('u1', 'u2', 'TREASURY_OPERATOR', 'operação de tesouraria');
    expect(tx.platformRoleAssignment.create).toHaveBeenCalledWith({ data: { userId: 'u2', role: 'TREASURY_OPERATOR', grantedById: 'u1', grantReason: 'operação de tesouraria' } });
    expect(audit.append).toHaveBeenCalledWith(tx, expect.objectContaining({ action: 'platform_role.granted', actorUserId: 'u1' }));
  });
});

describe('PlatformRolesGuard', () => {
  const ctx = (userId?: string) =>
    ({
      switchToHttp: () => ({ getRequest: () => ({ user: userId ? { id: userId, isPlatformAdmin: true } : undefined }) }),
      getHandler: () => ({}),
      getClass: () => ({}),
    }) as unknown as ExecutionContext;
  const reflector = (roles: string[] | undefined) => ({ getAllAndOverride: jest.fn().mockReturnValue(roles) });
  const prisma = (user: any) => ({ user: { findUnique: jest.fn().mockResolvedValue(user) } });

  it('rota sem papel declarado é recusada (fail closed)', async () => {
    const guard = new PlatformRolesGuard(reflector(undefined) as any, prisma({}) as any);
    await expect(guard.canActivate(ctx('u1'))).rejects.toThrow(ForbiddenException);
  });

  it('admin da plataforma sem o papel exigido não passa', async () => {
    const guard = new PlatformRolesGuard(reflector(['AUDITOR']) as any, prisma({ twoFactorEnabled: true, platformRoles: [] }) as any);
    await expect(guard.canActivate(ctx('u1'))).rejects.toThrow(/papel exigido/);
  });

  it('papel certo sem MFA ativo não passa', async () => {
    const guard = new PlatformRolesGuard(reflector(['AUDITOR']) as any, prisma({ twoFactorEnabled: false, platformRoles: [{ role: 'AUDITOR' }] }) as any);
    await expect(guard.canActivate(ctx('u1'))).rejects.toThrow(/verificação em duas etapas/);
  });

  it('papel certo com MFA ativo passa', async () => {
    const guard = new PlatformRolesGuard(reflector(['AUDITOR', 'RECONCILIATION_ANALYST']) as any, prisma({ twoFactorEnabled: true, platformRoles: [{ role: 'RECONCILIATION_ANALYST' }] }) as any);
    await expect(guard.canActivate(ctx('u1'))).resolves.toBe(true);
  });
});
