# Relatório de Testes de Carga e Análise de Gargalos (k6)

## 1. Visão Geral

Este documento registra a metodologia, as métricas reais coletadas e o diagnóstico de gargalos de concorrência da API **Carteira Estudantil Digital (IFPE Campus Belo Jardim)** utilizando o **Grafana k6**.

O objetivo do ensaio é validar a capacidade da arquitetura atual do backend (`FastAPI` + `Uvicorn` + `SQLAlchemy` + `PostgreSQL 15`) sob carga concorrente moderada (**100 VUs**) e carga extrema de pico (**até 1.000 VUs**), projetando o comportamento e os pontos críticos de saturação para o ambiente de produção hospedado na **Oracle Cloud Free Tier**.

---

## 2. Ambiente, Contexto de Produção e Metodologia

### 2.1 Arquitetura da Stack Avaliada (Docker Compose)

Os testes foram executados contra a stack containerizada oficial do projeto sem alterações no código-fonte:

| Componente | Imagem / Configuração Atual | Parâmetros Relevantes de Concorrência |
| :--- | :--- | :--- |
| **API Backend** | `python:3.11-slim` (`uvicorn app.main:app`) | **1 processo worker** Uvicorn; threadpool síncrono padrão AnyIO (`40` threads) |
| **Pool ORM** | `SQLAlchemy 2.x` + `psycopg 3` (`QueuePool`) | Configuração padrão sem tuning explícito: `pool_size=5`, `max_overflow=10` (**máx. 15 conexões**), `pool_timeout=30s`, `pool_pre_ping=True` |
| **Banco de Dados** | `postgres:15-alpine` | `max_connections=100` (padrão PostgreSQL) |
| **Gerador de Carga** | `grafana/k6:latest` (via Docker `--network host`) | Script [backend/tests/load/load_test.js](../backend/tests/load/load_test.js) |

> **Implicação para Produção (Oracle Cloud Free Tier):** Em instâncias gratuitas da Oracle Cloud (como `VM.Standard.E2.1.Micro` com 1/8 OCPU e 1 GB RAM, ou `VM.Standard.A1.Flex` ARM Ampere compartilhando até 4 OCPUs e 24 GB RAM entre proxy reverso, frontend Next.js, backend FastAPI e PostgreSQL), gargalos de bloqueio de threads, contenção de pool de conexões e custo de CPU em hashing `bcrypt` manifestam-se ainda mais cedo do que em bancada local, tornando os limites estruturais identificados neste teste decisivos para disponibilidade em horários de pico na portaria/refeitório.

### 2.2 Endpoints Avaliados e Mix de Tráfego

Na etapa `setup()`, o script valida a saúde da API e, quando as credenciais de teste são informadas via variáveis de ambiente (`STUDENT_LOGIN`, `STUDENT_PASSWORD`, `ADMIN_LOGIN`, `ADMIN_PASSWORD`), obtém tokens JWT reais e busca automaticamente o token impresso reutilizável (`typ="printed"`) em `GET /api/v1/pessoas/me/printed-qr` (ou `/{matricula}/printed-qr`, aceitando também override opcional por `PRINTED_QR_TOKEN`). Caso omitidas, o script degrada de forma segura testando apenas `GET /health`, sem credenciais *hardcoded* no código.

No mix ponderado das janelas de carga geral (`baseline_100_concurrent` e `stress_peak_1000_concurrent`), cada iteração executa:

- **40% — `GET /health`**: validação de disponibilidade com consulta `SELECT 1` ao PostgreSQL via `Depends(get_db)`.
- **28% — `GET /api/v1/auth/pessoa/me`**: rota autenticada do estudante (decodificação JWT + busca ORM em `pessoas` + carregamento de `movimentacoes` + emissão de `qr_token` dinâmico assinado).
- **12% — `GET /api/v1/pessoas/{matricula}`**: consulta cadastral detalhada com histórico de movimentações e vínculo com operadores.
- **13% — `POST /api/v1/movimentacao/scan`**: validação da carteira impressa (`{"qr_code_hash": "<printed_qr_token>", "local_acesso": "PORTARIA"}`), gravação de movimentação na catraca e retorno de `ScanResponse` (`HTTP 200`, `status: true`).
- **7% — `POST /api/v1/auth/pessoa/login`**: autenticação manual com verificação de hash `bcrypt` (`pwdlib[bcrypt]`) e emissão de JWT/cookie.

