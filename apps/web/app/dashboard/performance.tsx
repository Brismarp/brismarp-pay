"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { DashboardTimeseries } from "@/lib/api-client";

type Day = DashboardTimeseries["days"][number];
type Metric = "volume" | "count";

const METHOD_LABEL: Record<string, string> = { PIX: "Pix", BOLETO: "Boleto", CREDIT_CARD: "Cartão de crédito", DEBIT_CARD: "Cartão de débito" };

const brl = (cents: number) => (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const brlCompact = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL", notation: "compact", maximumFractionDigits: 1 });
const countCompact = new Intl.NumberFormat("pt-BR", { notation: "compact", maximumFractionDigits: 1 });
const shortDate = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
const longDate = (iso: string) =>
  new Date(`${iso}T12:00:00Z`).toLocaleDateString("pt-BR", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });

const METRICS: Record<Metric, { label: string; value: (d: Day) => number; tick: (v: number) => string; full: (v: number) => string }> = {
  volume: { label: "Volume aprovado", value: (d) => d.approvedCents, tick: (v) => brlCompact.format(v / 100), full: brl },
  count: {
    label: "Cobranças aprovadas",
    value: (d) => d.approvedCount,
    tick: (v) => countCompact.format(v),
    full: (v) => (v === 1 ? "1 cobrança" : `${v.toLocaleString("pt-BR")} cobranças`),
  },
};

/** Passo "redondo" do eixo (1, 2 ou 5 vezes uma potência de dez), para no máximo 4 faixas. */
function niceStep(peak: number, minStep: number) {
  const raw = Math.max(peak / 4, minStep);
  const power = 10 ** Math.floor(Math.log10(raw));
  return ([1, 2, 5, 10].find((m) => m * power >= raw) ?? 10) * power;
}

function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => setWidth(Math.floor(entry.contentRect.width)));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return [ref, width] as const;
}

/** Coluna com o topo arredondado (4px) e a base reta, crescendo da linha zero. */
function columnPath(x: number, y: number, w: number, h: number) {
  const r = Math.min(4, w / 2, h);
  return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
}

const PLOT_TOP = 22;
const PLOT_HEIGHT = 200;
const AXIS_BAND = 28;
const LEFT = 64;

function DailyColumns({ days, metric }: { days: Day[]; metric: Metric }) {
  const [wrapRef, width] = useWidth<HTMLDivElement>();
  const [active, setActive] = useState<number | null>(null);
  const tipId = useId();
  const spec = METRICS[metric];
  const values = days.map(spec.value);
  const peak = Math.max(0, ...values);
  // Volume em centavos: o menor passo é R$ 1; contagem: 1 cobrança.
  const step = niceStep(peak, metric === "volume" ? 100 : 1);
  const top = Math.max(step, Math.ceil(peak / step) * step);
  const ticks = Array.from({ length: Math.round(top / step) + 1 }, (_, i) => i * step);
  const plotW = Math.max(0, width - LEFT - 4);
  const band = days.length ? plotW / days.length : 0;
  const barW = Math.min(24, Math.max(1, band - 2));
  const y = (v: number) => PLOT_TOP + PLOT_HEIGHT - (v / top) * PLOT_HEIGHT;
  const xCenter = (i: number) => LEFT + i * band + band / 2;
  const labelStep = Math.max(1, Math.ceil(days.length / 6));
  const peakIndex = peak > 0 ? values.indexOf(peak) : -1;

  function onKeyDown(event: React.KeyboardEvent) {
    if (!days.length) return;
    const current = active ?? days.length - 1;
    const next = event.key === "ArrowLeft" ? current - 1 : event.key === "ArrowRight" ? current + 1 : event.key === "Home" ? 0 : event.key === "End" ? days.length - 1 : null;
    if (next === null) return;
    event.preventDefault();
    setActive(Math.min(days.length - 1, Math.max(0, next)));
  }

  const activeDay = active !== null ? days[active] : null;
  const tipLeft = active !== null ? Math.min(Math.max(xCenter(active), 110), Math.max(110, width - 110)) : 0;

  return (
    <div className="dx-columns" ref={wrapRef}>
      {width > 0 && (
        <svg
          width={width}
          height={PLOT_TOP + PLOT_HEIGHT + AXIS_BAND}
          tabIndex={0}
          role="img"
          aria-label={`${spec.label} por dia. Use as setas para ler cada dia.`}
          aria-describedby={activeDay ? tipId : undefined}
          onKeyDown={onKeyDown}
          onFocus={() => setActive((a) => a ?? days.length - 1)}
          onBlur={() => setActive(null)}
          onPointerLeave={() => setActive(null)}
        >
          {ticks.map((tick) => (
            <g key={tick}>
              <line className="dx-grid" x1={LEFT} x2={LEFT + plotW} y1={y(tick)} y2={y(tick)} />
              <text className="dx-tick" x={LEFT - 10} y={y(tick)} dy="0.32em" textAnchor="end">
                {spec.tick(tick)}
              </text>
            </g>
          ))}
          {days.map((day, i) => {
            const v = values[i];
            const h = (v / top) * PLOT_HEIGHT;
            return (
              <g key={day.date}>
                {h > 0 && (
                  <path className={`dx-col${active === i ? " is-active" : ""}`} d={columnPath(xCenter(i) - barW / 2, y(v), barW, h)} />
                )}
                {(i % labelStep === 0 || i === days.length - 1) && (i === days.length - 1 || days.length - 1 - i >= labelStep / 2) && (
                  <text className="dx-tick" x={xCenter(i)} y={PLOT_TOP + PLOT_HEIGHT + 18} textAnchor="middle">
                    {shortDate(day.date)}
                  </text>
                )}
                <rect
                  className="dx-hit"
                  x={LEFT + i * band}
                  y={PLOT_TOP}
                  width={band}
                  height={PLOT_HEIGHT}
                  onPointerEnter={() => setActive(i)}
                />
              </g>
            );
          })}
          {peakIndex >= 0 && active === null && (
            <text
              className="dx-peak"
              x={xCenter(peakIndex)}
              y={y(peak) - 8}
              textAnchor={xCenter(peakIndex) > LEFT + plotW - 60 ? "end" : xCenter(peakIndex) < LEFT + 60 ? "start" : "middle"}
            >
              {spec.tick(peak)}
            </text>
          )}
        </svg>
      )}
      {activeDay && (
        <div className="dx-tip" id={tipId} role="status" style={{ left: tipLeft }}>
          <strong>{spec.full(spec.value(activeDay))}</strong>
          <span>{longDate(activeDay.date)}</span>
          <span>
            {activeDay.approvedCount} de {activeDay.createdCount} {activeDay.createdCount === 1 ? "cobrança aprovada" : "cobranças aprovadas"}
            {activeDay.declinedCount > 0 && `, ${activeDay.declinedCount} recusada${activeDay.declinedCount === 1 ? "" : "s"}`}
          </span>
        </div>
      )}
    </div>
  );
}

