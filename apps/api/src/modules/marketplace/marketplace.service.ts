import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { AffiliationMode, AffiliationStatus, ProductStatus } from '@prisma/client';
import { randomBytes } from 'crypto';
import { PrismaService } from '../../prisma/prisma.service';

export const PRODUCT_CATEGORIES = [
  'Cursos',
  'E-books',
  'Mentorias',
  'Comunidades',
  'Templates e planilhas',
  'Software',
  'Eventos online',
  'Outros',
] as const;

export interface ProductInput {
  name: string;
  description: string;
  category: string;
  priceCents: number;
  coverUrl?: string | null;
  salesPageUrl?: string | null;
  commissionBps: number;
  affiliationMode: AffiliationMode;
}

export type AffiliationDecision = 'APPROVE' | 'REJECT' | 'REVOKE';

/** Empresas suspensas ou bloqueadas somem da vitrine e não recebem afiliados novos. */
const HIDDEN_PRODUCER_STATUS = ['SUSPENDED', 'BLOCKED'] as const;

const TRANSITIONS: Record<AffiliationDecision, { from: AffiliationStatus; to: AffiliationStatus }> = {
  APPROVE: { from: 'PENDING', to: 'APPROVED' },
  REJECT: { from: 'PENDING', to: 'REJECTED' },
  REVOKE: { from: 'APPROVED', to: 'REVOKED' },
};

const companyName = (c: { tradeName: string | null; legalName: string }) => c.tradeName || c.legalName;

/**
 * Vitrine de infoprodutos com afiliados. Esta camada só registra produtos, pedidos e
 * a comissão combinada; a venda pelo link e o repasse da comissão dependem do
 * checkout público e passam pelo ledger quando existirem.
 */
@Injectable()
export class MarketplaceService {
  constructor(private readonly prisma: PrismaService) {}

  async listMine(companyId: string) {
    const products = await this.prisma.product.findMany({
      where: { companyId },
      include: { affiliations: { select: { status: true } } },
      orderBy: { updatedAt: 'desc' },
    });
    return products.map(({ affiliations, ...product }) => ({
      ...product,
      affiliates: {
        approved: affiliations.filter((a) => a.status === 'APPROVED').length,
        pending: affiliations.filter((a) => a.status === 'PENDING').length,
      },
    }));
  }

  async create(companyId: string, input: ProductInput, actorUserId: string) {
    return this.prisma.$transaction(async (tx) => {
      const product = await tx.product.create({ data: { companyId, ...this.clean(input) } });
      await this.audit(tx, actorUserId, companyId, 'product.created', product.id, { name: product.name });
      return { ...product, affiliates: { approved: 0, pending: 0 } };
    });
  }

  async update(companyId: string, productId: string, input: Partial<ProductInput> & { status?: ProductStatus }, actorUserId: string) {
    return this.prisma.$transaction(async (tx) => {
      const current = await tx.product.findFirst({ where: { id: productId, companyId } });
      if (!current) throw new NotFoundException('Produto não encontrado.');
      const { status, ...fields } = input;
      const merged = this.clean({ ...current, ...fields } as ProductInput);
      const publishing = status === 'PUBLISHED' && current.status !== 'PUBLISHED';
      const product = await tx.product.update({
        where: { id: productId },
        data: { ...merged, ...(status ? { status } : {}), ...(publishing && !current.publishedAt ? { publishedAt: new Date() } : {}) },
        include: { affiliations: { select: { status: true } } },
      });
      await this.audit(tx, actorUserId, companyId, 'product.updated', productId, {
        fields: Object.keys(fields),
        ...(status && status !== current.status ? { status: { from: current.status, to: status } } : {}),
      });
      const { affiliations, ...rest } = product;
      return {
        ...rest,
        affiliates: {
          approved: affiliations.filter((a) => a.status === 'APPROVED').length,
          pending: affiliations.filter((a) => a.status === 'PENDING').length,
        },
      };
    });
  }

