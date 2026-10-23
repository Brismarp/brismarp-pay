import { BadRequestException, HttpException, HttpStatus, Injectable, NotFoundException } from '@nestjs/common';
import type { Charge, CheckoutLink } from '@prisma/client';
import { createHash, randomBytes, timingSafeEqual } from 'crypto';
import { PrismaService } from '../../prisma/prisma.service';
import { RedisService } from '../../infrastructure/redis/redis.service';
import { ChargesService, failureMessageFromMetadata } from '../charges/services/charges.service';
import { transparentCardEnabled } from '../../shared/runtime-mode';
import { isValidDocument, onlyDigits } from '../../shared/validation/brazil-document';
import type { ChargeMethodDto } from '../charges/dtos/create-charge.dto';

export type CheckoutMethod = 'PIX' | 'BOLETO' | 'CREDIT_CARD';
const CHECKOUT_METHODS: CheckoutMethod[] = ['PIX', 'BOLETO', 'CREDIT_CARD'];

export interface CheckoutLinkInput {
  productId: string;
  name: string;
  active?: boolean;
  methods: CheckoutMethod[];
  maxInstallments: number;
  headline?: string | null;
  subheadline?: string | null;
  accentColor: string;
  logoUrl?: string | null;
  bannerUrl?: string | null;
  guaranteeText?: string | null;
  successUrl?: string | null;
  collectPhone: boolean;
}

export interface CheckoutOrderInput {
  idempotencyKey: string;
  method: CheckoutMethod;
  installments?: number;
  ref?: string;
  buyer: { name: string; email: string; document: string; phone?: string };
  /** Só para cartão. Vive apenas nesta requisição: segue ao processador e é descartado. */
  card?: { holderName: string; number: string; expiryMonth: string; expiryYear: string; cvv: string; postalCode: string; addressNumber: string };
}

/** Produtoras suspensas ou bloqueadas não vendem pelo checkout. */
const BLOCKED_COMPANY = ['SUSPENDED', 'BLOCKED'];
/** Recusas de cartão por IP e link antes de bloquear por uma hora: freia teste de cartões roubados. */
const CARD_DECLINE_LIMIT = 3;
const CARD_DECLINE_WINDOW_SECONDS = 3600;

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');

function luhnOk(number: string) {
  let sum = 0;
  for (let i = 0; i < number.length; i += 1) {
    let d = Number(number[number.length - 1 - i]);
    if (i % 2 === 1) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
  }
  return sum % 10 === 0;
}

type PaymentData = { pixCopyPaste?: string; pixQrCodeImage?: string; invoiceUrl?: string; bankSlipUrl?: string };

