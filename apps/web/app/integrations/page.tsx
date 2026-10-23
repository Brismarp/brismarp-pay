'use client';

import Link from 'next/link';
import { useMemo, useState } from 'react';
import { useCompanySession } from '@/lib/use-company-session';
import { Nav } from '@/components/Nav';

const CONTACT_EMAIL = 'suportebrismarp@gmail.com';

type Status = 'available' | 'evaluating';

interface Integration {
  id: string;
  name: string;
  category: string;
  status: Status;
  summary: string;
  details: string[];
  /** Disponível: leva à tela do painel que já faz isso. */
  href?: string;
  actionLabel?: string;
}

/**
 * Catálogo honesto: "Disponível" só para o que o produto faz hoje (apps/api).
 * O resto fica "Em avaliação" e coleta interesse por e-mail; nenhum parceiro é citado
 * antes de existir integração de verdade.
 */
const INTEGRATIONS: Integration[] = [
  {
    id: 'api-rest',
    name: 'API REST',
    category: 'Desenvolvedores',
    status: 'available',
    summary: 'Crie clientes e cobranças, consulte status, saldo e extrato a partir do seu sistema.',
    details: ['Chaves com escopos por integração', 'Idempotência na criação de cobranças', 'Chaves de sandbox e de produção'],
    href: '/api-keys',
    actionLabel: 'Gerenciar chaves',
  },
  {
    id: 'pix',
    name: 'Pix com QR Code',
    category: 'Meios de pagamento',
    status: 'available',
    summary: 'QR Code e código copia e cola gerados junto com a cobrança, prontos para enviar ao cliente.',
    details: ['Confirmação automática pelo processador', 'Expiração da cobrança no prazo configurado'],
    href: '/charges/new',
    actionLabel: 'Criar cobrança Pix',
  },
  {
    id: 'fatura',
    name: 'Boleto e link de fatura',
    category: 'Meios de pagamento',
    status: 'available',
    summary: 'Cobranças por boleto ou cartão geram um link de fatura para o cliente pagar.',
    details: ['Cartão de crédito em até 12 parcelas', 'Link do boleto no detalhe da cobrança'],
    href: '/charges/new',
    actionLabel: 'Criar cobrança',
  },
  {
    id: 'sandbox',
    name: 'Ambiente de testes',
    category: 'Desenvolvedores',
    status: 'available',
    summary: 'Integre e teste sem mover dinheiro, com chaves de sandbox e cobranças de teste.',
    details: ['Faixa de aviso no painel enquanto estiver em testes', 'Mesmas rotas da produção'],
    href: '/api-keys',
    actionLabel: 'Criar chave de sandbox',
  },
  {
    id: 'webhooks-saida',
    name: 'Webhooks para o seu sistema',
    category: 'Desenvolvedores',
    status: 'evaluating',
    summary: 'Aviso automático para a sua URL quando uma cobrança for paga, estornada ou expirar.',
    details: ['Assinatura de cada envio', 'Reenvio quando o seu servidor falhar'],
  },
  {
    id: 'lojas',
    name: 'Plataformas de loja virtual',
    category: 'E-commerce',
    status: 'evaluating',
    summary: 'Receber pelo checkout da sua loja sem programar a integração.',
    details: ['Conte qual plataforma você usa para priorizarmos'],
  },
  {
    id: 'erp',
    name: 'ERPs e sistemas de gestão',
    category: 'Gestão',
    status: 'evaluating',
    summary: 'Cobranças e baixas de pagamento sincronizadas com o sistema que você já usa.',
    details: ['Conte qual sistema você usa para priorizarmos'],
  },
  {
    id: 'exportacao',
    name: 'Exportação para planilhas',
    category: 'Gestão',
    status: 'evaluating',
    summary: 'Cobranças e lançamentos do extrato em arquivo para a sua contabilidade.',
    details: ['Formato compatível com planilhas'],
  },
];

const FILTERS: { id: 'all' | Status; label: string }[] = [
  { id: 'all', label: 'Todas' },
  { id: 'available', label: 'Disponíveis' },
  { id: 'evaluating', label: 'Em avaliação' },
];

