"use client";

import { useEffect, useRef, useState } from "react";

/**
 * Fragmentos das telas que existem hoje no painel (apps/web), com dados de exemplo.
 * Cada um é recortado como uma fotografia: tamanho real, um item selecionado.
 */
const PANELS = [
  {
    id: "nova",
    name: "Nova cobrança",
    lines: "Cliente, meio, valor e chave de idempotência. Pix, boleto ou cartão em até 12 vezes.",
    body: (
      <div className="ui-card">
        <p className="ui-title">Nova cobrança</p>
        <div className="ui-field">
          <span>Cliente</span>
          <strong>Atlântico Distribuidora Ltda</strong>
        </div>
        <div className="ui-seg" role="presentation">
          <span className="is-on">Pix</span>
          <span>Boleto</span>
          <span>Cartão</span>
        </div>
        <div className="ui-field">
          <span>Valor</span>
          <strong>R$ 129,00</strong>
        </div>
        <div className="ui-field">
          <span>Chave de idempotência</span>
          <strong>pedido-1042</strong>
        </div>
        <span className="ui-button">Criar cobrança</span>
      </div>
    ),
  },
  {
    id: "detalhe",
    name: "Linha do tempo",
    lines: "Cada mudança de status vira uma linha nova, com hora e origem. Nada é reescrito.",
    body: (
      <div className="ui-card">
        <p className="ui-title">
          R$ 129,00 <em className="ui-badge is-ok">Aprovada</em>
        </p>
        <p className="ui-sub">Pix · Atlântico Distribuidora Ltda</p>
        <ol className="ui-timeline">
          <li>
            <strong>Criada como PROCESSING</strong>
            <span>15/10 09:12 · Você</span>
          </li>
          <li>
            <strong>PROCESSING → PENDING</strong>
            <span>15/10 09:12 · Processador</span>
          </li>
          <li className="is-on">
            <strong>PENDING → APPROVED</strong>
            <span>15/10 09:15 · Webhook</span>
          </li>
        </ol>
        <span className="ui-button is-quiet">Estornar</span>
      </div>
    ),
  },
  {
    id: "extrato",
    name: "Extrato",
    lines: "O saldo nunca é digitado. É sempre o resultado do último lançamento.",
    body: (
      <div className="ui-card">
        <p className="ui-title">Extrato</p>
        <p className="ui-sub">Saldo atual R$ 1.871,00</p>
        <table className="ui-table">
          <thead>
            <tr>
              <th>Data</th>
              <th>Lançamento</th>
              <th>Valor</th>
              <th>Saldo</th>
            </tr>
          </thead>
          <tbody>
            <tr className="is-on">
              <td>15/10</td>
              <td>Cobrança aprovada</td>
              <td>+129,00</td>
              <td>1.871,00</td>
            </tr>
            <tr>
              <td>15/10</td>
              <td>Cobrança aprovada</td>
              <td>+480,00</td>
              <td>1.742,00</td>
            </tr>
            <tr>
              <td>14/10</td>
              <td>Estorno</td>
              <td>−129,00</td>
              <td>1.262,00</td>
            </tr>
          </tbody>
        </table>
      </div>
    ),
  },
  {
    id: "clientes",
    name: "Clientes",
    lines: "Busca por nome, documento ou e-mail, e o histórico de cobranças de cada um.",
    body: (
      <div className="ui-card">
        <p className="ui-title">Clientes</p>
        <div className="ui-search">atlântico</div>
        <ul className="ui-list">
          <li className="is-on">
            <strong>Atlântico Distribuidora Ltda</strong>
            <span>12.345.678/0001-90 · 14 cobranças</span>
          </li>
          <li>
            <strong>Atlântico Serviços ME</strong>
            <span>98.765.432/0001-10 · 3 cobranças</span>
          </li>
        </ul>
        <p className="ui-sub">2 de 48 clientes</p>
      </div>
    ),
  },
  {
    id: "chaves",
    name: "Chaves de API",
    lines: "Cada chave tem escopos. A chave completa aparece uma vez só, na hora de gerar.",
    body: (
      <div className="ui-card">
        <p className="ui-title">Chaves de API</p>
        <ul className="ui-list">
          <li className="is-on">
            <strong>
              Loja online <em className="ui-badge">Produção</em>
            </strong>
            <span>Ver cobranças · Criar e alterar cobranças · Ver clientes</span>
          </li>
          <li>
            <strong>
              Testes <em className="ui-badge is-soft">Sandbox</em>
            </strong>
            <span>Todos os escopos · usada há 2 dias</span>
          </li>
        </ul>
        <span className="ui-button">Gerar chave</span>
      </div>
    ),
  },
  {
    id: "visao",
    name: "Visão geral",
    lines: "Volume, aprovação, estornos e saldo do período, calculados direto das cobranças.",
    body: (
      <div className="ui-card">
        <p className="ui-title">Visão geral</p>
        <p className="ui-sub">Últimos 30 dias</p>
        <dl className="ui-metrics">
          <div className="is-on">
            <dt>Volume aprovado</dt>
            <dd>R$ 12.480,00</dd>
          </div>
          <div>
            <dt>Cobranças</dt>
            <dd>96</dd>
          </div>
          <div>
            <dt>Taxa de aprovação</dt>
            <dd>94%</dd>
          </div>
          <div>
            <dt>Estornos</dt>
            <dd>2</dd>
          </div>
        </dl>
      </div>
    ),
  },
];

export function PanelRow() {
  const [active, setActive] = useState(0);
  const rowRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const row = rowRef.current;
    if (!row || !("IntersectionObserver" in window)) return;
    const io = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) setActive(Number((entry.target as HTMLElement).dataset.index));
        }
      },
      { root: row, threshold: 0.6 },
    );
    row.querySelectorAll("[data-index]").forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, []);

  const go = (delta: number) => {
    const row = rowRef.current;
    const next = Math.min(PANELS.length - 1, Math.max(0, active + delta));
    row?.querySelector<HTMLElement>(`[data-index="${next}"]`)?.scrollIntoView({ behavior: "smooth", inline: "center", block: "nearest" });
  };

  const current = PANELS[active];
  return (
    <div className="showcase">
      <div className="showcase-row" ref={rowRef} tabIndex={0} aria-label="Telas do painel, role para o lado">
        {PANELS.map((panel, index) => (
          <figure
            key={panel.id}
            className={`showcase-panel${index === active ? " is-lit" : ""}`}
            data-index={index}
            aria-label={`${panel.name}: ${panel.lines}`}
          >
            <div data-ui>{panel.body}</div>
          </figure>
        ))}
      </div>
      <div className="showcase-caption" aria-live="polite">
        <p className="showcase-name">{current.name}</p>
        <p>{current.lines}</p>
        <div className="showcase-nav">
          <button type="button" onClick={() => go(-1)} disabled={active === 0} aria-label="Tela anterior">
            ←
          </button>
          <button type="button" onClick={() => go(1)} disabled={active === PANELS.length - 1} aria-label="Próxima tela">
            →
          </button>
        </div>
      </div>
    </div>
  );
}
