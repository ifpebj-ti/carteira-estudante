# Estratégia de Testes e Gates de Qualidade

## 1. Visão Geral e Pirâmide de Testes

A estratégia de testes do sistema **Carteira do Estudante — IFPE Campus Belo Jardim** combina verificação estática, suítes unitárias e de integração em backend e frontend, análise dinâmica de segurança (DAST), varredura de imagens e testes de carga. O objetivo é detectar regressões funcionais e de autorização antes do merge na branch `main` (conforme documentado em [Regras de Proteção da Branch `main`](branch-protection.md) e [ADR-0007](adr/0007-cicd-multiarch-seguranca-e-rollback.md)).

| Camada | Ferramentas | Escopo Principal | Gate / Meta |
| :--- | :--- | :--- | :--- |
| **Análise Estática e SAST** | `Ruff`, `Bandit`, `ESLint`, `tsc` | Estilo, imports, tipagem TypeScript e vulnerabilidades estáticas Python | 0 erros e 0 alertas (`-ll -ii`) |
| **Unitários e Integração (Backend)** | `pytest`, `pytest-cov`, `TestClient`, PostgreSQL | Modelos, repositórios, serviços, RBAC, upload, catraca e endpoints REST | CI `>= 70%`; meta interna `>= 95%` (`> 99%` na U2) |
| **Unitários e Componentes (Frontend)** | `Vitest`, `@testing-library/react`, `jsdom`, `@vitest/coverage-v8` | Serviços HTTP, `proxy.ts` de roteamento, páginas e componentes UI | `99%` statements/functions/lines e `98%` branches |
| **Carga e Concorrência** | `Grafana k6` | Baseline (`100 VUs`) e pico (`1.000 VUs`) contra stack Docker | `req_failed < 5%`, leitura `p95 < 500ms`, login `p95 < 2000ms` |
| **Segurança Dinâmica e Contêiner** | `OWASP ZAP`, `Trivy` | DAST autenticado (backend/frontend) e CVEs `CRITICAL`/`HIGH` | `0` falhas bloqueantes (`exit-code: 1`) |

---

## 2. Testes de Backend (`pytest` + `pytest-cov`)

### 2.1 Padrão BDD e Organização

Os testes de backend residem em `backend/tests/` e são escritos integralmente em **inglês**, seguindo a convenção BDD:

```text
test_<function>_<behavior>_<context>
```

Essa padronização facilita a rastreabilidade direta entre a função sob teste, o comportamento esperado e a pré-condição exercitada (incluindo testes negativos de HTTP `401`, `403`, `422` e `429`).

### 2.2 Isolamento Transacional e de Estado

Em `backend/tests/conftest.py`, o ambiente de testes garante que nenhum teste mutile o banco principal nem contamine os testes seguintes:

- **Banco de testes dedicado (`_test`):** a fixture `create_test_database` (`scope="session", autouse=True`) deriva `TEST_DATABASE_URL` a partir de `settings.DATABASE_URL` usando `sqlalchemy.engine.make_url`, acrescenta o sufixo `_test`, cria o banco caso não exista (`_ensure_test_database_exists`), executa `Base.metadata.drop_all` / `create_all` no início e limpa o schema ao final da sessão.
- **Injeção de sessão e rollback por teste:** a fixture `db_session` cria uma sessão conectada ao banco de testes e a fixture `client` sobrescreve `app.dependency_overrides[get_db]` durante o ciclo de vida do `TestClient`, limpando os overrides ao final.
- **Reset do *rate limiter* (`slowapi`):** a fixture `reset_rate_limiter` (`autouse=True`) define `limiter.enabled = False` e executa `limiter.reset()` antes e depois de cada teste. Testes específicos de limitação de taxa (como `backend/tests/api/test_rate_limiting.py`) reabilitam o `limiter` localmente sem afetar o restante da suíte.

### 2.3 Cobertura de Linhas e Branches

