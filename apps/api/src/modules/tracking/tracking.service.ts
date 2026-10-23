import { BadRequestException, Injectable } from '@nestjs/common';
import type { TrackingIntegration, TrackingProvider } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { SecretBox } from '../../shared/security/secret-box';
import { checkSecret, cleanSettings, PROVIDER_ORDER, TRACKING_PROVIDERS } from './tracking-providers';

const box = new SecretBox('BRISMAR_PAY_INTEGRATIONS_ENCRYPTION_KEY', 'brismarpay:tracking-secret:v1');

export interface SaveTrackingInput {
  settings?: Record<string, unknown>;
  secret?: string;
  enabled?: boolean;
}

/** O que o navegador vê: nunca o token, só os 4 últimos caracteres. */
function present(provider: TrackingProvider, row: TrackingIntegration | undefined) {
  return {
    provider,
    name: TRACKING_PROVIDERS[provider].name,
    configured: Boolean(row),
    enabled: row?.enabled ?? false,
    settings: (row?.settings as Record<string, string> | undefined) ?? {},
    secretHint: row?.secretHint ?? null,
    updatedAt: row?.updatedAt ?? null,
    // O envio de eventos de venda ainda não existe; a tela diz isso ao cliente.
    delivery: 'not_active' as const,
  };
}

@Injectable()
export class TrackingService {
  constructor(private readonly prisma: PrismaService) {}

  async list(companyId: string) {
    const rows = await this.prisma.trackingIntegration.findMany({ where: { companyId } });
    return PROVIDER_ORDER.map((provider) => present(provider, rows.find((r) => r.provider === provider)));
  }

  async save(companyId: string, provider: TrackingProvider, input: SaveTrackingInput, actorUserId: string) {
    const settings = cleanSettings(provider, input.settings);
    const secret = input.secret?.trim() ?? '';
    if (secret) checkSecret(provider, secret);

    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.trackingIntegration.findUnique({ where: { companyId_provider: { companyId, provider } } });
      if (!secret && !existing?.secretSealed) {
        throw new BadRequestException(`Cole o ${TRACKING_PROVIDERS[provider].secretLabel.toLowerCase()} para conectar.`);
      }
      // Cifra antes de gravar: sem a chave configurada, falha fechado (503) e nada é salvo.
      const sealed = secret ? { secretSealed: box.seal(secret), secretHint: secret.slice(-4) } : {};
      const data = { settings, enabled: input.enabled ?? true, updatedById: actorUserId, ...sealed };
      const row = await tx.trackingIntegration.upsert({
        where: { companyId_provider: { companyId, provider } },
        create: { companyId, provider, ...data },
        update: data,
      });
      await tx.auditLog.create({
        data: {
          actorUserId,
          companyId,
          action: existing ? 'tracking_integration.updated' : 'tracking_integration.connected',
          entity: 'TrackingIntegration',
          entityId: row.id,
          metadata: { provider, enabled: row.enabled, secretChanged: Boolean(secret), fields: Object.keys(settings) },
        },
      });
      return present(provider, row);
    });
  }

  async remove(companyId: string, provider: TrackingProvider, actorUserId: string) {
    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.trackingIntegration.findUnique({ where: { companyId_provider: { companyId, provider } } });
      if (!existing) return present(provider, undefined);
      await tx.trackingIntegration.delete({ where: { id: existing.id } });
      await tx.auditLog.create({
        data: { actorUserId, companyId, action: 'tracking_integration.removed', entity: 'TrackingIntegration', entityId: existing.id, metadata: { provider } },
      });
      return present(provider, undefined);
    });
  }
}
