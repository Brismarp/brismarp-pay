import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { MarketplaceService, ProductInput } from './marketplace.service';

const validInput: ProductInput = {
  name: 'Curso de tráfego pago',
  description: 'Doze aulas gravadas sobre campanhas de Meta e Google, com planilhas de apoio.',
  category: 'Cursos',
  priceCents: 19700,
  coverUrl: 'https://exemplo.com/capa.jpg',
  salesPageUrl: null,
  commissionBps: 4000,
  affiliationMode: 'APPROVAL',
};

function setup(overrides: Record<string, any> = {}) {
  const tx: any = {
    product: {
      create: jest.fn(async ({ data }: any) => ({ id: 'p1', ...data })),
      findFirst: jest.fn(),
      findUnique: jest.fn(),
      update: jest.fn(async ({ data }: any) => ({ id: 'p1', ...data, affiliations: [] })),
    },
    affiliation: {
      findUnique: jest.fn().mockResolvedValue(null),
      findFirst: jest.fn(),
      create: jest.fn(async ({ data }: any) => ({ id: 'a1', ...data })),
      update: jest.fn(async ({ data }: any) => ({
        id: 'a1',
        commissionBps: 4000,
        createdAt: new Date(),
        product: { id: 'p1', name: 'Curso' },
        affiliateCompany: { tradeName: 'Afiliada', legalName: 'Afiliada Ltda' },
        ...data,
      })),
    },
    auditLog: { create: jest.fn() },
    ...overrides,
  };
  const prisma: any = { $transaction: jest.fn(async (fn: any) => fn(tx)) };
  return { tx, service: new MarketplaceService(prisma) };
}

const published = (extra: Record<string, any> = {}) => ({
  id: 'p1',
  companyId: 'produtora',
  status: 'PUBLISHED',
  commissionBps: 4000,
  affiliationMode: 'APPROVAL',
  company: { status: 'ACTIVE' },
  ...extra,
});

describe('MarketplaceService', () => {
  it('cria produto como rascunho e audita', async () => {
    const { tx, service } = setup();
    const product = await service.create('produtora', validInput, 'u1');
    expect(tx.product.create.mock.calls[0][0].data).toMatchObject({ companyId: 'produtora', name: validInput.name, commissionBps: 4000 });
    expect(tx.product.create.mock.calls[0][0].data.status).toBeUndefined();
    expect(product.affiliates).toEqual({ approved: 0, pending: 0 });
    expect(tx.auditLog.create).toHaveBeenCalledWith({ data: expect.objectContaining({ action: 'product.created' }) });
  });

  it('recusa preço, comissão e links fora das regras', async () => {
    const { service } = setup();
    await expect(service.create('c', { ...validInput, priceCents: 300 }, 'u1')).rejects.toThrow(/R\$ 5,00/);
    await expect(service.create('c', { ...validInput, commissionBps: 9000 }, 'u1')).rejects.toThrow(/1% e 80%/);
    await expect(service.create('c', { ...validInput, coverUrl: 'http://inseguro.com/capa.jpg' }, 'u1')).rejects.toThrow(/https/);
    await expect(service.create('c', { ...validInput, description: 'curta' }, 'u1')).rejects.toThrow(BadRequestException);
  });

  it('publicar grava a data da primeira publicação; produto de outra empresa não é encontrado', async () => {
    const { tx, service } = setup();
    tx.product.findFirst.mockResolvedValueOnce({ ...validInput, id: 'p1', companyId: 'produtora', status: 'DRAFT', publishedAt: null });
    await service.update('produtora', 'p1', { status: 'PUBLISHED' }, 'u1');
    expect(tx.product.update.mock.calls[0][0].data.publishedAt).toBeInstanceOf(Date);

    tx.product.findFirst.mockResolvedValueOnce(null);
    await expect(service.update('intrusa', 'p1', { name: 'Outro nome' }, 'u1')).rejects.toThrow(NotFoundException);
  });

  it('afiliação com aprovação fica pendente e guarda a comissão do momento', async () => {
    const { tx, service } = setup();
    tx.product.findUnique.mockResolvedValue(published());
    const affiliation = await service.requestAffiliation('afiliada', 'p1', 'u2');
    expect(affiliation).toMatchObject({ status: 'PENDING', commissionBps: 4000, affiliateCompanyId: 'afiliada' });
    expect(affiliation.code).toMatch(/^[0-9a-f]{12}$/);
  });

  it('afiliação automática já sai aprovada', async () => {
    const { tx, service } = setup();
    tx.product.findUnique.mockResolvedValue(published({ affiliationMode: 'AUTO' }));
    const affiliation = await service.requestAffiliation('afiliada', 'p1', 'u2');
    expect(affiliation.status).toBe('APPROVED');
    expect(affiliation.decidedAt).toBeInstanceOf(Date);
  });

  it('não deixa se afiliar ao próprio produto, a rascunho, a produtora bloqueada nem pedir duas vezes', async () => {
    const { tx, service } = setup();
    tx.product.findUnique.mockResolvedValueOnce(published());
    await expect(service.requestAffiliation('produtora', 'p1', 'u1')).rejects.toThrow(/produtora deste produto/);
    tx.product.findUnique.mockResolvedValueOnce(published({ status: 'DRAFT' }));
    await expect(service.requestAffiliation('afiliada', 'p1', 'u2')).rejects.toThrow(NotFoundException);
    tx.product.findUnique.mockResolvedValueOnce(published({ company: { status: 'BLOCKED' } }));
    await expect(service.requestAffiliation('afiliada', 'p1', 'u2')).rejects.toThrow(NotFoundException);
    tx.product.findUnique.mockResolvedValueOnce(published());
    tx.affiliation.findUnique.mockResolvedValueOnce({ id: 'a0', status: 'REJECTED' });
    await expect(service.requestAffiliation('afiliada', 'p1', 'u2')).rejects.toThrow(ConflictException);
  });

  it('só a produtora decide, e só nas transições previstas', async () => {
    const { tx, service } = setup();
    tx.affiliation.findFirst.mockResolvedValueOnce({ id: 'a1', status: 'PENDING', productId: 'p1', affiliateCompanyId: 'afiliada' });
    const approved = await service.decide('produtora', 'a1', 'APPROVE', 'u1');
    expect(approved).toMatchObject({ status: 'APPROVED', affiliateName: 'Afiliada' });
    expect(tx.affiliation.findFirst).toHaveBeenCalledWith({ where: { id: 'a1', product: { companyId: 'produtora' } } });

    tx.affiliation.findFirst.mockResolvedValueOnce({ id: 'a1', status: 'PENDING', productId: 'p1', affiliateCompanyId: 'afiliada' });
    await expect(service.decide('produtora', 'a1', 'REVOKE', 'u1')).rejects.toThrow(ConflictException);

    tx.affiliation.findFirst.mockResolvedValueOnce(null);
    await expect(service.decide('outra', 'a1', 'APPROVE', 'u3')).rejects.toThrow(NotFoundException);
  });
});
