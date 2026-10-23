import { BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import { TrackingService } from './tracking.service';
import { parseProvider } from './tracking-providers';

const KEY = 'chave-de-integracoes-com-pelo-menos-32-bytes';

function setup(existing: any = null) {
  const tx: any = {
    trackingIntegration: {
      findUnique: jest.fn().mockResolvedValue(existing),
      upsert: jest.fn(async ({ create, update }: any) => ({ id: 'ti1', updatedAt: new Date(), ...(existing ? { ...existing, ...update } : create) })),
      delete: jest.fn(),
    },
    auditLog: { create: jest.fn() },
  };
  const prisma: any = {
    $transaction: jest.fn(async (fn: any) => fn(tx)),
    trackingIntegration: { findMany: jest.fn().mockResolvedValue(existing ? [existing] : []) },
  };
  return { tx, prisma, service: new TrackingService(prisma) };
}

describe('TrackingService', () => {
  const previousKey = process.env.BRISMAR_PAY_INTEGRATIONS_ENCRYPTION_KEY;
  beforeEach(() => { process.env.BRISMAR_PAY_INTEGRATIONS_ENCRYPTION_KEY = KEY; });
  afterAll(() => { process.env.BRISMAR_PAY_INTEGRATIONS_ENCRYPTION_KEY = previousKey; });

  it('lista as quatro plataformas, configuradas ou não', async () => {
    const { service } = setup();
    const list = await service.list('co1');
    expect(list.map((p) => p.provider)).toEqual(['UTMIFY', 'META', 'GOOGLE', 'TIKTOK']);
    expect(list.every((p) => !p.configured && p.delivery === 'not_active')).toBe(true);
  });

  it('cifra o token, guarda só os 4 últimos e nunca devolve o token', async () => {
    const { tx, service } = setup();
    const token = 'EAAGm0PX4ZCpsBAKZB1234567890abcdef';
    const saved = await service.save('co1', 'META', { settings: { pixelId: '123456789012345', extra: 'ignorado' }, secret: token }, 'u1');
    const data = tx.trackingIntegration.upsert.mock.calls[0][0].create;
    expect(data.secretSealed).toMatch(/^v1\./);
    expect(data.secretSealed).not.toContain(token);
    expect(data.secretHint).toBe('cdef');
    expect(data.settings).toEqual({ pixelId: '123456789012345' });
    expect(JSON.stringify(saved)).not.toContain(token);
    expect(JSON.stringify(tx.auditLog.create.mock.calls)).not.toContain(token);
  });

  it('confere o formato dos campos de cada plataforma', async () => {
    const { service } = setup();
    await expect(service.save('co1', 'GOOGLE', { settings: { measurementId: 'UA-1234' }, secret: 'segredo-do-ga4' }, 'u1')).rejects.toThrow(/G-XXXXXXX/);
    await expect(service.save('co1', 'META', { settings: {}, secret: 'token-qualquer-123' }, 'u1')).rejects.toThrow(/id do pixel/);
  });

  it('exige o token na primeira conexão e mantém o salvo quando vem em branco', async () => {
    const { service } = setup();
    await expect(service.save('co1', 'UTMIFY', {}, 'u1')).rejects.toThrow(BadRequestException);

    const { tx, service: withSaved } = setup({ id: 'ti1', provider: 'UTMIFY', secretSealed: 'v1.a.b.c', secretHint: 'wxyz', enabled: true, settings: {} });
    await withSaved.save('co1', 'UTMIFY', { enabled: false }, 'u1');
    const update = tx.trackingIntegration.upsert.mock.calls[0][0].update;
    expect(update.secretSealed).toBeUndefined();
    expect(update.enabled).toBe(false);
  });

  it('sem a chave de cifragem, falha fechado e não grava', async () => {
    delete process.env.BRISMAR_PAY_INTEGRATIONS_ENCRYPTION_KEY;
    const { tx, service } = setup();
    await expect(service.save('co1', 'UTMIFY', { secret: 'token-da-utmify-123' }, 'u1')).rejects.toThrow(ServiceUnavailableException);
    expect(tx.trackingIntegration.upsert).not.toHaveBeenCalled();
  });

  it('recusa plataforma desconhecida', () => {
    expect(() => parseProvider('pinterest')).toThrow(BadRequestException);
    expect(parseProvider('tiktok')).toBe('TIKTOK');
  });
});
