import { CanActivate, ExecutionContext, ForbiddenException, Injectable, SetMetadata } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { PlatformRole } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';

export const PLATFORM_ROLES_KEY = 'platformRoles';

/**
 * Exige um dos papéis de plataforma listados (consultados no banco a cada
 * requisição, nunca no token) e MFA ativo. isPlatformAdmin sozinho não basta:
 * administrar a plataforma não dá acesso automático à operação financeira.
 * Combinar com JwtAuthGuard.
 */
export const RequirePlatformRoles = (...roles: PlatformRole[]) => SetMetadata(PLATFORM_ROLES_KEY, roles);

@Injectable()
export class PlatformRolesGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const required = this.reflector.getAllAndOverride<PlatformRole[]>(PLATFORM_ROLES_KEY, [context.getHandler(), context.getClass()]);
    if (!required || required.length === 0) {
      throw new ForbiddenException('Rota sem papel de plataforma declarado.');
    }
    const request = context.switchToHttp().getRequest();
    const userId: string | undefined = request.user?.id;
    if (!userId) throw new ForbiddenException('Acesso restrito à operação da plataforma.');

    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { twoFactorEnabled: true, platformRoles: { where: { revokedAt: null }, select: { role: true } } },
    });
    if (!user?.twoFactorEnabled) throw new ForbiddenException('Ative a verificação em duas etapas para acessar a operação financeira.');
    const roles = user.platformRoles.map((r) => r.role);
    if (!required.some((role) => roles.includes(role))) {
      throw new ForbiddenException('Seu usuário não tem o papel exigido para esta operação.');
    }
    request.platformRoles = roles;
    return true;
  }
}
