# Guia de Segurança e Privacidade (LGPD)

## 1. Visão Geral

Este guia consolida os controles técnicos de segurança da informação e conformidade com a **Lei Geral de Proteção de Dados (LGPD — Lei nº 13.709/2018)** implementados no sistema **Carteira do Estudante — IFPE Campus Belo Jardim**.

Os controles seguem os princípios de **finalidade, adequação, necessidade (minimização), segurança e prevenção**, protegendo dados cadastrais e registros de circulação dos titulares (`pessoas`) e operadores (`usuarios_sistema`).

---

## 2. Minimização e Proteção de Dados Pessoais (PII)

### 2.1 Inventário e Integridade Cadastral

O modelo `Pessoa` (`backend/app/models/pessoa.py`) armazena exclusivamente os dados necessários para emissão da carteira institucional e controle de acesso ao campus: `matricula`, `nome`, `cpf`, `email`, `data_nascimento`, `curso`, `tipo_vinculo`, `modalidade`, `status_matricula`, `is_interno`, `foto_url` e registros de entrada/saída (`movimentacoes`).

- **Normalização e unicidade de e-mail:** o e-mail é normalizado com `.strip().lower()` nas camadas de entrada/serviço e protegido no PostgreSQL pelo índice único funcional `uq_pessoas_lower_email` (`lower(email)`), evitando duplicidade de contas por variação de maiúsculas/minúsculas.
- **Integridade de vínculo:** a `CheckConstraint` `ck_pessoas_status_matricula_valid` restringe `status_matricula` aos valores institucionais válidos (`Ativo`, `Suspenso`, `Cancelado`, `Trancado`, `Inativo`, `Expulso`, `Formado`) ou `NULL`.
- **Exclusão lógica e retenção:** registros desativados utilizam `deleted_at` (*soft delete*) preservando integridade referencial do histórico de portaria, e cópias de segurança seguem a rotina descrita em [Rotina de Backup e Restauração do Banco de Dados](database-backup.md).

### 2.2 Minimização de Payloads por Contexto

- **Sem exposição de credenciais:** `senha_hash` nunca é incluído nos schemas de resposta (`PessoaResponse`, `PessoaDetailResponse`, `PessoaMeResponse`).
- **Leitura na portaria (`ScanResponse`):** ao validar o QR Code em `POST /api/v1/movimentacao/scan`, a resposta limita-se a `student_name`, `student_photo_url`, `student_tipo_vinculo`, `movement_type`, `local_acesso`, `status` e `created_at` — sem expor `cpf`, `email` ou `data_nascimento` na tela do porteiro.
- **Histórico para o titular (`PessoaMovimentacaoResponse`):** o retorno destinado ao estudante oculta `operador_id` e `operador_nome`, exibindo apenas sentido, local e horário do próprio acesso.
- **Prevenção de cache compartilhado:** todas as respostas da API (exceto `/static/`) recebem `Cache-Control: no-store, no-cache, must-revalidate` e `Cross-Origin-Resource-Policy: same-origin` em `backend/app/main.py`.

### 2.3 Controle de Acesso Baseado em Perfil (RBAC) e Prevenção de IDOR

A autorização autoritativa é aplicada no backend (`backend/app/api/dependencies/security.py`), complementada pela triagem de rotas no frontend (`frontend/proxy.ts`):

- **Separação estrita de papéis:** `ADMIN` (gestão cadastral e importação em lote), `PORTEIRO` (leitura de QR Code e registro na portaria) e titular (`Pessoa`, acesso restrito à própria carteira digital e foto).
- **Mitigação de IDOR:**
  - `verify_person_read_access` em `GET /api/v1/pessoas/{matricula}` permite leitura irrestrita apenas a `ADMIN` (bloqueando `PORTEIRO` com `403`) e exige que titulares consultem apenas a própria matrícula (`actor.id == target_person.id`).
  - `verify_photo_upload_access` restringe o envio de foto ao `ADMIN` ou ao próprio titular (`actor.id == pessoa_id`).

### 2.4 Armazenamento Seguro de Fotos

O fluxo de fotos segue a arquitetura definida no [ADR-0005](adr/0005-armazenamento-fotos-object-storage-s3.md):

- Validação obrigatória de extensão (`.jpg`, `.jpeg`, `.png`, `.webp`), `Content-Type`, limite de `5 MB` (`MAX_PHOTO_UPLOAD_BYTES`), decodificação íntegra com `Pillow` (`Image.verify()` + `load()`) e limite de `25.000.000` pixels contra *decompression bombs*.
- Persistência em **Object Storage S3-compatível (OCI)** via `boto3` (`s3v4`) em produção (ou `/static/photos` em fallback local) e filtragem de origens confiáveis no componente `PessoaPhoto.tsx`.

---

## 3. Autenticação, Sessão e Cabeçalhos de Segurança

Conforme detalhado no [ADR-0002](adr/0002-autenticacao-hibrida-httponly-rbac.md):

