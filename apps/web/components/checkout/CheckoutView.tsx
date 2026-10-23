'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { ApiError, CheckoutMethod, CheckoutOrderResult, publicCheckout, PublicCheckout } from '@/lib/api-client';
import './checkout.css';

const brl = (cents: number) => (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const METHOD_LABEL: Record<CheckoutMethod, string> = { PIX: 'Pix', CREDIT_CARD: 'Cartão de crédito', BOLETO: 'Boleto' };
const ORDER: CheckoutMethod[] = ['PIX', 'CREDIT_CARD', 'BOLETO'];

/** Texto escuro ou claro sobre a cor da marca, pelo contraste. */
function inkFor(hex: string) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.4 ? '#172a25' : '#ffffff';
}

const digits = (v: string) => v.replace(/\D/g, '');
const groupCard = (v: string) => digits(v).slice(0, 19).replace(/(\d{4})(?=\d)/g, '$1 ');
const maskExpiry = (v: string) => {
  const d = digits(v).slice(0, 4);
  return d.length > 2 ? `${d.slice(0, 2)}/${d.slice(2)}` : d;
};

type Buyer = { name: string; email: string; document: string; phone: string };
type Card = { number: string; holderName: string; expiry: string; cvv: string; postalCode: string; addressNumber: string };