  async showcase(companyId: string, filters: { q?: string; category?: string }) {
    const q = filters.q?.trim();
    const products = await this.prisma.product.findMany({
      where: {
        status: 'PUBLISHED',
        company: { status: { notIn: [...HIDDEN_PRODUCER_STATUS] } },
        ...(filters.category ? { category: filters.category } : {}),
        ...(q
          ? { OR: [{ name: { contains: q, mode: 'insensitive' } }, { description: { contains: q, mode: 'insensitive' } }] }
          : {}),
      },
      include: {
        company: { select: { tradeName: true, legalName: true } },
        affiliations: { where: { affiliateCompanyId: companyId }, select: { id: true, status: true, code: true } },
      },
      orderBy: { publishedAt: 'desc' },
      take: 60,
    });
    return products.map(({ company, affiliations, ...p }) => ({
      id: p.id,
      name: p.name,
      description: p.description,
      category: p.category,
      priceCents: p.priceCents,
      coverUrl: p.coverUrl,
      salesPageUrl: p.salesPageUrl,
      commissionBps: p.commissionBps,
      affiliationMode: p.affiliationMode,
      producerName: companyName(company),
      isOwn: p.companyId === companyId,
      myAffiliation: affiliations[0] ?? null,
    }));
  }

  async requestAffiliation(companyId: string, productId: string, actorUserId: string) {
    return this.prisma.$transaction(async (tx) => {
      const product = await tx.product.findUnique({ where: { id: productId }, include: { company: { select: { status: true } } } });
      if (!product || product.status !== 'PUBLISHED' || (HIDDEN_PRODUCER_STATUS as readonly string[]).includes(product.company.status)) {
        throw new NotFoundException('Produto não está disponível para afiliação.');
      }
      if (product.companyId === companyId) throw new BadRequestException('Sua empresa é a produtora deste produto.');
      const existing = await tx.affiliation.findUnique({ where: { productId_affiliateCompanyId: { productId, affiliateCompanyId: companyId } } });
      if (existing) throw new ConflictException('Sua empresa já pediu afiliação a este produto.');

      const auto = product.affiliationMode === 'AUTO';
      const affiliation = await tx.affiliation.create({
        data: {
          productId,
          affiliateCompanyId: companyId,
          code: randomBytes(6).toString('hex'),
          commissionBps: product.commissionBps,
          status: auto ? 'APPROVED' : 'PENDING',
          requestedById: actorUserId,
          ...(auto ? { decidedAt: new Date() } : {}),
        },
      });
      await this.audit(tx, actorUserId, companyId, auto ? 'affiliation.auto_approved' : 'affiliation.requested', affiliation.id, {
        productId,
        commissionBps: affiliation.commissionBps,
      });
      return affiliation;
    });
  }

  async listMyAffiliations(companyId: string) {
    const rows = await this.prisma.affiliation.findMany({
      where: { affiliateCompanyId: companyId },
      include: { product: { include: { company: { select: { tradeName: true, legalName: true } } } } },
      orderBy: { createdAt: 'desc' },
    });
    return rows.map((a) => ({
      id: a.id,
      status: a.status,
      code: a.code,
      commissionBps: a.commissionBps,
      createdAt: a.createdAt,
      decidedAt: a.decidedAt,
      product: {
        id: a.product.id,
        name: a.product.name,
        category: a.product.category,
        priceCents: a.product.priceCents,
        coverUrl: a.product.coverUrl,
        salesPageUrl: a.product.salesPageUrl,
        status: a.product.status,
        producerName: companyName(a.product.company),
      },
    }));
  }

  async listRequests(companyId: string) {
    const rows = await this.prisma.affiliation.findMany({
      where: { product: { companyId } },
      include: { product: { select: { id: true, name: true } }, affiliateCompany: { select: { tradeName: true, legalName: true } } },
      orderBy: { createdAt: 'desc' },
    });
    return rows.map((a) => this.presentRequest(a));
  }