Além do mix ponderado, os dois cenários dedicados da catraca exercitam isoladamente:
- **`printed_qr_scan_load`**: rajadas exclusivas de `POST /api/v1/movimentacao/scan` com token reutilizável `typ="printed"`, validando `HTTP 200`/`201` e `status === true`.
- **`dynamic_qr_anti_replay`**: emissão de token dinâmico `typ="dynamic"` (`GET /api/v1/auth/pessoa/me`), primeira leitura aceita em `POST /api/v1/movimentacao/scan` (`HTTP 200`/`201`) e segunda tentativa bloqueada com `HTTP 409 Conflict` (`responseCallback: http.expectedStatuses(409)` para não contabilizar o bloqueio esperado como falha de carga).

Cada iteração aplica `sleep(0.2)` (200 ms de *think time* simulado) e *timeout* por requisição de `10s`.

### 2.3 Cenários Configurados e Critérios de Aceite (`thresholds`)

Os quatro cenários executam em sequência no mesmo ensaio (com janelas de 5s de drenagem entre eles para evitar contaminação de métricas):

1. **`baseline_100_concurrent` (Carga Moderada Mista — 35s, início em `t=0s`):**
   - Rampa `0 -> 100 VUs` em `10s`, sustentação em `100 VUs` por `20s`, rampa de descida `100 -> 0 VUs` em `5s`.
2. **`printed_qr_scan_load` (Carga Dedicada de Catraca QR Impresso — 25s, início em `t=40s`):**
   - Rampa `0 -> 50 VUs` em `5s`, sustentação em `50 VUs` por `15s`, descida `50 -> 0 VUs` em `5s` (`POST /api/v1/movimentacao/scan` com `typ="printed"`).
3. **`dynamic_qr_anti_replay` (Verificação Anti-Replay QR Dinâmico — até 15s, início em `t=70s`):**
   - `1 VU`, `5` iterações sequenciais (`per-vu-iterations`), validando emissão de `typ="dynamic"` -> 1ª leitura aceita (`200`/`201`) -> replay rejeitado (`409`).
4. **`stress_peak_1000_concurrent` (Estresse / Pico Misto — 55s, início em `t=90s`):**
   - Rampa `0 -> 300 VUs` em `15s`, escalada `300 -> 1.000 VUs` em `15s`, sustentação em `1.000 VUs` por `15s`, descida `1.000 -> 0 VUs` em `10s`.

**Thresholds definidos:**
- Taxa global, de baseline e de leitura QR impresso (`printed_scan_req_failed`) de falhas HTTP: `rate < 0.05` (`< 5%`)
- Taxa de falha na validação anti-replay (`dynamic_replay_check_failed`): `rate == 0` (`0%`)
- Latência `p(95)` em leituras (`health`, `person_me`, `person_detail` e `baseline`): `p(95) < 500ms`
- Latência `p(95)` na leitura da catraca (`printed_scan_req_duration` e `http_req_duration{endpoint:movimentacao_scan}`): `p(95) < 800ms`
- Latência `p(95)` em login com `bcrypt` (`person_login`): `p(95) < 2000ms`

### 2.4 Comando para Reproduzir o Teste

> **Obrigatório em Ensaios de Carga (`RATE_LIMIT_ENABLED=false`):** com o `slowapi` ativo por padrão (`5/minute` em `/api/v1/auth/*` e `30/minute` em `GET /api/v1/pessoas/{matricula}`), os ensaios do k6 **devem** executar o container `backend` com **`RATE_LIMIT_ENABLED=false`** exclusivamente no ambiente isolado de teste. Sem essa definição explícita, o rate limiter retornará `HTTP 429 Too Many Requests` nas primeiras rajadas do mesmo IP, mascarando o gargalo real de banco de dados, pool de conexões e CPU da API.