- **Google OAuth2 / SSO institucional:** o fluxo `/api/v1/auth/login/google` e `/api/v1/auth/callback` valida o domínio do e-mail contra `GOOGLE_ALLOWED_DOMAINS` (incluindo `ifpe.edu.br`), rejeitando domínios não autorizados antes da emissão de sessão.
- **Cookies de sessão protegidos:** o JWT (`HS256`) é gravado no cookie `access_token` com flags `HttpOnly`, `SameSite=Lax` e `Secure=True` em produção, eliminando exposição a scripts XSS via `localStorage`.
- **Troca e recuperação segura de senha:**
  - `POST /api/v1/auth/change-password` exige sessão válida, valida a senha atual, aplica política de senha forte (`>= 8` caracteres, maiúscula, minúscula, dígito, especial e limite de `72` bytes do `bcrypt`), invalida atomicamente quaisquer tokens pendentes em `password_reset_tokens`, incrementa `token_version` para revogar JWTs anteriores e limpa o cookie de sessão.
  - `POST /api/v1/auth/forgot-password` aplica anti-enumeração (sempre `HTTP 200` neutro), gera token `secrets.token_urlsafe(32)`, remove tokens expirados, invalida solicitações anteriores pendentes do usuário, persiste **apenas o hash SHA-256** em `password_reset_tokens` (`expires_at` padrão de `30` minutos) e agenda o envio de e-mail via SMTP em `BackgroundTasks` (evitando canal lateral temporal e retenção de conexão do pool durante I/O de rede), sem expor o token em logs de produção.
  - `POST /api/v1/auth/reset-password` valida hash, expiração e uso único (`used_at IS NULL`), atualiza a senha, marca `used_at` e incrementa `token_version` atomicamente.
  - Ambos os endpoints de recuperação são protegidos por `slowapi` (`RATE_LIMIT_PASSWORD_RECOVERY = "3/minute"`), e `change-password` utiliza `RATE_LIMIT_AUTH` (`5/minute`).
- **Hashing e *Timing Equalizer* no login:** senhas utilizam `pwdlib[bcrypt]` com guarda de comprimento máximo de `72` bytes (`MAX_BCRYPT_PASSWORD_BYTES`). Quando a conta não existe, não possui `senha_hash` ou a senha excede o limite, `_verify_stored_password` (`backend/app/api/routers/auth.py`) executa `verify_password("", DUMMY_PASSWORD_HASH)` antes de retornar `401 Unauthorized`, equalizando o tempo de resposta e mitigando enumeração de usuários por canal lateral temporal.
- **Cabeçalhos HTTP e proxy reverso:** `backend/app/main.py` aplica `X-Content-Type-Options: nosniff` e `Strict-Transport-Security: max-age=31536000; includeSubDomains` (em produção ou HTTPS). O `ProxyHeadersMiddleware` é registrado por último (camada mais externa na ordem LIFO do Starlette) e aceita apenas origens listadas em `TRUSTED_PROXY_HOSTS`, bloqueando *spoofing* de `X-Forwarded-Proto` e `X-Forwarded-For`.

---

## 4. Resiliência e Redução da Superfície de Ataque

As medidas arquiteturais de endurecimento estão registradas no [ADR-0008](adr/0008-rate-limiting-e-hardening-seguranca.md):

- **Rate Limiting (`slowapi`):** configurado em `backend/app/core/rate_limit.py` (habilitável via `RATE_LIMIT_ENABLED`) com limite de **`5/minute`** (`RATE_LIMIT_AUTH`) nos endpoints `/api/v1/auth/login`, `/api/v1/auth/pessoa/login`, `/api/v1/auth/login/google` e `/api/v1/auth/callback`, e **`30/minute`** (`RATE_LIMIT_PERSON_READ`) em `GET /api/v1/pessoas/{matricula}`, retornando HTTP `429 Too Many Requests` ao exceder a cota.
- **Paginação limitada:** `GET /api/v1/pessoas` impõe `skip >= 0` e `1 <= limit <= 200` via `Query`, prevenindo extração irrestrita em massa e exaustão de memória/serialização.
- **Hardening de produção (`ENVIRONMENT == "production"`):** `create_app()` desabilita `/docs`, `/redoc` e `/openapi.json` (`None`), reduzindo reconhecimento automatizado da superfície de endpoints.
- **Sanitização de `/health`:** `GET /health` (`backend/app/api/routers/health.py`) responde apenas `{"status": "ok"}` (HTTP `200`) ou `{"status": "error"}` (HTTP `500`), registrando exceções detalhadas somente nos logs internos do servidor.
- **Limites em upload em lote:** planilhas CSV/XLSX/Parquet respeitam `MAX_BATCH_UPLOAD_BYTES` (`10 MB`) e `MAX_BATCH_IMPORT_ROWS` (`5.000` linhas), além de proteção contra ZIP/Parquet bombs.

---

## 5. Integridade de Acesso na Portaria (Catraca)

O controle físico de entrada e saída combina autenticidade criptográfica da credencial com verificação em tempo real do vínculo acadêmico:

- **QR Code dinâmico assinado (`backend/app/services/qr_crypto_service.py`):** tokens JWT curtos (`QR_CODE_EXPIRE_SECONDS = 180` segundos) contendo apenas `sub` e `exp`. Na leitura (`POST /api/v1/movimentacao/scan`), o backend rejeita qualquer token que contenha claims de sessão (`account_type`, `role`, `perfil`), impedindo reutilização de tokens de autenticação como passe de catraca, enquanto o leitor web decodifica localmente via `zxing-wasm` ([ADR-0003](adr/0003-qr-code-dinamico-jwt-e-wasm-local.md)).
- **Validação estrita de vínculo ativo:** `validate_student_status` (`backend/app/services/movimentacao_service.py`) exige simultaneamente carteira habilitada (`status == True`) e matrícula estritamente ativa (`status_matricula == "Ativo"`), bloqueando com `403 Forbidden` qualquer situação irregular (`Suspenso`, `Cancelado`, `Trancado`, `Inativo`, `Expulso`, `Formado` ou indefinida).
