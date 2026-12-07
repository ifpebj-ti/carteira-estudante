# ADR-0008: Rate Limiting, Timing Equalizer no Login e Endurecimento de Produção

- **Status:** Aceito
- **Data:** 2026-12-07

## Contexto

Com a exposição pública da API para estudantes, servidores e portaria (hospedada em infraestrutura enxuta na Oracle Cloud Free Tier, ver [Relatório de Testes de Carga](../load-test-report.md)), a aplicação ficava suscetível a ataques automatizados e vazamento de metadados internos:

1. **Força bruta e enumeração em autenticação e PII:** os endpoints de login (`/api/v1/auth/*`) não possuíam limitação por IP de origem e retornavam mais rápido quando a matrícula/usuário não existia no banco (pois não executavam o algoritmo `bcrypt`), permitindo inferência de contas válidas por tempo de resposta (*timing side-channel*). Além disso, senhas acima de 72 bytes podiam provocar erro não tratado na camada de hashing.
2. **Scraping de dados pessoais e listagens irrestritas:** `GET /api/v1/pessoas/{matricula}` não possuía cota de requisições e `GET /api/v1/pessoas` aceitava valores arbitrários de `limit` e `skip`.
3. **Superfície de reconhecimento em produção:** documentação interativa (`/docs`, `/redoc`, `/openapi.json`) permanecia habilitada em produção e o endpoint `/health` expunha detalhes internos de falha de banco na resposta JSON.

## Decisão

1. **Rate Limiting com `slowapi` (`backend/app/core/rate_limit.py` e `backend/app/core/config.py`):**
   - Instanciar `Limiter(key_func=get_remote_address, enabled=settings.RATE_LIMIT_ENABLED)` e registrar `app.state.limiter` + `rate_limit_exceeded_handler` (padronizando HTTP `429 Too Many Requests`).
   - Aplicar limite de `RATE_LIMIT_AUTH` (`"5/minute"`) nas rotas `/api/v1/auth/login`, `/api/v1/auth/pessoa/login`, `/api/v1/auth/login/google` e `/api/v1/auth/callback`.
   - Aplicar limite de `RATE_LIMIT_PERSON_READ` (`"30/minute"`) em `GET /api/v1/pessoas/{matricula}`.
   - Resetar e desabilitar o `limiter` por padrão na fixture `autouse` `reset_rate_limiter` em `backend/tests/conftest.py`, mantendo suíte dedicada em `backend/tests/api/test_rate_limiting.py`.
2. **Timing Equalizer e guarda de 72 bytes no login (`backend/app/core/security.py` e `backend/app/api/routers/auth.py`):**
   - Pré-computar `DUMMY_PASSWORD_HASH` e executar `verify_password("", DUMMY_PASSWORD_HASH)` em `_verify_stored_password` sempre que não houver `stored_hash`, ocorrer `UnknownHashError` ou a senha exceder `MAX_BCRYPT_PASSWORD_BYTES` (`72` bytes em UTF-8), garantindo execução de `bcrypt` em caminho inválido antes de retornar `401 Unauthorized`.
3. **Endurecimento de produção e paginação (`backend/app/main.py`, `health.py` e `pessoas.py`):**
   - Definir `docs_url=None`, `redoc_url=None` e `openapi_url=None` em `create_app()` quando `settings.ENVIRONMENT == "production"`.
   - Simplificar `GET /health` para `{"status": "ok"}` (HTTP `200`) e `{"status": "error"}` (HTTP `500`), registrando exceções apenas no logger do servidor.
   - Limitar paginação de `GET /api/v1/pessoas` com `skip: int = Query(default=0, ge=0)` e `limit: int = Query(default=100, ge=1, le=200)`.

## Alternativas Consideradas

- **Delegar rate limiting apenas para proxy reverso (Nginx/Cloudflare):** descartado como única defesa porque o controle precisa ser portável, testável via `pytest` junto às rotas da aplicação e integrado ao modelo de configuração `Settings`.
- **Rate limiting distribuído com Redis desde o início:** adiado para evitar novo componente operacional e consumo extra de RAM na VM Free Tier enquanto a API opera com 1 worker; o desenho via `slowapi` permite migrar o backend de armazenamento futuramente sem alterar os decorators das rotas.
- **Bloqueio de conta (*account lockout*) após N tentativas:** rejeitado como mecanismo primário pelo risco de negação de serviço (DoS) contra matrículas legítimas de estudantes em horário de prova/refeitório.

## Consequências

- **Positivas:** mitigação direta de força bruta e *credential stuffing*, redução de enumeração de contas por tempo de resposta, prevenção de consultas sem limite em `GET /api/v1/pessoas` e menor exposição da API em produção (consolidado em [Guia de Segurança e Privacidade (LGPD)](../security-lgpd.md)).
- **Trade-offs:** contadores padrão do `slowapi` ficam em memória por processo (exigindo backend compartilhado como Redis caso o deploy escale para múltiplos workers/réplicas), além de atenção à configuração de `TRUSTED_PROXY_HOSTS` para preservação correta do IP real do cliente atrás de proxy reverso.
