'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { apiClient, ApiError } from '@/lib/api-client';
import { Nav } from '@/components/Nav';

type Status = { enabled: boolean; enabledAt: string | null; recoveryCodesLeft: number };

const groupSecret = (secret: string) => secret.match(/.{1,4}/g)?.join(' ') ?? secret;

export default function SecurityPage() {
  const router = useRouter();
  const [token, setToken] = useState<string | null>(null);
  const [status, setStatus] = useState<Status | null>(null);
  const [setup, setSetup] = useState<{ secret: string; otpauthUri: string } | null>(null);
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async (accessToken: string) => {
    try {
      setStatus(await apiClient.mfaStatus(accessToken));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Não foi possível carregar a segurança da conta.');
    }
  }, []);

  useEffect(() => {
    const stored = sessionStorage.getItem('bpay_access_token');
    if (!stored) {
      router.push('/login');
      return;
    }
    setToken(stored);
    void load(stored);
  }, [router, load]);

  async function run(action: () => Promise<void>) {
    setError(null);
    setBusy(true);
    try {
      await action();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Não foi possível concluir. Tente de novo.');
    } finally {
      setBusy(false);
    }
  }

  const startSetup = () => run(async () => setSetup(await apiClient.mfaSetup(token!)));

  const enable = (e: React.FormEvent) => {
    e.preventDefault();
    return run(async () => {
      const result = await apiClient.mfaEnable(code.trim(), token!);
      setRecoveryCodes(result.recoveryCodes);
      setSetup(null);
      setCode('');
      await load(token!);
    });
  };

  const disable = (e: React.FormEvent) => {
    e.preventDefault();
    return run(async () => {
      await apiClient.mfaDisable(code.trim(), token!);
      setCode('');
      setRecoveryCodes(null);
      await load(token!);
    });
  };

  const downloadCodes = () => {
    if (!recoveryCodes) return;
    const blob = new Blob([`Códigos de recuperação Brismarp Pay\nCada código funciona uma única vez.\n\n${recoveryCodes.join('\n')}\n`], { type: 'text/plain' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'brismarp-pay-codigos-de-recuperacao.txt';
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <>
      <Nav />
      <main className="max-w-5xl mx-auto px-6 py-10">
        <h1 className="text-xl font-semibold text-brand-900 mb-1">Segurança da conta</h1>
        <p className="text-sm text-brand-600 mb-8 max-w-2xl">
          A verificação em duas etapas pede, além da senha, um código do aplicativo autenticador do seu celular. Ela é
          obrigatória para operações financeiras, como saques e papéis administrativos.
        </p>

        {error && (
          <p className="text-sm text-red-700 mb-4" role="alert">
            {error}
          </p>
        )}

        {recoveryCodes && (
          <section className="rounded-lg border border-amber-300 bg-amber-50 p-5 mb-6 max-w-2xl" aria-labelledby="recovery-title">
            <h2 id="recovery-title" className="text-base font-semibold text-amber-900 mb-1">
              Guarde seus códigos de recuperação
            </h2>
            <p className="text-sm text-amber-900 mb-3">
              Eles permitem entrar se você perder o celular. Cada um funciona uma vez, e eles não aparecem de novo.
            </p>
            <ul className="grid grid-cols-2 gap-2 mb-4 font-mono text-sm text-amber-950" data-testid="recovery-codes">
              {recoveryCodes.map((c) => (
                <li key={c} className="bg-white rounded px-2 py-1">
                  {c}
                </li>
              ))}
            </ul>
            <button type="button" onClick={downloadCodes} className="text-sm border border-amber-400 px-3 py-1.5 rounded-lg font-medium text-amber-950">
              Baixar como arquivo de texto
            </button>
          </section>
        )}

        <section className="rounded-lg border border-brand-200 bg-white p-5 max-w-2xl" aria-labelledby="mfa-title">
          <h2 id="mfa-title" className="text-base font-semibold text-brand-900 mb-1">
            Verificação em duas etapas
          </h2>

          {!status ? (
            <p className="text-sm text-brand-600">Carregando…</p>
          ) : status.enabled ? (
            <>
              <p className="text-sm text-brand-800 mb-1">
                Ativa desde {status.enabledAt ? new Date(status.enabledAt).toLocaleDateString('pt-BR') : '—'}.
              </p>
              <p className="text-sm text-brand-600 mb-4">
                {status.recoveryCodesLeft === 1 ? 'Resta 1 código de recuperação.' : `Restam ${status.recoveryCodesLeft} códigos de recuperação.`}
              </p>
              <form onSubmit={disable} className="flex flex-wrap items-end gap-3">
                <label className="text-sm text-brand-800">
                  <span className="block font-medium mb-1">Código atual para desativar</span>
                  <input
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    required
                    maxLength={11}
                    value={code}
                    onChange={(e) => setCode(e.target.value)}
                    className="rounded-lg border border-brand-200 px-3 py-2 text-sm tracking-widest"
                  />
                </label>
                <button type="submit" disabled={busy} className="rounded-lg border border-red-300 text-red-800 px-4 py-2 text-sm font-medium disabled:opacity-60">
                  Desativar verificação
                </button>
              </form>
            </>
          ) : setup ? (
            <form onSubmit={enable}>
              <ol className="text-sm text-brand-800 space-y-3 mb-4 list-decimal pl-5">
                <li>
                  No aplicativo autenticador (Google Authenticator, Microsoft Authenticator, 1Password ou similar), adicione
                  uma conta com a chave abaixo.
                  <code className="block mt-2 bg-brand-50 rounded px-3 py-2 text-base tracking-wider break-all" data-testid="mfa-secret">
                    {groupSecret(setup.secret)}
                  </code>
                  <a href={setup.otpauthUri} className="inline-block mt-2 text-brand-900 font-medium underline">
                    Abrir no aplicativo deste aparelho
                  </a>
                </li>
                <li>Digite o código de 6 dígitos que o aplicativo mostrar.</li>
              </ol>
              <div className="flex flex-wrap items-end gap-3">
                <input
                  aria-label="Código de 6 dígitos"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  required
                  pattern="\d{6}"
                  maxLength={6}
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  className="rounded-lg border border-brand-200 px-3 py-2 text-sm tracking-widest"
                />
                <button type="submit" disabled={busy} className="rounded-lg bg-brand-900 text-white px-4 py-2 text-sm font-medium disabled:opacity-60">
                  Ativar verificação
                </button>
              </div>
            </form>
          ) : (
            <>
              <p className="text-sm text-brand-600 mb-4">Ainda não ativada nesta conta.</p>
              <button type="button" onClick={startSetup} disabled={busy} className="rounded-lg bg-brand-900 text-white px-4 py-2 text-sm font-medium disabled:opacity-60">
                Configurar aplicativo autenticador
              </button>
            </>
          )}
        </section>

        <p className="text-sm mt-6">
          <Link href="/account/password" className="text-brand-900 font-medium underline">
            Alterar a senha
          </Link>
        </p>
      </main>
    </>
  );
}
