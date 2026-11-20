const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3001/v1';
const ACCESS_TOKEN_KEY = 'bpay_access_token';
const AUTH_SKIP_REFRESH = new Set([
  '/auth/login',
  '/auth/register',
  '/auth/refresh',
  '/auth/logout',
  '/auth/forgot-password',
  '/auth/reset-password',
  '/auth/verify-email',
]);

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

let refreshInFlight: Promise<string | null> | null = null;

function readStoredAccessToken(): string | undefined {
  if (typeof sessionStorage === 'undefined') return undefined;
  return sessionStorage.getItem(ACCESS_TOKEN_KEY) ?? undefined;
}

async function refreshAccessToken(): Promise<string | null> {
  if (refreshInFlight) return refreshInFlight;

  refreshInFlight = (async () => {
    const res = await fetch(`${API_URL}/auth/refresh`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    if (!res.ok) {
      sessionStorage.removeItem(ACCESS_TOKEN_KEY);
      return null;
    }
    const data = (await res.json()) as { accessToken: string };
    sessionStorage.setItem(ACCESS_TOKEN_KEY, data.accessToken);
    return data.accessToken;
  })().finally(() => {
    refreshInFlight = null;
  });

  return refreshInFlight;
}

async function request<T>(
  path: string,
  options: RequestInit = {},
  accessToken?: string,
  retried = false,
): Promise<T> {
  const token = readStoredAccessToken() ?? accessToken;
  const res = await fetch(`${API_URL}${path}`, {
    ...options,
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...options.headers,
    },
  });

  if (res.status === 401 && !retried && !AUTH_SKIP_REFRESH.has(path.split('?')[0])) {
    const nextToken = await refreshAccessToken();
    if (nextToken) return request<T>(path, options, nextToken, true);
  }

  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new ApiError(res.status, body.message ?? 'Erro inesperado. Tente novamente.');
  }

  return res.json();
}

/**
 * Chamadas da página pública de checkout: sem cookie nem token do painel, porque quem
 * compra não tem conta. Erros de validação da API chegam como lista e viram uma frase.
 */
