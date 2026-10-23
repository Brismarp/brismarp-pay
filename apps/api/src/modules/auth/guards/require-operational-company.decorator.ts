import { SetMetadata } from '@nestjs/common';

export const REQUIRE_OPERATIONAL_COMPANY_KEY = 'requireOperationalCompany';

/** Status em que a empresa não pode executar operações financeiras novas. */
export const NON_OPERATIONAL_COMPANY_STATUSES = ['SUSPENDED', 'BLOCKED'] as const;

/**
 * Marca rotas de escrita financeira (criar cobrança, estornar, emitir chave).
 * O CompanyRolesGuard recusa a requisição se a empresa estiver SUSPENDED ou BLOCKED.
 * Leituras e cancelamento de cobrança pendente continuam permitidos.
 */
export const RequireOperationalCompany = () => SetMetadata(REQUIRE_OPERATIONAL_COMPANY_KEY, true);
