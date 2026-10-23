/** Só os dígitos de um CPF ou CNPJ digitado com ou sem pontuação. */
export const onlyDigits = (value: string) => value.replace(/\D/g, '');

function cpfOk(cpf: string) {
  if (!/^\d{11}$/.test(cpf) || /^(\d)\1{10}$/.test(cpf)) return false;
  const digit = (len: number) => {
    const sum = [...cpf.slice(0, len)].reduce((acc, d, i) => acc + Number(d) * (len + 1 - i), 0);
    const rest = (sum * 10) % 11;
    return rest === 10 ? 0 : rest;
  };
  return digit(9) === Number(cpf[9]) && digit(10) === Number(cpf[10]);
}

function cnpjOk(cnpj: string) {
  if (!/^\d{14}$/.test(cnpj) || /^(\d)\1{13}$/.test(cnpj)) return false;
  const digit = (len: number) => {
    const weights = len === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    const sum = weights.reduce((acc, w, i) => acc + Number(cnpj[i]) * w, 0);
    const rest = sum % 11;
    return rest < 2 ? 0 : 11 - rest;
  };
  return digit(12) === Number(cnpj[12]) && digit(13) === Number(cnpj[13]);
}

/** CPF (11 dígitos) ou CNPJ (14 dígitos) com os dígitos verificadores conferidos. */
export function isValidDocument(value: string) {
  const digits = onlyDigits(value);
  return digits.length === 11 ? cpfOk(digits) : digits.length === 14 ? cnpjOk(digits) : false;
}
