import { ConflictException, ForbiddenException, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { MfaService } from './mfa.service';
import { base32Decode, hotp, totpStep } from '../../../shared/security/totp';

const KEY = 'chave-de-teste-com-pelo-menos-32-bytes!!';

function setup() {
  const user: any = {
    id: 'u1',
    email: 'ana@empresa.com',
    twoFactorEnabled: false,
    twoFactorSecret: null,
    twoFactorLastStep: null,
    twoFactorRecoveryHashes: [],
  };
  const prisma: any = {
    user: {
      findUniqueOrThrow: jest.fn(async () => ({ ...user })),
      update: jest.fn(async ({ data }: any) => Object.assign(user, data)),
    },
  };
  prisma.$transaction = jest.fn(async (fn: any) => fn(prisma));
  const audit = { append: jest.fn() };
  return { user, prisma, audit, service: new MfaService(prisma, audit as any) };
}

const codeFor = (secret: string, atMs = Date.now()) => hotp(base32Decode(secret), totpStep(atMs));

describe('MfaService', () => {
  const previousKey = process.env.BRISMAR_PAY_MFA_ENCRYPTION_KEY;
  beforeEach(() => { process.env.BRISMAR_PAY_MFA_ENCRYPTION_KEY = KEY; });
  afterAll(() => { process.env.BRISMAR_PAY_MFA_ENCRYPTION_KEY = previousKey; });

  it('configuração guarda o segredo cifrado, nunca em claro', async () => {
    const { user, service } = setup();
    const { secret, otpauthUri } = await service.setup('u1');
    expect(user.twoFactorSecret).toMatch(/^v1\./);
    expect(user.twoFactorSecret).not.toContain(secret);
    expect(otpauthUri).toContain(`secret=${secret}`);
    expect(user.twoFactorEnabled).toBe(false);
  });

  it('sem chave de cifragem configurada, falha fechado', async () => {
    delete process.env.BRISMAR_PAY_MFA_ENCRYPTION_KEY;
    const { service } = setup();
    await expect(service.setup('u1')).rejects.toThrow(ServiceUnavailableException);
  });

  it('ativa com código válido, gera 10 códigos de recuperação e audita', async () => {
    const { user, audit, service } = setup();
    const { secret } = await service.setup('u1');
    const { recoveryCodes } = await service.enable('u1', codeFor(secret));
    expect(user.twoFactorEnabled).toBe(true);
    expect(recoveryCodes).toHaveLength(10);
    expect(user.twoFactorRecoveryHashes).toHaveLength(10);
    expect(user.twoFactorRecoveryHashes).not.toContain(recoveryCodes[0]);
    expect(audit.append).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ action: 'mfa.enabled' }));
  });

  it('conta com 2FA legado (segredo sem cifra) segue bloqueada com 401, sem erro 500', async () => {
    const { user, service } = setup();
    Object.assign(user, { twoFactorEnabled: true, twoFactorSecret: 'JBSWY3DPEHPK3PXP' });
    await expect(service.verifyLogin('u1', '123456')).resolves.toBe(false);
    await expect(service.disable('u1', '123456')).rejects.toThrow(/reconfigurada/);
  });

  it('recusa ativar com código errado', async () => {
    const { service } = setup();
    await service.setup('u1');
    await expect(service.enable('u1', '000000')).rejects.toThrow(UnauthorizedException);
  });

  it('o mesmo código TOTP não serve duas vezes (replay)', async () => {
    const { service } = setup();
    const { secret } = await service.setup('u1');
    const now = Date.now();
    await service.enable('u1', codeFor(secret, now - 30_000));
    const code = codeFor(secret, now);
    await expect(service.verifyLogin('u1', code)).resolves.toBe(true);
    await expect(service.verifyLogin('u1', code)).resolves.toBe(false);
  });

  it('código de recuperação funciona uma única vez', async () => {
    const { user, service } = setup();
    const { secret } = await service.setup('u1');
    const { recoveryCodes } = await service.enable('u1', codeFor(secret));
    await expect(service.verifyLogin('u1', recoveryCodes[3])).resolves.toBe(true);
    expect(user.twoFactorRecoveryHashes).toHaveLength(9);
    await expect(service.verifyLogin('u1', recoveryCodes[3])).resolves.toBe(false);
  });

  it('confirmação extra exige MFA ativo e código', async () => {
    const { service } = setup();
    await expect(service.requireStepUp('u1', '123456')).rejects.toThrow(ForbiddenException);
  });

  it('não ativa duas vezes', async () => {
    const { user, service } = setup();
    user.twoFactorEnabled = true;
    await expect(service.setup('u1')).rejects.toThrow(ConflictException);
  });
});
