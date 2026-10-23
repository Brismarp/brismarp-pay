"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { apiClient, ApiError, DashboardSummary, DashboardTimeseries } from "@/lib/api-client";
import { useCompanySession } from "@/lib/use-company-session";
import { Nav } from "@/components/Nav";
import { Performance } from "./performance";
import "./dashboard.css";

const STATUS_LABEL: Record<string, string> = {
  PENDING_ONBOARDING: "Cadastro incompleto",
  PENDING_KYB: "Aguardando verificação",
  ACTIVE: "Conta ativa",
  SUSPENDED: "Conta suspensa",
  BLOCKED: "Conta bloqueada",
};

const CHARGE_STATUS: Record<string, { label: string; tone: string }> = {
  APPROVED: { label: "Aprovada", tone: "ok" },
  PENDING: { label: "Pendente", tone: "wait" },
  PROCESSING: { label: "Processando", tone: "wait" },
  DECLINED: { label: "Recusada", tone: "bad" },
  FAILED: { label: "Falhou", tone: "bad" },
  CANCELED: { label: "Cancelada", tone: "off" },
  EXPIRED: { label: "Expirada", tone: "off" },
  REFUNDED: { label: "Estornada", tone: "back" },
  PARTIALLY_REFUNDED: { label: "Estorno parcial", tone: "back" },
  CHARGEBACK: { label: "Chargeback", tone: "bad" },
};

/** Ordem fixa na barra: o que entrou, o que espera, o que voltou, o que não entrou. */
const BAR_ORDER = ["APPROVED", "PARTIALLY_REFUNDED", "PENDING", "PROCESSING", "REFUNDED", "CHARGEBACK", "DECLINED", "FAILED", "EXPIRED", "CANCELED"];

const METHOD_LABEL: Record<string, string> = { PIX: "Pix", BOLETO: "Boleto", CREDIT_CARD: "Cartão de crédito", DEBIT_CARD: "Cartão de débito" };

const PERIODS = [7, 30, 90];

