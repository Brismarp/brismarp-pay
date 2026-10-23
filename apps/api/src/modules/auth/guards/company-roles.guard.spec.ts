import { Test } from '@nestjs/testing';
import { Reflector } from '@nestjs/core';
import { ForbiddenException, ExecutionContext } from '@nestjs/common';
import { CompanyRolesGuard } from './company-roles.guard';
import { PrismaService } from '../../../prisma/prisma.service';

function mockExecutionContext(params: {
  userId?: string;
  companyId?: string;
  headerCompanyId?: string;
  apiKey?: { id: string; companyId: string; scopes: string[] };
}): ExecutionContext {
  const request = {
    user: params.userId ? { id: params.userId } : undefined,
    apiKey: params.apiKey,
    params: { companyId: params.companyId },
    headers: params.headerCompanyId ? { 'x-company-id': params.headerCompanyId } : {},
  };
  return {
    switchToHttp: () => ({ getRequest: () => request }),
    getHandler: () => ({}),
    getClass: () => ({}),
  } as unknown as ExecutionContext;
}

describe('CompanyRolesGuard', () => {
  let guard: CompanyRolesGuard;
  let prisma: { companyUser: { findFirst: jest.Mock }; company: { findUnique: jest.Mock } };
  let reflector: { getAllAndOverride: jest.Mock };

  beforeEach(async () => {
    prisma = { companyUser: { findFirst: jest.fn() }, company: { findUnique: jest.fn() } };
    reflector = { getAllAndOverride: jest.fn() };

    const moduleRef = await Test.createTestingModule({
      providers: [
        CompanyRolesGuard,
        { provide: PrismaService, useValue: prisma },
        { provide: Reflector, useValue: reflector },
      ],
    }).compile();

    guard = moduleRef.get(CompanyRolesGuard);
  });

  it('permite acesso quando a rota não declara nenhum papel exigido', async () => {
    reflector.getAllAndOverride.mockReturnValue(undefined);
    const ctx = mockExecutionContext({ userId: 'user-1', companyId: 'company-1' });

    await expect(guard.canActivate(ctx)).resolves.toBe(true);
    expect(prisma.companyUser.findFirst).not.toHaveBeenCalled();
  });

  it('bloqueia quando não há usuário autenticado ou companyId no contexto', async () => {
    reflector.getAllAndOverride.mockReturnValue(['OWNER']);
    const ctx = mockExecutionContext({ companyId: 'company-1' }); // sem userId

    await expect(guard.canActivate(ctx)).rejects.toThrow(ForbiddenException);
  });

  it('bloqueia quando o usuário não tem vínculo algum com a empresa (isolamento de tenant)', async () => {
    reflector.getAllAndOverride.mockReturnValue(['OWNER', 'ADMIN']);
    prisma.companyUser.findFirst.mockResolvedValue(null); // sem vínculo
    const ctx = mockExecutionContext({ userId: 'user-1', companyId: 'company-de-outra-empresa' });

    await expect(guard.canActivate(ctx)).rejects.toThrow(ForbiddenException);
    expect(prisma.companyUser.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { userId: 'user-1', companyId: 'company-de-outra-empresa', removedAt: null },
      }),
    );
  });

  it('bloqueia quando o vínculo existe mas o papel não está na lista permitida', async () => {
    reflector.getAllAndOverride.mockReturnValue(['OWNER', 'ADMIN']);
    prisma.companyUser.findFirst.mockResolvedValue({ role: 'VIEWER' });
    const ctx = mockExecutionContext({ userId: 'user-1', companyId: 'company-1' });

    await expect(guard.canActivate(ctx)).rejects.toThrow(ForbiddenException);
  });

  it('permite quando o vínculo existe e o papel está autorizado, anexando o contexto de empresa', async () => {
    reflector.getAllAndOverride.mockReturnValue(['OWNER', 'ADMIN']);
    prisma.companyUser.findFirst.mockResolvedValue({ role: 'ADMIN' });
    const ctx = mockExecutionContext({ userId: 'user-1', companyId: 'company-1' });

    const request = ctx.switchToHttp().getRequest();
    await expect(guard.canActivate(ctx)).resolves.toBe(true);
    expect((request as any).companyContext).toEqual({ companyId: 'company-1', role: 'ADMIN' });
  });

  describe('empresa operacional (@RequireOperationalCompany)', () => {
    function metadata(values: Record<string, unknown>) {
      reflector.getAllAndOverride.mockImplementation((key: string) => values[key]);
    }

    it.each(['SUSPENDED', 'BLOCKED'])('bloqueia escrita financeira de empresa %s', async (status) => {
      metadata({ companyRoles: ['OWNER'], requireOperationalCompany: true });
      prisma.companyUser.findFirst.mockResolvedValue({ role: 'OWNER' });
      prisma.company.findUnique.mockResolvedValue({ status });

      await expect(guard.canActivate(mockExecutionContext({ userId: 'user-1', companyId: 'company-1' }))).rejects.toThrow(
        ForbiddenException,
      );
    });

    it.each(['ACTIVE', 'PENDING_KYB'])('permite empresa %s', async (status) => {
      metadata({ companyRoles: ['OWNER'], requireOperationalCompany: true });
      prisma.companyUser.findFirst.mockResolvedValue({ role: 'OWNER' });
      prisma.company.findUnique.mockResolvedValue({ status });

      await expect(guard.canActivate(mockExecutionContext({ userId: 'user-1', companyId: 'company-1' }))).resolves.toBe(true);
    });

    it('vale também para API Key', async () => {
      metadata({ requireScopes: ['charges:write'], requireOperationalCompany: true });
      prisma.company.findUnique.mockResolvedValue({ status: 'BLOCKED' });
      const ctx = mockExecutionContext({
        companyId: 'company-1',
        apiKey: { id: 'key-1', companyId: 'company-1', scopes: ['charges:write'] },
      });

      await expect(guard.canActivate(ctx)).rejects.toThrow(ForbiddenException);
    });

    it('rotas sem a marcação não consultam o status (leituras seguem liberadas)', async () => {
      metadata({ companyRoles: ['OWNER'] });
      prisma.companyUser.findFirst.mockResolvedValue({ role: 'OWNER' });

      await expect(guard.canActivate(mockExecutionContext({ userId: 'user-1', companyId: 'company-1' }))).resolves.toBe(true);
      expect(prisma.company.findUnique).not.toHaveBeenCalled();
    });
  });

  describe('API Key', () => {
    it('permite quando a chave pertence à empresa e cobre o escopo', async () => {
      reflector.getAllAndOverride.mockReturnValue(['charges:read']);
      const ctx = mockExecutionContext({
        companyId: 'company-1',
        apiKey: { id: 'key-1', companyId: 'company-1', scopes: ['charges:read', 'charges:write'] },
      });

      await expect(guard.canActivate(ctx)).resolves.toBe(true);
      expect(prisma.companyUser.findFirst).not.toHaveBeenCalled();
    });

    it('bloqueia quando a chave é de outra empresa', async () => {
      reflector.getAllAndOverride.mockReturnValue(['charges:read']);
      const ctx = mockExecutionContext({
        companyId: 'company-B',
        apiKey: { id: 'key-1', companyId: 'company-A', scopes: ['charges:read'] },
      });

      await expect(guard.canActivate(ctx)).rejects.toThrow(ForbiddenException);
      expect(prisma.companyUser.findFirst).not.toHaveBeenCalled();
    });

    it('bloqueia quando o escopo exigido não está na chave', async () => {
      reflector.getAllAndOverride.mockReturnValue(['charges:write']);
      const ctx = mockExecutionContext({
        companyId: 'company-1',
        apiKey: { id: 'key-1', companyId: 'company-1', scopes: ['charges:read'] },
      });

      await expect(guard.canActivate(ctx)).rejects.toThrow(ForbiddenException);
    });

    it('bloqueia quando a rota não declara @RequireScopes (fail closed)', async () => {
      reflector.getAllAndOverride.mockReturnValue(undefined);
      const ctx = mockExecutionContext({
        companyId: 'company-1',
        apiKey: { id: 'key-1', companyId: 'company-1', scopes: ['charges:write'] },
      });

      await expect(guard.canActivate(ctx)).rejects.toThrow(ForbiddenException);
    });
  });
});