Preencha as variáveis opcionais de teste de carga no seu `.env` local (conforme `.env.example`: `BASE_URL`, `STUDENT_LOGIN`, `STUDENT_PASSWORD`, `ADMIN_LOGIN`, `ADMIN_PASSWORD`), execute `db` e `backend` com `RATE_LIMIT_ENABLED=false` (repassado ao container pelo `docker-compose.yml`) e rode o `k6`:

```bash
RATE_LIMIT_ENABLED=false docker compose up -d --force-recreate db backend
docker compose exec -T backend env | grep RATE_LIMIT_ENABLED
docker run --rm --network host --env-file .env -i grafana/k6 run - < backend/tests/load/load_test.js
```

> Ao finalizar o ensaio em ambiente local, restaure `RATE_LIMIT_ENABLED=true` executando `docker compose up -d --force-recreate backend`. Em produção, **nunca** desative o rate limiter.

Também é possível informar as variáveis diretamente na linha de comando (incluindo `SCAN_ACCESS_POINT="PORTARIA"` e, opcionalmente, `PRINTED_QR_TOKEN`):

```bash
docker run --rm --network host \
  -e BASE_URL="http://localhost:8000" \
  -e STUDENT_LOGIN="<MATRICULA_ESTUDANTE_TESTE>" \
  -e STUDENT_PASSWORD="<SENHA_ESTUDANTE_TESTE>" \
  -e ADMIN_LOGIN="<LOGIN_ADMIN_TESTE>" \
  -e ADMIN_PASSWORD="<SENHA_ADMIN_TESTE>" \
  -e SCAN_ACCESS_POINT="PORTARIA" \
  -i grafana/k6 run - < backend/tests/load/load_test.js
```

---

## 3. Resultados Observados

> **Observação de execução (2026-12-08):** Rodada autenticada completa (`4.215` requisições HTTP totais em `2m30,4s` com `RATE_LIMIT_ENABLED=false` confirmado no container `backend`), exercitando os 4 cenários sequenciais e todo o mix ponderado — incluindo `POST /api/v1/movimentacao/scan` (`102` scans `200 OK` bem-sucedidos no mix inicial), `GET /api/v1/pessoas/{matricula}` (`86` sucessos, acima de `30/min`) e `POST /api/v1/auth/pessoa/login` (`51` sucessos, acima de `5/min`, `min = 166,94 ms`), comprovando a desativação efetiva do `slowapi`. Sob o mix completo com `bcrypt` síncrono e escritas concorrentes de catraca, a exaustão do `QueuePool` ocorreu já aos **`~84–94 VUs`** (`t = 8,8s`), mantendo o pool travado (`pool_timeout = 30s`) através das janelas de `5s` e causando timeouts em cascata nos cenários subsequentes (`printed_qr_scan_load`, `dynamic_qr_anti_replay` e `stress_peak_1000_concurrent`).

### 3.1 Comparativo entre Cenários

