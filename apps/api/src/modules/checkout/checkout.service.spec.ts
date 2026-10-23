import { BadRequestException, HttpException, NotFoundException } from '@nestjs/common';
import { createHash } from 'crypto';
import { CheckoutService, CheckoutOrderInput } from './checkout.service';

const link = (extra: Record<string, any> = {}) => ({
  id: 'l1',
  slug: 'abc123',
  companyId: 'co1',
  productId: 'p1',
  active: true,
  methods: ['PIX', 'BOLETO', 'CREDIT_CARD'],
  maxInstallments: 6,
  collectPhone: true,
  successUrl: 'https://loja.com/obrigado',
  product: { id: 'p1', name: 'Curso', description: 'Doze aulas gravadas', category: 'Cursos', priceCents: 19700, coverUrl: null, status: 'PUBLISHED' },
  company: { status: 'ACTIVE', tradeName: 'Escola', legalName: 'Escola Ltda' },
  ...extra,
});

const buyer = { name: 'Maria Souza', email: 'Maria@Exemplo.com', document: '529.982.247-25', phone: '(11) 98765-4321' };
const card = { holderName: 'MARIA SOUZA', number: '4111 1111 1111 1111', expiryMonth: '12', expiryYear: '2030', cvv: '123', postalCode: '01310-100', addressNumber: '100' };

function setup(opts: { link?: any; charge?: any; declines?: number; affiliation?: any } = {}) {
  const charge = opts.charge ?? { id: 'ch1', status: 'PENDING', method: 'PIX', amountCents: 19700, installments: 1 };
  const prisma: any = {
    checkoutLink: { findUnique: jest.fn().mockResolvedValue(opts.link ?? link()) },
    affiliation: { findFirst: jest.fn().mockResolvedValue(opts.affiliation ?? null) },
    customer: { findFirst: jest.fn().mockResolvedValue(null), create: jest.fn(async ({ data }: any) => ({ id: 'cu1', ...data })) },
    checkoutOrder: {
      upsert: jest.fn(async ({ create }: any) => ({ id: 'o1', ...create })),
      findUnique: jest.fn(),
    },
    chargeEvent: {
      findMany: jest.fn().mockResolvedValue([{ toStatus: 'PENDING', metadata: { checkout: { pixCopyPaste: '000201pix', pixQrCodeImage: 'iVBOR' } } }]),
    },
  };
  const charges = { create: jest.fn().mockResolvedValue(charge) };
  const redis = { getCount: jest.fn().mockResolvedValue(opts.declines ?? 0), increment: jest.fn() };
  return { prisma, charges, redis, service: new CheckoutService(prisma, charges as any, redis as any) };
}

const order = (extra: Partial<CheckoutOrderInput> = {}): CheckoutOrderInput => ({ idempotencyKey: 'pedido-123456', method: 'PIX', buyer, ...extra });

