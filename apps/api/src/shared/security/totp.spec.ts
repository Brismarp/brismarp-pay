import { base32Decode, base32Encode, hotp, otpauthUri, totpStep, verifyTotp } from './totp';

// Vetores do Apêndice B da RFC 6238 (SHA-1, segredo ASCII "12345678901234567890", 8 dígitos).
const RFC_SECRET = Buffer.from('12345678901234567890', 'ascii');
const RFC_VECTORS: Array<[number, string]> = [
  [59, '94287082'],
  [1111111109, '07081804'],
  [1111111111, '14050471'],
  [1234567890, '89005924'],
  [2000000000, '69279037'],
  [20000000000, '65353130'],
];

describe('TOTP (RFC 6238)', () => {
  it.each(RFC_VECTORS)('vetor oficial em T=%s gera %s', (seconds, expected) => {
    expect(hotp(RFC_SECRET, totpStep(seconds * 1000), 8)).toBe(expected);
  });

  it('aceita o código atual e os vizinhos de ±30 s, e recusa fora da janela', () => {
    const now = 1_700_000_000_000;
    const current = hotp(RFC_SECRET, totpStep(now));
    expect(verifyTotp(RFC_SECRET, current, now)).toBe(totpStep(now));
    expect(verifyTotp(RFC_SECRET, current, now + 30_000)).toBe(totpStep(now));
    expect(verifyTotp(RFC_SECRET, current, now + 90_000)).toBeNull();
  });

  it('recusa formato que não seja 6 dígitos', () => {
    expect(verifyTotp(RFC_SECRET, '12345')).toBeNull();
    expect(verifyTotp(RFC_SECRET, 'abcdef')).toBeNull();
  });

  it('base32 ida e volta preserva o segredo', () => {
    const secret = Buffer.from('segredo-de-teste-20b');
    expect(base32Decode(base32Encode(secret)).equals(secret)).toBe(true);
    expect(base32Encode(Buffer.from('foobar'))).toBe('MZXW6YTBOI');
  });

  it('URI otpauth carrega emissor, conta e parâmetros', () => {
    const uri = otpauthUri('MZXW6YTBOI', 'ana@empresa.com');
    expect(uri.startsWith('otpauth://totp/Brismarp%20Pay%3Aana%40empresa.com?')).toBe(true);
    expect(uri).toContain('secret=MZXW6YTBOI');
    expect(uri).toContain('digits=6');
  });
});
