import type { Config } from "tailwindcss";

/**
 * A paleta `brand` vem de variáveis CSS para mudar com o fundo: sobre o chão
 * escuro do painel, `brand-900` é a tinta clara; dentro de um papel
 * (`bg-white`, avisos), volta a ser a tinta escura. Ver app/globals.css.
 */
const brand = (step: number) => `rgb(var(--brand-${step}) / <alpha-value>)`;

const config: Config = {
  content: ["./app/**/*.{ts,tsx}", "./components/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        brand: Object.fromEntries([50, 100, 200, 300, 400, 500, 600, 700, 800, 900].map((step) => [step, brand(step)])),
      },
      fontFamily: {
        display: ["var(--font-display)", "system-ui", "sans-serif"],
        sans: ["var(--font-text)", "system-ui", "sans-serif"],
      },
    },
  },
  plugins: [],
};
export default config;
