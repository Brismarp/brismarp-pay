'use client';

import { FormEvent, useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Nav } from '@/components/Nav';
import { AccessApplicationPayload, AccessApplicationRecord, ApiError, apiClient } from '@/lib/api-client';

const initial: AccessApplicationPayload = {
  entityType: 'business', responsibleName: '', legalName: '', tradeName: '', taxId: '',
  taxIdMode: 'replace', segment: '', website: '', intendedUse: '',
  requestedMethods: ['pix'], contactName: '', contactEmail: '', contactPhone: '',
  city: '', state: '', privacyAccepted: false,
};
const statuses: Record<string, string> = {
  PENDING: 'Em análise', APPROVED: 'Aprovada', REJECTED: 'Recusada',
  SUSPENDED: 'Suspensa', REVOKED: 'Revogada',
};

export default function AccessRequestPage() {
  const router = useRouter();
  const [token, setToken] = useState<string | null>(null);
  const [form, setForm] = useState(initial);
  const [items, setItems] = useState<AccessApplicationRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const load = useCallback(async (accessToken: string) => {
    try { setItems(await apiClient.listMyAccessApplications(accessToken)); }
    catch (e) { setError(e instanceof ApiError ? e.message : 'Não foi possível carregar as solicitações.'); }
    finally { setLoading(false); }
  }, []);

  useEffect(() => {
    const current = sessionStorage.getItem('bpay_access_token');
    if (!current) { router.replace('/login'); return; }
    setToken(current);
    void load(current);
  }, [load, router]);

  function update<K extends keyof AccessApplicationPayload>(key: K, value: AccessApplicationPayload[K]) {
    setForm(previous => ({ ...previous, [key]: value }));
  }

  function toggleMethod(method: 'cards' | 'pix' | 'wallets' | 'boleto') {
    setForm(previous => ({
      ...previous,
      requestedMethods: previous.requestedMethods.includes(method)
        ? previous.requestedMethods.filter(item => item !== method)
        : [...previous.requestedMethods, method],
    }));
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!token) return;
    setError(''); setNotice(''); setSaving(true);
    try {
      await apiClient.submitAccessApplication(form, token);
      setForm(initial);
      setNotice('Solicitação enviada. Você poderá acompanhar a análise nesta página.');
      await load(token);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Não foi possível enviar a solicitação.');
    } finally { setSaving(false); }
  }

  if (loading) return <main className="min-h-screen flex items-center justify-center"><p>Carregando...</p></main>;

  return <>
    <Nav />
    <main className="max-w-4xl mx-auto px-6 py-10 space-y-8">
      <header>
        <p className="text-xs font-semibold tracking-widest text-brand-600">BRISMAR PAY / CADASTRO</p>
        <h1 className="text-2xl font-semibold text-brand-900 mt-2">Solicitação de acesso</h1>
        <p className="text-sm text-brand-600 mt-2 max-w-2xl">Conte sobre sua operação para que a equipe avalie o perfil e as modalidades solicitadas. A aprovação cadastral não substitui a análise KYB nem habilita, por si só, processamento financeiro.</p>
      </header>

      {notice && <p className="rounded-lg border border-green-200 bg-green-50 p-3 text-sm text-green-800" role="status">{notice}</p>}
      {error && <p className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700" role="alert">{error}</p>}

      <form onSubmit={submit} className="rounded-xl border border-brand-200 bg-white p-6 space-y-6">
        <section className="grid gap-4 md:grid-cols-2">
          <label className="text-sm text-brand-800">Tipo de cadastro
            <select value={form.entityType} onChange={e => update('entityType', e.target.value as AccessApplicationPayload['entityType'])} className="mt-1 w-full rounded-lg border border-brand-200 px-3 py-2">
              <option value="business">Empresa</option><option value="individual">Pessoa física</option>
            </select>
          </label>
          <Field label="Pessoa responsável" value={form.responsibleName} required onChange={value => update('responsibleName', value)} />
          {form.entityType === 'business' && <Field label="Razão social" value={form.legalName ?? ''} required onChange={value => update('legalName', value)} />}
          <Field label="Nome fantasia" value={form.tradeName ?? ''} onChange={value => update('tradeName', value)} />
          <Field label={form.entityType === 'business' ? 'CNPJ (opcional)' : 'CPF (opcional)'} value={form.taxId ?? ''} onChange={value => update('taxId', value)} />
          <Field label="Segmento de atuação" value={form.segment} required onChange={value => update('segment', value)} />
          <Field label="Site comercial" value={form.website ?? ''} placeholder="https://" onChange={value => update('website', value)} />
          <Field label="Nome do contato" value={form.contactName} required onChange={value => update('contactName', value)} />
          <Field label="E-mail de contato" value={form.contactEmail} type="email" required onChange={value => update('contactEmail', value)} />
          <Field label="Telefone com DDD" value={form.contactPhone} required onChange={value => update('contactPhone', value)} />
          <Field label="Cidade" value={form.city ?? ''} onChange={value => update('city', value)} />
          <Field label="UF" value={form.state ?? ''} maxLength={2} onChange={value => update('state', value.toUpperCase())} />
        </section>
        <fieldset>
          <legend className="text-sm font-medium text-brand-800 mb-2">Modalidades desejadas</legend>
          <div className="flex flex-wrap gap-4 text-sm text-brand-700">
            {([['pix', 'Pix'], ['cards', 'Cartões'], ['boleto', 'Boleto'], ['wallets', 'Carteiras digitais']] as const).map(([key, label]) => (
              <label key={key} className="flex items-center gap-2"><input type="checkbox" checked={form.requestedMethods.includes(key)} onChange={() => toggleMethod(key)} />{label}</label>
            ))}
          </div>
        </fieldset>
        <label className="block text-sm text-brand-800">Uso pretendido
          <textarea required minLength={15} maxLength={1500} value={form.intendedUse} onChange={e => update('intendedUse', e.target.value)} rows={4} className="mt-1 w-full rounded-lg border border-brand-200 px-3 py-2" />
        </label>
        <label className="flex items-start gap-2 text-sm text-brand-700"><input type="checkbox" required checked={form.privacyAccepted} onChange={e => update('privacyAccepted', e.target.checked)} className="mt-1" />Confirmo que li o aviso de privacidade e autorizo o uso destes dados para análise da solicitação.</label>
        <button type="submit" disabled={saving || form.requestedMethods.length === 0} className="rounded-lg bg-brand-900 px-5 py-2.5 text-sm font-medium text-white disabled:opacity-50">{saving ? 'Enviando...' : 'Enviar solicitação'}</button>
        <p className="text-xs text-brand-500">CPF/CNPJ é cifrado antes de ser armazenado; a chave de cifragem deve ser configurada pelo operador.</p>
      </form>

      <section className="space-y-3">
        <h2 className="text-lg font-semibold text-brand-900">Minhas solicitações</h2>
        {items.length === 0 ? <p className="text-sm text-brand-600">Você ainda não enviou uma solicitação.</p> : items.map(item => (
          <article key={item.id} className="rounded-lg border border-brand-200 bg-white p-4 flex flex-wrap items-center justify-between gap-3">
            <div><p className="font-medium text-brand-900">{item.legalName || item.responsibleName}</p><p className="text-xs text-brand-600">{new Date(item.createdAt).toLocaleString('pt-BR')} · {item.taxIdMasked ?? 'Documento não informado'}</p>{item.decisionReason && <p className="mt-2 text-sm text-brand-700">Motivo: {item.decisionReason}</p>}</div>
            <span className="rounded-full bg-brand-50 px-3 py-1 text-xs font-medium text-brand-800">{statuses[item.status] ?? item.status}</span>
          </article>
        ))}
      </section>
    </main>
  </>;
}

function Field({ label, value, onChange, required, type = 'text', placeholder, maxLength }: { label: string; value: string; onChange: (value: string) => void; required?: boolean; type?: string; placeholder?: string; maxLength?: number }) {
  return <label className="text-sm text-brand-800">{label}
    <input type={type} required={required} value={value} placeholder={placeholder} maxLength={maxLength} onChange={e => onChange(e.target.value)} className="mt-1 w-full rounded-lg border border-brand-200 px-3 py-2" />
  </label>;
}
