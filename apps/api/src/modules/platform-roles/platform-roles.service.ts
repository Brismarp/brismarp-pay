import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { PlatformRole } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditChainService } from '../audit-chain/audit-chain.service';

/**
 * Papéis da operação financeira da plataforma. Ninguém se atribui papel, todo
 * papel exige MFA ativo do titular e cada atribuição ou revogação entra na
 * auditoria encadeada. O histórico fica: revogar marca a data, não apaga.
 */
@Injectable()
export class PlatformRolesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditChainService,
  ) {}

  async activeRoles(userId: string): Promise<PlatformRole[]> {
    const rows = await this.prisma.platformRoleAssignment.findMany({ where: { userId, revokedAt: null }, select: { role: true } });
    return rows.map((r) => r.role);
  }

  list() {
    return this.prisma.platformRoleAssignment.findMany({
      orderBy: { grantedAt: 'desc' },
      include: { user: { select: { id: true, name: true, email: true } }, grantedBy: { select: { id: true, name: true, email: true } } },
    });
  }

  async grant(granterId: string, userId: string, role: PlatformRole, reason: string) {
    if (granterId === userId) throw new ForbiddenException('Ninguém atribui papel de plataforma a si mesmo.');
    if (!reason.trim()) throw new BadRequestException('Informe o motivo da atribuição.');
    return this.prisma.$transaction(
      async (tx) => {
        const target = await tx.user.findUnique({ where: { id: userId }, select: { id: true, twoFactorEnabled: true } });
        if (!target) throw new NotFoundException('Usuário não encontrado.');
        if (!target.twoFactorEnabled) throw new BadRequestException('O usuário precisa ativar a verificação em duas etapas antes de receber um papel.');
        const active = await tx.platformRoleAssignment.findFirst({ where: { userId, role, revokedAt: null } });
        if (active) throw new ConflictException('O usuário já tem este papel ativo.');
        const created = await tx.platformRoleAssignment.create({ data: { userId, role, grantedById: granterId, grantReason: reason.trim() } });
        await this.audit.append(tx, {
          action: 'platform_role.granted',
          actorType: 'user',
          actorUserId: granterId,
          entityType: 'PlatformRoleAssignment',
          entityId: created.id,
          payload: { userId, role, reason: reason.trim() },
        });
        return created;
      },
      { isolationLevel: 'Serializable' },
    );
  }

  async revoke(revokerId: string, assignmentId: string, reason: string) {
    if (!reason.trim()) throw new BadRequestException('Informe o motivo da revogação.');
    return this.prisma.$transaction(
      async (tx) => {
        const current = await tx.platformRoleAssignment.findUnique({ where: { id: assignmentId } });
        if (!current) throw new NotFoundException('Atribuição não encontrada.');
        if (current.revokedAt) throw new ConflictException('Esta atribuição já foi revogada.');
        const updated = await tx.platformRoleAssignment.update({
          where: { id: assignmentId },
          data: { revokedAt: new Date(), revokedById: revokerId, revokeReason: reason.trim() },
        });
        await this.audit.append(tx, {
          action: 'platform_role.revoked',
          actorType: 'user',
          actorUserId: revokerId,
          entityType: 'PlatformRoleAssignment',
          entityId: assignmentId,
          payload: { userId: current.userId, role: current.role, reason: reason.trim() },
        });
        return updated;
      },
      { isolationLevel: 'Serializable' },
    );
  }
}
