'use client';

import { useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import { ApiError, publicCheckout, PublicCheckout } from '@/lib/api-client';
import { CheckoutView } from '@/components/checkout/CheckoutView';

/** Página pública de pagamento de um link de checkout. Não exige conta de quem compra. */
export default function PayPage() {
  const params = useParams<{ slug: string }>();
  const [config, setConfig] = useState<PublicCheckout | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    publicCheckout
      .get(params.slug)
      .then((c) => {
        setConfig(c);
        document.title = `${c.productName} | ${c.sellerName}`;
      })
      .catch((err) => setError(err instanceof ApiError ? err.message : 'Não foi possível abrir este pagamento.'));
  }, [params.slug]);

  if (error) {
    return (
      <div className="co paper">
        <p className="co-unavailable">{error}</p>
      </div>
    );
  }
  if (!config) {
    return (
      <div className="co paper">
        <p className="co-unavailable">Carregando o pagamento...</p>
      </div>
    );
  }
  return <CheckoutView config={config} />;
}
