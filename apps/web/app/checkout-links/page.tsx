'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useCompanySession } from '@/lib/use-company-session';
import { apiClient, ApiError, CheckoutLink, CheckoutLinkInput, CheckoutMethod, MyProduct } from '@/lib/api-client';
import { Nav } from '@/components/Nav';
import { CheckoutView } from '@/components/checkout/CheckoutView';

const MANAGE_ROLES = ['OWNER', 'ADMIN'];
const METHODS: { id: CheckoutMethod; label: string }[] = [
  { id: 'PIX', label: 'Pix' },
  { id: 'CREDIT_CARD', label: 'Cartão de crédito' },
  { id: 'BOLETO', label: 'Boleto' },
];
const brl = (cents: number) => (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const errorText = (err: unknown, fallback: string) => (err instanceof ApiError ? err.message : fallback);
const publicUrl = (slug: string) => `${typeof window === 'undefined' ? '' : window.location.origin}/pay/${slug}`;

type Draft = Omit<CheckoutLinkInput, 'headline' | 'subheadline' | 'logoUrl' | 'bannerUrl' | 'guaranteeText' | 'successUrl'> & {
  headline: string;
  subheadline: string;
  logoUrl: string;
  bannerUrl: string;
  guaranteeText: string;
  successUrl: string;
};

const blank = (productId: string): Draft => ({
  productId,
  name: 'Checkout principal',
  active: true,
  methods: ['PIX', 'CREDIT_CARD', 'BOLETO'],
  maxInstallments: 6,
  headline: '',
  subheadline: '',
  accentColor: '#1d6b45',
  logoUrl: '',
  bannerUrl: '',
  guaranteeText: '7 dias de garantia: se não gostar, devolvemos o valor.',
  successUrl: '',
  collectPhone: true,
});

const fromLink = (l: CheckoutLink): Draft => ({
  productId: l.productId,
  name: l.name,
  active: l.active,
  methods: l.methods,
  maxInstallments: l.maxInstallments,
  headline: l.headline ?? '',
  subheadline: l.subheadline ?? '',
  accentColor: l.accentColor,
  logoUrl: l.logoUrl ?? '',
  bannerUrl: l.bannerUrl ?? '',
  guaranteeText: l.guaranteeText ?? '',
  successUrl: l.successUrl ?? '',
  collectPhone: l.collectPhone,
});

const toInput = (d: Draft): CheckoutLinkInput => ({
  ...d,
  headline: d.headline.trim() || null,
  subheadline: d.subheadline.trim() || null,
  logoUrl: d.logoUrl.trim() || null,
  bannerUrl: d.bannerUrl.trim() || null,
  guaranteeText: d.guaranteeText.trim() || null,
  successUrl: d.successUrl.trim() || null,
});

function Editor({
  products,
  initial,
  sellerName,
  onCancel,
  onSave,
}: {
  products: MyProduct[];
  initial: Draft;
  sellerName: string;
  onCancel: () => void;
  onSave: (input: CheckoutLinkInput) => Promise<void>;
}) {
  const [draft, setDraft] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const product = products.find((p) => p.id === draft.productId) ?? products[0];
  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => setDraft((d) => ({ ...d, [key]: value }));
  const text = (key: 'name' | 'headline' | 'subheadline' | 'logoUrl' | 'bannerUrl' | 'guaranteeText' | 'successUrl') => ({
    value: draft[key],
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => set(key, e.target.value),
  });
  const validColor = /^#[0-9a-fA-F]{6}$/.test(draft.accentColor);

  return (
    <div className="grid gap-6 xl:grid-cols-[minmax(0,26rem)_minmax(0,1fr)] mb-10">
      <form
        className="rounded-lg border border-brand-200 bg-white p-5 grid gap-4 content-start"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setError(null);
          try {
            await onSave(toInput(draft));
          } catch (err) {
            setError(errorText(err, 'Não foi possível salvar o link.'));
          } finally {
            setBusy(false);
          }
        }}
      >
        <h2 className="text-lg font-semibold text-brand-900">Personalizar checkout</h2>
        <label className="text-sm font-medium text-brand-800">
          Produto
          <select value={draft.productId} onChange={(e) => set('productId', e.target.value)} className="mt-1 w-full rounded-lg border border-brand-200 px-3 py-2 text-sm font-normal">
            {products.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} ({brl(p.priceCents)})
              </option>
            ))}
          </select>
        </label>
        <label className="text-sm font-medium text-brand-800">
          Nome interno do link
          <input required maxLength={80} {...text('name')} className="mt-1 w-full rounded-lg border border-brand-200 px-3 py-2 text-sm font-normal" />
          <span className="block text-xs text-brand-600 font-normal mt-1">Só você vê, para separar ofertas do mesmo produto.</span>
        </label>

        <fieldset className="text-sm text-brand-800">
          <legend className="font-medium mb-1">Formas de pagamento</legend>
          {METHODS.map((m) => (
            <label key={m.id} className="flex items-center gap-2 mt-1">
              <input
                type="checkbox"
                checked={draft.methods.includes(m.id)}
                onChange={(e) => set('methods', e.target.checked ? [...draft.methods, m.id] : draft.methods.filter((x) => x !== m.id))}
              />
              {m.label}
            </label>
          ))}
          <span className="block text-xs text-brand-600 mt-1">
            O cartão é digitado na própria página. No sandbox ele já funciona; com pagamentos reais, aparece depois da liberação da Brismarp.
          </span>
        </fieldset>

        {draft.methods.includes('CREDIT_CARD') && (
          <label className="text-sm font-medium text-brand-800">
            Parcelas no cartão (até)
            <select value={draft.maxInstallments} onChange={(e) => set('maxInstallments', Number(e.target.value))} className="mt-1 w-full rounded-lg border border-brand-200 px-3 py-2 text-sm font-normal">
              {Array.from({ length: 12 }, (_, i) => i + 1).map((n) => (
                <option key={n} value={n}>
                  {n === 1 ? 'À vista' : `${n}x`}
                </option>
              ))}
            </select>
          </label>
        )}

        <label className="text-sm font-medium text-brand-800">
          Título da página (opcional)
          <input maxLength={120} placeholder={product?.name} {...text('headline')} className="mt-1 w-full rounded-lg border border-brand-200 px-3 py-2 text-sm font-normal" />
        </label>
        <label className="text-sm font-medium text-brand-800">
          Subtítulo (opcional)
          <input maxLength={240} {...text('subheadline')} className="mt-1 w-full rounded-lg border border-brand-200 px-3 py-2 text-sm font-normal" />
        </label>
        <div className="grid grid-cols-[auto_1fr] gap-3 items-end">
          <label className="text-sm font-medium text-brand-800">
            Cor
            <input
              type="color"
              value={validColor ? draft.accentColor : '#1d6b45'}
              onChange={(e) => set('accentColor', e.target.value)}
              className="mt-1 block h-11 w-14 cursor-pointer border border-brand-200 bg-white p-1"
            />
          </label>
          <label className="text-sm font-medium text-brand-800">
            Código da cor
            <input value={draft.accentColor} onChange={(e) => set('accentColor', e.target.value)} maxLength={7} className="mt-1 w-full rounded-lg border border-brand-200 px-3 py-2 text-sm font-normal" />
          </label>
        </div>
        <label className="text-sm font-medium text-brand-800">
          Link do logotipo (opcional)
          <input type="url" placeholder="https://" {...text('logoUrl')} className="mt-1 w-full rounded-lg border border-brand-200 px-3 py-2 text-sm font-normal" />
        </label>
        <label className="text-sm font-medium text-brand-800">
          Link do banner (opcional)
          <input type="url" placeholder="https://" {...text('bannerUrl')} className="mt-1 w-full rounded-lg border border-brand-200 px-3 py-2 text-sm font-normal" />
          <span className="block text-xs text-brand-600 font-normal mt-1">Sem banner, a página usa a capa do produto.</span>
        </label>
        <label className="text-sm font-medium text-brand-800">
          Texto de garantia (opcional)
          <textarea rows={2} maxLength={240} {...text('guaranteeText')} className="mt-1 w-full rounded-lg border border-brand-200 px-3 py-2 text-sm font-normal" />
        </label>
        <label className="text-sm font-medium text-brand-800">
          Página de obrigado (opcional)
          <input type="url" placeholder="https://" {...text('successUrl')} className="mt-1 w-full rounded-lg border border-brand-200 px-3 py-2 text-sm font-normal" />
          <span className="block text-xs text-brand-600 font-normal mt-1">O comprador vai para ela depois do pagamento aprovado.</span>
        </label>
        <label className="flex items-center gap-2 text-sm text-brand-800">
          <input type="checkbox" checked={draft.collectPhone} onChange={(e) => set('collectPhone', e.target.checked)} />
          Pedir celular do comprador (o cartão sempre pede)
        </label>
        <label className="flex items-center gap-2 text-sm text-brand-800">
          <input type="checkbox" checked={draft.active} onChange={(e) => set('active', e.target.checked)} />
          Link ativo
        </label>

        {error && (
          <p className="text-sm text-red-700" role="alert">
            {error}
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          <button type="submit" disabled={busy || draft.methods.length === 0} className="text-sm bg-brand-900 text-white px-4 py-2 rounded-lg font-medium disabled:opacity-60">
            Salvar link
          </button>
          <button type="button" onClick={onCancel} className="text-sm border border-brand-200 text-brand-900 px-4 py-2 rounded-lg font-medium">
            Cancelar
          </button>
        </div>
      </form>

      <div>
        <p className="text-sm text-brand-600 mb-2">Pré-visualização: o comprador vê esta página.</p>
        <div className="co-preview" aria-label="Pré-visualização do checkout">
          {product && (
            <CheckoutView
              preview
              config={{
                slug: 'previa',
                productName: product.name,
                description: product.description,
                category: product.category,
                priceCents: product.priceCents,
                coverUrl: product.coverUrl,
                sellerName,
                methods: draft.methods.length ? draft.methods : ['PIX'],
                maxInstallments: draft.maxInstallments,
                headline: draft.headline.trim() || null,
                subheadline: draft.subheadline.trim() || null,
                accentColor: validColor ? draft.accentColor : '#1d6b45',
                logoUrl: /^https:\/\//.test(draft.logoUrl) ? draft.logoUrl : null,
                bannerUrl: /^https:\/\//.test(draft.bannerUrl) ? draft.bannerUrl : null,
                guaranteeText: draft.guaranteeText.trim() || null,
                collectPhone: draft.collectPhone,
              }}
            />
          )}
        </div>
      </div>
    </div>
  );
}

