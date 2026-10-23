import { Global, Module } from '@nestjs/common';
import { AuditChainService } from './audit-chain.service';

@Global()
@Module({
  providers: [AuditChainService],
  exports: [AuditChainService],
})
export class AuditChainModule {}