@Injectable()
export class CheckoutService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly charges: ChargesService,
    private readonly redis: RedisService,
  ) {}

  /* ---------------- painel da empresa ---------------- */

  async list(companyId: string) {
    const links = await this.prisma.checkoutLink.findMany({
      where: { companyId },
      include: { product: { select: { id: true, name: true, priceCents: true, status: true } }, _count: { select: { orders: true } } },
      orderBy: { updatedAt: 'desc' },
    });
    const paid = await this.prisma.checkoutOrder.groupBy({
      by: ['checkoutLinkId'],
      where: { checkoutLink: { companyId }, charge: { status: 'APPROVED' } },
      _count: { _all: true },
    });
    return links.map(({ _count, ...link }) => ({
      ...link,
      orders: _count.orders,
      paidOrders: paid.find((p) => p.checkoutLinkId === link.id)?._count._all ?? 0,
    }));
  }

  async create(companyId: string, input: CheckoutLinkInput, actorUserId: string) {
    const data = await this.clean(companyId, input);
    return this.prisma.$transaction(async (tx) => {
      const link = await tx.checkoutLink.create({
        data: { companyId, slug: randomBytes(8).toString('base64url'), ...data },
        include: { product: { select: { id: true, name: true, priceCents: true, status: true } } },
      });
      await tx.auditLog.create({
        data: { actorUserId, companyId, action: 'checkout_link.created', entity: 'CheckoutLink', entityId: link.id, metadata: { productId: link.productId } },
      });
      return { ...link, orders: 0, paidOrders: 0 };
    });
  }

  async update(companyId: string, linkId: string, input: Partial<CheckoutLinkInput>, actorUserId: string) {
    const current = await this.prisma.checkoutLink.findFirst({ where: { id: linkId, companyId } });
    if (!current) throw new NotFoundException('Link de checkout não encontrado.');
    const data = await this.clean(companyId, { ...current, ...input } as CheckoutLinkInput);
    return this.prisma.$transaction(async (tx) => {
      const link = await tx.checkoutLink.update({
        where: { id: linkId },
        data,
        include: { product: { select: { id: true, name: true, priceCents: true, status: true } }, _count: { select: { orders: true } } },
      });
      await tx.auditLog.create({
        data: { actorUserId, companyId, action: 'checkout_link.updated', entity: 'CheckoutLink', entityId: linkId, metadata: { fields: Object.keys(input) } },
      });
      const { _count, ...rest } = link;
      const paidOrders = await tx.checkoutOrder.count({ where: { checkoutLinkId: linkId, charge: { status: 'APPROVED' } } });
      return { ...rest, orders: _count.orders, paidOrders };
    });
  }

  /* ---------------- página pública ---------------- */

  async getPublic(slug: string) {
    const link = await this.findSellable(slug);
    return {
      slug: link.slug,
      productName: link.product.name,
      description: link.product.description,
      category: link.product.category,
      priceCents: link.product.priceCents,
      coverUrl: link.product.coverUrl,
      sellerName: link.company.tradeName || link.company.legalName,
      methods: this.allowedMethods(link),
      maxInstallments: link.maxInstallments,
      headline: link.headline,
      subheadline: link.subheadline,
      accentColor: link.accentColor,
      logoUrl: link.logoUrl,
      bannerUrl: link.bannerUrl,
      guaranteeText: link.guaranteeText,
      collectPhone: link.collectPhone,
    };
  }

  async createOrder(slug: string, input: CheckoutOrderInput, buyerIp: string) {
    const link = await this.findSellable(slug);
    if (!this.allowedMethods(link).includes(input.method)) throw new BadRequestException('Forma de pagamento indisponível neste checkout.');
    const buyer = this.cleanBuyer(link, input.buyer);
    const installments = input.method === 'CREDIT_CARD' ? input.installments ?? 1 : 1;
    if (!Number.isInteger(installments) || installments < 1 || installments > link.maxInstallments) {
      throw new BadRequestException(`Parcele em até ${link.maxInstallments}x.`);
    }

    const declineKey = `checkout:card-declines:${link.id}:${buyerIp}`;
    const card = input.method === 'CREDIT_CARD' ? this.cleanCard(input.card, buyer, buyerIp) : undefined;
    if (card && (await this.redis.getCount(declineKey)) >= CARD_DECLINE_LIMIT) {
      throw new HttpException('Muitas tentativas de cartão recusadas. Tente de novo em uma hora ou pague com Pix.', HttpStatus.TOO_MANY_REQUESTS);
    }

    if (!/^[A-Za-z0-9-]{8,64}$/.test(input.idempotencyKey ?? '')) throw new BadRequestException('Chave do pedido inválida.');
    const idempotencyKey = `checkout:${link.id}:${input.idempotencyKey}`;

    const affiliation = input.ref
      ? await this.prisma.affiliation.findFirst({ where: { code: input.ref, productId: link.productId, status: 'APPROVED' }, select: { id: true, code: true } })
      : null;

    const customer =
      (await this.prisma.customer.findFirst({ where: { companyId: link.companyId, document: buyer.document } })) ??
      (await this.prisma.customer.create({
        data: { companyId: link.companyId, name: buyer.name, document: buyer.document, email: buyer.email, phone: buyer.phone || null },
      }));

    const charge = await this.charges.create(
      link.companyId,
      { userId: null, source: 'checkout' },
      {
        method: input.method as ChargeMethodDto,
        amountCents: link.product.priceCents,
        customerId: customer.id,
        installments,
        idempotencyKey,
        metadata: {
          checkoutLink: { id: link.id, slug: link.slug, productId: link.productId },
          ...(affiliation ? { affiliateCode: affiliation.code } : {}),
        },
      },
      card,
    );

    // A mesma chave de pedido devolve o mesmo pedido, com um token novo para este navegador.
    const token = randomBytes(24).toString('base64url');
    const order = await this.prisma.checkoutOrder.upsert({
      where: { chargeId: charge.id },
      create: { checkoutLinkId: link.id, chargeId: charge.id, tokenHash: sha256(token), affiliationId: affiliation?.id, buyerIp },
      update: { tokenHash: sha256(token) },
    });

    if (card && ['DECLINED', 'FAILED'].includes(charge.status)) await this.redis.increment(declineKey, CARD_DECLINE_WINDOW_SECONDS);
    return { ...(await this.presentOrder(order.id, charge, link)), token };
  }

  async getOrder(orderId: string, token: string | undefined) {
    const order = await this.prisma.checkoutOrder.findUnique({ where: { id: orderId }, include: { charge: true, checkoutLink: true } });
    const given = Buffer.from(sha256(token ?? ''), 'hex');
    const expected = Buffer.from(order?.tokenHash ?? sha256('ausente'), 'hex');
    if (!order || !token || !timingSafeEqual(given, expected)) throw new NotFoundException('Pedido não encontrado.');
    return this.presentOrder(order.id, order.charge, order.checkoutLink);
  }

  /* ---------------- apoio ---------------- */

  private async presentOrder(orderId: string, charge: Charge, link: CheckoutLink) {
    const events = await this.prisma.chargeEvent.findMany({ where: { chargeId: charge.id }, orderBy: { createdAt: 'desc' }, take: 20 });
    const payment = events
      .map((e) => (e.metadata as { checkout?: PaymentData } | null)?.checkout)
      .find((c) => c && (c.pixCopyPaste || c.pixQrCodeImage || c.invoiceUrl || c.bankSlipUrl));
    const failed = ['DECLINED', 'FAILED'].includes(charge.status);
    return {
      orderId,
      status: charge.status,
      method: charge.method,
      amountCents: charge.amountCents,
      installments: charge.installments,
      pix: charge.method === 'PIX' ? { copyPaste: payment?.pixCopyPaste ?? null, qrCodeImage: payment?.pixQrCodeImage ?? null } : null,
      boletoUrl: charge.method === 'BOLETO' ? payment?.bankSlipUrl ?? payment?.invoiceUrl ?? null : null,
      successUrl: charge.status === 'APPROVED' ? link.successUrl : null,
      failureMessage: failed
        ? failureMessageFromMetadata(events.find((e) => ['DECLINED', 'FAILED'].includes(e.toStatus))?.metadata) ??
          'Pagamento não aprovado. Confira os dados ou use outra forma de pagamento.'
        : null,
    };
  }

  private async findSellable(slug: string) {
    const link = await this.prisma.checkoutLink.findUnique({
      where: { slug },
      include: { product: true, company: { select: { status: true, tradeName: true, legalName: true } } },
    });
    if (!link || !link.active || link.product.status === 'ARCHIVED' || BLOCKED_COMPANY.includes(link.company.status)) {
      throw new NotFoundException('Este link de pagamento não está disponível.');
    }
    return link;
  }

  /** Cartão só aparece se o link aceita e o ambiente permite cartão transparente. */
  private allowedMethods(link: { methods: string[] }) {
    return CHECKOUT_METHODS.filter((m) => link.methods.includes(m) && (m !== 'CREDIT_CARD' || transparentCardEnabled()));
  }

  private cleanBuyer(link: { collectPhone: boolean }, raw: CheckoutOrderInput['buyer']) {
    const name = raw?.name?.trim() ?? '';
    const email = raw?.email?.trim().toLowerCase() ?? '';
    const document = onlyDigits(raw?.document ?? '');
    const phone = onlyDigits(raw?.phone ?? '');
    if (name.length < 3 || name.length > 120) throw new BadRequestException('Informe o nome completo.');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) || email.length > 160) throw new BadRequestException('Informe um e-mail válido.');
    if (!isValidDocument(document)) throw new BadRequestException('CPF ou CNPJ inválido.');
    if (link.collectPhone && !/^\d{10,11}$/.test(phone)) throw new BadRequestException('Informe o celular com DDD.');
    return { name, email, document, phone };
  }

  private cleanCard(raw: CheckoutOrderInput['card'], buyer: { name: string; email: string; document: string; phone: string }, buyerIp: string) {
    if (!raw) throw new BadRequestException('Informe os dados do cartão.');
    const number = onlyDigits(raw.number ?? '');
    const month = onlyDigits(raw.expiryMonth ?? '').padStart(2, '0');
    let year = onlyDigits(raw.expiryYear ?? '');
    if (year.length === 2) year = `20${year}`;
    const cvv = onlyDigits(raw.cvv ?? '');
    const postalCode = onlyDigits(raw.postalCode ?? '');
    const addressNumber = (raw.addressNumber ?? '').trim();
    const holderName = (raw.holderName ?? '').trim();
    if (number.length < 13 || number.length > 19 || !luhnOk(number)) throw new BadRequestException('Número do cartão inválido.');
    const now = new Date();
    const m = Number(month);
    const y = Number(year);
    if (!(m >= 1 && m <= 12) || year.length !== 4 || y < now.getFullYear() || (y === now.getFullYear() && m < now.getMonth() + 1) || y > now.getFullYear() + 20) {
      throw new BadRequestException('Validade do cartão inválida.');
    }
    if (!/^\d{3,4}$/.test(cvv)) throw new BadRequestException('Código de segurança inválido.');
    if (holderName.length < 3) throw new BadRequestException('Informe o nome impresso no cartão.');
    if (!/^\d{8}$/.test(postalCode)) throw new BadRequestException('Informe o CEP do titular do cartão.');
    if (!addressNumber || addressNumber.length > 10) throw new BadRequestException('Informe o número do endereço do titular.');
    if (!buyer.phone) throw new BadRequestException('Informe o celular com DDD para pagar com cartão.');
    return {
      holderName,
      number,
      expiryMonth: month,
      expiryYear: year,
      cvv,
      holder: { name: buyer.name, email: buyer.email, document: buyer.document, postalCode, addressNumber, phone: buyer.phone },
      remoteIp: buyerIp,
    };
  }

  private async clean(companyId: string, input: CheckoutLinkInput) {
    const product = await this.prisma.product.findFirst({ where: { id: input.productId, companyId } });
    if (!product || product.status === 'ARCHIVED') throw new BadRequestException('Escolha um produto ativo da sua empresa.');
    const name = input.name?.trim() ?? '';
    if (name.length < 2 || name.length > 80) throw new BadRequestException('Dê um nome interno ao link (2 a 80 caracteres).');
    const methods = [...new Set(input.methods ?? [])];
    if (methods.length === 0 || methods.some((m) => !CHECKOUT_METHODS.includes(m))) throw new BadRequestException('Escolha ao menos uma forma de pagamento.');
    if (!Number.isInteger(input.maxInstallments) || input.maxInstallments < 1 || input.maxInstallments > 12) {
      throw new BadRequestException('Parcelamento vai de 1 a 12 vezes.');
    }
    if (!/^#[0-9a-fA-F]{6}$/.test(input.accentColor ?? '')) throw new BadRequestException('Cor de destaque inválida: use o formato #RRGGBB.');
    const text = (value: string | null | undefined, max: number, label: string) => {
      const trimmed = value?.trim();
      if (!trimmed) return null;
      if (trimmed.length > max) throw new BadRequestException(`${label} pode ter até ${max} caracteres.`);
      return trimmed;
    };
    return {
      productId: product.id,
      name,
      active: input.active ?? true,
      methods,
      maxInstallments: input.maxInstallments,
      headline: text(input.headline, 120, 'O título'),
      subheadline: text(input.subheadline, 240, 'O subtítulo'),
      accentColor: input.accentColor.toLowerCase(),
      logoUrl: this.httpsUrl(input.logoUrl, 'do logotipo'),
      bannerUrl: this.httpsUrl(input.bannerUrl, 'do banner'),
      guaranteeText: text(input.guaranteeText, 240, 'O texto de garantia'),
      successUrl: this.httpsUrl(input.successUrl, 'da página de obrigado'),
      collectPhone: Boolean(input.collectPhone),
    };
  }

  private httpsUrl(value: string | null | undefined, label: string) {
    const trimmed = value?.trim();
    if (!trimmed) return null;
    try {
      const url = new URL(trimmed);
      if (url.protocol !== 'https:') throw new Error('http');
      return url.toString();
    } catch {
      throw new BadRequestException(`O link ${label} precisa ser um endereço https completo.`);
    }
  }
}