export default function CheckoutLinksPage() {
  const { accessToken, company, error: sessionError, loading: sessionLoading } = useCompanySession();
  const [links, setLinks] = useState<CheckoutLink[] | null>(null);
  const [products, setProducts] = useState<MyProduct[] | null>(null);
  const [editing, setEditing] = useState<CheckoutLink | 'new' | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    if (!accessToken || !company) return;
    Promise.all([apiClient.listCheckoutLinks(company.id, accessToken), apiClient.listMyProducts(company.id, accessToken)])
      .then(([l, p]) => {
        setLinks(l);
        setProducts(p.filter((x) => x.status !== 'ARCHIVED'));
      })
      .catch((err) => setError(errorText(err, 'Não foi possível carregar os links de checkout.')));
  }, [accessToken, company]);
  useEffect(load, [load]);

  if (sessionLoading) {
    return (
      <main className="min-h-screen flex items-center justify-center px-4">
        <p className="text-sm text-brand-600">Carregando...</p>
      </main>
    );
  }
  if (sessionError || !company || !accessToken) {
    return (
      <main className="min-h-screen flex items-center justify-center px-4">
        <p className="text-sm text-red-600">{sessionError ?? 'Sessão expirada.'}</p>
      </main>
    );
  }

  const canManage = MANAGE_ROLES.includes(company.role);
  const sellerName = company.tradeName || company.legalName;

  async function toggle(link: CheckoutLink) {
    setError(null);
    try {
      const updated = await apiClient.updateCheckoutLink(company!.id, link.id, { active: !link.active }, accessToken!);
      setLinks((list) => list?.map((l) => (l.id === updated.id ? updated : l)) ?? null);
    } catch (err) {
      setError(errorText(err, 'Não foi possível mudar o link.'));
    }
  }

  return (
    <>
      <Nav />
      <main className="max-w-6xl mx-auto px-6 py-10">
        <h1 className="text-xl font-semibold text-brand-900 mb-1">Checkout</h1>
        <p className="text-sm text-brand-600 mb-6 max-w-2xl">
          Crie links de pagamento para os seus produtos, com a sua cor, logotipo e texto. O comprador paga com Pix, cartão
          ou boleto na própria página, sem criar conta.
        </p>

        {error && <p className="text-sm text-red-600 mb-4" role="alert">{error}</p>}

        {!links || !products ? (
          !error && <p className="text-sm text-brand-600">Carregando...</p>
        ) : products.length === 0 ? (
          <div className="rounded-lg border border-brand-200 bg-white p-6 text-sm text-brand-600">
            Cadastre um produto antes de criar o checkout.{' '}
            <Link href="/marketplace" className="text-brand-900 font-medium underline">
              Ir para Meus produtos no Marketplace
            </Link>
          </div>
        ) : (
          <>
            {canManage && !editing && (
              <button type="button" onClick={() => setEditing('new')} className="text-sm bg-brand-900 text-white px-4 py-2 rounded-lg font-medium mb-6">
                Novo link de checkout
              </button>
            )}
            {editing && (
              <Editor
                key={editing === 'new' ? 'new' : editing.id}
                products={products}
                sellerName={sellerName}
                initial={editing === 'new' ? blank(products[0].id) : fromLink(editing)}
                onCancel={() => setEditing(null)}
                onSave={async (input) => {
                  const saved =
                    editing === 'new'
                      ? await apiClient.createCheckoutLink(company.id, input, accessToken)
                      : await apiClient.updateCheckoutLink(company.id, editing.id, input, accessToken);
                  setLinks((list) => (editing === 'new' ? [saved, ...(list ?? [])] : list?.map((l) => (l.id === saved.id ? saved : l)) ?? null));
                  setEditing(null);
                }}
              />
            )}

            {links.length === 0 ? (
              !editing && (
                <div className="rounded-lg border border-brand-200 bg-white p-6 text-sm text-brand-600">
                  Nenhum link ainda. Crie o primeiro e mande para os seus clientes ou afiliados.
                </div>
              )
            ) : (
              <div className="rounded-lg border border-brand-200 bg-white overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr>
                      <th className="text-left px-4 py-2">Link</th>
                      <th className="text-left px-4 py-2">Produto</th>
                      <th className="text-right px-4 py-2">Pagos</th>
                      <th className="text-left px-4 py-2">Status</th>
                      <th className="px-4 py-2">
                        <span className="sr-only">Ações</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {links.map((l) => (
                      <tr key={l.id} className="border-t border-brand-100">
                        <td className="px-4 py-3">
                          <span className="font-medium text-brand-900">{l.name}</span>
                          <span className="block text-xs text-brand-600">/pay/{l.slug}</span>
                        </td>
                        <td className="px-4 py-3">
                          {l.product.name}
                          <span className="block text-xs text-brand-600">{brl(l.product.priceCents)}</span>
                        </td>
                        <td className="px-4 py-3 text-right">
                          {l.paidOrders}
                          <span className="block text-xs text-brand-600">de {l.orders} pedidos</span>
                        </td>
                        <td className="px-4 py-3">{l.active ? 'Ativo' : 'Pausado'}</td>
                        <td className="px-4 py-3 text-right whitespace-nowrap">
                          <span className="inline-flex gap-3">
                            <button
                              type="button"
                              onClick={() => navigator.clipboard.writeText(publicUrl(l.slug)).then(() => setCopiedId(l.id))}
                              className="text-brand-900 font-medium underline"
                            >
                              {copiedId === l.id ? 'Copiado' : 'Copiar link'}
                            </button>
                            <a href={`/pay/${l.slug}`} target="_blank" rel="noopener noreferrer" className="text-brand-900 font-medium underline">
                              Abrir
                            </a>
                            {canManage && (
                              <>
                                <button type="button" onClick={() => setEditing(l)} className="text-brand-900 font-medium underline">
                                  Editar
                                </button>
                                <button type="button" onClick={() => toggle(l)} className="text-brand-600 underline">
                                  {l.active ? 'Pausar' : 'Ativar'}
                                </button>
                              </>
                            )}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <p className="text-xs text-brand-600 mt-4 max-w-2xl">
              Afiliados aprovados divulgam o mesmo link com o código deles no final: /pay/código-do-link?ref=código-do-afiliado. A venda
              fica registrada com o afiliado; o repasse da comissão ainda não é automático.
            </p>
          </>
        )}
      </main>
    </>
  );
}
