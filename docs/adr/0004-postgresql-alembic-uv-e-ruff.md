# ADR-0004: Persistência PostgreSQL + Alembic e Toolchain Python com `uv` e `Ruff`

- **Status:** Aceito
- **Data:** 2026-09-25 (documentado retroativamente em 2026-12-02)

## Contexto

Na fase inicial do projeto, o serviço Python era referenciado como `api`, utilizava `Flake8` para lint e não possuía resolução determinística de dependências via lockfile ou controle formal de evolução de esquema de banco de dados. Isso gerava inconsistências entre máquinas locais, contêineres e a esteira de CI/CD.

## Decisão

1. **Padronização da pasta e runtime (`backend/`):**
   - Consolidar o serviço Python em `backend/` usando **PostgreSQL 15** (`postgres:15-alpine`) com **SQLAlchemy 2.x** (`psycopg 3`) e migrações versionadas via **Alembic** (`backend/alembic/`).
2. **Gerenciamento de dependências com `uv`:**
   - Adotar `pyproject.toml` + `uv.lock` com `uv sync --locked` em build multi-stage no `backend/Dockerfile`, removendo `pip`/`setuptools` da imagem final de runtime.
3. **Qualidade e SAST com `Ruff` e `Bandit`:**
   - Substituir ferramentas antigas (como `Flake8`) pelo **Ruff** (`ruff check .` e `ruff format` cobrindo regras `E`, `F`, `W`, `I` e `S` do `flake8-bandit`) e complementar com **Bandit** (`bandit -r app/ -ll -ii`) no `.pre-commit-config.yaml` e na CI.

## Alternativas Consideradas

- **Manter `pip` + `requirements.txt` + `Flake8`/`Black`/`isort`:** rejeitado por exigir múltiplas ferramentas separadas, builds mais lentos no Docker e menor determinismo na resolução de dependências transitivas.
- **`Base.metadata.create_all` sem migrações:** rejeitado para ambientes contínuos porque não preserva histórico nem permite alterações incrementais seguras em colunas e índices de produção.

## Consequências

- **Positivas:** builds Docker reproduzíveis e mais rápidos, linter único de alta velocidade no pre-commit e na CI, e evolução rastreável do banco relacional via Alembic.
- **Trade-offs:** o código de `backend/app/core/database.py` atualmente usa `Session` síncrona com `QueuePool` padrão (como documentado em `docs/load-test-report.md`, migrar para `AsyncSession` ou dimensionar o pool é a principal evolução prevista para alta concorrência).