const brl = (cents: number) => (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

function relativeDate(iso: string) {
  const date = new Date(iso);
  const days = Math.floor((Date.now() - date.getTime()) / 86_400_000);
  if (days <= 0) return `Hoje, ${date.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}`;
  if (days === 1) return "Ontem";
  if (days < 7) return `Há ${days} dias`;
  return date.toLocaleDateString("pt-BR", { day: "2-digit", month: "short" });
}

function change(current: number, previous: number | undefined) {
  if (previous === undefined) return null;
  if (previous === 0) return current === 0 ? { text: "igual ao período anterior", dir: "flat" } : { text: "sem base no período anterior", dir: "flat" };
  const pct = ((current - previous) / previous) * 100;
  if (Math.abs(pct) < 0.05) return { text: "igual ao período anterior", dir: "flat" };
  return { text: `${pct > 0 ? "+" : ""}${pct.toFixed(1).replace(".", ",")}% sobre o período anterior`, dir: pct > 0 ? "up" : "down" };
}

export default function DashboardPage() {
  const { accessToken, company, error: sessionError, loading: sessionLoading } = useCompanySession();
  const [summary, setSummary] = useState<DashboardSummary | null>(null);
  const [previous, setPrevious] = useState<DashboardSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [periodDays, setPeriodDays] = useState(30);
  const [attempt, setAttempt] = useState(0);
  const [series, setSeries] = useState<DashboardTimeseries | null>(null);
  const [seriesStale, setSeriesStale] = useState(false);
  const [seriesError, setSeriesError] = useState<string | null>(null);

  useEffect(() => {
    if (!company || !accessToken) return;
    let active = true;
    const to = new Date();
    const from = new Date(to.getTime() - periodDays * 86_400_000);
    const prevTo = new Date(from.getTime() - 1);
    const prevFrom = new Date(prevTo.getTime() - periodDays * 86_400_000);

    setError(null);
    // O gráfico segura o desenho anterior, apagado, até a série nova chegar.
    setSeriesStale(true);
    setSeriesError(null);
    apiClient
      .getDashboardTimeseries(company.id, accessToken, { from: from.toISOString(), to: to.toISOString() })
      .then((next) => {
        if (active) setSeries(next);
      })
      .catch((err) => {
        if (active) setSeriesError(err instanceof ApiError ? err.message : "O gráfico do período não carregou. Tente de novo em instantes.");
      })
      .finally(() => {
        if (active) setSeriesStale(false);
      });
    Promise.all([
      apiClient.getDashboardSummary(company.id, accessToken, { from: from.toISOString(), to: to.toISOString() }),
      apiClient.getDashboardSummary(company.id, accessToken, { from: prevFrom.toISOString(), to: prevTo.toISOString() }),
    ])
      .then(([current, before]) => {
        if (!active) return;
        setSummary(current);
        setPrevious(before);
      })
      .catch((err) => {
        if (active) setError(err instanceof ApiError ? err.message : "Os números do período não carregaram. Verifique a conexão e tente de novo.");
      });
    return () => {
      active = false;
    };
  }, [company, accessToken, periodDays, attempt]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);

  if (sessionLoading) return <FullScreen text="Abrindo seu painel…" />;
  if (sessionError) return <FullScreen text={sessionError} tone="error" />;
  if (!company) return <FullScreen text="Abrindo seu painel…" />;

  const companyName = company.tradeName ?? company.legalName;
  const verified = company.kybStatus === "APPROVED";

  return (
    <>
      <Nav />
      <main className="dx max-w-5xl">
        <header className="dx-head">
          <div>
            <h1>{companyName}</h1>
            <p className="dx-account">
              <span className={`dx-dot ${company.status === "ACTIVE" ? "is-ok" : "is-wait"}`} aria-hidden="true" />
              {STATUS_LABEL[company.status] ?? company.status}
              {!verified && <> — verificação da empresa {company.kybStatus === "IN_REVIEW" ? "em análise" : company.kybStatus === "REJECTED" ? "recusada" : "pendente"}</>}
            </p>
          </div>
          <div className="dx-periods" role="group" aria-label="Período dos números">
            {PERIODS.map((days) => (
              <button key={days} type="button" aria-pressed={periodDays === days} onClick={() => setPeriodDays(days)}>
                {days} dias
              </button>
            ))}
          </div>
        </header>

        {!verified && (
          <p className="dx-notice">
            {company.kybStatus === "REJECTED"
              ? "A verificação da empresa foi recusada. O painel continua acessível; fale com a Brismarp para reenviar os dados."
              : "A Brismarp está conferindo os dados da empresa. Enquanto isso, o painel e as cobranças de teste funcionam normalmente."}
          </p>
        )}

        {error ? (
          <section className="dx-error" role="alert">
            <p>{error}</p>
            <button type="button" onClick={retry}>
              Carregar de novo
            </button>
          </section>
        ) : !summary ? (
          <Skeleton />
        ) : (
          <Overview summary={summary} previous={previous} periodDays={periodDays}>
            <Performance series={series} stale={seriesStale && series !== null} error={seriesError} />
          </Overview>
        )}
      </main>
    </>
  );
}

function Overview({
  summary,
  previous,
  periodDays,
  children,
}: {
  summary: DashboardSummary;
  previous: DashboardSummary | null;
  periodDays: number;
  children: React.ReactNode;
}) {
  const volumeChange = change(summary.volumeProcessedCents, previous?.volumeProcessedCents);
  const counted = BAR_ORDER.map((status) => ({ status, count: summary.statusBreakdown.find((row) => row.status === status)?.count ?? 0 })).filter(
    (row) => row.count > 0,
  );
  const total = counted.reduce((sum, row) => sum + row.count, 0);
  const approvalPoints =
    summary.approvalRate !== null && previous?.approvalRate != null ? (summary.approvalRate - previous.approvalRate) * 100 : null;

  return (
    <>
      <section className="dx-slab" aria-labelledby="dx-balance">
        <div className="dx-balance">
          <h2 id="dx-balance">Saldo disponível</h2>
          <p className="dx-figure">{brl(summary.balance.availableCents)}</p>
          <Link href="/charges/new" className="dx-action">
            Nova cobrança
          </Link>
        </div>
        <div className="dx-slip">
          <p className="dx-slip-title">
            <span>Movimento</span>
            <span>Últimos {periodDays} dias</span>
          </p>
          <dl className="dx-slip-rows" aria-label={`Movimento dos últimos ${periodDays} dias`}>
            <div>
              <dt>Volume aprovado</dt>
              <span className="dx-dots" aria-hidden="true" />
              <dd>{brl(summary.volumeProcessedCents)}</dd>
            </div>
            {volumeChange && <p className={`dx-change is-${volumeChange.dir}`}>{volumeChange.text}</p>}
            <div>
              <dt>Taxas no período</dt>
              <span className="dx-dots" aria-hidden="true" />
              <dd>− {brl(summary.feesChargedCents)}</dd>
            </div>
            <div>
              <dt>Aguardando pagamento</dt>
              <span className="dx-dots" aria-hidden="true" />
              <dd>{brl(summary.balance.pendingCents)}</dd>
            </div>
            <p className="dx-slip-note">{summary.balance.pendingCount === 1 ? "1 cobrança em aberto" : `${summary.balance.pendingCount} cobranças em aberto`}</p>
          </dl>
          <p className="dx-slip-total">
            <span>Aprovado menos taxas</span>
            <span>{brl(summary.volumeProcessedCents - summary.feesChargedCents)}</span>
          </p>
        </div>
      </section>

      {children}

      <section className="dx-health" aria-labelledby="dx-health-title">
        <div className="dx-health-head">
          <h2 id="dx-health-title">Cobranças do período</h2>
          <p>{total === 0 ? "Nenhuma cobrança criada no período." : `${total} ${total === 1 ? "cobrança" : "cobranças"} em ${periodDays} dias`}</p>
        </div>

        {total === 0 ? (
          <div className="dx-empty">
            <p>Crie uma cobrança por Pix, boleto ou cartão e acompanhe aqui como cada uma termina.</p>
            <Link href="/charges/new">Criar a primeira cobrança</Link>
          </div>
        ) : (
          <>
            <div className="dx-bar" role="img" aria-label={counted.map((row) => `${CHARGE_STATUS[row.status]?.label ?? row.status}: ${row.count}`).join(", ")}>
              {counted.map((row) => (
                <span key={row.status} className={`tone-${CHARGE_STATUS[row.status]?.tone ?? "off"}`} style={{ flexGrow: row.count }} />
              ))}
            </div>
            <ul className="dx-legend">
              {counted.map((row) => (
                <li key={row.status}>
                  <span className={`dx-swatch tone-${CHARGE_STATUS[row.status]?.tone ?? "off"}`} aria-hidden="true" />
                  {CHARGE_STATUS[row.status]?.label ?? row.status}
                  <strong>{row.count}</strong>
                  <em>{Math.round((row.count / total) * 100)}%</em>
                </li>
              ))}
            </ul>
          </>
        )}

        <dl className="dx-facts">
          <div>
            <dt>Aprovação</dt>
            <dd>{summary.approvalRate === null ? "—" : `${(summary.approvalRate * 100).toFixed(1).replace(".", ",")}%`}</dd>
            <p>
              {approvalPoints === null
                ? "aprovadas sobre aprovadas e recusadas"
                : `${approvalPoints > 0 ? "+" : ""}${approvalPoints.toFixed(1).replace(".", ",")} ponto${Math.abs(approvalPoints) >= 2 ? "s" : ""} sobre o período anterior`}
            </p>
          </div>
          <div>
            <dt>Estornos</dt>
            <dd>{summary.refundCount}</dd>
            <p>{change(summary.refundCount, previous?.refundCount)?.text ?? "no período"}</p>
          </div>
          <div>
            <dt>Chargebacks</dt>
            <dd className={summary.chargebackCount > 0 ? "is-alert" : undefined}>{summary.chargebackCount}</dd>
            <p>{summary.chargebackCount > 0 ? "abra a cobrança para ver a disputa" : "nenhuma disputa aberta no período"}</p>
          </div>
        </dl>
      </section>

      <section className="dx-activity" aria-labelledby="dx-activity-title">
        <div className="dx-activity-head">
          <h2 id="dx-activity-title">Atividade recente</h2>
          <Link href="/charges">Todas as cobranças</Link>
        </div>
        {summary.recentCharges.length === 0 ? (
          <p className="dx-muted">As cobranças criadas aparecem aqui, da mais nova para a mais antiga.</p>
        ) : (
          <ol className="dx-rows">
            {summary.recentCharges.map((charge) => {
              const status = CHARGE_STATUS[charge.status] ?? { label: charge.status, tone: "off" };
              return (
                <li key={charge.id}>
                  <Link href={`/charges/${charge.id}`}>
                    <span className="dx-who">
                      <strong>{charge.customerName ?? "Cliente sem nome"}</strong>
                      <span>{METHOD_LABEL[charge.method] ?? charge.method}</span>
                    </span>
                    <span className={`dx-status tone-${status.tone}`}>{status.label}</span>
                    <span className="dx-when">{relativeDate(charge.createdAt)}</span>
                    <span className="dx-amount">{brl(charge.amountCents)}</span>
                  </Link>
                </li>
              );
            })}
          </ol>
        )}
      </section>
    </>
  );
}

function Skeleton() {
  return (
    <div aria-busy="true" aria-label="Carregando os números do período">
      <div className="dx-slab dx-skeleton" />
      <div className="dx-skeleton dx-skeleton-row" />
      <div className="dx-skeleton dx-skeleton-row" />
    </div>
  );
}

function FullScreen({ text, tone }: { text: string; tone?: "error" }) {
  return (
    <main className="min-h-screen flex items-center justify-center px-4">
      <p className={`text-sm ${tone === "error" ? "text-red-700" : "text-brand-600"}`}>{text}</p>
    </main>
  );
}
