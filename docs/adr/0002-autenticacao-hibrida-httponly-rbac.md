# ADR-0002: Autenticação Híbrida (Cookie `HttpOnly` + Google OAuth2) e RBAC em Camadas

- **Status:** Aceito
- **Data:** 2026-10-15 (documentado retroativamente em 2026-12-02)

## Contexto

O sistema possui dois tipos de contas no modelo de dados:

1. **Titulares (`pessoas`):** estudantes, professores, servidores e coordenação que acessam a carteira digital (`/mobile/aluno`) usando matrícula ou e-mail institucional + senha.
2. **Operadores (`usuarios_sistema`):** administradores (`ADMIN`) e porteiros (`PORTEIRO`) que acessam o painel administrativo (`/admin`) ou o leitor da portaria (`/mobile/leitor`), podendo autenticar via login/senha ou via Google SSO institucional.

Armazenar tokens JWT em `localStorage` expõe a sessão a ataques XSS e não funciona no roteamento server-side / middleware do Next.js.

## Decisão

Implementar autenticação híbrida centralizada no backend (`/api/v1/auth/login`, `/api/v1/auth/pessoa/login` e `/api/v1/auth/login/google`) emitindo JWT (`HS256`, validado com `PyJWT` e hashing de senha via `pwdlib[bcrypt]`) gravado em **cookie `HttpOnly` (`access_token`)** com `SameSite=Lax` e `Secure=True` em produção.

O controle de acesso (RBAC) opera em duas camadas:

1. **Camada de UI/Roteamento (`frontend/proxy.ts`):** decodifica o payload do cookie `access_token` apenas para redirecionar sessões ausentes, expiradas ou sem perfil compatível nas rotas `/admin`, `/mobile/leitor` e `/mobile/aluno`.
2. **Camada Autoritativa (`backend/app/api/dependencies/security.py`):** valida assinatura, expiração, `account_type`, status ativo no banco e perfil (`RoleChecker`, `get_current_user`, `get_current_person`, `get_current_actor`, `verify_person_read_access`, `verify_photo_upload_access`).

## Alternativas Consideradas

- **Token JWT em `localStorage` + header `Authorization`:** rejeitado pelo risco de leitura via XSS e impossibilidade de proteção de rotas no middleware/proxy do Next.js antes da renderização.
- **Autenticação exclusiva via Google OAuth2:** rejeitado porque estudantes e operadores locais nem sempre utilizam conta Google corporativa configurada em ambientes de teste/portaria.

## Consequências

- **Positivas:** mitigação de roubo de token por XSS, isolamento estrito entre contas `pessoa` e `operador` (`PORTEIRO` vs. `ADMIN`), e redirecionamento automático para a rota inicial de cada perfil.
- **Trade-offs:** exige `credentials: "include"` nas requisições `fetch` do frontend, configuração correta de CORS (`allow_credentials=True`) e uso de janelas separadas/privativas ao testar múltiplos perfis simultaneamente no mesmo navegador.