- O `backend/pyproject.toml` define `addopts = "-v --tb=short --cov=app --cov-report=term-missing --cov-fail-under=70"`, alinhado ao piso mínimo executado na esteira de CI (`.github/workflows/ci.yml` com `--cov-branch`).
- Como padrão de engenharia do repositório, entregas de backend mantêm cobertura mínima de **≥ 95%**, tendo superado **99%** de cobertura combinada de linhas e branches nos ciclos recentes da entrega U2 (ex.: `99.65%` validados com `--cov-branch`).

### 2.4 Comandos de Execução

**Via Docker Compose (recomendado — utiliza o serviço `db` da rede Compose):**

```bash
docker compose exec -T backend pytest --cov=app --cov-branch --cov-report=term-missing
```

**Via `uv` no host (requer PostgreSQL acessível em `localhost:5432` e `DATABASE_URL` correspondente):**

```bash
uv --directory backend run pytest --cov=app --cov-branch --cov-report=term-missing
```

---

## 3. Testes de Frontend (`Vitest`)

A suíte do frontend está configurada em `frontend/vitest.config.ts` utilizando `Vitest`, `jsdom`, `@testing-library/react`, `@testing-library/user-event` e `@vitest/coverage-v8` (`__tests__/**/*.test.{ts,tsx}`), com `clearMocks: true` entre execuções.

### 3.1 Metas e Limiares de Cobertura

O arquivo `frontend/vitest.config.ts` impõe thresholds bloqueantes no provedor `v8`:

- **Globais:** `99%` de *statements*, `99%` de *functions*, `99%` de *lines* e `98%` de *branches*.
- **Por módulo crítico (`>= 95%` em todos os critérios):** `proxy.ts`, `services/**/*.ts`, `app/page.tsx`, `app/mobile/aluno/page.tsx` e `components/ui/PessoaPhoto.tsx`.

### 3.2 Comandos de Validação (`frontend/`)

```bash
cd frontend
npm run lint
npm run typecheck
npm run test:coverage
```

Para formatação padronizada antes de commits:

```bash
cd frontend
npm run format
```

---

## 4. Testes de Carga, Segurança Estática e Hooks Locais

### 4.1 Testes de Carga (`Grafana k6`)

Os ensaios de concorrência (`baseline_100_concurrent` com 100 VUs e `stress_peak_1000_concurrent` com até 1.000 VUs) utilizam o script `backend/tests/load/load_test.js` e estão documentados integralmente em [Relatório de Testes de Carga e Análise de Gargalos (k6)](load-test-report.md).

### 4.2 Gates Estáticos e Dinâmicos Obrigatórios

Antes do merge na `main`, a pipeline `.github/workflows/ci.yml` executa:

1. **Qualidade e SAST no Backend:**
   ```bash
   uv --directory backend run ruff check .
   uv --directory backend run ruff format --check .
   uv --directory backend run bandit -r app/ scripts/ -ll -ii
   ```
   *(Na CI, `ruff check .` e `bandit -r app/ -ll -ii` rodam dentro do contêiner `backend`.)*
2. **DAST e Scan de Imagens:** varredura autenticada com **OWASP ZAP** contra backend e frontend, além do **Trivy** (`CRITICAL,HIGH`, `exit-code: 1`) em `carteira-backend:latest` e `carteira-frontend:latest`.

### 4.3 Hooks de Pré-Commit Locais

O repositório define em `.pre-commit-config.yaml` verificações automáticas disparadas a cada `git commit`:

- Higiene de arquivos (`trailing-whitespace`, `end-of-file-fixer`, `check-yaml`, `check-added-large-files`, `check-merge-conflict`, `detect-private-key`).
- Qualidade Python (`ruff-check --fix` e `ruff-format` em `^backend/`).
- Execução da suíte `pytest` via Docker Compose (ou `uv run pytest` em fallback local) ao alterar arquivos `.py` do backend.
- Prettier e ESLint para alterações em `^frontend/`.
