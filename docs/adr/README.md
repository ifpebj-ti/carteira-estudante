# Architecture Decision Records (ADRs)

Este diretório registra as decisões arquiteturais relevantes tomadas ao longo do desenvolvimento do sistema **Carteira do Estudante — IFPE Campus Belo Jardim**.

## Formato adotado

Cada ADR segue uma estrutura enxuta inspirada no padrão Michael Nygard / MADR:

- **Status:** `Aceito`, `Supersedido` ou `Depreciado`
- **Data:** data de registro/consolidação
- **Contexto:** problema técnico ou de negócio que motivou a decisão
- **Decisão:** solução escolhida
- **Alternativas Consideradas:** opções avaliadas e por que foram descartadas
- **Consequências:** impactos positivos, trade-offs e débitos técnicos assumidos

## Índice de Decisões

| ID | Título | Status |
| :--- | :--- | :---: |
| [ADR-0001](0001-monorepo-nextjs-fastapi.md) | Organização em Monorepo com Frontend Next.js e Backend FastAPI | Aceito |
| [ADR-0002](0002-autenticacao-hibrida-httponly-rbac.md) | Autenticação Híbrida (Cookie `HttpOnly` + Google OAuth2) e RBAC em Camadas | Aceito |
| [ADR-0003](0003-qr-code-dinamico-jwt-e-wasm-local.md) | QR Code Dinâmico Assinado via JWT e Leitor Web com WASM Local | Aceito |
| [ADR-0004](0004-postgresql-alembic-uv-e-ruff.md) | Persistência PostgreSQL + Alembic e Toolchain Python com `uv` e `Ruff` | Aceito |
| [ADR-0005](0005-armazenamento-fotos-object-storage-s3.md) | Armazenamento de Fotos em Object Storage S3-Compatível (OCI) com Fallback Local | Aceito |
| [ADR-0006](0006-importacao-em-lote-polars-validacao.md) | Importação em Lote Assíncrona com Polars e Validação Estrita de Planilhas | Aceito |
| [ADR-0007](0007-cicd-multiarch-seguranca-e-rollback.md) | Pipeline CI/CD Multi-arquitetura, DAST/SAST/Trivy e Deploy com Rollback | Aceito |
| [ADR-0008](0008-rate-limiting-e-hardening-seguranca.md) | Rate Limiting, Timing Equalizer no Login e Endurecimento de Produção | Aceito |
