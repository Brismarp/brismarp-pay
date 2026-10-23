import { Body, Controller, Get, Param, Post, UseGuards } from '@nestjs/common';
import { PlatformRole } from '@prisma/client';
import { IsEnum, IsString, IsUUID, MaxLength, MinLength } from 'class-validator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PlatformAdminGuard } from '../auth/guards/platform-admin.guard';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { MfaService } from '../auth/services/mfa.service';
import { PlatformRolesService } from './platform-roles.service';

class GrantPlatformRoleDto {
  @IsUUID()
  userId: string;

  @IsEnum(PlatformRole)
  role: PlatformRole;

  @IsString()
  @MinLength(5)
  @MaxLength(500)
  reason: string;

  @IsString()
  @MinLength(6)
  @MaxLength(11)
  mfaCode: string;
}

class RevokePlatformRoleDto {
  @IsString()
  @MinLength(5)
  @MaxLength(500)
  reason: string;

  @IsString()
  @MinLength(6)
  @MaxLength(11)
  mfaCode: string;
}

/** Atribuição de papéis: só administradores da plataforma, com confirmação por MFA. */
@Controller('admin/platform-roles')
@UseGuards(JwtAuthGuard, PlatformAdminGuard)
export class PlatformRolesController {
  constructor(
    private readonly roles: PlatformRolesService,
    private readonly mfa: MfaService,
  ) {}

  @Get()
  list() {
    return this.roles.list();
  }

  @Post()
  async grant(@CurrentUser() user: { id: string }, @Body() dto: GrantPlatformRoleDto) {
    await this.mfa.requireStepUp(user.id, dto.mfaCode);
    return this.roles.grant(user.id, dto.userId, dto.role, dto.reason);
  }

  @Post(':assignmentId/revoke')
  async revoke(@CurrentUser() user: { id: string }, @Param('assignmentId') assignmentId: string, @Body() dto: RevokePlatformRoleDto) {
    await this.mfa.requireStepUp(user.id, dto.mfaCode);
    return this.roles.revoke(user.id, assignmentId, dto.reason);
  }
}