| Métrica | Cenário 1: `baseline_100_concurrent` (`35s`) | Cenário 2: `printed_qr_scan_load` (`25s`) | Cenário 3: `dynamic_qr_anti_replay` (`15s`) | Cenário 4: `stress_peak_1000_concurrent` (`55s`) | Consolidado Geral (`150,4s`) |
| :--- | :---: | :---: | :---: | :---: | :---: |
| **Total de Requisições / Checks** | `951` | `99` | `2` checks *(anti-replay)* | `3.159` | `4.215` reqs *(inclui `4` de `setup`)* |
| **Throughput Efetivo na Janela** | **`27,17 req/s`** *(`951 / 35s`)* | **`3,96 req/s`** *(`99 / 25s`)* | `0,13 checks/s` *(`2 / 15s`)* | **`57,44 req/s`** *(`3.159 / 55s`)* | `28,03 req/s` |
| **Taxa de Falha** | **`25,02%`** (`238 / 951`) ❌ | **`100,00%`** (`99 / 99`) ❌ | **`100,00%`** (`2 / 2` timeout no `me`) ❌ | **`100,00%`** (`3.159 / 3.159`) ❌ | `82,98%` (`3.498 / 4.215`) ❌ |
| **Latência Média (`avg`)** | **`2,65 s`** | `10,00 s` | — | `10,00 s` | `8,33 s` |
| **Latência Mediana (`med` / `p50`)** | **`291,64 ms`** | `10,00 s` | — | `10,00 s` | `10,00 s` |
| **Latência `p(90)`** | **`10,00 s`** *(timeout)* | `10,00 s` *(timeout)* | — | `10,00 s` *(timeout)* | `10,00 s` *(timeout)* |
| **Latência `p(95)`** | **`10,00 s`** *(timeout)* ❌ | `10,00 s` *(timeout)* ❌ | — | `10,00 s` *(timeout)* ❌ | `10,00 s` *(timeout)* ❌ |
| **Latência Máxima (`max`)** | **`10,00 s`** | `10,00 s` | — | `10,00 s` | `10,00 s` |
| **Status dos Thresholds** | **Saturado (`~84–94 VUs`)** | **Cascata de timeouts (`pool_timeout=30s`)** | **Bloqueado na emissão do QR (`me`)** | **Saturado (`100%` timeouts)** | `exit code 99` (limiares cruzados) |

> Nota: considerando exclusivamente as respostas HTTP bem-sucedidas (`{expected_response:true}`), as latências foram `avg = 207,12 ms`, `min = 1,13 ms`, `med = 138,56 ms`, `p(90) = 545,02 ms`, `p(95) = 626,73 ms` e `max = 1,30 s`.

### 3.2 Desempenho por Endpoint (Consolidado)

| Endpoint | Sucesso (`checks`) | `min` | `med` (`p50`) | `avg` | `p(95)` | Observação Técnica |
| :--- | :---: | :---: | :---: | :---: | :---: | :--- |
| `GET /health` | `17%` (`277 / 1.622`) | `1,13 ms` | `10,00 s` | `8,31 s` | `10,00 s` | Rápido antes da saturação (`min = 1,13 ms`), mas bloqueado pelo `get_db()` após `~84 VUs` |
| `GET /api/v1/auth/pessoa/me` | `16%` (`197 / 1.159`) | `2,47 ms` | `10,00 s` | `8,33 s` | `10,00 s` | 2 queries ORM (`pessoas` + `movimentacoes`) + assinatura JWT do QR dinâmico |
| `GET /api/v1/pessoas/{matricula}` | `17%` (`86 / 488`) | `3,18 ms` | `10,00 s` | `8,28 s` | `10,00 s` | Maior payload JSON; `86` sucessos comprovam ausência de `HTTP 429` (`RATE_LIMIT_ENABLED=false`) |
| `POST /api/v1/auth/pessoa/login` | `19%` (`51 / 262`) | `166,94 ms` | `10,00 s` | `8,12 s` | `10,00 s` | **Custo mínimo fixo ~167 ms** devido ao `bcrypt` síncrono retendo sessão do `QueuePool` |
| `POST /api/v1/movimentacao/scan` | `17%` mix (`102 / 579`) / `0%` isolado (`0 / 99`) | `6,42 ms` | `10,00 s` | `8,53 s` | `10,00 s` | `102` scans `printed` aceitos (`status: true`) antes do deadlock; cenário dedicado e anti-replay `dynamic` (`409`) bloqueados pelo timeout em cascata |

---

## 4. Análise de Gargalos

### 4.1 Ponto Exato de Inflexão (`~84 a 94 VUs` sob carga autenticada mista)

A telemetria segundo a segundo do k6 revelou que o sistema **não degradou de forma linear**, mas sofreu um **bloqueio abrupto (*cliff collapse*)** ainda durante a rampa inicial do Cenário 1 (`baseline_100_concurrent`):

