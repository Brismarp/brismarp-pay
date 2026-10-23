'use client';

import { useCallback, useEffect, useState } from 'react';
import { AdminNav } from '@/components/AdminNav';
import { AccessApplicationAdminItem, AdminAuditLog, ApiError, apiClient } from '@/lib/api-client';
import { useAdminSession } from '@/lib/use-admin-session';

const labels: Record<string, string> = { PENDING: 'Pendente', APPROVED: 'Aprovada', REJECTED: 'Recusada', SUSPENDED: 'Suspensa', REVOKED: 'Revogada' };

export default function AdminAccessApplicationsPage() {
  const { accessToken, isAdmin, error: sessionError, loading: sessionLoading } = useAdminSession();
  const [items, setItems] = useState<AccessApplicationAdminItem[]>([]);
  const [selected, setSelected] = useState<(AccessApplicationAdminItem & { taxId: string | null }) | null>(null);
  const [audit, setAudit] = useState<AdminAuditLog[]>([]);
  const [status, setStatus] = useState('');
  const [search, setSearch] = useState('');
  const [reason, setReason] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);

  const load = useCallback(async () => {
    if (!accessToken || !isAdmin) return;
    try {
      const result = await apiClient.adminListAccessApplications(accessToken, { status: status || undefined, search: search || undefined, page });
      setItems(result.items); setTotalPages(result.totalPages);
    } catch (e) { setError(e instanceof ApiError ? e.message : 'Não foi possível carregar as solicitações.'); }
  }, [accessToken, isAdmin, status, search, page]);

  useEffect(() => { void load(); }, [load]);

  async function open(id: string) {
    if (!accessToken) return;
    setError(''); setMessage('');
    try {
      const [detail, history] = await Promise.all([
        apiClient.adminGetAccessApplication(id, accessToken),
        apiClient.adminGetAccessApplicationAudit(id, accessToken),
      ]);
      setSelected(detail); setAudit(history);
    } catch (e) { setError(e instanceof ApiError ? e.message : 'Não foi possível abrir o cadastro.'); }
  }

  async function decide(next: 'APPROVED' | 'REJECTED' | 'SUSPENDED' | 'REVOKED') {
    if (!accessToken || !selected) return;
    setError(''); setMessage('');
    try {
      await apiClient.adminDecideAccessApplication(selected.id, { status: next, reason }, accessToken);
      setMessage(`Solicitação atualizada: ${labels[next]}.`); setReason('');
      await Promise.all([load(), open(selected.id)]);
    } catch (e) { setError(e instanceof ApiError ? e.message : 'Não foi possível registrar a decisão.'); }
  }

  if (sessionLoading) return <main className="min-h-screen flex items-center justify-center">Carregando...</main>;
  if (sessionError) return <main className="min-h-screen flex items-center justify-center text-red-700">{sessionError}</main>;

  const decisions: Array<'APPROVED' | 'REJECTED' | 'SUSPENDED' | 'REVOKED'> = selected?.status === 'PENDING'
    ? ['APPROVED', 'REJECTED']
    : selected?.status === 'APPROVED' ? ['SUSPENDED', 'REVOKED']
    : selected?.status === 'SUSPENDED' ? ['APPROVED', 'REVOKED'] : [];

  return <>
    <AdminNav />
    <main className="max-w-6xl mx-auto px-6 py-10 space-y-6">
      <header><p className="text-xs font-semibold tracking-widest text-brand-600">ADMIN / OPERAÇÕES</p><h1 className="text-2xl font-semibold text-brand-900 mt-2">Solicitações de acesso</h1><p className="text-sm text-brand-600 mt-1">Acesso exclusivo a administradores da plataforma. Visualizações do documento são registradas na auditoria.</p></header>
      {message && <p role="status" className="rounded-lg bg-green-50 border border-green-200 p-3 text-sm text-green-800">{message}</p>}
      {error && <p role="alert" className="rounded-lg bg-red-50 border border-red-200 p-3 text-sm text-red-700">{error}</p>}
      <div className="grid gap-6 lg:grid-cols-[1fr_1fr]">
        <section className="rounded-xl border border-brand-200 bg-white p-4 space-y-4">
          <div className="flex gap-2"><input value={search} onChange={e => { setSearch(e.target.value); setPage(1); }} placeholder="Buscar nome, empresa ou e-mail" className="min-w-0 flex-1 rounded-lg border border-brand-200 px-3 py-2 text-sm" /><select value={status} onChange={e => { setStatus(e.target.value); setPage(1); }} className="rounded-lg border border-brand-200 px-2 text-sm"><option value="">Todos</option>{Object.entries(labels).map(([key, value]) => <option key={key} value={key}>{value}</option>)}</select></div>
          <div className="divide-y divide-brand-100">
            {items.length === 0 ? <p className="py-6 text-sm text-brand-600">Nenhuma solicitação encontrada.</p> : items.map(item => <button key={item.id} type="button" onClick={() => void open(item.id)} className={`w-full py-3 text-left ${selected?.id === item.id ? 'bg-brand-50' : ''}`}>
              <span className="flex items-start justify-between gap-3"><span><strong className="block text-sm text-brand-900">{item.legalName || item.responsibleName}</strong><span className="text-xs text-brand-600">{item.applicant?.email ?? item.contactEmail} · {item.entityType === 'BUSINESS' ? 'Empresa' : 'Pessoa física'}</span></span><span className="shrink-0 rounded-full bg-brand-50 px-2 py-1 text-xs">{labels[item.status]}</span></span>
            </button>)}
          </div>
          <div className="flex items-center justify-between text-sm"><button disabled={page <= 1} onClick={() => setPage(p => p - 1)} className="text-brand-700 disabled:opacity-40">Anterior</button><span>{page} / {totalPages}</span><button disabled={page >= totalPages} onClick={() => setPage(p => p + 1)} className="text-brand-700 disabled:opacity-40">Próxima</button></div>
        </section>
        <section className="rounded-xl border border-brand-200 bg-white p-5">
          {!selected ? <p className="text-sm text-brand-600">Selecione uma solicitação para revisar.</p> : <div className="space-y-4">
            <div><p className="text-xs uppercase tracking-widest text-brand-500">{selected.id.slice(0, 8)}</p><h2 className="text-xl font-semibold text-brand-900">{selected.legalName || selected.responsibleName}</h2><p className="text-sm text-brand-600">{labels[selected.status]} · enviada em {new Date(selected.createdAt).toLocaleString('pt-BR')}</p></div>
            <dl className="grid grid-cols-2 gap-3 text-sm"><Detail label="Responsável" value={selected.responsibleName} /><Detail label="CPF/CNPJ" value={selected.taxId ?? selected.taxIdMasked ?? 'Não informado'} /><Detail label="Contato" value={selected.contactName} /><Detail label="E-mail" value={selected.contactEmail} /><Detail label="Telefone" value={selected.contactPhone} /><Detail label="Segmento" value={selected.segment} /><Detail label="Modalidades" value={selected.requestedMethods.join(', ')} /><Detail label="Local" value={[selected.city, selected.state].filter(Boolean).join(' / ') || '—'} /></dl>
            {selected.intendedUse && <div><h3 className="text-sm font-medium text-brand-800">Uso pretendido</h3><p className="text-sm text-brand-700 whitespace-pre-wrap">{selected.intendedUse}</p></div>}
            {selected.decisionReason && <p className="text-sm text-brand-700">Motivo anterior: {selected.decisionReason}</p>}
            {decisions.length > 0 && <div className="space-y-3 border-t border-brand-100 pt-4"><label className="block text-sm text-brand-800">Justificativa obrigatória<textarea minLength={8} maxLength={1200} value={reason} onChange={e => setReason(e.target.value)} rows={3} className="mt-1 w-full rounded-lg border border-brand-200 px-3 py-2" /></label><div className="flex flex-wrap gap-2">{decisions.map(next => <button key={next} type="button" disabled={reason.trim().length < 8} onClick={() => void decide(next)} className="rounded-lg bg-brand-900 px-3 py-2 text-xs font-medium text-white disabled:opacity-40">{labels[next]}</button>)}</div></div>}
            <div className="border-t border-brand-100 pt-4"><h3 className="text-sm font-semibold text-brand-800 mb-2">Auditoria da solicitação</h3>{audit.length === 0 ? <p className="text-xs text-brand-600">Sem eventos de auditoria.</p> : <ul className="space-y-2">{audit.map(event => <li key={event.id} className="text-xs text-brand-700">{new Date(event.createdAt).toLocaleString('pt-BR')} · {event.action} · {event.actorUser?.email ?? 'sistema'}</li>)}</ul>}</div>
          </div>}
        </section>
      </div>
    </main>
  </>;
}

function Detail({ label, value }: { label: string; value: string }) {
  return <div><dt className="text-xs text-brand-500">{label}</dt><dd className="break-words font-medium text-brand-800">{value}</dd></div>;
}
