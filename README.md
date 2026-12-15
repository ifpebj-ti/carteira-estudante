![Python](https://img.shields.io/badge/Python-3776AB?style=for-the-badge&logo=python&logoColor=white)
![FastAPI](https://img.shields.io/badge/FastAPI-009688?style=for-the-badge&logo=fastapi&logoColor=white)
![Next.js](https://img.shields.io/badge/Next.js-000000?style=for-the-badge&logo=next.js&logoColor=white)
![Docker](https://img.shields.io/badge/Docker-2496ED?style=for-the-badge&logo=docker&logoColor=white)
![Coverage Lines](https://github.com/ifpebj-ti/carteira-estudante/raw/badges/coverage-lines.svg)
![Coverage Branches](https://github.com/ifpebj-ti/carteira-estudante/raw/badges/coverage-branches.svg)
[![CI/CD Pipeline](https://github.com/ifpebj-ti/carteira-estudante/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/ifpebj-ti/carteira-estudante/actions/workflows/ci.yml)
[![Semantic Release](https://github.com/ifpebj-ti/carteira-estudante/actions/workflows/release.yml/badge.svg?branch=main)](https://github.com/ifpebj-ti/carteira-estudante/actions/workflows/release.yml)
[![Modelagem de Ameaças](https://github.com/ifpebj-ti/carteira-estudante/actions/workflows/threat-model.yml/badge.svg?branch=main)](https://github.com/ifpebj-ti/carteira-estudante/actions/workflows/threat-model.yml)
[![Code Scanning](https://img.shields.io/badge/code%20scanning-enabled-2ea44f?logo=github)](https://github.com/ifpebj-ti/carteira-estudante/security/code-scanning)
[![Dependabot](https://img.shields.io/badge/dependabot-enabled-025E8C?logo=dependabot)](https://github.com/ifpebj-ti/carteira-estudante/security/dependabot)

# 📘 Carteira do Estudante — IFPE Campus Belo Jardim

Sistema web e mobile-first para **identificação digital institucional** e **controle automatizado de entrada e saída** no campus do IFPE Belo Jardim, substituindo controles analógicos por carteiras digitais com QR Code dinâmico e validação em tempo real na portaria.

---

## 🚀 Funcionalidades Principais

- 🪪 **Carteira Digital (`/mobile/aluno`):** exibição de credencial institucional (Estudante, Professor, Servidor e Coordenação), QR Code dinâmico assinado por JWT, atualização automática e upload de foto com validação.
- 📷 **Leitor da Portaria (`/mobile/leitor`):** leitura de QR Code via câmera com decodificação WASM local, alternância automática de entrada/saída e histórico recente de acessos.
- 🖥️ **Painel Administrativo (`/admin`):** visão geral de movimentações, listagem/edição cadastral, importação em lote de planilhas e auditoria de acessos.
- 🔐 **Autenticação Híbrida e RBAC:** login unificado (matrícula/e-mail/login + senha), Google OAuth2 com cookie `HttpOnly`, alteração e recuperação de senha (`/esqueci-senha` e `/redefinir-senha`) com revogação server-side de sessões (`token_version`) e controle de acesso por perfil (`ADMIN`, `PORTEIRO`, titular).

---

## 🏗️ Arquitetura do Sistema

```mermaid
flowchart TB
    subgraph Users["Perfis de Acesso"]
        U1["Titular (Aluno / Servidor)"]
        U2["Porteiro (Portaria)"]
        U3["Administrador"]
    end

    subgraph Frontend["Frontend - Next.js (Porta 3000)"]
        Proxy["proxy.ts (RBAC de Rotas via Cookie HttpOnly)"]
        AuthUI["/, /esqueci-senha, /redefinir-senha (Login e Recuperação)"]
        MobileWallet["/mobile/aluno (Carteira + QR Dinâmico + Upload Foto)"]
        Scanner["/mobile/leitor (Leitor QR com zxing_reader.wasm local)"]
        Admin["/admin (Dashboard, Pessoas, Importação e Movimentações)"]
    end

    subgraph Backend["Backend - FastAPI (Porta 8000)"]
        AuthAPI["/api/v1/auth (Login, OAuth2 Google, /me, /pessoa/me, Senhas)"]
        PessoasAPI["/api/v1/pessoas (CRUD, Upload Lote Polars, Upload Foto)"]
        MovAPI["/api/v1/movimentacao (Scan QR JWT e Histórico)"]
        Health["/health (Healthcheck API + Banco)"]
    end

    subgraph Data["Dados e Armazenamento"]
        DB[("PostgreSQL 15 + Alembic")]
        Storage["Object Storage S3/OCI (ou /static/photos local)"]
    end

    U1 --> Proxy
    U2 --> Proxy
    U3 --> Proxy

    Proxy --> AuthUI
    Proxy --> MobileWallet
    Proxy --> Scanner
    Proxy --> Admin

    AuthUI -->|"Login / Reset / Change Password"| AuthAPI
    MobileWallet -->|"HTTPS / Cookie HttpOnly"| AuthAPI
    MobileWallet -->|"Upload Foto"| PessoasAPI
    Scanner -->|"Scan QR & Histórico"| MovAPI
    Admin -->|"Gestão Cadastral"| PessoasAPI

    AuthAPI --> DB
    PessoasAPI --> DB
    MovAPI --> DB
    Health --> DB
    PessoasAPI --> Storage
```

---

## 📁 Estrutura do Monorepo

```text
carteira-estudante/
├── frontend/               # Aplicação Next.js (App Router, TypeScript, Tailwind CSS, Vitest)
├── backend/                # API FastAPI (Python 3.11, uv, SQLAlchemy, Alembic, Ruff, Pytest)
│   ├── app/                # Módulos da API, modelos, schemas e serviços
│   ├── alembic/            # Migrações versionadas do banco de dados
│   ├── scripts/            # seed_db.py e backup_db.py
│   └── tests/              # Testes unitários/integração e teste de carga k6
├── docs/                   # Guias operacionais, relatórios e ADRs numerados (docs/adr/)
├── .github/                # Workflows CI/CD (Trivy, OWASP ZAP, Ruff, Bandit), templates e Dependabot
├── docker-compose.yml      # Orquestração local (db, backend, frontend, cloudbeaver)
├── docker-compose.prod.yml # Orquestração de produção com imagens do GHCR
└── .env.example            # Modelo de variáveis de ambiente
```

---

## ⚡ Guia de Início Rápido (Quickstart)

### Pré-requisitos
- **Git**
- **Docker** e **Docker Compose** (v2+)

### 1. Clonar o repositório e configurar variáveis de ambiente

```bash
git clone https://github.com/ifpebj-ti/carteira-estudante.git
cd carteira-estudante
cp .env.example .env
```

> No PowerShell (Windows): `Copy-Item .env.example .env`

### 2. Subir os contêineres

```bash
docker compose up -d --build
```

### 3. Aplicar migrações e popular dados iniciais (ambiente local)

```bash
docker compose exec backend alembic upgrade head
docker compose exec -e ENVIRONMENT=development -e SEED_DEFAULT_PASSWORD="SuaSenhaLocal123" backend python scripts/seed_db.py
```

### 4. Acessar a aplicação

| Serviço | URL |
| :--- | :--- |
| **Frontend (Login e Interfaces)** | [http://localhost:3000](http://localhost:3000) |
| **API Swagger / OpenAPI** | [http://localhost:8000/docs](http://localhost:8000/docs) |
| **Healthcheck da API** | [http://localhost:8000/health](http://localhost:8000/health) |
| **CloudBeaver (Admin DB opcional)** | [http://localhost:8978](http://localhost:8978) |

Contas geradas pelo `seed_db.py` (usando a senha definida em `SEED_DEFAULT_PASSWORD`):
- **Administrador:** `admin_teste`
- **Porteiro:** `porteiro_teste`
- **Estudante:** `20241EWBJ0999` ou `aluno_teste@discente.ifpe.edu.br`

### 5. Executar lint e testes

```bash
# Backend (Ruff, Bandit e Pytest com cobertura)
docker compose exec backend ruff check .
docker compose exec backend bandit -r app/ -ll -ii
docker compose exec -T backend pytest --cov=app --cov-branch --cov-fail-under=90

# Frontend (ESLint, TypeScript e Vitest com cobertura)
cd frontend
npm ci
npm run lint
npm run typecheck
npm run test:coverage
```

Para execução fora do Docker, configuração de S3/OAuth2, deploy em produção e solução de problemas, consulte a **[Wiki do Projeto](https://github.com/ifpebj-ti/carteira-estudante/wiki)** e os guias em `docs/`.

---

## 🛠️ Tecnologias Utilizadas

- **Frontend:** Next.js 16, React 19, TypeScript, Tailwind CSS 4, Vitest, ESLint, Prettier.
- **Backend:** Python 3.11, FastAPI, SQLAlchemy 2, Alembic, Polars, PyJWT, Pillow, `uv`, Ruff, Bandit, Pytest.
- **Banco de Dados & Storage:** PostgreSQL 15, Object Storage S3-compatível (OCI).
- **Infraestrutura, Segurança e Qualidade:** Docker / Docker Compose, GitHub Actions, GHCR, Trivy, OWASP ZAP, Grafana k6, Dependabot, Semantic Release.

---

## 👥 Equipe do Projeto

| Nome             | Função             | GitHub                                                |
| ---------------- | ------------------ | ----------------------------------------------------- |
| Gustavo Beserra  | DevSecOps/Infra/QA | [@guguinhaaax](https://github.com/guguinhaaax)        |
| Gustavo Nogueira | Frontend/UX        | [@GustavoNogue](https://github.com/GustavoNogue)      |
| Júlio César      | Backend/DB         | [@julio-cesar-santos](https://github.com/julio-cesar-santos) |

---

## 📚 Documentação, ADRs e Acompanhamento

- 📖 **Wiki do Projeto:** [Wiki no GitHub](https://github.com/ifpebj-ti/carteira-estudante/wiki)
- 📘 **Manual de Uso do Sistema:** [docs/manual-de-uso.md](docs/manual-de-uso.md)
- 🧪 **Estratégia de Testes e Gates de Qualidade:** [docs/testing-strategy.md](docs/testing-strategy.md)
- 🔒 **Guia de Segurança e Privacidade (LGPD):** [docs/security-lgpd.md](docs/security-lgpd.md)
- 📋 **Backlog e Acompanhamento (GitHub Projects):** [GitHub Projects](https://github.com/ifpebj-ti/carteira-estudante/projects)
- 🏛️ **Architecture Decision Records (ADRs):** [docs/adr/README.md](docs/adr/README.md)
- 🛡️ **Proteção de Branch (`main`):** [docs/branch-protection.md](docs/branch-protection.md)
- 🧱 **Infraestrutura, Proxy de Borda e Dockge:** [docs/infra.md](docs/infra.md)
- 💾 **Backup e Restauração do Banco:** [docs/database-backup.md](docs/database-backup.md)
- ⏪ **Procedimento de Rollback:** [docs/rollback.md](docs/rollback.md)
- 📊 **Observabilidade (Prometheus, Grafana e Jaeger):** [docs/observability.md](docs/observability.md)
- 📈 **Relatório de Testes de Carga (k6):** [docs/load-test-report.md](docs/load-test-report.md)
- 📝 **Histórico de Versões:** [CHANGELOG.md](CHANGELOG.md)
- 🧠 **Sprint Report:** [Acessar Apresentação no Canva](https://www.canva.com/design/DAHRXVlkBac/6a_kkPh-dPgYU30oEOfxBA/edit)
- 🎨 **Protótipos das Telas:** [Acessar Design no Visily](https://app.visily.ai/projects/9cf09f6d-b7e1-4075-84bd-d1164532fd8b/boards/2696481)

---

## 📄 Licença

Este projeto é distribuído sob a licença **Apache-2.0** — veja o arquivo [LICENSE](LICENSE) para mais detalhes.
