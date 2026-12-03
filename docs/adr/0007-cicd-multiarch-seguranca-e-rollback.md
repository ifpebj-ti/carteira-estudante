# ADR-0007: Pipeline CI/CD Multi-arquitetura, DAST/SAST/Trivy e Deploy com Rollback

- **Status:** Aceito
- **Data:** 2026-11-20 (documentado retroativamente em 2026-12-02)

## Contexto

O ambiente de produção roda em VM IaaS na Oracle Cloud (que inclui instâncias ARM64 Ampere A1 além de x86_64/amd64) e exige conformidade contínua com requisitos de qualidade, segurança automatizada (0 vulnerabilidades críticas), publicação em registry (GHCR), releases versionadas e recuperação rápida em caso de falha de deploy.

## Decisão

1. **Esteira de CI (`.github/workflows/ci.yml`):**
   - **Backend:** `ruff check .`, `bandit -r app/ -ll -ii`, `pytest` com cobertura mínima de **70%** (`--cov-fail-under=70`), DAST autenticado com **OWASP ZAP** e scan de imagem com **Trivy** (`CRITICAL,HIGH` com `exit-code: 1`).
   - **Frontend:** `npm ci`, `npm run lint`, `npm run typecheck`, `npm run test:coverage` (Vitest com cobertura mínima configurada em `vitest.config.ts`), scan de imagem com **Trivy** e DAST com **OWASP ZAP** contra `http://localhost:3000`.
   - **Publicação Multi-arch:** build e push de imagens `linux/amd64,linux/arm64` para `ghcr.io/<owner>/carteira-backend` e `carteira-frontend` usando tags SemVer / `sha-<commit>`.
2. **Release e Changelog automatizados (`.github/workflows/release.yml` + `.releaserc.json`):**
   - Uso de `semantic-release` na `main` baseado em Conventional Commits, disparando build versionado (`NEXT_PUBLIC_APP_VERSION`) e abertura automática de PR atualizando `CHANGELOG.md`.
3. **CD com Healthcheck e Rollback Automático (`deploy-prod` e `docs/rollback.md`):**
   - O deploy via SSH na VM registra `.last_deployed_tag`, executa `docker compose -f docker-compose.prod.yml pull && up -d` e valida `http://localhost:8000/health` e `http://localhost:3000`. Se falhar, executa rollback automático para a tag anterior.

## Alternativas Consideradas

- **Build apenas `linux/amd64` ou build direto na VM de produção:** rejeitado por incompatibilidade com VMs ARM64 da Oracle Cloud Free Tier e por consumir RAM/CPU limitadas da VM durante builds de Next.js/Python.

## Consequências

- **Positivas:** garantia automatizada de qualidade e segurança antes de cada merge na `main` (`docs/branch-protection.md`), portabilidade entre arquiteturas e deploys rastreáveis por tag imutável.
- **Trade-offs:** tempo de execução maior na pipeline (QEMU multi-arch + scans Trivy/ZAP) e necessidade de manter `--no-build` / `IMAGE_TAG` sincronizados entre CI e VM.
