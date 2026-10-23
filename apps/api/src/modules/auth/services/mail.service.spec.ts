import { Logger } from '@nestjs/common';
import { MailService } from './mail.service';

describe('MailService', () => {
  const env = { ...process.env };
  const secretLink = 'https://app.example/reset-password?token=segredo-de-uso-unico';

  afterEach(() => {
    process.env = { ...env };
    jest.restoreAllMocks();
  });

  it('em produção sem SMTP não escreve o link no log', async () => {
    delete process.env.SMTP_HOST;
    process.env.NODE_ENV = 'production';
    const log = jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);

    await new MailService().send('ana@empresa.com', 'Redefinir senha', `Abra: ${secretLink}`, `<a href="${secretLink}">x</a>`);

    const written = [...log.mock.calls, ...warn.mock.calls].flat().join(' ');
    expect(written).not.toContain('segredo-de-uso-unico');
    expect(written).not.toContain('ana@empresa.com');
    expect(warn).toHaveBeenCalled();
  });

  it('em desenvolvimento sem SMTP mantém o link no log para testes locais', async () => {
    delete process.env.SMTP_HOST;
    process.env.NODE_ENV = 'development';
    const log = jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);

    await new MailService().send('ana@empresa.com', 'Redefinir senha', `Abra: ${secretLink}`, '<p></p>');

    expect(log.mock.calls.flat().join(' ')).toContain('segredo-de-uso-unico');
  });
});