function interestHref(integration: Integration, companyName: string) {
  const subject = `Interesse em integração: ${integration.name}`;
  const body = `Empresa: ${companyName}\nIntegração: ${integration.name}\nPlataforma ou sistema que usamos: \n`;
  return `mailto:${CONTACT_EMAIL}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}

export default function IntegrationsPage() {
  const { company, error: sessionError, loading: sessionLoading } = useCompanySession();
  const [filter, setFilter] = useState<'all' | Status>('all');
  const [search, setSearch] = useState('');

  const visible = useMemo(() => {
    const term = search.trim().toLowerCase();
    return INTEGRATIONS.filter((item) => filter === 'all' || item.status === filter).filter(
      (item) =>
        !term ||
        item.name.toLowerCase().includes(term) ||
        item.category.toLowerCase().includes(term) ||
        item.summary.toLowerCase().includes(term),
    );
  }, [filter, search]);

  if (sessionLoading) {
    return (
      <main className="min-h-screen flex items-center justify-center px-4">
        <p className="text-sm text-brand-600">Carregando...</p>
      </main>
    );
  }

  if (sessionError) {
    return (
      <main className="min-h-screen flex items-center justify-center px-4">
        <p className="text-sm text-red-600">{sessionError}</p>
      </main>
    );
  }

  const companyName = company?.tradeName || company?.legalName || '';

  return (
    <>
      <Nav />
      <main className="max-w-5xl mx-auto px-6 py-10">
        <h1 className="text-xl font-semibold text-brand-900 mb-1">Integrações</h1>
        <p className="text-sm text-brand-600 mb-6 max-w-2xl">
          Conecte sua conta a outros sistemas. As disponíveis já funcionam hoje com a Brismarp Pay; as em avaliação
          dependem de demanda, então conte qual plataforma você usa. Pixels e UTMs (Utmify, Meta, Google e TikTok)
          ficam em{' '}
          <Link href="/tracking" className="text-brand-900 font-medium underline">
            Rastreamento
          </Link>
          .
        </p>

        <div className="flex flex-wrap items-center gap-3 mb-6">
          <div className="flex gap-2" role="tablist" aria-label="Filtrar integrações">
            {FILTERS.map((option) => (
              <button
                key={option.id}
                type="button"
                role="tab"
                aria-selected={filter === option.id}
                data-testid={`integrations-filter-${option.id}`}
                onClick={() => setFilter(option.id)}
                className={`text-sm px-3 py-1.5 rounded-lg font-medium border ${
                  filter === option.id
                    ? 'bg-brand-900 text-white border-brand-900'
                    : 'bg-white text-brand-800 border-brand-200'
                }`}
              >
                {option.label}
              </button>
            ))}
          </div>
          <label className="flex-1 min-w-[200px]">
            <span className="sr-only">Buscar integração</span>
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar por nome ou categoria"
              data-testid="integrations-search"
              className="w-full rounded-lg border border-brand-200 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-brand-800"
            />
          </label>
        </div>

        {visible.length === 0 ? (
          <div className="rounded-lg border border-brand-200 bg-white p-6 text-sm text-brand-600">
            <p>Nenhuma integração encontrada para “{search}”.</p>
            <a
              href={`mailto:${CONTACT_EMAIL}?subject=${encodeURIComponent(`Sugestão de integração: ${search}`)}`}
              className="inline-block mt-3 text-sm bg-brand-900 text-white px-4 py-2 rounded-lg font-medium"
            >
              Sugerir esta integração
            </a>
          </div>
        ) : (
          <ul className="grid gap-4 md:grid-cols-2" data-testid="integrations-list">
            {visible.map((item) => (
              <li
                key={item.id}
                data-testid={`integrations-item-${item.id}`}
                className="rounded-lg border border-brand-200 bg-white p-5 flex flex-col"
              >
                <div className="flex items-start justify-between gap-3 mb-2">
                  <div>
                    <p className="text-xs text-brand-600">{item.category}</p>
                    <h2 className="text-base font-semibold text-brand-900">{item.name}</h2>
                  </div>
                  <span
                    className={`shrink-0 text-xs font-medium px-2 py-1 rounded-full ${
                      item.status === 'available' ? 'bg-brand-100 text-brand-900' : 'bg-amber-50 text-amber-900'
                    }`}
                  >
                    {item.status === 'available' ? 'Disponível' : 'Em avaliação'}
                  </span>
                </div>
                <p className="text-sm text-brand-800 mb-3">{item.summary}</p>
                <ul className="text-sm text-brand-600 space-y-1 mb-4 list-disc pl-5">
                  {item.details.map((detail) => (
                    <li key={detail}>{detail}</li>
                  ))}
                </ul>
                <div className="mt-auto">
                  {item.status === 'available' && item.href ? (
                    <Link
                      href={item.href}
                      className="inline-block text-sm bg-brand-900 text-white px-4 py-2 rounded-lg font-medium"
                    >
                      {item.actionLabel}
                    </Link>
                  ) : (
                    <a
                      href={interestHref(item, companyName)}
                      className="inline-block text-sm border border-brand-200 text-brand-900 px-4 py-2 rounded-lg font-medium"
                    >
                      Tenho interesse
                    </a>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </main>
    </>
  );
}
