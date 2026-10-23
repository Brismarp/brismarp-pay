"use client";

import { useId, useMemo, useState, type ReactNode } from "react";

type Method = "PIX" | "BOLETO" | "CREDIT_CARD";

const METHODS: { id: Method; label: string }[] = [
  { id: "PIX", label: "Pix" },
  { id: "BOLETO", label: "Boleto" },
  { id: "CREDIT_CARD", label: "Cartão" },
];

const IDEMPOTENCY_KEY = "pedido-1042";
const MIN_CENTS = 500; // a API recusa cobranças abaixo de R$ 5,00
const MAX_INSTALLMENTS = 12;

const brl = (cents: number) =>
  (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

/** "129,90" ou "129.90" ou "1.290,00" → centavos. */
function parseCents(input: string): number | null {
  const clean = input.replace(/[^\d,.]/g, "");
  if (!clean) return null;
  const normalized = clean.includes(",") ? clean.replace(/\./g, "").replace(",", ".") : clean;
  const value = Number(normalized);
  if (!Number.isFinite(value)) return null;
  return Math.round(value * 100);
}

type Row = { what: string; value: string };
type Group = { title: string; rows: Row[] };

/** O ciclo real de uma cobrança na Brismarp Pay, por meio de pagamento. */
function lifecycle(method: Method, cents: number, installments: number): Group[] {
  const created: Row = { what: "Cobrança registrada", value: "PROCESSING" };
  const credit: Row = { what: "Crédito lançado no extrato", value: `+ ${brl(cents)}` };
  const later: Group = {
    title: "Se precisar desfazer",
    rows: [{ what: "Estorno entra como nova linha", value: "REFUNDED" }],
  };

  if (method === "CREDIT_CARD") {
    const each = Math.round(cents / installments);
    return [
      {
        title: "Agora",
        rows: [
          created,
          { what: "Fatura do cartão gerada", value: "PENDING" },
          ...(installments > 1 ? [{ what: `Em ${installments} parcelas`, value: `${installments} × ${brl(each)}` }] : []),
        ],
      },
      { title: "Quando o cliente paga", rows: [{ what: "Pagamento confirmado", value: "APPROVED" }, credit] },
      later,
    ];
  }

  const issued: Row =
    method === "PIX"
      ? { what: "QR Code e copia e cola", value: "PENDING" }
      : { what: "Boleto e link da fatura", value: "PENDING" };
  return [
    { title: "Agora", rows: [created, issued] },
    { title: "Quando o cliente paga", rows: [{ what: "Pagamento confirmado", value: "APPROVED" }, credit] },
    { title: "Se não for pago no prazo", rows: [{ what: "Cobrança expira, nada é lançado", value: "EXPIRED" }] },
    later,
  ];
}

export function ChargeSlip({ intro }: { intro?: ReactNode }) {
  const [method, setMethod] = useState<Method>("PIX");
  const [amount, setAmount] = useState("129,00");
  const [installments, setInstallments] = useState(1);
  const [sends, setSends] = useState(1);
  const ids = useId();

  const cents = parseCents(amount);
  const valid = cents !== null && cents >= MIN_CENTS;
  const shownCents = valid ? cents : 12900;
  const effectiveInstallments = method === "CREDIT_CARD" ? installments : 1;

  const groups = useMemo(
    () => lifecycle(method, shownCents, effectiveInstallments),
    [method, shownCents, effectiveInstallments],
  );

  const body = {
    method,
    amountCents: shownCents,
    customerId: "<UUID_DO_CLIENTE>",
    ...(effectiveInstallments > 1 ? { installments: effectiveInstallments } : {}),
    idempotencyKey: IDEMPOTENCY_KEY,
  };
  const request = `curl -X POST "$API_URL/v1/companies/$COMPANY_ID/charges" \\
  -H "X-Api-Key: $API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '${JSON.stringify(body, null, 2).replace(/\n/g, "\n  ")}'`;

  // Uma mudança de método ou valor é uma cobrança nova: o recibo reimprime e o contador zera.
  const restart = () => setSends(1);

  return (
    <div className="slip-live">
      <div className="slip-side">
      {intro && <div className="slip-intro">{intro}</div>}
      <form className="slip-controls" onSubmit={(e) => e.preventDefault()} aria-label="Monte uma cobrança de exemplo">
        <fieldset className="slip-methods">
          <legend className="sr-only">Meio de pagamento</legend>
          {METHODS.map((m) => (
            <label key={m.id} className="slip-method">
              <input
                type="radio"
                name={`${ids}-method`}
                value={m.id}
                checked={method === m.id}
                onChange={() => {
                  setMethod(m.id);
                  restart();
                }}
              />
              <span>{m.label}</span>
            </label>
          ))}
        </fieldset>
        <div className="slip-fields">
          <label className="slip-field">
            <span>Valor em reais</span>
            <input
              inputMode="decimal"
              value={amount}
              onChange={(e) => {
                setAmount(e.target.value);
                restart();
              }}
              aria-invalid={!valid}
              aria-describedby={`${ids}-hint`}
            />
          </label>
          {method === "CREDIT_CARD" && (
            <label className="slip-field">
              <span>Parcelas</span>
              <select
                value={installments}
                onChange={(e) => {
                  setInstallments(Number(e.target.value));
                  restart();
                }}
              >
                {Array.from({ length: MAX_INSTALLMENTS }, (_, i) => i + 1).map((n) => (
                  <option key={n} value={n}>
                    {n === 1 ? "À vista" : `${n} vezes`}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
        <p id={`${ids}-hint`} className="slip-hint" aria-live="polite">
          {valid ? "A partir de R$ 5,00, como na API." : "O valor mínimo é R$ 5,00. O recibo mostra R$ 129,00 até lá."}
        </p>
        <button type="button" className="button" onClick={() => setSends((n) => n + 1)}>
          Enviar de novo com a mesma chave
        </button>
      </form>

      <pre className="slip-code" aria-label="A mesma cobrança, como requisição à API">
        <code>{request}</code>
      </pre>
      </div>

      <div className="slip" aria-live="polite">
        <p className="slip-title">
          Cobrança {IDEMPOTENCY_KEY}
          <span>{brl(shownCents)}</span>
        </p>
        {groups.map((group, g) => (
          <div className="slip-group" key={`${method}-${group.title}`} style={{ ["--i" as string]: g }}>
            <p className="slip-when">{group.title}</p>
            {group.rows.map((row) => (
              <p className="slip-row" key={row.what}>
                <span>{row.what}</span>
                <span className="slip-dots" aria-hidden="true" />
                <span>{row.value}</span>
              </p>
            ))}
          </div>
        ))}
        {sends > 1 && (
          <div className="slip-group slip-replay" key={`replay-${sends}`}>
            <p className="slip-when">Reenviada {sends - 1 === 1 ? "1 vez" : `${sends - 1} vezes`} com a mesma chave</p>
            <p className="slip-row">
              <span>A API devolve a mesma cobrança</span>
              <span className="slip-dots" aria-hidden="true" />
              <span>0 duplicatas</span>
            </p>
          </div>
        )}
        <p className="slip-total">
          <span>Cobranças criadas</span>
          <span>1 de {sends} {sends === 1 ? "envio" : "envios"}</span>
        </p>
      </div>
    </div>
  );
}
