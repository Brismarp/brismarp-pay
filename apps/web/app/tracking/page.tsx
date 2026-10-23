'use client';

import { useCallback, useEffect, useState } from 'react';
import { useCompanySession } from '@/lib/use-company-session';
import { apiClient, ApiError, TrackingIntegration, TrackingProvider } from '@/lib/api-client';
import { Nav } from '@/components/Nav';

interface FieldDef {
  key: string;
  label: string;
  placeholder: string;
  required?: boolean;
}

/** O que cada plataforma pede e onde o cliente encontra. A API confere os formatos de novo. */
const PROVIDERS: Record<TrackingProvider, { summary: string; fields: FieldDef[]; secretLabel: string; where: string }> = {
  UTMIFY: {
    summary: 'Painel de UTMs e vendas por campanha. A Brismarp enviará cada pedido com as UTMs da compra.',
    fields: [],
    secretLabel: 'Token de API da Utmify',
    where: 'No painel da Utmify, em Integrações, na área de credenciais de API.',
  },
  META: {
    summary: 'Pixel do Facebook e do Instagram. A compra aprovada vai pela API de Conversões, direto do servidor.',
    fields: [
      { key: 'pixelId', label: 'ID do pixel', placeholder: '123456789012345', required: true },
      { key: 'testEventCode', label: 'Código de evento de teste (opcional)', placeholder: 'TEST12345' },
    ],
    secretLabel: 'Token da API de Conversões',
    where: 'No Gerenciador de Eventos: escolha o pixel, abra Configurações e gere o token na seção API de Conversões.',
  },
  GOOGLE: {
    summary: 'Compra registrada no Google Analytics 4 e, se quiser, como conversão no Google Ads.',
    fields: [
      { key: 'measurementId', label: 'ID de medição do GA4', placeholder: 'G-XXXXXXXXXX', required: true },
      { key: 'adsConversionId', label: 'ID de conversão do Google Ads (opcional)', placeholder: 'AW-123456789' },
      { key: 'adsConversionLabel', label: 'Rótulo de conversão do Google Ads (opcional)', placeholder: 'AbC-D_efG' },
    ],
    secretLabel: 'API secret do Measurement Protocol',
    where: 'No GA4: Administrador, Fluxos de dados, escolha o fluxo e crie a chave secreta do Measurement Protocol.',
  },
  TIKTOK: {
    summary: 'Pixel do TikTok. A compra aprovada vai pela Events API, direto do servidor.',
    fields: [{ key: 'pixelCode', label: 'Código do pixel', placeholder: 'C4ABCDEFGHIJ1234567', required: true }],
    secretLabel: 'Token da Events API',
    where: 'No TikTok Ads Manager: Ferramentas, Eventos, escolha o pixel e gere o token nas configurações.',
  },
};

const EDIT_ROLES = ['OWNER', 'ADMIN', 'DEVELOPER'];

