import type { Metadata } from 'next';
import { Barlow, Barlow_Condensed } from 'next/font/google';
import { SandboxBanner } from '@/components/SandboxBanner';
import './globals.css';

// As mesmas faces da landing: condensada em caixa alta nos títulos e números, Barlow no texto.
const display = Barlow_Condensed({ subsets: ['latin'], weight: ['600', '700'], variable: '--font-display', display: 'swap' });
const text = Barlow({ subsets: ['latin'], weight: ['400', '500', '600'], variable: '--font-text', display: 'swap' });

export const metadata: Metadata = {
  title: 'Brismarp Pay',
  description: 'Gateway de pagamentos B2B para empresas no Brasil.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="pt-BR" className={`${display.variable} ${text.variable}`}>
      <body className="bp">
        <SandboxBanner />
        {children}
      </body>
    </html>
  );
}
