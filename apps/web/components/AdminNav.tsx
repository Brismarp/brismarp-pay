'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { apiClient } from '@/lib/api-client';

const LINKS = [
  { href: '/admin', label: 'Dashboard' },
  { href: '/admin/companies', label: 'Empresas' },
  { href: '/admin/access-applications', label: 'Solicitações de acesso' },
  { href: '/admin/audit-logs', label: 'Auditoria' },
];

export function AdminNav() {
  const pathname = usePathname();
  const router = useRouter();

  async function handleLogout() {
    try {
      await apiClient.logout();
    } catch {
      // still drop the local session if the cookie is already gone
    }
    sessionStorage.removeItem('bpay_access_token');
    router.push('/login');
  }

  return (
    <nav className="admin-bar" aria-label="Administração">
      <div>
        <span className="merchant-brand">Brismarp Pay Admin</span>
        {LINKS.map((link) => (
          <Link key={link.href} href={link.href} aria-current={pathname === link.href ? 'page' : undefined}>
            {link.label}
          </Link>
        ))}
        <Link href="/dashboard" className="admin-bar-exit">
          Sair do admin
        </Link>
        <button type="button" data-testid="admin-nav-logout" onClick={handleLogout} className="border-0 bg-transparent p-0 cursor-pointer">
          Sair
        </button>
      </div>
    </nav>
  );
}