describe('CheckoutService', () => {
  const env = {
    PAYMENT_PROVIDER: process.env.PAYMENT_PROVIDER,
    ASAAS_BASE_URL: process.env.ASAAS_BASE_URL,
    CHECKOUT_TRANSPARENT_CARD_ENABLED: process.env.CHECKOUT_TRANSPARENT_CARD_ENABLED,
  };
  beforeEach(() => {
    process.env.PAYMENT_PROVIDER = 'mock';
    delete process.env.ASAAS_BASE_URL;
    delete process.env.CHECKOUT_TRANSPARENT_CARD_ENABLED;
  });
  afterEach(() => {
    for (const [key, value] of Object.entries(env)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  it('página pública esconde o cartão em produção sem a liberação PCI', async () => {
    process.env.PAYMENT_PROVIDER = 'asaas';
    process.env.ASAAS_BASE_URL = 'https://api.asaas.com';
    delete process.env.CHECKOUT_TRANSPARENT_CARD_ENABLED;
    const { service } = setup();
    expect((await service.getPublic('abc123')).methods).toEqual(['PIX', 'BOLETO']);
    process.env.CHECKOUT_TRANSPARENT_CARD_ENABLED = 'true';
    expect((await service.getPublic('abc123')).methods).toEqual(['PIX', 'BOLETO', 'CREDIT_CARD']);
  });

  it('link inativo, produto arquivado ou empresa bloqueada não vendem', async () => {
    for (const l of [link({ active: false }), link({ product: { ...link().product, status: 'ARCHIVED' } }), link({ company: { ...link().company, status: 'BLOCKED' } })]) {
      const { service } = setup({ link: l });
      await expect(service.getPublic('abc123')).rejects.toThrow(NotFoundException);
    }
  });

  it('confere CPF antes de criar cliente ou cobrança', async () => {
    const { service, charges, prisma } = setup();
    await expect(service.createOrder('abc123', order({ buyer: { ...buyer, document: '111.111.111-11' } }), '1.2.3.4')).rejects.toThrow(/CPF ou CNPJ/);
    expect(prisma.customer.create).not.toHaveBeenCalled();
    expect(charges.create).not.toHaveBeenCalled();
  });

  it('Pix: cobra o preço do produto, devolve QR e guarda só o hash do token do pedido', async () => {
    const { service, charges, prisma } = setup();
    const result = await service.createOrder('abc123', order(), '1.2.3.4');
    const [companyId, actor, dto, cardArg] = charges.create.mock.calls[0];
    expect(companyId).toBe('co1');
    expect(actor).toEqual({ userId: null, source: 'checkout' });
    expect(dto).toMatchObject({ method: 'PIX', amountCents: 19700, customerId: 'cu1', idempotencyKey: 'checkout:l1:pedido-123456' });
    expect(cardArg).toBeUndefined();
    expect(result.pix).toEqual({ copyPaste: '000201pix', qrCodeImage: 'iVBOR' });
    const stored = prisma.checkoutOrder.upsert.mock.calls[0][0].create;
    expect(stored.tokenHash).toBe(createHash('sha256').update(result.token).digest('hex'));
    expect(prisma.customer.create.mock.calls[0][0].data).toMatchObject({ document: '52998224725', email: 'maria@exemplo.com', phone: '11987654321' });
  });

  it('cartão: segue só para o processador, nunca para metadados ou pedido', async () => {
    const { service, charges, prisma } = setup({ charge: { id: 'ch1', status: 'APPROVED', method: 'CREDIT_CARD', amountCents: 19700, installments: 3 } });
    const result = await service.createOrder('abc123', order({ method: 'CREDIT_CARD', installments: 3, card }), '1.2.3.4');
    const [, , dto, cardArg] = charges.create.mock.calls[0];
    expect(cardArg).toMatchObject({ number: '4111111111111111', expiryYear: '2030', cvv: '123', remoteIp: '1.2.3.4', holder: { postalCode: '01310100' } });
    const persisted = JSON.stringify([dto, prisma.checkoutOrder.upsert.mock.calls, prisma.customer.create.mock.calls, result]);
    expect(persisted).not.toContain('4111111111111111');
    expect(persisted).not.toContain('"123"');
    expect(result.successUrl).toBe('https://loja.com/obrigado');
  });

  it('cartão inválido é barrado antes do processador', async () => {
    const { service, charges } = setup();
    await expect(service.createOrder('abc123', order({ method: 'CREDIT_CARD', card: { ...card, number: '4111 1111 1111 1112' } }), '1.2.3.4')).rejects.toThrow(/Número do cartão/);
    await expect(service.createOrder('abc123', order({ method: 'CREDIT_CARD', card: { ...card, expiryYear: '2020' } }), '1.2.3.4')).rejects.toThrow(/Validade/);
    await expect(service.createOrder('abc123', order({ method: 'CREDIT_CARD', installments: 7, card }), '1.2.3.4')).rejects.toThrow(/até 6x/);
    expect(charges.create).not.toHaveBeenCalled();
  });

  it('recusa conta para o bloqueio e, no limite, novas tentativas de cartão param', async () => {
    const declined = setup({ charge: { id: 'ch1', status: 'DECLINED', method: 'CREDIT_CARD', amountCents: 19700, installments: 1 } });
    const result = await declined.service.createOrder('abc123', order({ method: 'CREDIT_CARD', card }), '1.2.3.4');
    expect(result.failureMessage).toBeTruthy();
    expect(declined.redis.increment).toHaveBeenCalledWith('checkout:card-declines:l1:1.2.3.4', 3600);

    const blocked = setup({ declines: 3 });
    await expect(blocked.service.createOrder('abc123', order({ method: 'CREDIT_CARD', card }), '1.2.3.4')).rejects.toThrow(HttpException);
    expect(blocked.charges.create).not.toHaveBeenCalled();
  });

  it('código de afiliado só vale se aprovado para o mesmo produto', async () => {
    const { service, prisma, charges } = setup({ affiliation: { id: 'af1', code: 'c0de' } });
    await service.createOrder('abc123', order({ ref: 'c0de' }), '1.2.3.4');
    expect(prisma.affiliation.findFirst).toHaveBeenCalledWith({ where: { code: 'c0de', productId: 'p1', status: 'APPROVED' }, select: { id: true, code: true } });
    expect(charges.create.mock.calls[0][2].metadata).toMatchObject({ affiliateCode: 'c0de' });
    expect(prisma.checkoutOrder.upsert.mock.calls[0][0].create.affiliationId).toBe('af1');
  });

  it('acompanhar pedido exige o token certo', async () => {
    const { service, prisma } = setup();
    prisma.checkoutOrder.findUnique.mockResolvedValue({
      id: 'o1',
      tokenHash: createHash('sha256').update('token-certo').digest('hex'),
      charge: { id: 'ch1', status: 'APPROVED', method: 'PIX', amountCents: 19700, installments: 1 },
      checkoutLink: link(),
    });
    await expect(service.getOrder('o1', 'token-errado')).rejects.toThrow(NotFoundException);
    await expect(service.getOrder('o1', undefined)).rejects.toThrow(NotFoundException);
    expect((await service.getOrder('o1', 'token-certo')).status).toBe('APPROVED');
  });

  it('forma de pagamento fora do link é recusada', async () => {
    const { service } = setup({ link: link({ methods: ['PIX'] }) });
    await expect(service.createOrder('abc123', order({ method: 'BOLETO' }), '1.2.3.4')).rejects.toThrow(BadRequestException);
  });
});
