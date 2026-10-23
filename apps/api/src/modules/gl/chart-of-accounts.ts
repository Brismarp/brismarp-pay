import { GlAccountKind, GlCurrency, GlSide } from '@prisma/client';

/**
 * Plano de contas. O código identifica a conta de forma estável; a definição
 * (natureza, lado normal, moeda, saldo negativo) não muda depois de criada
 * — o banco recusa a alteração.
 */
export interface AccountDef {
  code: string;
  name: string;
  kind: GlAccountKind;
  normalSide: GlSide;
  currency: GlCurrency;
  companyId: string | null;
  allowNegative: boolean;
}

const liability = (code: string, name: string, companyId: string, allowNegative: boolean): AccountDef => ({
  code,
  name,
  kind: 'LIABILITY',
  normalSide: 'CREDIT',
  currency: 'BRL',
  companyId,
  allowNegative,
});

export const ClientAccounts = {
  /** Vendido e ainda não liquidado pelo processador. Não é sacável. */
  receivable: (companyId: string) =>
    liability(`cliente:${companyId}:a_receber`, 'Cliente — a receber', companyId, true),
  /**
   * Liquidado e devido ao cliente. Pode ficar negativo: estorno ou chargeback
   * depois da liquidação gera dívida do cliente, e isso não pode ser bloqueado.
   */
  available: (companyId: string) =>
    liability(`cliente:${companyId}:disponivel`, 'Cliente — disponível', companyId, true),
  /** Reservado para saque solicitado. Nunca negativo: impede liberação duplicada. */
  reserved: (companyId: string) =>
    liability(`cliente:${companyId}:reservado`, 'Cliente — reservado para saque', companyId, false),
};

export const PlatformAccounts = {
  processorReceivables: (): AccountDef => ({
    code: 'plataforma:recebiveis_processador',
    name: 'Plataforma — recebíveis no processador',
    kind: 'ASSET',
    normalSide: 'DEBIT',
    currency: 'BRL',
    companyId: null,
    allowNegative: true,
  }),
  asaasCash: (): AccountDef => ({
    code: 'plataforma:caixa_asaas',
    name: 'Plataforma — caixa na conta Asaas',
    kind: 'ASSET',
    normalSide: 'DEBIT',
    currency: 'BRL',
    companyId: null,
    allowNegative: true,
  }),
  feeRevenue: (): AccountDef => ({
    code: 'plataforma:receita_tarifas',
    name: 'Plataforma — receita de tarifas',
    kind: 'REVENUE',
    normalSide: 'CREDIT',
    currency: 'BRL',
    companyId: null,
    allowNegative: true,
  }),
  processorFeeExpense: (): AccountDef => ({
    code: 'plataforma:despesa_tarifas_processador',
    name: 'Plataforma — tarifas pagas ao processador',
    kind: 'EXPENSE',
    normalSide: 'DEBIT',
    currency: 'BRL',
    companyId: null,
    allowNegative: true,
  }),
  /**
   * Contrapartida dos saldos de abertura migrados do extrato antigo. É uma conta
   * de suspensão: precisa ser zerada pela conciliação com o saldo real da Asaas.
   */
  openingSuspense: (): AccountDef => ({
    code: 'plataforma:abertura_pendente_conciliacao',
    name: 'Plataforma — abertura pendente de conciliação',
    kind: 'EQUITY',
    normalSide: 'CREDIT',
    currency: 'BRL',
    companyId: null,
    allowNegative: true,
  }),
};
