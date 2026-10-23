"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { apiClient } from "@/lib/api-client";

const LINKS = [
  { href: "/dashboard", label: "Visão geral" },
  { href: "/customers", label: "Clientes" },
  { href: "/charges", label: "Cobranças" },
  { href: "/marketplace", label: "Marketplace" },
  { href: "/checkout-links", label: "Checkout" },
  { href: "/integrations", label: "Integrações" },
  { href: "/tracking", label: "Rastreamento" },
  { href: "/api-keys", label: "Chaves de API" },
  { href: "/access-request", label: "Solicitação de acesso" },
];

/** O mesmo B da landing, desenhado em traço. */
function Mark() {
  return (
    <svg width="20" height="24" viewBox="0 0 34 36" aria-hidden="true">
      <path d="M7 3h12a7 7 0 0 1 0 14H7zM7 19h12a7 7 0 0 1 0 14H7z" fill="none" stroke="currentColor" strokeWidth="3" />
      <path d="M7 10h7M7 26h7" stroke="currentColor" strokeWidth="3" />
    </svg>
  );
}

export function Nav() {
  const pathname = usePathname();
  const router = useRouter();
  const [needsVerification, setNeedsVerification] = useState(false);
  const [resent, setResent] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);

  useEffect(() => {
    const token = sessionStorage.getItem("bpay_access_token");
    if (!token) return;
    apiClient
      .me(token)
      .then((me) => setNeedsVerification(!me.emailVerifiedAt))
      .catch(() => setNeedsVerification(false));
  }, []);

  async function resend() {
    const token = sessionStorage.getItem("bpay_access_token");
    if (!token) return;
    await apiClient.resendVerification(token);
    setResent(true);
  }

  async function handleLogout() {
    try {
      await apiClient.logout();
    } catch {
      // still drop the local session if the cookie is already gone
    }
    sessionStorage.removeItem("bpay_access_token");
    router.push("/login");
  }

  return (
    <>
      <div className="merchant-mobile-header">
        <Link
          href="/dashboard"
          className="merchant-brand"
          aria-label="Brismarp Pay, visão geral"
          onClick={() => setMenuOpen(false)}
        >
          <Mark />
          Brismarp Pay
        </Link>
        <button
          type="button"
          className="merchant-menu-toggle"
          aria-label={menuOpen ? "Fechar menu" : "Abrir menu"}
          aria-expanded={menuOpen}
          aria-controls="merchant-navigation"
          onClick={() => setMenuOpen((open) => !open)}
        >
          <span />
          <span />
        </button>
      </div>

      {menuOpen && (
        <button
          type="button"
          className="merchant-menu-backdrop"
          aria-label="Fechar menu"
          onClick={() => setMenuOpen(false)}
        />
      )}

      <aside className={`merchant-sidebar${menuOpen ? " is-open" : ""}`}>
        <Link
          href="/dashboard"
          className="merchant-brand merchant-sidebar-brand"
          aria-label="Brismarp Pay, visão geral"
        >
          <Mark />
          Brismarp Pay
        </Link>

        <nav
          id="merchant-navigation"
          className="merchant-nav-links"
          aria-label="Navegação principal"
        >
          {LINKS.map((link) => {
            const active =
              pathname === link.href ||
              (link.href !== "/dashboard" && pathname.startsWith(link.href));
            return (
              <Link
                key={link.href}
                href={link.href}
                onClick={() => setMenuOpen(false)}
                aria-current={active ? "page" : undefined}
                className={active ? "is-active" : ""}
              >
                {link.label}
              </Link>
            );
          })}
        </nav>

        {needsVerification && (
          <div className="merchant-verification">
            <span className="verification-indicator" aria-hidden="true" />
            <div>
              <strong>E-mail pendente</strong>
              {resent ? (
                <span>Link enviado.</span>
              ) : (
                <button type="button" onClick={resend}>
                  Reenviar confirmação
                </button>
              )}
            </div>
          </div>
        )}

        <div className="merchant-sidebar-footer">
          <Link
            href="/account/security"
            onClick={() => setMenuOpen(false)}
            aria-current={pathname.startsWith("/account") ? "page" : undefined}
            className={pathname.startsWith("/account") ? "is-active" : ""}
          >
            Segurança da conta
          </Link>
          <button type="button" data-testid="nav-logout" onClick={handleLogout}>
            Sair da conta
          </button>
        </div>
      </aside>
    </>
  );
}