function ProviderCard({
  item,
  canEdit,
  onSave,
  onRemove,
}: {
  item: TrackingIntegration;
  canEdit: boolean;
  onSave: (provider: TrackingProvider, data: { settings: Record<string, string>; secret?: string; enabled: boolean }) => Promise<void>;
  onRemove: (provider: TrackingProvider) => Promise<void>;
}) {
  const def = PROVIDERS[item.provider];
  const [settings, setSettings] = useState<Record<string, string>>(item.settings);
  const [secret, setSecret] = useState('');
  const [enabled, setEnabled] = useState(item.configured ? item.enabled : true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    setSettings(item.settings);
    setEnabled(item.configured ? item.enabled : true);
  }, [item]);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError(null);
    setSaved(false);
    try {
      await action();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Não foi possível salvar. Tente de novo.');
    } finally {
      setBusy(false);
    }
  }

  const id = (key: string) => `tracking-${item.provider}-${key}`;

  return (
    <li className="rounded-lg border border-brand-200 bg-white p-5" data-testid={`tracking-${item.provider}`}>
      <div className="flex flex-wrap items-start justify-between gap-3 mb-2">
        <h2 className="text-base font-semibold text-brand-900">{item.name}</h2>
        <span className={`shrink-0 text-xs font-medium px-2 py-1 rounded-full ${item.configured ? 'bg-brand-100 text-brand-900' : 'bg-amber-50 text-amber-900'}`}>
          {item.configured ? (item.enabled ? 'Configurado' : 'Configurado, pausado') : 'Não conectado'}
        </span>
      </div>
      <p className="text-sm text-brand-800 mb-4">{def.summary}</p>

      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          void run(async () => {
            await onSave(item.provider, { settings, secret: secret.trim() || undefined, enabled });
            setSecret('');
            setSaved(true);
          });
        }}
      >
        {def.fields.map((field) => (
          <div key={field.key}>
            <label htmlFor={id(field.key)} className="block text-sm font-medium text-brand-800 mb-1">
              {field.label}
            </label>
            <input
              id={id(field.key)}
              required={field.required}
              disabled={!canEdit}
              value={settings[field.key] ?? ''}
              onChange={(e) => setSettings((s) => ({ ...s, [field.key]: e.target.value }))}
              placeholder={field.placeholder}
              autoComplete="off"
              spellCheck={false}
              className="w-full rounded-lg border border-brand-200 px-3 py-2 text-sm"
            />
          </div>
        ))}
        <div>
          <label htmlFor={id('secret')} className="block text-sm font-medium text-brand-800 mb-1">
            {def.secretLabel}
          </label>
          <input
            id={id('secret')}
            type="password"
            required={!item.configured}
            disabled={!canEdit}
            value={secret}
            onChange={(e) => setSecret(e.target.value)}
            placeholder={item.secretHint ? `Salvo, termina em ${item.secretHint}` : 'Cole o token aqui'}
            autoComplete="off"
            className="w-full rounded-lg border border-brand-200 px-3 py-2 text-sm"
          />
          <p className="text-xs text-brand-600 mt-1">
            {item.configured && 'Deixe em branco para manter o token salvo. '}
            {def.where}
          </p>
        </div>
        <label className="flex items-center gap-2 text-sm text-brand-800">
          <input type="checkbox" checked={enabled} disabled={!canEdit} onChange={(e) => setEnabled(e.target.checked)} />
          Usar esta integração quando o envio for ativado
        </label>

        {error && (
          <p className="text-sm text-red-700" role="alert">
            {error}
          </p>
        )}
        {saved && <p className="text-sm text-green-800">Configuração salva.</p>}

        {canEdit && (
          <div className="flex flex-wrap gap-2 pt-1">
            <button type="submit" disabled={busy} className="text-sm bg-brand-900 text-white px-4 py-2 rounded-lg font-medium disabled:opacity-60">
              {item.configured ? 'Salvar alterações' : 'Conectar'}
            </button>
            {item.configured && (
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  if (!window.confirm(`Desconectar ${item.name}? O token salvo será apagado.`)) return;
                  void run(() => onRemove(item.provider));
                }}
                className="text-sm border border-brand-200 text-brand-900 px-4 py-2 rounded-lg font-medium disabled:opacity-60"
              >
                Desconectar
              </button>
            )}
          </div>
        )}
      </form>
    </li>
  );
}

export default function TrackingPage() {
  const { accessToken, company, error: sessionError, loading: sessionLoading } = useCompanySession();
  const [items, setItems] = useState<TrackingIntegration[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    if (!accessToken || !company) return;
    apiClient
      .listTracking(company.id, accessToken)
      .then(setItems)
      .catch((err) => setError(err instanceof ApiError ? err.message : 'Não foi possível carregar as integrações de rastreamento.'));
  }, [accessToken, company]);

  useEffect(load, [load]);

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

  const canEdit = EDIT_ROLES.includes(company.role);
  const replace = (next: TrackingIntegration) => setItems((list) => list?.map((i) => (i.provider === next.provider ? next : i)) ?? null);

  return (
    <>
      <Nav />
      <main className="max-w-5xl mx-auto px-6 py-10">
        <h1 className="text-xl font-semibold text-brand-900 mb-1">Rastreamento</h1>
        <p className="text-sm text-brand-600 mb-4 max-w-2xl">
          Conecte o pixel e as UTMs das suas campanhas para ver de onde vêm as vendas. Cada token fica cifrado na Brismarp e
          nunca aparece de novo nesta tela.
        </p>
        <p className="text-sm bg-amber-50 border border-amber-300 text-amber-900 px-4 py-3 mb-6 max-w-2xl" role="note">
          O envio das vendas para essas plataformas ainda não está ativo. Você já pode deixar tudo configurado; avisaremos
          quando os eventos começarem a sair.
        </p>
        {!canEdit && <p className="text-sm text-brand-600 mb-4">Seu papel nesta empresa permite ver, mas não alterar, estas integrações.</p>}

        {error && <p className="text-sm text-red-600 mb-4">{error}</p>}
        {!items ? (
          !error && <p className="text-sm text-brand-600">Carregando...</p>
        ) : (
          <ul className="grid gap-4 md:grid-cols-2">
            {items.map((item) => (
              <ProviderCard
                key={item.provider}
                item={item}
                canEdit={canEdit}
                onSave={async (provider, data) => replace(await apiClient.saveTracking(company.id, provider, data, accessToken))}
                onRemove={async (provider) => replace(await apiClient.removeTracking(company.id, provider, accessToken))}
              />
            ))}
          </ul>
        )}
      </main>
    </>
  );
}
