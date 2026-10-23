import { Controller, Post, Body, Headers, HttpCode, Inject, UnauthorizedException, BadRequestException } from '@nestjs/common';
import { ChargesService } from '../charges/services/charges.service';
import { PAYMENT_PROVIDER, PaymentProvider } from '../../integrations/payment-providers/payment-provider.interface';
import { PrismaService } from '../../prisma/prisma.service';
import { sandboxWebhooksAllowed } from '../../shared/runtime-mode';

@Controller('webhooks')
export class ProviderWebhooksController {
  constructor(
    private readonly charges: ChargesService,
    private readonly prisma: PrismaService,
    @Inject(PAYMENT_PROVIDER) private readonly provider: PaymentProvider,
  ) {}

  @Post('getnet')
  @HttpCode(204)
  async getnet(@Body() body: unknown, @Headers() headers: Record<string, string>) {
    this.assertProvider('getnet');
    await this.ingest(body, headers);
  }

  @Post('asaas')
  @HttpCode(204)
  async asaas(@Body() body: unknown, @Headers() headers: Record<string, string>) {
    this.assertProvider('asaas');
    await this.ingest(body, headers);
  }

  private assertProvider(expected: string) {
    if (this.provider.name !== expected && !sandboxWebhooksAllowed()) {
      throw new UnauthorizedException();
    }
  }

  /**
   * O evento só é marcado como processado depois de aplicado com sucesso.
   * Se a aplicação falhar (cobrança ainda não registrada, conflito, erro de banco),
   * a resposta não é 2xx e o provider reenvia — o reenvio encontra processed=false
   * e tenta de novo. A deduplicação é o próprio flag persistido, não um lock que
   * sobrevive à falha.
   */
  private async ingest(body: unknown, headers: Record<string, string>) {
    const event = await this.provider.processWebhook(body, headers);
    const eventKey = String(
      (event.raw as any).id
      ?? (event.raw as any).eventId
      ?? (event.raw as any).event_id
      ?? (event.raw as any).eventKey
      ?? `${event.eventType}:${event.providerPaymentId}:${event.newStatus}`,
    );
    if (!eventKey || eventKey === 'undefined') throw new BadRequestException('Webhook sem identificador estável.');
    const signatureValid = event.signatureValid === true;

    // update vazio: o payload da primeira entrega é a evidência e não é sobrescrito.
    const persisted = await this.prisma.incomingWebhookEvent.upsert({
      where: { idempotencyKey: eventKey },
      update: {},
      create: {
        provider: this.provider.name,
        eventType: event.eventType,
        payload: event.raw as any,
        signatureValid,
        idempotencyKey: eventKey,
      },
    });

    if (persisted.processed) return;

    await this.charges.applyProviderWebhook(
      event.providerPaymentId,
      event.newStatus as any,
      eventKey,
      event.raw,
      event.settlement,
    );
    await this.prisma.incomingWebhookEvent.update({
      where: { id: persisted.id },
      data: { processed: true, processedAt: new Date() },
    });
  }
}