  async decide(companyId: string, affiliationId: string, decision: AffiliationDecision, actorUserId: string) {
    const transition = TRANSITIONS[decision];
    if (!transition) throw new BadRequestException('Decisão inválida.');
    return this.prisma.$transaction(async (tx) => {
      const current = await tx.affiliation.findFirst({ where: { id: affiliationId, product: { companyId } } });
      if (!current) throw new NotFoundException('Pedido de afiliação não encontrado.');
      if (current.status !== transition.from) {
        throw new ConflictException(`Este pedido está ${current.status.toLowerCase()} e não pode ser alterado assim.`);
      }
      const updated = await tx.affiliation.update({
        where: { id: affiliationId },
        data: { status: transition.to, decidedById: actorUserId, decidedAt: new Date() },
        include: { product: { select: { id: true, name: true } }, affiliateCompany: { select: { tradeName: true, legalName: true } } },
      });
      await this.audit(tx, actorUserId, companyId, `affiliation.${transition.to.toLowerCase()}`, affiliationId, {
        productId: current.productId,
        affiliateCompanyId: current.affiliateCompanyId,
      });
      return this.presentRequest(updated);
    });
  }

  private presentRequest(a: {
    id: string;
    status: AffiliationStatus;
    commissionBps: number;
    createdAt: Date;
    decidedAt: Date | null;
    product: { id: string; name: string };
    affiliateCompany: { tradeName: string | null; legalName: string };
  }) {
    return {
      id: a.id,
      status: a.status,
      commissionBps: a.commissionBps,
      createdAt: a.createdAt,
      decidedAt: a.decidedAt,
      product: a.product,
      affiliateName: companyName(a.affiliateCompany),
    };
  }

  /** As mesmas faixas têm CHECK no banco; aqui viram mensagens legíveis. */
  private clean(input: ProductInput) {
    const name = input.name?.trim() ?? '';
    const description = input.description?.trim() ?? '';
    if (name.length < 3 || name.length > 120) throw new BadRequestException('O nome do produto precisa ter entre 3 e 120 caracteres.');
    if (description.length < 20 || description.length > 2000) {
      throw new BadRequestException('A descrição precisa ter entre 20 e 2.000 caracteres: conte o que o comprador recebe.');
    }
    if (!(PRODUCT_CATEGORIES as readonly string[]).includes(input.category)) throw new BadRequestException('Categoria inválida.');
    if (!Number.isInteger(input.priceCents) || input.priceCents < 500 || input.priceCents > 10_000_000) {
      throw new BadRequestException('O preço precisa ficar entre R$ 5,00 e R$ 100.000,00.');
    }
    if (!Number.isInteger(input.commissionBps) || input.commissionBps < 100 || input.commissionBps > 8000) {
      throw new BadRequestException('A comissão do afiliado precisa ficar entre 1% e 80%.');
    }
    if (input.affiliationMode !== 'AUTO' && input.affiliationMode !== 'APPROVAL') throw new BadRequestException('Modo de afiliação inválido.');
    return {
      name,
      description,
      category: input.category,
      priceCents: input.priceCents,
      coverUrl: this.httpsUrl(input.coverUrl, 'capa'),
      salesPageUrl: this.httpsUrl(input.salesPageUrl, 'página de vendas'),
      commissionBps: input.commissionBps,
      affiliationMode: input.affiliationMode,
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
      throw new BadRequestException(`O link da ${label} precisa ser um endereço https completo.`);
    }
  }

  private audit(tx: Prisma.TransactionClient, actorUserId: string, companyId: string, action: string, entityId: string, metadata: Record<string, unknown>) {
    return tx.auditLog.create({
      data: { actorUserId, companyId, action, entity: action.startsWith('product') ? 'Product' : 'Affiliation', entityId, metadata: metadata as Prisma.InputJsonValue },
    });
  }
}
