import { ConflictException, ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { createHash, randomBytes } from 'crypto';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditChainService } from '../../audit-chain/audit-chain.service';
import { SecretBox } from '../../../shared/security/secret-box';
import { base32Decode, base32Encode, otpauthUri, verifyTotp } from '../../../shared/security/totp';

const RECOVERY_CODE_COUNT = 10;
const box = new SecretBox('BRISMAR_PAY_MFA_ENCRYPTION_KEY', 'brismarpay:mfa-totp:v1');

const hashRecovery = (code: string) => createHash('sha256').update(code.replace(/[\s-]/g, '').toUpperCase()).digest('hex');

function newRecoveryCode() {
  const raw = base32Encode(randomBytes(7)).slice(0, 10);
  return `${raw.slice(0, 5)}-${raw.slice(5)}`;
}

/**
 * Verificação em duas etapas por TOTP (aplicativo autenticador), com códigos de
 * recuperação de uso único. O segredo fica cifrado; um código TOTP não pode ser
 * reutilizado (o último passo aceito é guardado).
 */
@Injectable()
export class MfaService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditChainService,
  ) {}

  async status(userId: string) {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId } });
    return {
      enabled: user.twoFactorEnabled,
      enabledAt: user.twoFactorEnabledAt?.toISOString() ?? null,
      recoveryCodesLeft: user.twoFactorRecoveryHashes.length,
    };
  }

  /** Gera um segredo novo, ainda inativo, até o usuário confirmar com um código. */
  async setup(userId: string) {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId } });
    if (user.twoFactorEnabled) throw new ConflictException('A verificação em duas etapas já está ativa. Desative antes de configurar outra.');
    const secret = base32Encode(randomBytes(20));
    await this.prisma.user.update({ where: { id: userId }, data: { twoFactorSecret: box.seal(secret), twoFactorLastStep: null } });
    return { secret, otpauthUri: otpauthUri(secret, user.email) };
  }

  async enable(userId: string, code: string) {
    return this.prisma.$transaction(
      async (tx) => {
        const user = await tx.user.findUniqueOrThrow({ where: { id: userId } });
        if (user.twoFactorEnabled) throw new ConflictException('A verificação em duas etapas já está ativa.');
        if (!user.twoFactorSecret) throw new ConflictException('Gere a chave do aplicativo autenticador antes de ativar.');
        const step = verifyTotp(base32Decode(box.open(user.twoFactorSecret)), code.trim());
        if (step === null) throw new UnauthorizedException('Código inválido. Confira a hora do celular e digite o código atual do aplicativo.');
        const recoveryCodes = Array.from({ length: RECOVERY_CODE_COUNT }, newRecoveryCode);
        await tx.user.update({
          where: { id: userId },
          data: {
            twoFactorEnabled: true,
            twoFactorEnabledAt: new Date(),
            twoFactorLastStep: step,
            twoFactorRecoveryHashes: recoveryCodes.map(hashRecovery),
          },
        });
        await this.audit.append(tx, { action: 'mfa.enabled', actorType: 'user', actorUserId: userId, entityType: 'User', entityId: userId });
        return { recoveryCodes };
      },
      { isolationLevel: 'Serializable' },
    );
  }

  async disable(userId: string, code: string) {
    return this.prisma.$transaction(
      async (tx) => {
        await this.consume(tx, userId, code);
        await tx.user.update({
          where: { id: userId },
          data: { twoFactorEnabled: false, twoFactorEnabledAt: null, twoFactorSecret: null, twoFactorLastStep: null, twoFactorRecoveryHashes: [] },
        });
        await this.audit.append(tx, { action: 'mfa.disabled', actorType: 'user', actorUserId: userId, entityType: 'User', entityId: userId });
        return { enabled: false };
      },
      { isolationLevel: 'Serializable' },
    );
  }

  /** Login: confere o segundo fator. Devolve false para código inválido. */
  async verifyLogin(userId: string, code: string): Promise<boolean> {
    try {
      await this.prisma.$transaction((tx) => this.consume(tx, userId, code), { isolationLevel: 'Serializable' });
      return true;
    } catch (error) {
      if (error instanceof UnauthorizedException) return false;
      throw error;
    }
  }

  /**
   * Confirmação extra para ações sensíveis (financeiras e administrativas).
   * Exige MFA ativo; o código é consumido e não serve para outra ação.
   */
  async requireStepUp(userId: string, code: string | undefined) {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { twoFactorEnabled: true } });
    if (!user.twoFactorEnabled) throw new ForbiddenException('Ative a verificação em duas etapas para fazer esta operação.');
    if (!code?.trim()) throw new UnauthorizedException('Informe o código do aplicativo autenticador para confirmar.');
    await this.prisma.$transaction((tx) => this.consume(tx, userId, code), { isolationLevel: 'Serializable' });
  }

  /** Aceita um código TOTP novo (passo maior que o último) ou um código de recuperação ainda não usado. */
  private async consume(tx: Prisma.TransactionClient, userId: string, rawCode: string) {
    const code = rawCode.trim();
    const user = await tx.user.findUniqueOrThrow({ where: { id: userId } });
    if (!user.twoFactorEnabled || !user.twoFactorSecret) throw new UnauthorizedException('A verificação em duas etapas não está ativa nesta conta.');
    // Contas marcadas com 2FA antes da Fase 0 não têm segredo cifrado: continuam bloqueadas, mas com 401 e não 500.
    if (!user.twoFactorSecret.startsWith('v1.')) {
      throw new UnauthorizedException('A verificação em duas etapas desta conta precisa ser reconfigurada. Fale com o suporte.');
    }

    if (/^\d{6}$/.test(code)) {
      const step = verifyTotp(base32Decode(box.open(user.twoFactorSecret)), code);
      if (step === null) throw new UnauthorizedException('Código de verificação inválido.');
      if (user.twoFactorLastStep !== null && step <= user.twoFactorLastStep) {
        throw new UnauthorizedException('Este código já foi usado. Espere o próximo código do aplicativo.');
      }
      await tx.user.update({ where: { id: userId }, data: { twoFactorLastStep: step } });
      return 'totp' as const;
    }

    const hash = hashRecovery(code);
    if (!user.twoFactorRecoveryHashes.includes(hash)) throw new UnauthorizedException('Código de verificação inválido.');
    await tx.user.update({ where: { id: userId }, data: { twoFactorRecoveryHashes: user.twoFactorRecoveryHashes.filter((h) => h !== hash) } });
    await this.audit.append(tx, {
      action: 'mfa.recovery_code_used',
      actorType: 'user',
      actorUserId: userId,
      entityType: 'User',
      entityId: userId,
      payload: { remaining: user.twoFactorRecoveryHashes.length - 1 },
    });
    return 'recovery' as const;
  }
}
