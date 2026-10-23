import { Module } from '@nestjs/common';
import { PrismaModule } from '../../prisma/prisma.module';
import { AccessApplicationsController, AdminAccessApplicationsController } from './controllers/access-applications.controller';
import { AccessApplicationsService } from './services/access-applications.service';

@Module({
  imports: [PrismaModule],
  controllers: [AccessApplicationsController, AdminAccessApplicationsController],
  providers: [AccessApplicationsService],
  exports: [AccessApplicationsService],
})
export class AccessApplicationsModule {}
