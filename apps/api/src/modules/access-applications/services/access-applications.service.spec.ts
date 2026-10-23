import { ConflictException, ForbiddenException } from '@nestjs/common';
import { AccessApplicationsService } from './access-applications.service';
import { PrismaService } from '../../../prisma/prisma.service';

const validInput: any = {
  entityType: 'business', responsibleName: 'Ana Responsável', legalName: 'Empresa Exemplo Ltda',
  tradeName: 'Exemplo', taxId: '04.252.011/0001-10', segment: 'Varejo', website: 'https://example.com',
  intendedUse: 'Receber pagamentos digitais de clientes da loja.', requestedMethods: ['pix', 'cards'],
  contactName: 'Ana Responsável', contactEmail: 'ANA@example.com', contactPhone: '(11) 98765-4321',
  city: 'São Paulo', state: 'SP', privacyAccepted: true,
};

describe('AccessApplicationsService', () => {
  let service: AccessApplicationsService;
  let prisma: any;

  beforeEach(() => {
    process.env.BRISMAR_PAY_DOCUMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    prisma = {
      accessApplication: {
        create: jest.fn(), findMany: jest.fn(), findFirst: jest.fn(), findUnique: jest.fn(), update: jest.fn(), count: jest.fn(),
      },
      auditLog: { create: jest.fn(), findMany: jest.fn() },
      $transaction: jest.fn(async (callback: any) => callback(prisma)),
    };
    service = new AccessApplicationsService(prisma as PrismaService);
  });

  afterAll(() => { delete process.env.BRISMAR_PAY_DOCUMENT_ENCRYPTION_KEY; });

  it('stores the tax ID encrypted and records creation in the audit log', async () => {
    prisma.accessApplication.create.mockImplementation(async ({ data }: any) => ({ id: 'app-1', ...data }));
    const result = await service.submit('user-1', validInput);
    const saved = prisma.accessApplication.create.mock.calls[0][0].data;
    expect(saved.taxIdCiphertext).toMatch(/^v1\./);
    expect(saved.taxIdCiphertext).not.toContain('04252011000110');
    expect(result.taxIdMasked).toBe('•••• 0110');
    expect(prisma.auditLog.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ action: 'access_application.created', actorUserId: 'user-1' }),
    }));
  });

  it('rejects a CPF/CNPJ submission if the dedicated encryption key is absent', async () => {
    delete process.env.BRISMAR_PAY_DOCUMENT_ENCRYPTION_KEY;
    await expect(service.submit('user-1', validInput)).rejects.toThrow('BRISMAR_PAY_DOCUMENT_ENCRYPTION_KEY');
    expect(prisma.accessApplication.create).not.toHaveBeenCalled();
  });

  it('prevents an applicant from reviewing their own application', async () => {
    prisma.accessApplication.findUnique.mockResolvedValue({ id: 'app-1', applicantId: 'user-1', status: 'PENDING' });
    await expect(service.decide('app-1', 'user-1', 'APPROVED', 'Documentos conferidos')).rejects.toThrow(ForbiddenException);
  });

  it('allows only declared status transitions and persists the decision audit', async () => {
    prisma.accessApplication.findUnique.mockResolvedValue({ id: 'app-1', applicantId: 'user-2', status: 'PENDING' });
    prisma.accessApplication.update.mockImplementation(async ({ data }: any) => ({ id: 'app-1', ...data }));
    const result = await service.decide('app-1', 'admin-1', 'APPROVED', 'Documentos conferidos.');
    expect(result.status).toBe('APPROVED');
    expect(prisma.auditLog.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ action: 'access_application.approved', entityId: 'app-1' }),
    }));
  });

  it('rejects invalid transitions', async () => {
    prisma.accessApplication.findUnique.mockResolvedValue({ id: 'app-1', applicantId: 'user-2', status: 'REJECTED' });
    await expect(service.decide('app-1', 'admin-1', 'APPROVED', 'Revisão solicitada')).rejects.toThrow(ConflictException);
  });
});