export function Performance({ series, stale, error }: { series: DashboardTimeseries | null; stale: boolean; error: string | null }) {
  const [metric, setMetric] = useState<Metric>("volume");
  const totals = useMemo(() => {
    const days = series?.days ?? [];
    return {
      volume: days.reduce((sum, d) => sum + d.approvedCents, 0),
      approved: days.reduce((sum, d) => sum + d.approvedCount, 0),
      active: days.filter((d) => d.approvedCount > 0).length,
    };
  }, [series]);
  const methodTotal = (series?.byMethod ?? []).reduce((sum, m) => sum + m.approvedCents, 0);
  const methodPeak = Math.max(0, ...(series?.byMethod ?? []).map((m) => m.approvedCents));

  return (
    <section className={`dx-perf${stale ? " is-stale" : ""}`} aria-labelledby="dx-perf-title" aria-busy={stale}>
      <div className="dx-perf-head">
        <h2 id="dx-perf-title">Desempenho</h2>
        <div className="dx-metric" role="group" aria-label="O que o gráfico mostra">
          {(Object.keys(METRICS) as Metric[]).map((key) => (
            <button key={key} type="button" aria-pressed={metric === key} onClick={() => setMetric(key)}>
              {METRICS[key].label}
            </button>
          ))}
        </div>
      </div>

      {error ? (
        <p className="dx-muted">{error}</p>
      ) : !series ? (
        <div className="dx-skeleton dx-skeleton-row" />
      ) : (
        <div className="dx-perf-grid">
          <figure className="dx-chart">
            <figcaption>
              <strong>{METRICS[metric].label} por dia</strong>
              <span>
                {metric === "volume" ? brl(totals.volume) : METRICS.count.full(totals.approved)} em {series.days.length} dias
                {totals.active > 0 && `, com vendas em ${totals.active}`}
              </span>
            </figcaption>
            <DailyColumns days={series.days} metric={metric} />
            <details className="dx-table-view">
              <summary>Ver os números dia a dia</summary>
              <div className="dx-table-scroll paper">
                <table>
                  <thead>
                    <tr>
                      <th scope="col">Dia</th>
                      <th scope="col">Volume aprovado</th>
                      <th scope="col">Aprovadas</th>
                      <th scope="col">Criadas</th>
                      <th scope="col">Recusadas</th>
                    </tr>
                  </thead>
                  <tbody>
                    {[...series.days].reverse().map((d) => (
                      <tr key={d.date}>
                        <th scope="row">{longDate(d.date)}</th>
                        <td>{brl(d.approvedCents)}</td>
                        <td>{d.approvedCount}</td>
                        <td>{d.createdCount}</td>
                        <td>{d.declinedCount}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </details>
          </figure>

          <figure className="dx-methods">
            <figcaption>
              <strong>Volume aprovado por meio</strong>
              <span>Onde o dinheiro do período entrou</span>
            </figcaption>
            {methodTotal === 0 ? (
              <p className="dx-muted">Nenhuma cobrança aprovada no período.</p>
            ) : (
              <ul>
                {series.byMethod.map((m) => (
                  <li key={m.method}>
                    <span className="dx-method-name">{METHOD_LABEL[m.method] ?? m.method}</span>
                    <span className="dx-method-track" aria-hidden="true">
                      <span style={{ width: `${Math.max(1.5, (m.approvedCents / methodPeak) * 100)}%` }} />
                    </span>
                    <span className="dx-method-value">
                      {brl(m.approvedCents)}
                      <em>
                        {Math.round((m.approvedCents / methodTotal) * 100)}% do volume, {m.approvedCount} {m.approvedCount === 1 ? "cobrança" : "cobranças"}
                      </em>
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </figure>
        </div>
      )}
    </section>
  );
}
