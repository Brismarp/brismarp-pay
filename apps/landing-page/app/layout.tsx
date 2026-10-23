import type { Metadata } from "next";
import { Barlow, Barlow_Condensed } from "next/font/google";
import "./globals.css";
import { MotionEffects } from "./motion-effects";

const display = Barlow_Condensed({
  subsets: ["latin"],
  weight: "700",
  variable: "--font-display",
  display: "swap",
});

const text = Barlow({
  subsets: ["latin"],
  weight: ["400", "500"],
  variable: "--font-text",
  display: "swap",
});

export const metadata: Metadata = {
  title: "Brismarp Pay | Pix, boleto e cartão para empresas",
  description:
    "Cobre com Pix, boleto e cartão pelo painel ou pela API. Cada cobrança guarda o histórico inteiro, linha por linha.",
  openGraph: {
    title: "Brismarp Pay — Pix, boleto e cartão para empresas",
    description:
      "Cobre pelo painel ou pela API. Cada cobrança fica registrada do início ao fim, sem nada apagado.",
    locale: "pt_BR",
    type: "website",
  },
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="pt-BR" className={`${display.variable} ${text.variable}`} suppressHydrationWarning>
      <head>
        {/* Os estados ocultos das animações só valem quando o script roda. */}
        <script dangerouslySetInnerHTML={{ __html: "document.documentElement.classList.add('js')" }} />
      </head>
      <body>
        <MotionEffects />
        {children}
      </body>
    </html>
  );
}