- Até `t = 8,8s` (`84 VUs`), o backend processou **`713` iterações completas** sem falhas.
- Entre `t = 9,8s` (`94 VUs`) e `t = 10,8s` (`100 VUs`), o contador de iterações concluídas **travou em `713`**, derrubando a vazão útil para `0 iter/s` e mantendo o pool saturado além da janela de drenagem de `5s`, propagando timeouts (`10s`) para `printed_qr_scan_load`, `dynamic_qr_anti_replay` e `stress_peak_1000_concurrent`.

### 4.2 Gargalo Primário (Crítico): Exaustão do `QueuePool` SQLAlchemy + Contenção do Threadpool Síncrono AnyIO

A inspeção dos logs do container `carteira_backend` durante o pico capturou a exceção exata responsável pelo travamento:

```text
File "/opt/venv/lib/python3.11/site-packages/starlette/concurrency.py", line 34, in run_in_threadpool
  return await anyio.to_thread.run_sync(func)
...
File "/opt/venv/lib/python3.11/site-packages/sqlalchemy/pool/impl.py", line 165, in _do_get
  raise exc.TimeoutError(
sqlalchemy.exc.TimeoutError: QueuePool limit of size 5 overflow 10 reached, connection timed out, timeout 30.00
```

**Por que a vazão colapsou ao ultrapassar ~84–94 VUs?**
1. Todas as rotas, dependências de autenticação (`get_current_person` / `get_current_actor`) e `get_db()` em `app/core/database.py` são **síncronas** (`def`), sendo despachadas pelo FastAPI/Starlette para o **threadpool padrão do AnyIO (`40` worker threads por processo Uvicorn)**.
2. O `create_engine(settings.DATABASE_URL, pool_pre_ping=True)` utiliza os valores padrão do SQLAlchemy: **`pool_size=5` + `max_overflow=10` = máximo de `15` conexões simultâneas** com `pool_timeout=30s`.
3. Quando uma requisição autenticada executa `get_current_person` / `get_current_actor` dentro de `solve_dependencies`, o SQLAlchemy abre transação (`autobegin`) e **retém uma das `15` conexões do `QueuePool` presa àquela `Session`** até o término do endpoint e a execução do `finally: db.close()` (que também exige adquirir uma thread livre no pool de `40` threads do AnyIO).
4. Sob concorrência mista (`>84–94 VUs`), `15` requisições em andamento retêm todas as `15` conexões do banco enquanto aguardam na fila do AnyIO uma thread livre para concluir o endpoint (ou confirmar a escrita de `POST /api/v1/movimentacao/scan`) e rodar `db.close()`; simultaneamente, **todas as `40` threads do AnyIO são ocupadas por novas requisições bloqueadas dentro de `QueuePool._do_get(timeout=30.0)`** esperando uma conexão ser devolvida — gerando *deadlock/starvation* mútuo entre o pool de threads (`40`) e o pool de conexões (`15`)!
5. Enquanto isso, o container `carteira_db` (`PostgreSQL 15`) permaneceu ocioso e saudável (`healthy`), recebendo no máximo 15 conexões ativas (de um limite padrão de 100).

### 4.3 Gargalo Secundário: Processo Único do Uvicorn (`--workers 1`)

O `Dockerfile` de produção inicia `python -m uvicorn app.main:app --host 0.0.0.0 --port 8000` com **apenas 1 processo Python**:
- Limita o uso de CPU a um único interpretador (sujeito ao GIL do Python em código CPU-bound como validação Pydantic, serialização JSON e assinatura/verificação JWT).
- Limita todo o servidor a apenas `40` threads síncronas e `15` conexões de banco.

### 4.4 Gargalo Terciário: Custo de CPU do `bcrypt` com Sessão de Banco Aberta

No endpoint `POST /api/v1/auth/pessoa/login` (e `/api/v1/auth/login`):
- Mesmo no menor tempo observado (`min`), cada verificação consumiu **`166,94 ms`** (vs. `1,13 ms` em `/health`), consumidos quase integralmente pelo cálculo de `bcrypt` (`verify_password`).
- Como `db: Session = Depends(get_db)` mantém a transação/conexão do SQLAlchemy emprestada **durante os ~167 ms do `bcrypt`**, apenas 15 logins simultâneos são capazes de reter 100% do `QueuePool` do banco enquanto queimam CPU — um vetor clássico de negação de serviço (DoS acidental ou intencional) em instâncias pequenas da **Oracle Cloud Free Tier**.

