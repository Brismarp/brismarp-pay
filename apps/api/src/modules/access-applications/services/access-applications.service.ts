import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'crypto';
import { AccessApplicationStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { AccessApplicationDto } from '../dtos/access-application.dto';
import {
  isValidBrazilianCnpj,
  isValidBrazilianCpf,
  normalizeBrazilianTaxId,
} from '../../../shared/validators/brazilian-tax-id.validator';

const PRIVACY_NOTICE_VERSION = 'dev-0.1';
const transitions: Record<AccessApplicationStatus, AccessApplicationStatus[]> = {
  PENDING: ['APPROVED', 'REJECTED'],
  APPROVED: ['SUSPENDED', 'REVOKED'],
  REJECTED: [],
  SUSPENDED: ['APPROVED', 'REVOKED'],
  REVOKED: [],
};

@Injectable()
export class AccessApplicationsService {
  constructor(private readonly prisma: PrismaService) {}

  private documentKey() {
    const secret = process.env.BRISMAR_PAY_DOCUMENT_ENCRYPTION_KEY;
    if (!secret || Buffer.byteLength(secret, 'utf8') < 32) {
      throw new BadRequestException(
        'A chave BRISMAR_PAY_DOCUMENT_ENCRYPTION_KEY (mínimo de 32 bytes) não está configurada; o documento não foi aceito.',
      );
    }
    return Buffer.from(
      hkdfSync(
        'sha256',
        Buffer.from(secret, 'utf8'),
        Buffer.from('brismarpay', 'utf8'),
        Buffer.from('brismarpay:document-encryption:v1', 'utf8'),
        32,
      ),
    );
  }

  private encryptTaxId(value?: string, kind: 'individual' | 'business' = 'individual') {
    const normalized = normalizeBrazilianTaxId(value ?? '', kind);
    if (!normalized) return { ciphertext: null, last4: null };
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.documentKey(), iv);
    const ciphertext = Buffer.concat([cipher.update(normalized, 'utf8'), cipher.final()]);
    return {
      ciphertext: ['v1', iv.toString('base64url'), cipher.getAuthTag().toString('base64url'), ciphertext.toString('base64url')].join('.'),
      last4: normalized.slice(-4),
    };
  }

  private decryptTaxId(value: string | null) {
    if (!value) return null;
    const [version, ivText, tagText, payloadText] = value.split('.');
    if (version !== 'v1' || !ivText || !tagText || !payloadText) {
      throw new InternalServerErrorException('Formato de documento protegido inválido.');
    }
    try {
      const decipher = createDecipheriv('aes-256-gcm', this.documentKey(), Buffer.from(ivText, 'base64url'));
      decipher.setAuthTag(Buffer.from(tagText, 'base64url'));
      return Buffer.concat([
        decipher.update(Buffer.from(payloadText, 'base64url')),
        decipher.final(),
      ]).toString('utf8');
    } catch {
      throw new InternalServerErrorException('Não foi possível decifrar o documento cadastral.');
    }
  }

  private validateAndNormalize(input: AccessApplicationDto) {
    if (!input.privacyAccepted) {
      throw new BadRequestException('É necessário confirmar a ciência do aviso de privacidade.');
    }
    if (input.entityType === 'business' && !input.legalName?.trim()) {
      throw new BadRequestException('Informe a razão social do estabelecimento.');
    }
    if (input.website?.trim()) {
      let url: URL;
      try {
        url = new URL(input.website.trim());
      } catch {
        throw new BadRequestException('Informe um endereço de site válido.');
      }
      if (!['http:', 'https:'].includes(url.protocol)) {
        throw new BadRequestException('O site deve usar HTTP ou HTTPS.');
      }
    }
    const taxId = input.taxId?.trim()
      ? normalizeBrazilianTaxId(input.taxId, input.entityType)
      : '';
    if (taxId && !(input.entityType === 'individual' ? isValidBrazilianCpf(taxId) : isValidBrazilianCnpj(taxId))) {
      throw new BadRequestException(input.entityType === 'individual' ? 'CPF inválido.' : 'CNPJ inválido.');
    }
    const contactPhone = input.contactPhone.trim();
    const phoneDigits = contactPhone.replace(/\D/g, '').replace(/^55(?=\d{10,11}$)/, '');
    if (!/^\d{10,11}$/.test(phoneDigits)) {
      throw new BadRequestException('Informe um telefone brasileiro com DDD.');
    }
    const state = input.state?.trim().toUpperCase() || null;
    const states = new Set(['AC','AL','AP','AM','BA','CE','DF','ES','GO','MA','MT','MS','MG','PA','PB','PR','PE','PI','RJ','RN','RS','RO','RR','SC','SP','SE','TO']);
    if (state && !states.has(state)) throw new BadRequestException('Informe uma UF brasileira válida.');
    const encrypted = this.encryptTaxId(taxId, input.entityType);
    return {
      entityType: input.entityType === 'individual' ? 'INDIVIDUAL' as const : 'BUSINESS' as const,
      responsibleName: input.responsibleName.trim(),
      legalName: input.legalName?.trim() || null,
      tradeName: input.tradeName?.trim() || null,
      taxIdCiphertext: encrypted.ciphertext,
      taxIdLast4: encrypted.last4,
      segment: input.segment.trim(),
      website: input.website?.trim() || null,
      intendedUse: input.intendedUse.trim(),
      requestedMethods: input.requestedMethods,
      contactName: input.contactName.trim(),
      contactEmail: input.contactEmail.trim().toLowerCase(),
      contactPhone,
      city: input.city?.trim() || null,
      state,
    };
  }

  private applicantView<T extends Record<string, any>>(row: T) {
    const { taxIdCiphertext, taxIdLast4, applicantId, decidedById, ...safe } = row;
    return {
      ...safe,
      taxIdMasked: taxIdLast4 ? `•••• ${taxIdLast4}` : null,
    };
  }

  async submit(applicantId: string, input: AccessApplicationDto) {
    if (input.taxIdMode === 'keep' || input.taxIdMode === 'clear') {
      throw new BadRequestException('O modo de documento não é válido para uma nova solicitação.');
    }
    const data = this.validateAndNormalize(input);
    const application = await this.prisma.$transaction(async tx => {
      const created = await tx.accessApplication.create({
        data: {
          ...data,
          applicantId,
          status: 'PENDING',
          requestedMethods: data.requestedMethods as Prisma.InputJsonValue,
          privacyAcceptedAt: new Date(),
          privacyNoticeVersion: PRIVACY_NOTICE_VERSION,
        },
      });
      await tx.auditLog.create({
        data: {
          actorUserId: applicantId,
          action: 'access_application.created',
          entity: 'AccessApplication',
          entityId: created.id,
          metadata: { status: 'PENDING', entityType: created.entityType } as Prisma.InputJsonValue,
        },
      });
      return created;
    });
    return this.applicantView(application as any);
  }

  async listMine(applicantId: string) {
    const rows = await this.prisma.accessApplication.findMany({
      where: { applicantId },
      orderBy: { createdAt: 'desc' },
    });
    return rows.map(row => this.applicantView(row as any));
  }

  async updateMine(applicantId: string, id: string, input: AccessApplicationDto) {
    const updated = await this.prisma.$transaction(async tx => {
      const current = await tx.accessApplication.findFirst({ where: { id, applicantId } });
      if (!current) throw new NotFoundException('Solicitação não encontrada.');
      if (current.status !== 'PENDING') throw new ForbiddenException('Somente solicitações pendentes podem ser editadas.');

      const mode = input.taxIdMode ?? (input.taxId?.trim() ? 'replace' : 'keep');
      const nextData = this.validateAndNormalize({ ...input, taxId: mode === 'keep' ? undefined : input.taxId });
      if (mode === 'keep') {
        if (input.taxId?.trim() || current.entityType !== nextData.entityType) {
          throw new BadRequestException('O documento só pode ser mantido sem texto novo e para o mesmo tipo cadastral.');
        }
        nextData.taxIdCiphertext = current.taxIdCiphertext;
        nextData.taxIdLast4 = current.taxIdLast4;
      } else if (mode === 'clear') {
        if (input.taxId?.trim() || !current.taxIdCiphertext) {
          throw new BadRequestException('A remoção exige um documento existente e nenhum texto novo.');
        }
        nextData.taxIdCiphertext = null;
        nextData.taxIdLast4 = null;
      } else if (current.taxIdCiphertext && !nextData.taxIdCiphertext) {
        throw new BadRequestException('Informe um novo CPF/CNPJ ou escolha manter/remover o documento existente.');
      }

      const result = await tx.accessApplication.update({
        where: { id },
        data: {
          ...nextData,
          requestedMethods: nextData.requestedMethods as Prisma.InputJsonValue,
          privacyAcceptedAt: new Date(),
          privacyNoticeVersion: PRIVACY_NOTICE_VERSION,
        },
      });
      await tx.auditLog.create({
        data: {
          actorUserId: applicantId,
          action: 'access_application.updated_by_owner',
          entity: 'AccessApplication',
          entityId: id,
          metadata: { status: current.status, entityType: result.entityType } as Prisma.InputJsonValue,
        },
      });
      return result;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    return this.applicantView(updated as any);
  }

  async listAdmin(query: { status?: AccessApplicationStatus; entityType?: 'INDIVIDUAL' | 'BUSINESS'; search?: string; page?: number; pageSize?: number }) {
    if (query.status && !Object.values(AccessApplicationStatus).includes(query.status)) {
      throw new BadRequestException('Filtro de status inválido.');
    }
    if (query.entityType && !['INDIVIDUAL', 'BUSINESS'].includes(query.entityType)) {
      throw new BadRequestException('Filtro de tipo cadastral inválido.');
    }
    const pageValue = Number.isFinite(query.page) ? Math.trunc(query.page as number) : 1;
    const pageSizeValue = Number.isFinite(query.pageSize) ? Math.trunc(query.pageSize as number) : 25;
    const page = Math.max(1, pageValue);
    const pageSize = Math.min(100, Math.max(10, pageSizeValue));
    const search = query.search?.trim();
    const where: Prisma.AccessApplicationWhereInput = {
      ...(query.status ? { status: query.status } : {}),
      ...(query.entityType ? { entityType: query.entityType } : {}),
      ...(search ? { OR: [
        { responsibleName: { contains: search, mode: 'insensitive' } },
        { legalName: { contains: search, mode: 'insensitive' } },
        { tradeName: { contains: search, mode: 'insensitive' } },
        { contactEmail: { contains: search, mode: 'insensitive' } },
      ] } : {}),
    };
    const [items, total] = await Promise.all([
      this.prisma.accessApplication.findMany({
        where,
        include: { applicant: { select: { id: true, name: true, email: true } } },
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.accessApplication.count({ where }),
    ]);
    return {
      items: items.map(row => this.applicantView(row as any)),
      total,
      page,
      pageSize,
      totalPages: Math.ceil(total / pageSize),
    };
  }

  async getAdmin(id: string, actorId: string) {
    const row = await this.prisma.accessApplication.findUnique({
      where: { id },
      include: { applicant: { select: { id: true, name: true, email: true } } },
    });
    if (!row) throw new NotFoundException('Solicitação não encontrada.');
    await this.prisma.auditLog.create({
      data: {
        actorUserId: actorId,
        action: 'access_application.viewed_by_admin',
        entity: 'AccessApplication',
        entityId: id,
        metadata: { documentAccessed: Boolean(row.taxIdCiphertext) },
      },
    });
    return {
      ...this.applicantView(row as any),
      taxId: this.decryptTaxId(row.taxIdCiphertext),
    };
  }

  async decide(id: string, actorId: string, status: Exclude<AccessApplicationStatus, 'PENDING'>, reason: string) {
    return this.prisma.$transaction(async tx => {
      const current = await tx.accessApplication.findUnique({ where: { id } });
      if (!current) throw new NotFoundException('Solicitação não encontrada.');
      if (current.applicantId === actorId) throw new ForbiddenException('Você não pode analisar sua própria solicitação.');
      if (!transitions[current.status].includes(status)) {
        throw new ConflictException(`Transição não permitida: ${current.status} → ${status}.`);
      }
      const now = new Date();
      const updated = await tx.accessApplication.update({
        where: { id },
        data: { status, decisionReason: reason.trim(), decidedById: actorId, decidedAt: now },
      });
      await tx.auditLog.create({
        data: {
          actorUserId: actorId,
          action: `access_application.${status.toLowerCase()}`,
          entity: 'AccessApplication',
          entityId: id,
          metadata: { from: current.status, to: status, reason: reason.trim() } as Prisma.InputJsonValue,
        },
      });
      return { id: updated.id, status: updated.status, decidedAt: updated.decidedAt };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  }

  async listAudit(id: string) {
    const application = await this.prisma.accessApplication.findUnique({ where: { id }, select: { id: true } });
    if (!application) throw new NotFoundException('Solicitação não encontrada.');
    return this.prisma.auditLog.findMany({
      where: { entity: 'AccessApplication', entityId: id },
      include: { actorUser: { select: { id: true, name: true, email: true } } },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
  }
}