export function CheckoutView({ config, preview = false }: { config: PublicCheckout; preview?: boolean }) {
  const methodKey = config.methods.join(",");
  const methods = useMemo(() => ORDER.filter((m) => methodKey.split(",").includes(m)), [methodKey]);
  const [method, setMethod] = useState<CheckoutMethod>(methods[0] ?? 'PIX');
  const [buyer, setBuyer] = useState<Buyer>({ name: '', email: '', document: '', phone: '' });
  const [card, setCard] = useState<Card>({ number: '', holderName: '', expiry: '', cvv: '', postalCode: '', addressNumber: '' });
  const [installments, setInstallments] = useState(1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [order, setOrder] = useState<CheckoutOrderResult | null>(null);
  const [copied, setCopied] = useState(false);
  const tokenRef = useRef<string | null>(null);
  const refCode = useRef<string | undefined>(undefined);

  useEffect(() => {
    if (!methods.includes(method) && methods[0]) setMethod(methods[0]);
  }, [methods, method]);

  useEffect(() => {
    const ref = new URLSearchParams(window.location.search).get('ref');
    if (ref && /^[a-z0-9]{6,32}$/i.test(ref)) refCode.current = ref;
  }, []);

  // Pix e boleto: acompanha o pedido até ser pago (até 30 minutos com a página aberta).
  useEffect(() => {
    if (!order || preview || !tokenRef.current || !['PENDING', 'PROCESSING'].includes(order.status)) return;
    const started = Date.now();
    const timer = setInterval(async () => {
      if (Date.now() - started > 30 * 60_000) return clearInterval(timer);
      try {
        const next = await publicCheckout.getOrder(order.orderId, tokenRef.current!);
        if (next.status !== order.status) setOrder(next);
      } catch {
        // falha de rede passageira: tenta na próxima volta
      }
    }, 4000);
    return () => clearInterval(timer);
  }, [order, preview]);

  useEffect(() => {
    if (order?.status === 'APPROVED' && order.successUrl) {
      const t = setTimeout(() => window.location.assign(order.successUrl!), 3500);
      return () => clearTimeout(t);
    }
  }, [order]);

  const askPhone = config.collectPhone || method === 'CREDIT_CARD';
  const accent = config.accentColor;
  const style = { '--co-accent': accent, '--co-accent-ink': inkFor(accent) } as React.CSSProperties;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (preview) return;
    setBusy(true);
    setError(null);
    try {
      const [expiryMonth, expiryYear] = card.expiry.split('/');
      const result = await publicCheckout.createOrder(config.slug, {
        idempotencyKey: crypto.randomUUID(),
        method,
        installments: method === 'CREDIT_CARD' ? installments : undefined,
        ref: refCode.current,
        buyer: { ...buyer, phone: askPhone ? buyer.phone : undefined },
        card:
          method === 'CREDIT_CARD'
            ? { number: card.number, holderName: card.holderName, expiryMonth: expiryMonth ?? '', expiryYear: expiryYear ?? '', cvv: card.cvv, postalCode: card.postalCode, addressNumber: card.addressNumber }
            : undefined,
      });
      tokenRef.current = result.token;
      // O cartão não fica na tela depois do envio, aprovado ou não.
      setCard((c) => ({ ...c, number: '', cvv: '', expiry: '' }));
      if (['DECLINED', 'FAILED'].includes(result.status)) setError(result.failureMessage ?? 'Pagamento não aprovado.');
      else setOrder(result);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Sem conexão com o pagamento. Confira a internet e tente de novo.');
    } finally {
      setBusy(false);
    }
  }

  const field = (key: keyof Buyer) => ({
    value: buyer[key],
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => setBuyer((b) => ({ ...b, [key]: e.target.value })),
    disabled: preview || busy,
  });
  const cardField = (key: keyof Card, mask?: (v: string) => string) => ({
    value: card[key],
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => setCard((c) => ({ ...c, [key]: mask ? mask(e.target.value) : e.target.value })),
    disabled: preview || busy,
  });

  return (
    <div className="co paper" style={style}>
      <header className="co-top">
        {config.logoUrl ? (
          // Logotipo hospedado pelo vendedor (https), fora da otimização de imagens do Next.
          <img src={config.logoUrl} alt={config.sellerName} className="co-logo" referrerPolicy="no-referrer" />
        ) : (
          <span className="co-seller">{config.sellerName}</span>
        )}
        <span className="co-secure">Pagamento seguro</span>
      </header>

      <div className="co-grid">
        <section className="co-product" aria-labelledby="co-title">
          {(config.bannerUrl || config.coverUrl) && (
            <img src={(config.bannerUrl || config.coverUrl)!} alt="" className="co-banner" referrerPolicy="no-referrer" />
          )}
          <p className="co-category">{config.category}</p>
          <h1 id="co-title" className="co-title">
            {config.headline || config.productName}
          </h1>
          {config.subheadline && <p className="co-sub">{config.subheadline}</p>}
          {config.headline && <p className="co-name">{config.productName}</p>}
          <p className="co-desc">{config.description}</p>
          {config.guaranteeText && <p className="co-guarantee">{config.guaranteeText}</p>}
        </section>

        <section className="co-pay" aria-label="Pagamento">
          <div className="co-price">
            <span>Total</span>
            <strong>{brl(config.priceCents)}</strong>
          </div>

          {order?.status === 'APPROVED' ? (
            <div className="co-done" role="status">
              <strong>Pagamento aprovado</strong>
              <p>O pagamento foi confirmado e {config.sellerName} já foi avisado.{order.successUrl && ' Você será levado à página de acesso.'}</p>
            </div>
          ) : order && order.method === 'PIX' ? (
            <div className="co-waiting">
              <strong>Pague com Pix para concluir</strong>
              {order.pix?.qrCodeImage && <img src={`data:image/png;base64,${order.pix.qrCodeImage}`} alt="QR Code do Pix" className="co-qr" />}
              {order.pix?.copyPaste ? (
                <>
                  <p className="co-copy">{order.pix.copyPaste}</p>
                  <button
                    type="button"
                    className="co-button"
                    onClick={() => navigator.clipboard.writeText(order.pix!.copyPaste!).then(() => setCopied(true))}
                  >
                    {copied ? 'Código copiado' : 'Copiar código Pix'}
                  </button>
                </>
              ) : (
                <p>O código Pix aparece aqui assim que o processador gerar.</p>
              )}
              <p className="co-hint" aria-live="polite">Aguardando o pagamento. Esta página atualiza sozinha.</p>
            </div>
          ) : order && order.method === 'BOLETO' ? (
            <div className="co-waiting">
              <strong>Boleto gerado</strong>
              {order.boletoUrl ? (
                <a href={order.boletoUrl} target="_blank" rel="noopener noreferrer" className="co-button">
                  Abrir boleto
                </a>
              ) : (
                <p>O link do boleto aparece aqui assim que o processador gerar.</p>
              )}
              <p className="co-hint">A compensação leva até 3 dias úteis. Guarde o boleto até o pagamento.</p>
            </div>
          ) : (
            <form onSubmit={submit} className="co-form">
              {methods.length > 1 && (
                <fieldset className="co-methods">
                  <legend className="co-legend">Forma de pagamento</legend>
                  {methods.map((m) => (
                    <label key={m} className={method === m ? 'is-on' : ''}>
                      <input type="radio" name="method" value={m} checked={method === m} onChange={() => setMethod(m)} disabled={preview || busy} />
                      {METHOD_LABEL[m]}
                    </label>
                  ))}
                </fieldset>
              )}

              <label className="co-field">
                Nome completo
                <input required autoComplete="name" {...field('name')} />
              </label>
              <label className="co-field">
                E-mail
                <input required type="email" autoComplete="email" {...field('email')} />
              </label>
              <div className="co-row">
                <label className="co-field">
                  CPF ou CNPJ
                  <input required inputMode="numeric" {...field('document')} />
                </label>
                {askPhone && (
                  <label className="co-field">
                    Celular com DDD
                    <input required type="tel" autoComplete="tel-national" {...field('phone')} />
                  </label>
                )}
              </div>

              {method === 'CREDIT_CARD' && (
                <div className="co-card">
                  <label className="co-field">
                    Número do cartão
                    <input required inputMode="numeric" autoComplete="cc-number" placeholder="0000 0000 0000 0000" {...cardField('number', groupCard)} />
                  </label>
                  <label className="co-field">
                    Nome impresso no cartão
                    <input required autoComplete="cc-name" {...cardField('holderName')} />
                  </label>
                  <div className="co-row">
                    <label className="co-field">
                      Validade
                      <input required inputMode="numeric" autoComplete="cc-exp" placeholder="MM/AA" {...cardField('expiry', maskExpiry)} />
                    </label>
                    <label className="co-field">
                      CVV
                      <input required inputMode="numeric" autoComplete="cc-csc" maxLength={4} {...cardField('cvv', (v) => digits(v).slice(0, 4))} />
                    </label>
                  </div>
                  {config.maxInstallments > 1 && (
                    <label className="co-field">
                      Parcelas
                      <select value={installments} onChange={(e) => setInstallments(Number(e.target.value))} disabled={preview || busy}>
                        {Array.from({ length: config.maxInstallments }, (_, i) => i + 1).map((n) => (
                          <option key={n} value={n}>
                            {n}x de {brl(Math.round(config.priceCents / n))}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                  <div className="co-row">
                    <label className="co-field">
                      CEP do titular
                      <input required inputMode="numeric" autoComplete="postal-code" {...cardField('postalCode')} />
                    </label>
                    <label className="co-field">
                      Número do endereço
                      <input required {...cardField('addressNumber')} />
                    </label>
                  </div>
                </div>
              )}

              {error && (
                <p className="co-error" role="alert">
                  {error}
                </p>
              )}

              <button type="submit" className="co-button" disabled={preview || busy}>
                {busy ? 'Processando...' : method === 'PIX' ? `Gerar Pix de ${brl(config.priceCents)}` : method === 'BOLETO' ? 'Gerar boleto' : `Pagar ${brl(config.priceCents)}`}
              </button>
              <p className="co-hint">
                {method === 'CREDIT_CARD'
                  ? 'Os dados do cartão seguem por conexão criptografada direto para o processador de pagamentos e não ficam salvos.'
                  : 'O pagamento é confirmado nesta mesma página.'}
              </p>
            </form>
          )}
          <p className="co-by">Processado por Brismarp Pay</p>
        </section>
      </div>
    </div>
  );
}