async function publicRequest<T>(path: string, options: RequestInit = {}): Promise<T> {
  const res = await fetch(`${API_URL}${path}`, {
    ...options,
    credentials: 'omit',
    headers: { 'Content-Type': 'application/json', ...options.headers },
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    const message = Array.isArray(body.message) ? body.message[0] : body.message;
    throw new ApiError(res.status, message ?? 'Não foi possível concluir. Tente de novo.');
  }
  return res.json();
}

export const publicCheckout = {
  get: (slug: string) => publicRequest<PublicCheckout>(`/public/checkout/${encodeURIComponent(slug)}`),

  createOrder: (slug: string, data: CheckoutOrderPayload) =>
    publicRequest<CheckoutOrderResult & { token: string }>(`/public/checkout/${encodeURIComponent(slug)}/orders`, {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  getOrder: (orderId: string, token: string) =>
    publicRequest<CheckoutOrderResult>(`/public/checkout/orders/${encodeURIComponent(orderId)}`, { headers: { 'X-Order-Token': token } }),
};

export const apiClient = {
  health: () =>
    request<{
      status: string;
      provider: string;
      paymentsMode: 'sandbox' | 'production';
    }>('/health'),

  register: (data: { name: string; email: string; password: string }) =>
    request<{ accessToken: string }>('/auth/register', {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  login: (data: { email: string; password: string; twoFactorCode?: string }) =>
    request<{ accessToken: string }>('/auth/login', {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  logout: () => request<{ success: boolean }>('/auth/logout', { method: 'POST' }),

  me: (accessToken: string) =>
    request<{ id: string; email: string; isPlatformAdmin: boolean; emailVerifiedAt: string | null; twoFactorEnabled: boolean }>(
      '/auth/me',
      {},
      accessToken,
    ),

  verifyEmail: (token: string) =>
    request<{ verified: boolean }>('/auth/verify-email', {
      method: 'POST',
      body: JSON.stringify({ token }),
    }),

  resendVerification: (accessToken: string) =>
    request<{ sent: boolean; alreadyVerified: boolean }>('/auth/resend-verification', { method: 'POST' }, accessToken),

  forgotPassword: (email: string) =>
    request<{ ok: boolean }>('/auth/forgot-password', {
      method: 'POST',
      body: JSON.stringify({ email }),
    }),

  resetPassword: (token: string, password: string) =>
    request<{ reset: boolean }>('/auth/reset-password', {
      method: 'POST',
      body: JSON.stringify({ token, password }),
    }),

  changePassword: (currentPassword: string, newPassword: string, accessToken: string) =>
    request<{ changed: boolean }>(
      '/auth/password',
      { method: 'POST', body: JSON.stringify({ currentPassword, newPassword }) },
      accessToken,
    ),

  mfaStatus: (accessToken: string) =>
    request<{ enabled: boolean; enabledAt: string | null; recoveryCodesLeft: number }>('/auth/mfa', {}, accessToken),

  mfaSetup: (accessToken: string) =>
    request<{ secret: string; otpauthUri: string }>('/auth/mfa/setup', { method: 'POST' }, accessToken),

  mfaEnable: (code: string, accessToken: string) =>
    request<{ recoveryCodes: string[] }>('/auth/mfa/enable', { method: 'POST', body: JSON.stringify({ code }) }, accessToken),

  mfaDisable: (code: string, accessToken: string) =>
    request<{ enabled: boolean }>('/auth/mfa/disable', { method: 'POST', body: JSON.stringify({ code }) }, accessToken),

  listTracking: (companyId: string, accessToken: string) =>
    request<TrackingIntegration[]>(`/companies/${companyId}/tracking-integrations`, {}, accessToken),

  saveTracking: (companyId: string, provider: TrackingProvider, data: { settings: Record<string, string>; secret?: string; enabled: boolean }, accessToken: string) =>
    request<TrackingIntegration>(
      `/companies/${companyId}/tracking-integrations/${provider}`,
      { method: 'PUT', body: JSON.stringify(data) },
      accessToken,
    ),

  removeTracking: (companyId: string, provider: TrackingProvider, accessToken: string) =>
    request<TrackingIntegration>(`/companies/${companyId}/tracking-integrations/${provider}`, { method: 'DELETE' }, accessToken),

  listMyProducts: (companyId: string, accessToken: string) =>
    request<MyProduct[]>(`/companies/${companyId}/products`, {}, accessToken),

  createProduct: (companyId: string, data: ProductInput, accessToken: string) =>
    request<MyProduct>(`/companies/${companyId}/products`, { method: 'POST', body: JSON.stringify(data) }, accessToken),

  updateProduct: (companyId: string, productId: string, data: Partial<ProductInput> & { status?: ProductStatus }, accessToken: string) =>
    request<MyProduct>(`/companies/${companyId}/products/${productId}`, { method: 'PATCH', body: JSON.stringify(data) }, accessToken),

  listShowcase: (companyId: string, accessToken: string, params: { q?: string; category?: string } = {}) => {
    const qs = new URLSearchParams(Object.entries(params).filter(([, v]) => v) as [string, string][]).toString();
    return request<ShowcaseProduct[]>(`/companies/${companyId}/marketplace${qs ? `?${qs}` : ''}`, {}, accessToken);
  },

  requestAffiliation: (companyId: string, productId: string, accessToken: string) =>
    request<MyAffiliation>(`/companies/${companyId}/marketplace/${productId}/affiliate`, { method: 'POST' }, accessToken),

  listMyAffiliations: (companyId: string, accessToken: string) =>
    request<MyAffiliation[]>(`/companies/${companyId}/affiliations`, {}, accessToken),

  listAffiliationRequests: (companyId: string, accessToken: string) =>
    request<AffiliationRequest[]>(`/companies/${companyId}/affiliation-requests`, {}, accessToken),

  decideAffiliation: (companyId: string, affiliationId: string, decision: 'APPROVE' | 'REJECT' | 'REVOKE', accessToken: string) =>
    request<AffiliationRequest>(
      `/companies/${companyId}/affiliation-requests/${affiliationId}/decision`,
      { method: 'POST', body: JSON.stringify({ decision }) },
      accessToken,
    ),

  listCheckoutLinks: (companyId: string, accessToken: string) =>
    request<CheckoutLink[]>(`/companies/${companyId}/checkout-links`, {}, accessToken),

  createCheckoutLink: (companyId: string, data: CheckoutLinkInput, accessToken: string) =>
    request<CheckoutLink>(`/companies/${companyId}/checkout-links`, { method: 'POST', body: JSON.stringify(data) }, accessToken),

  updateCheckoutLink: (companyId: string, linkId: string, data: Partial<CheckoutLinkInput>, accessToken: string) =>
    request<CheckoutLink>(`/companies/${companyId}/checkout-links/${linkId}`, { method: 'PATCH', body: JSON.stringify(data) }, accessToken),

  companyBalances: (companyId: string, accessToken: string) =>
    request<{ receivableCents: number; availableCents: number; reservedCents: number; eligibleCents: number; rule: string }>(
      `/companies/${companyId}/balances`,
      {},
      accessToken,
    ),

  listMyCompanies: (accessToken: string) =>
    request<
      Array<{ id: string; legalName: string; tradeName: string | null; status: string; kybStatus: string; role: string }>
    >('/companies/me', {}, accessToken),

  createCompany: (data: CreateCompanyPayload, accessToken: string) =>
    request<{ id: string }>(
      '/companies',
      { method: 'POST', body: JSON.stringify(data) },
      accessToken,
    ),

  getDashboardTimeseries: (companyId: string, accessToken: string, params: { from: string; to: string }) =>
    request<DashboardTimeseries>(
      `/companies/${companyId}/dashboard/timeseries?${new URLSearchParams(params).toString()}`,
      {},
      accessToken,
    ),

  getDashboardSummary: (companyId: string, accessToken: string, params?: { from?: string; to?: string }) => {
    const qs = new URLSearchParams();
    if (params?.from) qs.set('from', params.from);
    if (params?.to) qs.set('to', params.to);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return request<DashboardSummary>(
      `/companies/${companyId}/dashboard/summary${suffix}`,
      {},
      accessToken,
    );
  },

  // --- Clientes ---

  listCustomers: (
    companyId: string,
    accessToken: string,
    params?: { search?: string; page?: number },
  ) => {
    const qs = new URLSearchParams();
    if (params?.search) qs.set('search', params.search);
    if (params?.page) qs.set('page', String(params.page));
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return request<PaginatedResult<Customer>>(`/companies/${companyId}/customers${suffix}`, {}, accessToken);
  },

  createCustomer: (companyId: string, data: CreateCustomerPayload, accessToken: string) =>
    request<Customer>(
      `/companies/${companyId}/customers`,
      { method: 'POST', body: JSON.stringify(data) },
      accessToken,
    ),

  getCustomer: (companyId: string, customerId: string, accessToken: string) =>
    request<Customer & { charges: Charge[] }>(
      `/companies/${companyId}/customers/${customerId}`,
      {},
      accessToken,
    ),

  updateCustomer: (
    companyId: string,
    customerId: string,
    data: { name?: string; document?: string; email?: string; phone?: string },
    accessToken: string,
  ) =>
    request<Customer>(
      `/companies/${companyId}/customers/${customerId}`,
      { method: 'PATCH', body: JSON.stringify(data) },
      accessToken,
    ),

  // --- Cobranças ---

  listCharges: (
    companyId: string,
    accessToken: string,
    params?: { status?: string; method?: string; customerId?: string; page?: number },
  ) => {
    const qs = new URLSearchParams();
    if (params?.status) qs.set('status', params.status);
    if (params?.method) qs.set('method', params.method);
    if (params?.customerId) qs.set('customerId', params.customerId);
    if (params?.page) qs.set('page', String(params.page));
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return request<PaginatedResult<Charge & { customer: { id: string; name: string; document: string } | null }>>(
      `/companies/${companyId}/charges${suffix}`,
      {},
      accessToken,
    );
  },

  createCharge: (companyId: string, data: CreateChargePayload, accessToken: string) =>
    request<Charge>(
      `/companies/${companyId}/charges`,
      { method: 'POST', body: JSON.stringify(data) },
      accessToken,
    ),

  getCharge: (companyId: string, chargeId: string, accessToken: string) =>
    request<Charge & { events: ChargeEvent[]; transactions: unknown[] }>(
      `/companies/${companyId}/charges/${chargeId}`,
      {},
      accessToken,
    ),

  cancelCharge: (companyId: string, chargeId: string, accessToken: string) =>
    request<Charge>(`/companies/${companyId}/charges/${chargeId}/cancel`, { method: 'PATCH' }, accessToken),

  refundCharge: (
    companyId: string,
    chargeId: string,
    accessToken: string,
    options: { reason?: string; amountCents?: number; idempotencyKey: string },
  ) =>
    request<Charge>(
      `/companies/${companyId}/charges/${chargeId}/refund`,
      {
        method: 'PATCH',
        headers: { 'Idempotency-Key': options.idempotencyKey },
        body: JSON.stringify({ reason: options.reason, amountCents: options.amountCents }),
      },
      accessToken,
    ),

  simulateChargeConfirmation: (companyId: string, chargeId: string, accessToken: string) =>
    request<Charge>(
      `/companies/${companyId}/charges/${chargeId}/simulate-confirmation`,
      { method: 'PATCH' },
      accessToken,
    ),

  listApiKeys: (companyId: string, accessToken: string) =>
    request<ApiKeyListItem[]>(`/companies/${companyId}/api-keys`, {}, accessToken),

  createApiKey: (
    companyId: string,
    data: { name: string; environment: ApiKeyEnvironment; scopes: string[] },
    accessToken: string,
  ) =>
    request<ApiKeySecretResponse>(
      `/companies/${companyId}/api-keys`,
      { method: 'POST', body: JSON.stringify(data) },
      accessToken,
    ),

  revokeApiKey: (companyId: string, apiKeyId: string, accessToken: string) =>
    request<{ id: string; prefix?: string; revokedAt: string; alreadyRevoked?: boolean }>(
      `/companies/${companyId}/api-keys/${apiKeyId}`,
      { method: 'DELETE' },
      accessToken,
    ),

  rotateApiKey: (companyId: string, apiKeyId: string, accessToken: string) =>
    request<ApiKeySecretResponse>(
      `/companies/${companyId}/api-keys/${apiKeyId}/rotate`,
      { method: 'POST' },
      accessToken,
    ),

  // --- Admin (área administrativa da plataforma) ---

  adminListCompanies: (
    accessToken: string,
    params?: { search?: string; status?: string; page?: number },
  ) => {
    const qs = new URLSearchParams();
    if (params?.search) qs.set('search', params.search);
    if (params?.status) qs.set('status', params.status);
    if (params?.page) qs.set('page', String(params.page));
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return request<PaginatedResult<AdminCompanyListItem>>(`/admin/companies${suffix}`, {}, accessToken);
  },

  adminGetCompany: (companyId: string, accessToken: string) =>
    request<AdminCompanyDetail>(`/admin/companies/${companyId}`, {}, accessToken),

  adminUpdateCompanyStatus: (
    companyId: string,
    data: { status: 'ACTIVE' | 'SUSPENDED' | 'BLOCKED'; reason?: string },
    accessToken: string,
  ) =>
    request<AdminCompanyDetail>(
      `/admin/companies/${companyId}/status`,
      { method: 'PATCH', body: JSON.stringify(data) },
      accessToken,
    ),

  adminReviewKyb: (
    companyId: string,
    data: { decision: 'APPROVED' | 'REJECTED'; notes?: string },
    accessToken: string,
  ) =>
    request<{ status: string }>(
      `/admin/companies/${companyId}/kyb`,
      { method: 'PATCH', body: JSON.stringify(data) },
      accessToken,
    ),

  adminGetDashboardSummary: (accessToken: string, params?: { from?: string; to?: string }) => {
    const qs = new URLSearchParams();
    if (params?.from) qs.set('from', params.from);
    if (params?.to) qs.set('to', params.to);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return request<AdminDashboardSummary>(`/admin/dashboard/summary${suffix}`, {}, accessToken);
  },

  adminListAuditLogs: (
    accessToken: string,
    params?: { companyId?: string; actorUserId?: string; action?: string; page?: number },
  ) => {
    const qs = new URLSearchParams();
    if (params?.companyId) qs.set('companyId', params.companyId);
    if (params?.actorUserId) qs.set('actorUserId', params.actorUserId);
    if (params?.action) qs.set('action', params.action);
    if (params?.page) qs.set('page', String(params.page));
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return request<PaginatedResult<AdminAuditLog>>(`/admin/audit-logs${suffix}`, {}, accessToken);
  },

  submitAccessApplication: (data: AccessApplicationPayload, accessToken: string) =>
    request<AccessApplicationRecord>('/access-applications', {
      method: 'POST', body: JSON.stringify(data),
    }, accessToken),

  listMyAccessApplications: (accessToken: string) =>
    request<AccessApplicationRecord[]>('/access-applications/me', {}, accessToken),

  adminListAccessApplications: (
    accessToken: string,
    params?: { status?: string; entityType?: string; search?: string; page?: number },
  ) => {
    const qs = new URLSearchParams();
    if (params?.status) qs.set('status', params.status);
    if (params?.entityType) qs.set('entityType', params.entityType);
    if (params?.search) qs.set('search', params.search);
    if (params?.page) qs.set('page', String(params.page));
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return request<PaginatedResult<AccessApplicationAdminItem>>(`/admin/access-applications${suffix}`, {}, accessToken);
  },

  adminGetAccessApplication: (id: string, accessToken: string) =>
    request<AccessApplicationAdminItem & { taxId: string | null }>(`/admin/access-applications/${id}`, {}, accessToken),

  adminDecideAccessApplication: (
    id: string,
    data: { status: 'APPROVED' | 'REJECTED' | 'SUSPENDED' | 'REVOKED'; reason: string },
    accessToken: string,
  ) => request<{ id: string; status: string; decidedAt: string }>(
    `/admin/access-applications/${id}/decision`,
    { method: 'PATCH', body: JSON.stringify(data) },
    accessToken,
  ),

  adminGetAccessApplicationAudit: (id: string, accessToken: string) =>
    request<AdminAuditLog[]>(`/admin/access-applications/${id}/audit`, {}, accessToken),
};

export interface AdminCompanyListItem {
  id: string;
  legalName: string;
  tradeName: string | null;
  cnpj: string;
  status: string;
  kyb: { status: string } | null;
  _count: { users: number; customers: number; charges: number };
  createdAt: string;
}

export interface AdminCompanyDetail extends AdminCompanyListItem {
  businessEmail: string;
  address: Record<string, unknown> | null;
  users: Array<{ role: string; user: { id: string; name: string; email: string } }>;
}

export interface AdminDashboardSummary {
  period: { from: string; to: string };
  companiesByStatus: Array<{ status: string; count: number }>;
  totalCustomers: number;
  volumeProcessedCents: number;
  feesCollectedCents: number;
  chargeStatusBreakdown: Array<{ status: string; count: number }>;
  pendingKybCount: number;
}

export interface AdminAuditLog {
  id: string;
  action: string;
  entity: string;
  entityId: string | null;
  createdAt: string;
  actorUser: { id: string; name: string; email: string } | null;
  company: { id: string; legalName: string } | null;
  metadata: Record<string, unknown> | null;
}

export interface AccessApplicationPayload {
  entityType: 'individual' | 'business';
  responsibleName: string;
  legalName?: string;
  tradeName?: string;
  taxId?: string;
  taxIdMode?: 'replace' | 'keep' | 'clear';
  segment: string;
  website?: string;
  intendedUse: string;
  requestedMethods: Array<'cards' | 'pix' | 'wallets' | 'boleto'>;
  contactName: string;
  contactEmail: string;
  contactPhone: string;
  city?: string;
  state?: string;
  privacyAccepted: boolean;
}

export interface AccessApplicationRecord {
  id: string;
  entityType: 'INDIVIDUAL' | 'BUSINESS';
  status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'SUSPENDED' | 'REVOKED';
  responsibleName: string;
  legalName: string | null;
  tradeName: string | null;
  taxIdMasked: string | null;
  segment: string;
  website: string | null;
  intendedUse: string;
  requestedMethods: string[];
  contactName: string;
  contactEmail: string;
  contactPhone: string;
  city: string | null;
  state: string | null;
  decisionReason: string | null;
  createdAt: string;
}

export interface AccessApplicationAdminItem extends AccessApplicationRecord {
  applicant?: { id: string; name: string; email: string };
}

export interface PaginatedResult<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

export interface Customer {
  id: string;
  name: string;
  document: string;
  email: string | null;
  phone: string | null;
  status: string;
  createdAt: string;
}

export interface CreateCustomerPayload {
  name: string;
  document: string;
  email?: string;
  phone?: string;
}

export type ChargeMethod = 'PIX' | 'CREDIT_CARD' | 'DEBIT_CARD' | 'BOLETO';

export interface ChargeCheckout {
  pixCopyPaste?: string;
  pixQrCodeImage?: string;
  invoiceUrl?: string;
  bankSlipUrl?: string;
}

export interface Charge {
  id: string;
  method: ChargeMethod;
  status: string;
  amountCents: number;
  installments: number;
  customerId: string;
  createdAt: string;
  providerName?: string | null;
  providerPaymentId?: string | null;
  failureMessage?: string | null;
  metadata?: { checkout?: ChargeCheckout } | null;
  refunds?: Array<{ id: string; amountCents: number; status: string; reason: string | null; createdAt: string }>;
}

export interface ChargeEvent {
  id: string;
  fromStatus: string | null;
  toStatus: string;
  source: string;
  createdAt: string;
  metadata?: { checkout?: ChargeCheckout; message?: string } | null;
}

export interface CreateChargePayload {
  method: ChargeMethod;
  amountCents: number;
  customerId: string;
  installments?: number;
  metadata?: Record<string, unknown>;
}

export type CheckoutMethod = 'PIX' | 'BOLETO' | 'CREDIT_CARD';

export interface CheckoutLinkInput {
  productId: string;
  name: string;
  active: boolean;
  methods: CheckoutMethod[];
  maxInstallments: number;
  headline: string | null;
  subheadline: string | null;
  accentColor: string;
  logoUrl: string | null;
  bannerUrl: string | null;
  guaranteeText: string | null;
  successUrl: string | null;
  collectPhone: boolean;
}

export interface CheckoutLink extends CheckoutLinkInput {
  id: string;
  slug: string;
  updatedAt: string;
  product: { id: string; name: string; priceCents: number; status: ProductStatus };
  orders: number;
  paidOrders: number;
}

export interface PublicCheckout {
  slug: string;
  productName: string;
  description: string;
  category: string;
  priceCents: number;
  coverUrl: string | null;
  sellerName: string;
  methods: CheckoutMethod[];
  maxInstallments: number;
  headline: string | null;
  subheadline: string | null;
  accentColor: string;
  logoUrl: string | null;
  bannerUrl: string | null;
  guaranteeText: string | null;
  collectPhone: boolean;
}

export interface CheckoutOrderPayload {
  idempotencyKey: string;
  method: CheckoutMethod;
  installments?: number;
  ref?: string;
  buyer: { name: string; email: string; document: string; phone?: string };
  card?: { holderName: string; number: string; expiryMonth: string; expiryYear: string; cvv: string; postalCode: string; addressNumber: string };
}

export interface CheckoutOrderResult {
  orderId: string;
  status: string;
  method: CheckoutMethod;
  amountCents: number;
  installments: number;
  pix: { copyPaste: string | null; qrCodeImage: string | null } | null;
  boletoUrl: string | null;
  successUrl: string | null;
  failureMessage: string | null;
}

export type TrackingProvider = 'UTMIFY' | 'META' | 'GOOGLE' | 'TIKTOK';

export interface TrackingIntegration {
  provider: TrackingProvider;
  name: string;
  configured: boolean;
  enabled: boolean;
  settings: Record<string, string>;
  secretHint: string | null;
  updatedAt: string | null;
  delivery: 'not_active';
}

export type ProductStatus = 'DRAFT' | 'PUBLISHED' | 'ARCHIVED';
export type AffiliationMode = 'AUTO' | 'APPROVAL';
export type AffiliationStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'REVOKED';

export interface ProductInput {
  name: string;
  description: string;
  category: string;
  priceCents: number;
  coverUrl?: string | null;
  salesPageUrl?: string | null;
  commissionBps: number;
  affiliationMode: AffiliationMode;
}

export interface MyProduct extends Required<ProductInput> {
  id: string;
  status: ProductStatus;
  publishedAt: string | null;
  updatedAt: string;
  affiliates: { approved: number; pending: number };
}

export interface ShowcaseProduct {
  id: string;
  name: string;
  description: string;
  category: string;
  priceCents: number;
  coverUrl: string | null;
  salesPageUrl: string | null;
  commissionBps: number;
  affiliationMode: AffiliationMode;
  producerName: string;
  isOwn: boolean;
  myAffiliation: { id: string; status: AffiliationStatus; code: string } | null;
}

export interface MyAffiliation {
  id: string;
  status: AffiliationStatus;
  code: string;
  commissionBps: number;
  createdAt: string;
  decidedAt: string | null;
  product: { id: string; name: string; category: string; priceCents: number; coverUrl: string | null; salesPageUrl: string | null; status: ProductStatus; producerName: string };
}

export interface AffiliationRequest {
  id: string;
  status: AffiliationStatus;
  commissionBps: number;
  createdAt: string;
  decidedAt: string | null;
  product: { id: string; name: string };
  affiliateName: string;
}

export interface DashboardTimeseries {
  period: { from: string; to: string };
  days: { date: string; createdCount: number; approvedCount: number; declinedCount: number; approvedCents: number }[];
  byMethod: { method: string; approvedCents: number; approvedCount: number }[];
}

export interface DashboardSummary {
  period: { from: string; to: string };
  balance: { availableCents: number; pendingCents: number; pendingCount: number };
  volumeProcessedCents: number;
  transactionCount: number;
  approvalRate: number | null;
  feesChargedCents: number;
  chargebackCount: number;
  refundCount: number;
  statusBreakdown: Array<{ status: string; count: number }>;
  recentCharges: Array<{
    id: string;
    customerName: string | null;
    method: string;
    status: string;
    amountCents: number;
    createdAt: string;
  }>;
}

export interface CreateCompanyPayload {
  legalName: string;
  tradeName?: string;
  cnpj: string;
  businessEmail: string;
  phone?: string;
  address: {
    zipCode: string;
    street: string;
    number: string;
    complement?: string;
    district: string;
    city: string;
    state: string;
  };
  termsAccepted: boolean;
  privacyAccepted: boolean;
}

export const API_KEY_SCOPE_OPTIONS = [
  {
    id: 'charges:read',
    title: 'Ver cobranças',
    description: 'Lista cobranças, abre o detalhe e consulta o status.',
  },
  {
    id: 'charges:write',
    title: 'Criar e alterar cobranças',
    description: 'Cria, cancela e estorna. Sem este escopo, a chave só consulta.',
  },
  {
    id: 'customers:read',
    title: 'Ver clientes',
    description: 'Lista clientes e abre o cadastro de cada um.',
  },
  {
    id: 'customers:write',
    title: 'Cadastrar e editar clientes',
    description: 'Cria clientes novos e atualiza os dados dos existentes.',
  },
  {
    id: 'ledger:read',
    title: 'Consultar saldo e lançamentos',
    description: 'Lê o saldo disponível e o extrato. Sem este escopo, a chave não acessa o extrato.',
  },
  {
    id: 'webhooks:manage',
    title: 'Gerenciar webhooks',
    description: 'Ainda não altera o comportamento da chave. Nenhuma rota exige este escopo.',
  },
] as const;

export const API_KEY_SCOPES = API_KEY_SCOPE_OPTIONS.map((scope) => scope.id);

export type ApiKeyEnvironment = 'SANDBOX' | 'PRODUCTION';

export interface ApiKeyListItem {
  id: string;
  name: string;
  prefix: string;
  environment: ApiKeyEnvironment;
  scopes: string[];
  lastUsedAt: string | null;
  revokedAt: string | null;
  createdAt: string;
}

export interface ApiKeySecretResponse {
  id: string;
  name: string;
  prefix: string;
  environment: ApiKeyEnvironment;
  scopes: string[];
  createdAt: string;
  key: string;
  warning: string;
}
