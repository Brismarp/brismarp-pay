import { BadRequestException } from '@nestjs/common';
import type { TrackingProvider } from '@prisma/client';

interface FieldDef {
  key: string;
  label: string;
  required: boolean;
  pattern: RegExp;
  hint: string;
}

interface ProviderDef {
  name: string;
  fields: FieldDef[];
  secretLabel: string;
}

/**
 * O que cada plataforma pede. Os formatos são conferidos aqui para um erro de
 * digitação aparecer na hora do cadastro, e não quando o envio for ativado.
 * O token fica de fora de `settings`: ele é cifrado à parte.
 */
export const TRACKING_PROVIDERS: Record<TrackingProvider, ProviderDef> = {
  UTMIFY: {
    name: 'Utmify',
    fields: [],
    secretLabel: 'Token de API da Utmify',
  },
  META: {
    name: 'Meta (Facebook e Instagram)',
    fields: [
      { key: 'pixelId', label: 'ID do pixel', required: true, pattern: /^\d{10,20}$/, hint: 'só números, como aparece no Gerenciador de Eventos' },
      { key: 'testEventCode', label: 'Código de evento de teste', required: false, pattern: /^TEST[A-Z0-9]{2,20}$/, hint: 'começa com TEST' },
    ],
    secretLabel: 'Token da API de Conversões',
  },
  GOOGLE: {
    name: 'Google Analytics 4 e Google Ads',
    fields: [
      { key: 'measurementId', label: 'ID de medição do GA4', required: true, pattern: /^G-[A-Z0-9]{4,16}$/, hint: 'no formato G-XXXXXXX' },
      { key: 'adsConversionId', label: 'ID de conversão do Google Ads', required: false, pattern: /^AW-\d{6,14}$/, hint: 'no formato AW-123456789' },
      { key: 'adsConversionLabel', label: 'Rótulo de conversão do Google Ads', required: false, pattern: /^[A-Za-z0-9_-]{4,40}$/, hint: 'letras, números, - e _' },
    ],
    secretLabel: 'API secret do Measurement Protocol',
  },
  TIKTOK: {
    name: 'TikTok',
    fields: [{ key: 'pixelCode', label: 'Código do pixel', required: true, pattern: /^[A-Z0-9]{10,40}$/, hint: 'letras maiúsculas e números' }],
    secretLabel: 'Token da Events API',
  },
};

export const PROVIDER_ORDER = Object.keys(TRACKING_PROVIDERS) as TrackingProvider[];

export function parseProvider(value: string): TrackingProvider {
  const provider = value.toUpperCase() as TrackingProvider;
  if (!PROVIDER_ORDER.includes(provider)) throw new BadRequestException(`Plataforma desconhecida: ${value}.`);
  return provider;
}

/** Mantém só os campos conhecidos da plataforma, sem espaços, e confere o formato de cada um. */
export function cleanSettings(provider: TrackingProvider, raw: Record<string, unknown> | undefined) {
  const def = TRACKING_PROVIDERS[provider];
  const settings: Record<string, string> = {};
  for (const field of def.fields) {
    const value = typeof raw?.[field.key] === 'string' ? (raw[field.key] as string).trim() : '';
    if (!value) {
      if (field.required) throw new BadRequestException(`Informe ${field.label.toLowerCase()} (${def.name}).`);
      continue;
    }
    if (!field.pattern.test(value)) throw new BadRequestException(`${field.label} em formato inválido: ${field.hint}.`);
    settings[field.key] = value;
  }
  return settings;
}

export function checkSecret(provider: TrackingProvider, secret: string) {
  if (secret.length < 10 || secret.length > 500 || /\s/.test(secret)) {
    throw new BadRequestException(`${TRACKING_PROVIDERS[provider].secretLabel} inválido: confira se colou o token inteiro, sem espaços.`);
  }
}
