# Consolidação das versões BrismarPay

## Decisão de arquitetura

A base ativa é `brismarp-pay-main.zip` (Next.js + NestJS + PostgreSQL + Prisma + Redis/BullMQ). Ela contém o núcleo transacional, autenticação local, isolamento multiempresa, cobranças, integrações de pagamento, ledger, API keys e painel operacional. O outro ZIP é um portal React/Express/tRPC/Drizzle/MySQL para solicitação e revisão de acesso; seu próprio README informa que pagamento, transações, chaves e antifraude estavam fora do escopo. Por isso, não se substituiu o backend financeiro maduro por esse starter nem se mantiveram dois serviços incompatíveis no produto final.

## Funcionalidade incorporada da segunda versão

O fluxo de solicitação foi reimplementado dentro do stack principal:

- cadastro autenticado de pessoa física ou empresa e modalidades pretendidas;
- consulta e atualização pelo próprio solicitante enquanto pendente;
- CPF/CNPJ cifrado com AES-256-GCM e derivação HKDF; somente os últimos quatro caracteres são exibidos ao solicitante;
- validação de CPF e CNPJ (inclusive CNPJ alfanumérico), uso pretendido, site e dados de contato;
- fila administrativa com busca, paginação, estados e transições permitidas;
- justificativa obrigatória em cada decisão e bloqueio de autoanálise;
- auditoria de criação, edição, visualização administrativa do documento e decisões;
- controles de API e tela de administração restritos a `isPlatformAdmin`, sem converter usuários de empresa em administradores.

O consentimento registra a versão `dev-0.1` do aviso, herdada do material recebido; antes de uso real, deve ser substituída pela versão de privacidade aprovada pelo responsável jurídico/DPO.

## Banco legado recebido

O SQL fornecido é um export MySQL/Drizzle, enquanto o produto unificado usa PostgreSQL/Prisma. Ele foi preservado, sem alterações, em `database/legacy/BrismarPay-database.sql`; **não execute esse dump no banco operacional nem diretamente no PostgreSQL**. O próprio cabeçalho do export exige uma base nova e vazia. A inspeção estrutural encontrou uma linha na tabela legada `users` e nenhuma linha em `access_applications` ou `audit_events`; não há solicitações ou histórico comercial a importar.

A linha de `users` provém de autenticação Manus OAuth (`openId` e papel), mas o produto unificado usa contas locais com senha e e-mail verificado. As identidades não são equivalentes e não devem ser vinculadas por nome/e-mail não verificado. Como não há aplicações relacionadas, a decisão segura nesta entrega é preservar o dump como referência e não criar uma conta local artificial, nem conceder papel administrativo. Se a conta precisar ser mantida, faça o vínculo depois por fluxo de identidade autenticada/verificada.

## Aplicação da migração

Em ambiente de desenvolvimento com PostgreSQL, copie `.env.example` para `.env`, configure `DATABASE_URL`, `JWT_SECRET` e a chave de documento `BRISMAR_PAY_DOCUMENT_ENCRYPTION_KEY`, depois execute `npm run prisma:deploy --prefix apps/api`. A chave documental pode ser gerada com `openssl rand -hex 32`; deve ser guardada fora do repositório e respaldada com controle de acesso. **Sem a chave, o endpoint rejeita o envio de CPF/CNPJ**. A perda da chave impede a leitura dos documentos já cifrados.

As migrações Prisma são incrementais e devem ser aplicadas somente depois de backup verificado do banco de destino. O SQL MySQL preservado é apenas fonte histórica/inspeção, não uma migração PostgreSQL executável.
