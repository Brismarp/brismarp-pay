import { ServiceUnavailableException } from '@nestjs/common';
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'crypto';

/**
 * Cifra segredos curtos (ex.: segredo TOTP) com AES-256-GCM. A chave vem de uma
 * variável de ambiente própria, derivada por HKDF com um contexto por uso, para
 * que a mesma variável nunca sirva a dois propósitos.
 * Formato: v1.<iv>.<tag>.<cifra>, em base64url.
 */
export class SecretBox {
  constructor(
    private readonly envVar: string,
    private readonly context: string,
  ) {}

  private key(): Buffer {
    const secret = process.env[this.envVar];
    if (!secret || Buffer.byteLength(secret, 'utf8') < 32) {
      throw new ServiceUnavailableException(`Recurso indisponível: ${this.envVar} (mínimo de 32 bytes) não está configurada.`);
    }
    return Buffer.from(hkdfSync('sha256', Buffer.from(secret, 'utf8'), Buffer.from('brismarpay', 'utf8'), Buffer.from(this.context, 'utf8'), 32));
  }

  seal(plain: string): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.key(), iv);
    const sealed = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
    return ['v1', iv.toString('base64url'), cipher.getAuthTag().toString('base64url'), sealed.toString('base64url')].join('.');
  }

  open(value: string): string {
    const [version, iv, tag, payload] = value.split('.');
    if (version !== 'v1' || !iv || !tag || !payload) throw new Error('Formato de segredo protegido inválido.');
    const decipher = createDecipheriv('aes-256-gcm', this.key(), Buffer.from(iv, 'base64url'));
    decipher.setAuthTag(Buffer.from(tag, 'base64url'));
    return Buffer.concat([decipher.update(Buffer.from(payload, 'base64url')), decipher.final()]).toString('utf8');
  }
}
