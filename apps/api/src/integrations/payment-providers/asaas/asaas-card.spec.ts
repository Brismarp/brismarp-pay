import { AsaasPaymentProvider } from './asaas-payment.provider';

const cardInput = {
  companyId: 'co1',
  amountCents: 19700,
  currency: 'BRL' as const,
  method: 'CREDIT_CARD' as const,
  installments: 1,
  customer: { externalId: 'cu1', name: 'Maria', document: '52998224725', email: 'm@e.com' },
  idempotencyKey: 'checkout:l1:k1',
  card: {
    holderName: 'MARIA',
    number: '4111111111111111',
    expiryMonth: '12',
    expiryYear: '2030',
    cvv: '123',
    holder: { name: 'Maria', email: 'm@e.com', document: '52998224725', postalCode: '01310100', addressNumber: '100', phone: '11987654321' },
    remoteIp: '1.2.3.4',
  },
};

const json = (body: unknown, status = 200) => ({ ok: status < 400, status, text: async () => JSON.stringify(body) });

describe('AsaasPaymentProvider com cartão transparente', () => {
  const env = { ...process.env };
  const realFetch = global.fetch;
  beforeEach(() => {
    process.env.ASAAS_API_KEY = 'chave-teste';
    process.env.ASAAS_BASE_URL = 'https://api-sandbox.asaas.com/v3';
  });
  afterEach(() => {
    process.env = { ...env };
    global.fetch = realFetch;
  });

  it('envia o cartão só no POST de pagamento e descarta o token devolvido', async () => {
    const calls: any[] = [];
    global.fetch = jest.fn(async (url: string, init: any) => {
      calls.push({ url, body: init.body ? JSON.parse(init.body) : undefined });
      if (url.includes('/customers')) return json({ data: [{ id: 'cus_1' }] });
      return json({ id: 'pay_1', status: 'CONFIRMED', value: 197, creditCard: { creditCardNumber: '1111', creditCardBrand: 'VISA', creditCardToken: 'tok_secreto' } });
    }) as any;
    const result = await new AsaasPaymentProvider().createPayment(cardInput);
    const payment = calls.find((c) => c.url.endsWith('/payments'));
    expect(payment.body.creditCard).toMatchObject({ number: '4111111111111111', ccv: '123' });
    expect(payment.body.creditCardHolderInfo).toMatchObject({ cpfCnpj: '52998224725', postalCode: '01310100' });
    expect(payment.body.remoteIp).toBe('1.2.3.4');
    expect(JSON.stringify(result.raw)).not.toContain('tok_secreto');
    expect(JSON.stringify(result.raw)).not.toContain('4111111111111111');
    expect((result.raw as any).creditCard).toEqual({ creditCardNumber: '1111', creditCardBrand: 'VISA' });
  });

  it('não repete o POST de cartão quando a Asaas não responde', async () => {
    let paymentPosts = 0;
    global.fetch = jest.fn(async (url: string) => {
      if (url.includes('/customers')) return json({ data: [{ id: 'cus_1' }] });
      paymentPosts += 1;
      throw new Error('timeout');
    }) as any;
    await expect(new AsaasPaymentProvider().createPayment(cardInput)).rejects.toThrow();
    expect(paymentPosts).toBe(1);
  });

  it('remove o token do cartão também do webhook', async () => {
    process.env.ASAAS_WEBHOOK_TOKEN = 'segredo-webhook';
    const event = await new AsaasPaymentProvider().processWebhook(
      { event: 'PAYMENT_CONFIRMED', payment: { id: 'pay_1', status: 'CONFIRMED', creditCard: { creditCardNumber: '1111', creditCardToken: 'tok_secreto' } } },
      { 'asaas-access-token': 'segredo-webhook' },
    );
    expect(JSON.stringify(event.raw)).not.toContain('tok_secreto');
  });
});
