export type BrazilianTaxIdKind = 'individual' | 'business';

export function normalizeBrazilianTaxId(value: string, kind: BrazilianTaxIdKind) {
  const input = value.trim();
  if (kind === 'individual') return input.replace(/\D/g, '');
  return input.replace(/[^0-9a-z]/gi, '').toUpperCase();
}

function calculateCpfDigit(base: string) {
  const sum = [...base].reduce(
    (total, digit, index) => total + Number(digit) * (base.length + 1 - index),
    0,
  );
  const result = (sum * 10) % 11;
  return result === 10 ? 0 : result;
}

function calculateCnpjDigit(base: string) {
  let sum = 0;
  for (let index = 0; index < base.length; index += 1) {
    const weight = ((base.length - 1 - index) % 8) + 2;
    sum += (base.charCodeAt(index) - 48) * weight;
  }
  const remainder = sum % 11;
  return remainder < 2 ? 0 : 11 - remainder;
}

export function isValidBrazilianCpf(value: string) {
  const cpf = normalizeBrazilianTaxId(value, 'individual');
  if (!/^\d{11}$/.test(cpf) || /^(\d)\1{10}$/.test(cpf)) return false;
  const first = calculateCpfDigit(cpf.slice(0, 9));
  const second = calculateCpfDigit(`${cpf.slice(0, 9)}${first}`);
  return Number(cpf[9]) === first && Number(cpf[10]) === second;
}

export function isValidBrazilianCnpj(value: string) {
  const cnpj = normalizeBrazilianTaxId(value, 'business');
  if (!/^[A-Z0-9]{12}\d{2}$/.test(cnpj) || /^(.)\1{13}$/.test(cnpj)) return false;
  const first = calculateCnpjDigit(cnpj.slice(0, 12));
  const second = calculateCnpjDigit(`${cnpj.slice(0, 12)}${first}`);
  return Number(cnpj[12]) === first && Number(cnpj[13]) === second;
}
