# ADR-0001: Organização em Monorepo com Frontend Next.js e Backend FastAPI

- **Status:** Aceito
- **Data:** 2026-09-19 (documentado retroativamente em 2026-12-02)

## Contexto

O sistema de Carteira do Estudante do IFPE Campus Belo Jardim precisa atender três perfis distintos de uso (Titulares/Estudantes em dispositivos móveis, Porteiros na validação de entrada/saída via câmera e Administradores no painel web), mantendo governança única de código, CI/CD, segurança e entregas sincronizadas entre frontend, backend e infraestrutura.

## Decisão

Adotar estrutura de **monorepo** na raiz do projeto separando claramente:

- `frontend/`: aplicação web e mobile-first em **Next.js (App Router)** com **TypeScript** e **Tailwind CSS**, gerando build `output: "standalone"` para contêineres enxutos.
- `backend/`: API REST em **Python 3.11 + FastAPI** com documentação OpenAPI automática (`/docs`).
- `docs/` e `.github/`: documentação técnica/operacional, ADRs, modelagem de ameaças e pipelines unificadas.
- Orquestração unificada via `docker-compose.yml` (desenvolvimento) e `docker-compose.prod.yml` (produção).

## Alternativas Consideradas

- **Repositórios separados (`carteira-frontend` e `carteira-backend`):** rejeitado por dificultar a rastreabilidade entre user story, PR, testes integrados, releases sincronizadas e configuração única de Docker Compose exigidas pela disciplina.
- **Aplicação monolítica server-rendered (Django/Jinja):** rejeitado para permitir evolução independente da interface mobile/leitor de câmera no cliente (`@yudiel/react-qr-scanner`) e reaproveitamento da API REST por futuros clientes.

## Consequências

- **Positivas:** versionamento atômico, pipeline única de validação no GitHub Actions, facilidade para subir todo o ambiente com um único `docker compose up` e aderência direta ao requisito de monorepo.
- **Trade-offs:** necessita cuidado para manter caches e lockfiles isolados por subprojeto (`frontend/package-lock.json` e `backend/uv.lock`), além de exigir duas cadeias de build e testes na CI.