---

## 5. Sugestões de Melhorias Arquiteturais Futuras (Priorizadas para Oracle Cloud Free Tier)

### Prioridade P0 — Eliminar o Deadlock entre Threadpool e `QueuePool` (Impacto Alto / Custo Zero de Infra)
1. **Migrar `database.py` e `get_db()` para `AsyncEngine` / `AsyncSession` (`sqlalchemy.ext.asyncio`):**
   - O driver `psycopg==3.3.9` já instalado no projeto suporta modo nativo assíncrono (`postgresql+psycopg_async://` ou `create_async_engine` com `postgresql+psycopg://`).
   - Com sessões assíncronas no *event loop*, a liberação de conexões não disputa threads com requisições entrantes, eliminando a estagnação observada a partir de `~84–94 VUs` sem aumentar o consumo de RAM na VM gratuita.
2. **Ajustar explicitamente os parâmetros do Pool em `create_engine` (solução imediata enquanto síncrono):**
   - Configurar `pool_size=20`, `max_overflow=25` (garantindo que `pool_size + max_overflow >= 40`, isto é, nunca inferior ao limite de 40 threads do AnyIO por worker) e reduzir `pool_timeout=5` para *fail-fast* em vez de travar threads por `30s`.

### Prioridade P1 — Múltiplos Workers Uvicorn Dimensionados à VM Oracle
1. **Configurar `--workers` proporcional às OCPUs disponíveis na VM:**
   - Em uma instância Ampere A1 (`2` a `4` OCPUs na Oracle Free Tier), executar **2 a 3 workers** Uvicorn (`--workers 2`), dimensionando o pool para respeitar `(pool_size + max_overflow) * workers <= 80` (deixando margem segura abaixo do `max_connections=100` do PostgreSQL).
2. **Desacoplar `GET /health` de checagens pesadas em probes de alta frequência:**
   - Manter `/health/live` leve (sem banco) para *liveness probes* frequentes e reservar a query `SELECT 1` para `/health/ready` (*readiness*).

### Prioridade P2 — Proteção contra Exaustão de CPU e Conexões no Login (`bcrypt`)
1. **Reforçar Rate Limiting na borda (proxy reverso) em conjunto com o `slowapi`:**
   - Embora o `slowapi` já esteja ativo na API (`5/minute` em autenticação), configurar bloqueio antecipado no proxy reverso (Caddy/Nginx) impede que rajadas atinjam o container Python/AnyIO na Oracle Cloud Free Tier.
2. **Liberar a conexão do banco antes de executar `verify_password`:**
   - Buscar apenas `(id, senha_hash, status, ...)` no banco, encerrar/devolver a conexão ao pool e executar a validação `bcrypt` em thread dedicada (`anyio.to_thread.run_sync`) com semáforo de concorrência máxima (ex.: máx. 4 hashes simultâneos), preservando conexões livres para leituras da catraca e carteiras digitais.

### Prioridade P3 — Cache de Leitura e Otimização de Consultas (Médio Prazo)
1. **Eager Loading (`selectinload` / `joinedload`) em `Pessoa.movimentacoes`:**
   - Evitar *lazy-loading* adicional ao serializar `GET /api/v1/auth/pessoa/me` e `GET /api/v1/pessoas/{matricula}`, além de limitar o histórico retornado na carteira mobile às últimas `N` movimentações (ex.: `LIMIT 20`) com índice composto `(pessoa_id, data_hora DESC)`.
2. **Cache em memória com TTL curto (ou Redis leve):**
   - Cachear por `15–30s` os metadados cadastrais imutáveis do titular em `GET /api/v1/auth/pessoa/me`, reduzindo drasticamente leituras repetitivas no PostgreSQL em horários de fila na entrada do campus.
