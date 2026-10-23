'use client';

import { useCallback, useEffect, useState } from 'react';
import { useCompanySession } from '@/lib/use-company-session';
import {
  AffiliationRequest,
  AffiliationStatus,
  apiClient,
  ApiError,
  MyAffiliation,
  MyProduct,
  ProductInput,
  ProductStatus,
  ShowcaseProduct,
} from '@/lib/api-client';
import { Nav } from '@/components/Nav';

const CATEGORIES = ['Cursos', 'E-books', 'Mentorias', 'Comunidades', 'Templates e planilhas', 'Software', 'Eventos online', 'Outros'];
const MANAGE_ROLES = ['OWNER', 'ADMIN'];

type Tab = 'showcase' | 'products' | 'affiliations';
const TABS: { id: Tab; label: string }[] = [
  { id: 'showcase', label: 'Vitrine' },
  { id: 'products', label: 'Meus produtos' },
  { id: 'affiliations', label: 'Minhas afiliações' },
];

const brl = (cents: number) => (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const pct = (bps: number) => `${(bps / 100).toLocaleString('pt-BR', { maximumFractionDigits: 2 })}%`;
const commissionValue = (priceCents: number, bps: number) => brl(Math.floor((priceCents * bps) / 10000));
const errorText = (err: unknown, fallback: string) => (err instanceof ApiError ? err.message : fallback);

const PRODUCT_STATUS: Record<ProductStatus, string> = { DRAFT: 'Rascunho', PUBLISHED: 'Publicado', ARCHIVED: 'Arquivado' };
const AFFILIATION_STATUS: Record<AffiliationStatus, string> = {
  PENDING: 'Aguardando a produtora',
  APPROVED: 'Afiliação aprovada',
  REJECTED: 'Pedido recusado',
  REVOKED: 'Afiliação encerrada',
};

function Badge({ tone, children }: { tone: 'ok' | 'wait' | 'off'; children: React.ReactNode }) {
  const cls = tone === 'ok' ? 'bg-brand-100 text-brand-900' : tone === 'wait' ? 'bg-amber-50 text-amber-900' : 'bg-brand-50 text-brand-600';
  return <span className={`shrink-0 text-xs font-medium px-2 py-1 rounded-full ${cls}`}>{children}</span>;
}

const toneFor = (status: AffiliationStatus) => (status === 'APPROVED' ? 'ok' : status === 'PENDING' ? 'wait' : 'off');

/* ---------------- Vitrine ---------------- */

function Showcase({ companyId, token, canManage }: { companyId: string; token: string; canManage: boolean }) {
  const [items, setItems] = useState<ShowcaseProduct[] | null>(null);
  const [q, setQ] = useState('');
  const [category, setCategory] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const timer = setTimeout(() => {
      apiClient
        .listShowcase(companyId, token, { q, category })
        .then((list) => active && setItems(list))
        .catch((err) => active && setError(errorText(err, 'Não foi possível carregar a vitrine.')));
    }, 250);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [companyId, token, q, category]);

  async function affiliate(product: ShowcaseProduct) {
    setBusyId(product.id);
    setError(null);
    try {
      const created = await apiClient.requestAffiliation(companyId, product.id, token);
      setItems((list) => list?.map((p) => (p.id === product.id ? { ...p, myAffiliation: { id: created.id, status: created.status, code: created.code } } : p)) ?? null);
    } catch (err) {
      setError(errorText(err, 'Não foi possível pedir a afiliação.'));
    } finally {
      setBusyId(null);
    }
  }

  return (
    <section aria-label="Vitrine de infoprodutos">
      <div className="flex flex-wrap gap-3 mb-6">
        <label className="flex-1 min-w-[220px]">
          <span className="sr-only">Buscar produto</span>
          <input
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Buscar por nome ou assunto"
            className="w-full rounded-lg border border-brand-200 px-3 py-2 text-sm"
          />
        </label>
        <label>
          <span className="sr-only">Categoria</span>
          <select value={category} onChange={(e) => setCategory(e.target.value)} className="text-sm rounded-lg border border-brand-200 px-3 py-2">
            <option value="">Todas as categorias</option>
            {CATEGORIES.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </label>
      </div>

      {error && <p className="text-sm text-red-600 mb-4" role="alert">{error}</p>}
      {!items ? (
        <p className="text-sm text-brand-600">Carregando...</p>
      ) : items.length === 0 ? (
        <div className="rounded-lg border border-brand-200 bg-white p-6 text-sm text-brand-600">
          {q || category ? 'Nenhum produto com esses filtros.' : 'Nenhum produto publicado ainda. Publique o seu em Meus produtos para ele aparecer aqui.'}
        </div>
      ) : (
        <ul className="grid gap-4 md:grid-cols-2 xl:grid-cols-3" data-testid="showcase-list">
          {items.map((p) => (
            <li key={p.id} className="rounded-lg border border-brand-200 bg-white flex flex-col" data-testid={`showcase-${p.id}`}>
              {p.coverUrl && (
                // Capa vem de um link https do produtor; sem otimização do Next para não abrir domínio arbitrário.
                <img src={p.coverUrl} alt="" className="w-full aspect-video object-cover" loading="lazy" referrerPolicy="no-referrer" />
              )}
              <div className="p-5 flex flex-col flex-1">
                <div className="flex items-start justify-between gap-3 mb-1">
                  <p className="text-xs text-brand-600">{p.category}</p>
                  {p.isOwn ? (
                    <Badge tone="off">Seu produto</Badge>
                  ) : (
                    p.myAffiliation && <Badge tone={toneFor(p.myAffiliation.status)}>{AFFILIATION_STATUS[p.myAffiliation.status]}</Badge>
                  )}
                </div>
                <h2 className="text-base font-semibold text-brand-900">{p.name}</h2>
                <p className="text-xs text-brand-600 mb-3">por {p.producerName}</p>
                <p className="text-sm text-brand-800 mb-4 line-clamp-3">{p.description}</p>
                <dl className="grid grid-cols-2 gap-3 text-sm mb-4">
                  <div>
                    <dt className="text-brand-600">Preço</dt>
                    <dd className="font-medium text-brand-900">{brl(p.priceCents)}</dd>
                  </div>
                  <div>
                    <dt className="text-brand-600">Comissão {pct(p.commissionBps)}</dt>
                    <dd className="font-medium text-brand-900">{commissionValue(p.priceCents, p.commissionBps)} por venda</dd>
                  </div>
                </dl>
                <p className="text-xs text-brand-600 mb-4">
                  {p.affiliationMode === 'AUTO' ? 'Afiliação aprovada na hora.' : 'A produtora aprova cada afiliado.'}
                </p>
                <div className="mt-auto flex flex-wrap gap-2">
                  {!p.isOwn && !p.myAffiliation && canManage && (
                    <button
                      type="button"
                      disabled={busyId === p.id}
                      onClick={() => affiliate(p)}
                      className="text-sm bg-brand-900 text-white px-4 py-2 rounded-lg font-medium disabled:opacity-60"
                    >
                      Quero me afiliar
                    </button>
                  )}
                  {p.myAffiliation?.status === 'APPROVED' && (
                    <span className="text-sm text-brand-800">
                      Seu código: <code className="bg-brand-50 px-1.5 py-0.5">{p.myAffiliation.code}</code>
                    </span>
                  )}
                  {p.salesPageUrl && (
                    <a href={p.salesPageUrl} target="_blank" rel="noopener noreferrer" className="text-sm border border-brand-200 text-brand-900 px-4 py-2 rounded-lg font-medium">
                      Ver página de vendas
                    </a>
                  )}
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/* ---------------- Meus produtos ---------------- */

const EMPTY_FORM = { name: '', description: '', category: 'Cursos', price: '', commission: '30', affiliationMode: 'APPROVAL' as const, coverUrl: '', salesPageUrl: '' };
type FormState = Omit<typeof EMPTY_FORM, 'affiliationMode'> & { affiliationMode: 'AUTO' | 'APPROVAL' };

function toForm(p: MyProduct): FormState {
  return {
    name: p.name,
    description: p.description,
    category: p.category,
    price: (p.priceCents / 100).toFixed(2).replace('.', ','),
    commission: String(p.commissionBps / 100).replace('.', ','),
    affiliationMode: p.affiliationMode,
    coverUrl: p.coverUrl ?? '',
    salesPageUrl: p.salesPageUrl ?? '',
  };
}

function toInput(form: FormState): ProductInput {
  const money = Number(form.price.replace(/\./g, '').replace(',', '.'));
  const commission = Number(form.commission.replace(',', '.'));
  return {
    name: form.name,
    description: form.description,
    category: form.category,
    priceCents: Number.isFinite(money) ? Math.round(money * 100) : 0,
    commissionBps: Number.isFinite(commission) ? Math.round(commission * 100) : 0,
    affiliationMode: form.affiliationMode,
    coverUrl: form.coverUrl.trim() || null,
    salesPageUrl: form.salesPageUrl.trim() || null,
  };
}

function ProductForm({ initial, onCancel, onSubmit }: { initial: FormState; onCancel: () => void; onSubmit: (input: ProductInput) => Promise<void> }) {
  const [form, setForm] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (key: keyof FormState) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) =>
    setForm((f) => ({ ...f, [key]: e.target.value }));
  const preview = toInput(form);

  return (
    <form
      className="rounded-lg border border-brand-200 bg-white p-5 mb-6 grid gap-4 md:grid-cols-2"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError(null);
        try {
          await onSubmit(toInput(form));
        } catch (err) {
          setError(errorText(err, 'Não foi possível salvar o produto.'));
        } finally {
          setBusy(false);
        }
      }}
    >
      <label className="md:col-span-2 text-sm font-medium text-brand-800">
        Nome do produto
        <input required minLength={3} maxLength={120} value={form.name} onChange={set('name')} className="mt-1 w-full rounded-lg border border-brand-200 px-3 py-2 text-sm font-normal" />
      </label>
      <label className="text-sm font-medium text-brand-800">
        Categoria
        <select value={form.category} onChange={set('category')} className="mt-1 w-full rounded-lg border border-brand-200 px-3 py-2 text-sm font-normal">
          {CATEGORIES.map((c) => (
            <option key={c}>{c}</option>
          ))}
        </select>
      </label>
      <label className="text-sm font-medium text-brand-800">
        Preço (R$)
        <input required inputMode="decimal" placeholder="197,00" value={form.price} onChange={set('price')} className="mt-1 w-full rounded-lg border border-brand-200 px-3 py-2 text-sm font-normal" />
      </label>
      <label className="text-sm font-medium text-brand-800">
        Comissão do afiliado (%)
        <input required inputMode="decimal" placeholder="30" value={form.commission} onChange={set('commission')} className="mt-1 w-full rounded-lg border border-brand-200 px-3 py-2 text-sm font-normal" />
        <span className="block text-xs text-brand-600 font-normal mt-1">
          Entre 1% e 80%.{preview.priceCents > 0 && preview.commissionBps > 0 && ` O afiliado recebe ${commissionValue(preview.priceCents, preview.commissionBps)} por venda.`}
        </span>
      </label>
      <fieldset className="text-sm text-brand-800">
        <legend className="font-medium mb-1">Novos afiliados</legend>
        <label className="flex items-center gap-2">
          <input type="radio" name="affiliationMode" value="APPROVAL" checked={form.affiliationMode === 'APPROVAL'} onChange={() => setForm((f) => ({ ...f, affiliationMode: 'APPROVAL' }))} />
          Eu aprovo cada pedido
        </label>
        <label className="flex items-center gap-2 mt-1">
          <input type="radio" name="affiliationMode" value="AUTO" checked={form.affiliationMode === 'AUTO'} onChange={() => setForm((f) => ({ ...f, affiliationMode: 'AUTO' }))} />
          Aprovação automática
        </label>
      </fieldset>
      <label className="text-sm font-medium text-brand-800">
        Link da capa (opcional)
        <input type="url" placeholder="https://" value={form.coverUrl} onChange={set('coverUrl')} className="mt-1 w-full rounded-lg border border-brand-200 px-3 py-2 text-sm font-normal" />
      </label>
      <label className="text-sm font-medium text-brand-800">
        Página de vendas (opcional)
        <input type="url" placeholder="https://" value={form.salesPageUrl} onChange={set('salesPageUrl')} className="mt-1 w-full rounded-lg border border-brand-200 px-3 py-2 text-sm font-normal" />
      </label>
      <label className="md:col-span-2 text-sm font-medium text-brand-800">
        Descrição
        <textarea
          required
          minLength={20}
          maxLength={2000}
          rows={4}
          value={form.description}
          onChange={set('description')}
          placeholder="O que o comprador recebe, em quantas aulas ou páginas, e para quem é."
          className="mt-1 w-full rounded-lg border border-brand-200 px-3 py-2 text-sm font-normal"
        />
      </label>
      {error && (
        <p className="md:col-span-2 text-sm text-red-700" role="alert">
          {error}
        </p>
      )}
      <div className="md:col-span-2 flex flex-wrap gap-2">
        <button type="submit" disabled={busy} className="text-sm bg-brand-900 text-white px-4 py-2 rounded-lg font-medium disabled:opacity-60">
          Salvar produto
        </button>
        <button type="button" onClick={onCancel} className="text-sm border border-brand-200 text-brand-900 px-4 py-2 rounded-lg font-medium">
          Cancelar
        </button>
      </div>
    </form>
  );
}

function MyProducts({ companyId, token, canManage }: { companyId: string; token: string; canManage: boolean }) {
  const [products, setProducts] = useState<MyProduct[] | null>(null);
  const [requests, setRequests] = useState<AffiliationRequest[] | null>(null);
  const [editing, setEditing] = useState<MyProduct | 'new' | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    Promise.all([apiClient.listMyProducts(companyId, token), apiClient.listAffiliationRequests(companyId, token)])
      .then(([p, r]) => {
        setProducts(p);
        setRequests(r);
      })
      .catch((err) => setError(errorText(err, 'Não foi possível carregar seus produtos.')));
  }, [companyId, token]);
  useEffect(load, [load]);

  async function changeStatus(product: MyProduct, status: ProductStatus) {
    setError(null);
    try {
      const updated = await apiClient.updateProduct(companyId, product.id, { status }, token);
      setProducts((list) => list?.map((p) => (p.id === updated.id ? updated : p)) ?? null);
    } catch (err) {
      setError(errorText(err, 'Não foi possível mudar o status do produto.'));
    }
  }

  async function decide(request: AffiliationRequest, decision: 'APPROVE' | 'REJECT' | 'REVOKE') {
    setError(null);
    try {
      const updated = await apiClient.decideAffiliation(companyId, request.id, decision, token);
      setRequests((list) => list?.map((r) => (r.id === updated.id ? updated : r)) ?? null);
      load();
    } catch (err) {
      setError(errorText(err, 'Não foi possível registrar a decisão.'));
    }
  }

  const pending = requests?.filter((r) => r.status === 'PENDING') ?? [];

  return (
    <section aria-label="Meus produtos">
      {canManage && !editing && (
        <button type="button" onClick={() => setEditing('new')} className="text-sm bg-brand-900 text-white px-4 py-2 rounded-lg font-medium mb-6">
          Novo produto
        </button>
      )}
      {editing && (
        <ProductForm
          key={editing === 'new' ? 'new' : editing.id}
          initial={editing === 'new' ? EMPTY_FORM : toForm(editing)}
          onCancel={() => setEditing(null)}
          onSubmit={async (input) => {
            const saved = editing === 'new' ? await apiClient.createProduct(companyId, input, token) : await apiClient.updateProduct(companyId, editing.id, input, token);
            setProducts((list) => (editing === 'new' ? [saved, ...(list ?? [])] : list?.map((p) => (p.id === saved.id ? saved : p)) ?? null));
            setEditing(null);
          }}
        />
      )}

      {error && <p className="text-sm text-red-600 mb-4" role="alert">{error}</p>}

      {!products ? (
        <p className="text-sm text-brand-600">Carregando...</p>
      ) : products.length === 0 ? (
        <div className="rounded-lg border border-brand-200 bg-white p-6 text-sm text-brand-600">
          Cadastre um curso, e-book ou mentoria, defina a comissão e publique para afiliados de outras empresas divulgarem.
        </div>
      ) : (
        <div className="rounded-lg border border-brand-200 bg-white overflow-x-auto mb-10">
          <table className="w-full text-sm">
            <thead>
              <tr>
                <th className="text-left px-4 py-2">Produto</th>
                <th className="text-left px-4 py-2">Status</th>
                <th className="text-right px-4 py-2">Preço</th>
                <th className="text-right px-4 py-2">Comissão</th>
                <th className="text-right px-4 py-2">Afiliados</th>
                <th className="px-4 py-2">
                  <span className="sr-only">Ações</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {products.map((p) => (
                <tr key={p.id} className="border-t border-brand-100">
                  <td className="px-4 py-3">
                    <span className="font-medium text-brand-900">{p.name}</span>
                    <span className="block text-xs text-brand-600">{p.category}</span>
                  </td>
                  <td className="px-4 py-3">{PRODUCT_STATUS[p.status]}</td>
                  <td className="px-4 py-3 text-right">{brl(p.priceCents)}</td>
                  <td className="px-4 py-3 text-right">{pct(p.commissionBps)}</td>
                  <td className="px-4 py-3 text-right">
                    {p.affiliates.approved}
                    {p.affiliates.pending > 0 && <span className="block text-xs text-brand-600">{p.affiliates.pending} aguardando</span>}
                  </td>
                  <td className="px-4 py-3 text-right whitespace-nowrap">
                    {canManage && (
                      <span className="inline-flex gap-3">
                        <button type="button" onClick={() => setEditing(p)} className="text-brand-900 font-medium underline">
                          Editar
                        </button>
                        {p.status === 'PUBLISHED' ? (
                          <button type="button" onClick={() => changeStatus(p, 'DRAFT')} className="text-brand-900 font-medium underline">
                            Tirar da vitrine
                          </button>
                        ) : (
                          <button type="button" onClick={() => changeStatus(p, 'PUBLISHED')} className="text-brand-900 font-medium underline">
                            Publicar
                          </button>
                        )}
                        {p.status !== 'ARCHIVED' && (
                          <button type="button" onClick={() => changeStatus(p, 'ARCHIVED')} className="text-brand-600 underline">
                            Arquivar
                          </button>
                        )}
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <h2 className="text-lg font-semibold text-brand-900 mb-1">Pedidos de afiliação</h2>
      <p className="text-sm text-brand-600 mb-4">{pending.length === 1 ? '1 pedido aguardando você.' : `${pending.length} pedidos aguardando você.`}</p>
      {requests && requests.length > 0 ? (
        <ul className="rounded-lg border border-brand-200 bg-white divide-y divide-brand-100">
          {requests.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm">
              <span>
                <span className="font-medium text-brand-900">{r.affiliateName}</span>
                <span className="block text-xs text-brand-600">
                  {r.product.name}, comissão de {pct(r.commissionBps)}
                </span>
              </span>
              <span className="flex flex-wrap items-center gap-3">
                <Badge tone={toneFor(r.status)}>{r.status === 'PENDING' ? 'Aguardando' : AFFILIATION_STATUS[r.status]}</Badge>
                {canManage && r.status === 'PENDING' && (
                  <>
                    <button type="button" onClick={() => decide(r, 'APPROVE')} className="text-sm bg-brand-900 text-white px-3 py-1.5 rounded-lg font-medium">
                      Aprovar
                    </button>
                    <button type="button" onClick={() => decide(r, 'REJECT')} className="text-brand-900 font-medium underline">
                      Recusar
                    </button>
                  </>
                )}
                {canManage && r.status === 'APPROVED' && (
                  <button
                    type="button"
                    onClick={() => window.confirm(`Encerrar a afiliação de ${r.affiliateName}?`) && decide(r, 'REVOKE')}
                    className="text-brand-600 underline"
                  >
                    Encerrar
                  </button>
                )}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        requests && <p className="text-sm text-brand-600">Quando alguém pedir para divulgar seus produtos, o pedido aparece aqui.</p>
      )}
    </section>
  );
}

/* ---------------- Minhas afiliações ---------------- */

function MyAffiliations({ companyId, token }: { companyId: string; token: string }) {
  const [items, setItems] = useState<MyAffiliation[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    apiClient
      .listMyAffiliations(companyId, token)
      .then(setItems)
      .catch((err) => setError(errorText(err, 'Não foi possível carregar suas afiliações.')));
  }, [companyId, token]);

  if (error) return <p className="text-sm text-red-600">{error}</p>;
  if (!items) return <p className="text-sm text-brand-600">Carregando...</p>;
  if (items.length === 0) {
    return (
      <div className="rounded-lg border border-brand-200 bg-white p-6 text-sm text-brand-600">
        Sua empresa ainda não divulga nenhum produto. Escolha um na Vitrine e peça a afiliação.
      </div>
    );
  }
  return (
    <section aria-label="Minhas afiliações">
      <p className="text-sm text-brand-600 mb-4 max-w-2xl">
        O link de divulgação com o seu código passa a funcionar quando o checkout de infoprodutos da Brismarp for liberado.
        As comissões ficam registradas no valor combinado no dia do pedido.
      </p>
      <ul className="grid gap-4 md:grid-cols-2">
        {items.map((a) => (
          <li key={a.id} className="rounded-lg border border-brand-200 bg-white p-5">
            <div className="flex items-start justify-between gap-3 mb-1">
              <p className="text-xs text-brand-600">{a.product.category}</p>
              <Badge tone={toneFor(a.status)}>{AFFILIATION_STATUS[a.status]}</Badge>
            </div>
            <h2 className="text-base font-semibold text-brand-900">{a.product.name}</h2>
            <p className="text-xs text-brand-600 mb-3">por {a.product.producerName}</p>
            <p className="text-sm text-brand-800">
              Comissão de {pct(a.commissionBps)}: {commissionValue(a.product.priceCents, a.commissionBps)} por venda de {brl(a.product.priceCents)}.
            </p>
            {a.status === 'APPROVED' && (
              <p className="text-sm text-brand-800 mt-2">
                Seu código de afiliado: <code className="bg-brand-50 px-1.5 py-0.5">{a.code}</code>
              </p>
            )}
            {a.product.status !== 'PUBLISHED' && <p className="text-xs text-brand-600 mt-2">A produtora tirou este produto da vitrine.</p>}
          </li>
        ))}
      </ul>
    </section>
  );
}

export default function MarketplacePage() {
  const { accessToken, company, error: sessionError, loading: sessionLoading } = useCompanySession();
  const [tab, setTab] = useState<Tab>('showcase');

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

  return (
    <>
      <Nav />
      <main className="max-w-6xl mx-auto px-6 py-10">
        <h1 className="text-xl font-semibold text-brand-900 mb-1">Marketplace</h1>
        <p className="text-sm text-brand-600 mb-6 max-w-2xl">
          Infoprodutos das empresas que recebem pela Brismarp. Publique os seus com a comissão que quer pagar, ou peça para
          divulgar os de outras empresas como afiliado.
        </p>

        <div className="flex flex-wrap gap-2 mb-6" role="tablist" aria-label="Seções do marketplace">
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={tab === t.id}
              data-testid={`marketplace-tab-${t.id}`}
              onClick={() => setTab(t.id)}
              className={`text-sm px-4 py-2 rounded-lg font-medium border ${tab === t.id ? 'bg-brand-900 text-white border-brand-900' : 'bg-brand-50 text-brand-900 border-transparent'}`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {tab === 'showcase' && <Showcase companyId={company.id} token={accessToken} canManage={canManage} />}
        {tab === 'products' && <MyProducts companyId={company.id} token={accessToken} canManage={canManage} />}
        {tab === 'affiliations' && <MyAffiliations companyId={company.id} token={accessToken} />}
      </main>
    </>
  );
}
