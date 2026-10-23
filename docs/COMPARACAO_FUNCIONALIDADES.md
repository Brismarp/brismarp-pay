# Matriz de comparação — estudo de gateway de pagamentos

**Fontes analisadas:** `brismarp-pay-main.zip` (base transacional), `BrismarPay-project.zip` (portal de acesso) e `Estudo_Funcionalidades_Gateway_de_Pagamentos.pdf`. A versão unificada mantém a primeira base e implementa na mesma stack o fluxo de acesso/administração da segunda.

A cópia do PDF de critérios está preservada em `docs/referencias/Estudo_Funcionalidades_Gateway_de_Pagamentos.pdf`.

Legenda: **Implementado** = existe fluxo funcional na base; **Parcial** = suporte limitado, mock, contrato sem endpoint ou proteção incompleta; **Pendente** = não localizado ou não implementado. A existência de modelo/estado não equivale a uma operação financeira em produção.

| Área do estudo | Versão transacional | Versão de acesso | Resultado após unificação |
|---|---|---|---|
| API REST versionada /v1 | Implementado | tRPC, não compatível | Implementado; OpenAPI inicial em `docs/openapi.yaml` |
| Contas, autenticação e API keys | Implementado (JWT, refresh, hash, API keys com hash) | OAuth Manus e papéis reviewer/admin | Mantida autenticação local; admin da plataforma separado do RBAC de empresa |
| Sandbox / produção | Parcial: provider mock, separação API key, configuração por ambiente | Prévia/desenvolvimento | Parcial; não representa homologação de adquirente |
| Idempotência e timeline | Implementado para criação de cobranças | Auditoria cadastral | Implementado no pagamento; trilha de solicitação adicionada |
| Checkout hospedado/transparente e links | Pendente | Não se aplica | Pendente |
| Pix, cartão, boleto | Parcial/implementado conforme provider (Mock/Asaas) | Apenas modalidades solicitadas | Mantido; confirmar cada método e ambiente com o PSP ativo |
| Tokenização, 3DS e dados de cartão | Pendente/depende do provider | Não se aplica | Pendente; não armazenar PAN/CVV; usar hosted fields/SDK do PSP |
| Parcelamento | Suportado no modelo/API conforme provider | Não se aplica | Parcial, dependente de provider |
| Captura manual, cancelamento e estorno | Cancelamento e estorno total implementados; capture só no contrato provider | Não se aplica | Estorno parcial implementado com chave única, reserva pendente segura e ledger proporcional; captura manual ainda pendente |
| Webhooks recebidos | Asaas; estrutura Getnet ainda condicionada ao contrato | Não aplicável | Parcial; validação exata depende do provider |
| Webhooks de saída | Modelos existem, dispatcher pendente | Não aplicável | Pendente: assinatura, retry persistente, DLQ e console de entrega |
| Retry / recuperação | BullMQ e recuperação de pagamentos | Retry de cadastro não aplicável | Implementado para recuperação de pagamentos; políticas de cobrança recorrente pendentes |
| Assinaturas/recorrência | Pendente | Não aplicável | Pendente |
| Antifraude / análise manual | Pendente | Revisão de acesso não é antifraude transacional | Pendente; fila de acesso não substitui risk engine |
| Chargeback/disputas | Estados/indicadores financeiros parciais, sem ciclo completo | Não aplicável | Pendente: evidências, prazo, comunicação e workflow de disputa |
| Sellers / split / marketplace | Pendente | Pessoa física/empresa e modalidades | Pendente; cadastro de solicitação não cria recebedor nem split |
| Ledger / saldo / taxas | Implementado com lançamentos auditáveis e saldo derivado | Não aplicável | Mantido; taxa ainda é placeholder comercial na base recebida |
| Payouts / transferências | Pendente | Não aplicável | Pendente; exige decisão operacional/regulatória e contrato de provider |
| Conciliação | Recuperação periódica consulta provider, sem workflow completo de divergência | Não aplicável | Parcial; relatórios persistentes e resolução de divergências pendentes |
| Dashboard/relatórios | Dashboard real; exportações financeiras limitadas | Fila/revisão e auditoria | Painéis mantidos; exportações CSV/XLSX e API de relatórios pendentes |
| Solicitação de acesso/KYB | Onboarding empresarial e revisão KYB | Fluxo detalhado individual/empresa | Fluxo individual/empresa da segunda versão integrado; aprovação não ativa pagamentos automaticamente |
| RBAC / MFA / auditoria | RBAC por empresa, admin separado, flag/validação 2FA, logs | reviewer/admin e auditoria detalhada | Decisões de acesso só para admin da plataforma; MFA com autoinscrição/recuperação deve ser revista |
| Rate limit / abuso | Rate limit global e alguns limites por rota | Proteção de sessão/CSRF no tRPC | Mantido rate limit existente; limites por chave/rota e WAF/bot protection pendentes |
| Criptografia / LGPD / PCI DSS | Senhas/tokens/documentos em parte cifrados; controles web | CPF/CNPJ cifrado, consentimento | Documento de acesso cifrado e acesso administrativo auditado; não equivale a conformidade PCI/LGPD certificada |
| Observabilidade / backup | Health/filas e logs básicos | Auditoria de domínio | Parcial; APM, alertas persistentes, backup cifrado e teste de restauração pendentes |
| Multi-PSP / roteamento / fallback | Mock + Asaas; Getnet estrutural; seletor de um provider | Não se aplica | Adaptadores mantidos; roteamento inteligente e fallback automáticos pendentes |
| SDKs | Pendente | tRPC client privado | Pendente: SDK público para integradores |
| Base MySQL legada | PostgreSQL/Prisma | MySQL/Drizzle | SQL preservado como arquivo legado; não foi importado por incompatibilidade de identidade/engine e por não conter solicitações de negócio |

## Itens prioritários ainda pendentes

1. Implementar dispatcher de webhooks de saída com HMAC, retry/backoff, deduplicação, dead-letter e consulta/reprocessamento administrativo.
2. Endpoint de captura manual com idempotência e política de recuperação.
3. Checkout hospedado/links, assinaturas e faturamento recorrente.
4. Antifraude transacional, disputas/chargebacks e evidências.
5. Sellers, regras de split, ledger por recebedor e payouts, após análise regulatória e contratos operacionais.
6. Conciliação persistida com divergências e relatórios exportáveis.
7. Configuração/recuperação de MFA, rate limits por API key, monitoramento e backups com restore testado.
8. Completar SDKs e OpenAPI para toda a superfície pública.

A integração Asaas/Getnet, o processamento real de cartões, certificações PCI DSS, obrigações LGPD e o papel regulatório do operador precisam de credenciais, contratos, validação técnica/jurídica e homologação. Não podem ser inferidos ou declarados concluídos apenas pelo código recebido.
