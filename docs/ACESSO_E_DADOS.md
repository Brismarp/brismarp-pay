# Fluxo integrado de solicitação e análise de acesso

## Rotas

- `POST /v1/access-applications` — envia uma solicitação autenticada.
- `GET /v1/access-applications/me` — lista solicitações próprias; documento vem mascarado.
- `PATCH /v1/access-applications/:id` — atualiza solicitação própria ainda pendente.
- `GET /v1/admin/access-applications` — lista com filtros e paginação; exige administrador da plataforma.
- `GET /v1/admin/access-applications/:id` — consulta detalhe. Se houver documento, CPF/CNPJ é decifrado apenas para revisão e a visualização é registrada em `AuditLog`.
- `GET /v1/admin/access-applications/:id/audit` — consulta histórico auditável.
- `PATCH /v1/admin/access-applications/:id/decision` — aprova, recusa, suspende ou revoga, com justificativa mínima de 8 caracteres.

## Regras de segurança

- As rotas administrativas usam `JwtAuthGuard` e `PlatformAdminGuard`; `OWNER`/`ADMIN` de uma empresa não recebe automaticamente privilégio de plataforma.
- É proibida autoanálise; as transições de estado são restritas.
- O CPF/CNPJ não é gravado em claro. A chave `BRISMAR_PAY_DOCUMENT_ENCRYPTION_KEY` deve ter pelo menos 32 bytes; a aplicação falha de forma segura quando é necessário cifrar/decifrar e a chave está ausente.
- Não use a chave de JWT para cifragem. Guarde-a em cofre de segredos, limite acesso, faça backup seguro e planeje rotação com migração de dados.
- A aprovação da solicitação não cria empresa nem ativa capacidade de cobrar; onboarding e KYB existentes continuam etapas separadas.
- O aviso está versionado como `dev-0.1`; antes de produção, substitua pelo texto/versionamento aprovado pelo responsável de privacidade.

A especificação OpenAPI inicial fica em `docs/openapi.yaml`. O dump MySQL original está em `database/legacy/`; leia `docs/MIGRACAO_E_UNIFICACAO.md` antes de qualquer importação. Não carregue o SQL diretamente em uma base PostgreSQL de operação.
