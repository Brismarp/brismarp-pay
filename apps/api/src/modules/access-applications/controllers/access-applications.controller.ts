import { Body, Controller, Get, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { AccessApplicationStatus } from '@prisma/client';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { PlatformAdminGuard } from '../../auth/guards/platform-admin.guard';
import { AccessApplicationsService } from '../services/access-applications.service';
import { AccessApplicationDto, DecideAccessApplicationDto } from '../dtos/access-application.dto';

@Controller('access-applications')
@UseGuards(JwtAuthGuard)
export class AccessApplicationsController {
  constructor(private readonly service: AccessApplicationsService) {}

  @Post()
  submit(@CurrentUser() user: { id: string }, @Body() dto: AccessApplicationDto) {
    return this.service.submit(user.id, dto);
  }

  @Get('me')
  listMine(@CurrentUser() user: { id: string }) {
    return this.service.listMine(user.id);
  }

  @Patch(':id')
  updateMine(@CurrentUser() user: { id: string }, @Param('id') id: string, @Body() dto: AccessApplicationDto) {
    return this.service.updateMine(user.id, id, dto);
  }
}

@Controller('admin/access-applications')
@UseGuards(JwtAuthGuard, PlatformAdminGuard)
export class AdminAccessApplicationsController {
  constructor(private readonly service: AccessApplicationsService) {}

  @Get()
  list(
    @Query('status') status?: AccessApplicationStatus,
    @Query('entityType') entityType?: 'INDIVIDUAL' | 'BUSINESS',
    @Query('search') search?: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
  ) {
    return this.service.listAdmin({
      status,
      entityType,
      search,
      page: page ? Number.parseInt(page, 10) : undefined,
      pageSize: pageSize ? Number.parseInt(pageSize, 10) : undefined,
    });
  }

  @Get(':id/audit')
  audit(@Param('id') id: string) {
    return this.service.listAudit(id);
  }

  @Get(':id')
  getOne(@Param('id') id: string, @CurrentUser() user: { id: string }) {
    return this.service.getAdmin(id, user.id);
  }

  @Patch(':id/decision')
  decide(@Param('id') id: string, @CurrentUser() user: { id: string }, @Body() dto: DecideAccessApplicationDto) {
    return this.service.decide(id, user.id, dto.status, dto.reason);
  }
}
