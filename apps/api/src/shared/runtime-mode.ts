/**
 * Modo de operação derivado do ambiente. Fica num só lugar para que webhooks,
 * API Keys e health check tomem a mesma decisão sobre "sandbox" e "produção".
 */

export function isProductionRuntime(): boolean {
  return process.env.NODE_ENV === 'production';
}

/** Pagamentos reais só acontecem com Asaas apontando para a URL de produção. */
export function paymentsMode(): 'sandbox' | 'production' {
  const provider = (process.env.PAYMENT_PROVIDER ?? 'mock').toLowerCase();
  if (provider !== 'asaas') return 'sandbox';
  const base = (process.env.ASAAS_BASE_URL ?? 'https://api-sandbox.asaas.com').toLowerCase();
  return base.includes('sandbox') ? 'sandbox' : 'production';
}

/**
 * Webhooks sem autenticação só são aceitos fora de produção e com opt-in explícito.
 * Em NODE_ENV=production, ALLOW_SANDBOX_WEBHOOK é ignorado.
 */
export function sandboxWebhooksAllowed(): boolean {
  return process.env.ALLOW_SANDBOX_WEBHOOK === 'true' && !isProductionRuntime();
}

/**
 * Cartão digitado na página da Brismarp (checkout transparente). Livre no sandbox;
 * com pagamentos reais, só depois da certificação PCI DSS e de ligar esta variável.
 */
export function transparentCardEnabled(): boolean {
  if (paymentsMode() === 'sandbox') return true;
  return process.env.CHECKOUT_TRANSPARENT_CARD_ENABLED === 'true';
}
