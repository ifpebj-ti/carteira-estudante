# Rotina de Backup e Restauração do Banco de Dados (PostgreSQL)

Este documento descreve a operação, o agendamento automatizado e o procedimento de restauração dos backups do banco PostgreSQL do sistema **Carteira Estudantil IFPE**.

---

## 1. Visão Geral

O utilitário [`backend/scripts/backup_db.py`](../backend/scripts/backup_db.py) realiza:
1. **Extração segura de credenciais:** lê `DATABASE_URL` (SQLAlchemy ou URI padrão PostgreSQL) ou, como fallback, `POSTGRES_HOST`, `POSTGRES_PORT`, `POSTGRES_DB`, `POSTGRES_USER` e `POSTGRES_PASSWORD`.
2. **Compactação nativa (`pg_dump --format=custom --compress=6`):** gera artefatos com timestamp UTC no formato `backup_carteira_YYYYMMDD_HHMMSS.dump`, passando `PGPASSWORD` exclusivamente no ambiente isolado do subprocesso (sem exposição em `ps`/linha de comando).
3. **Validação de integridade:** garante código de retorno `0` e tamanho `> 0` bytes; artefatos vazios ou parciais são removidos imediatamente e encerram o processo com código `1`.
4. **Política de retenção local:** remove automaticamente arquivos `backup_carteira_*.dump` / `backup_carteira_*.sql.gz` mais antigos que `BACKUP_RETENTION_DAYS` (padrão: `7` dias).
5. **Upload off-site opcional (OCI Object Storage / S3):** quando `S3_ENDPOINT_URL`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` e `S3_BUCKET_NAME` estão configurados (e `BACKUP_UPLOAD_TO_S3` não está desabilitado), envia cópia para o bucket S3-compatível em `backups/<arquivo>.dump`.

### Variáveis de Ambiente Suportadas

| Variável | Obrigatória | Padrão | Descrição |
| :--- | :---: | :---: | :--- |
| `DATABASE_URL` | Condicional* | — | URI de conexão (`postgresql://` ou `postgresql+psycopg://`). |
| `POSTGRES_HOST` | Não | `localhost` | Host do PostgreSQL quando `DATABASE_URL` não está definida. |
| `POSTGRES_PORT` | Não | `5432` | Porta TCP do PostgreSQL. |
| `POSTGRES_DB` | Condicional* | — | Nome do banco quando `DATABASE_URL` não está definida. |
| `POSTGRES_USER` | Condicional* | — | Usuário do banco quando `DATABASE_URL` não está definida. |
| `POSTGRES_PASSWORD` | Não | `""` | Senha injetada via `PGPASSWORD` no subprocesso do `pg_dump`. |
| `BACKUP_DIR` | Não | `./backups` | Diretório local de destino dos arquivos de backup. |
| `BACKUP_RETENTION_DAYS` | Não | `7` | Dias de retenção local antes do expurgo automático (`>= 1`). |
| `BACKUP_UPLOAD_TO_S3` | Não | Automático | `true`/`false` para forçar ou desativar o envio ao Object Storage. |
| `BACKUP_S3_PREFIX` | Não | `backups` | Prefixo de chave usado no bucket S3/OCI. |

*\*Defina `DATABASE_URL` **ou** o par `POSTGRES_DB` + `POSTGRES_USER`.*

---

## 2. Execução Manual

### 2.1. Ambiente Local (Host com `postgresql-client` e `uv`)

Com o contêiner `db` ativo (`docker compose up -d db`, porta `5432` exposta localmente):

```bash
DATABASE_URL="postgresql://postgres:senha_exemplo_aqui@localhost:5432/carteira_estudantil" \
BACKUP_DIR="./backups" \
BACKUP_RETENTION_DAYS=7 \
uv --directory backend run python scripts/backup_db.py
```

### 2.2. Via Docker Compose (Desenvolvimento e Produção)

Como em produção (`docker-compose.prod.yml`) a porta `5432` do PostgreSQL permanece isolada na rede interna Docker, há duas formas recomendadas:

**Opção A — Executar `backup_db.py` em contêiner efêmero na rede interna do Compose (suporta retenção + upload OCI/S3):**

```bash
cd ~/carteira-estudante
mkdir -p backups

docker run --rm \
  --network carteira-estudante_default \
  --env-file .env \
  -e POSTGRES_HOST=db \
  -e DATABASE_URL="" \
  -e BACKUP_DIR=/backups \
  -v "$(pwd)/backend/scripts:/scripts:ro" \
  -v "$(pwd)/backups:/backups" \
  postgres:15-alpine \
  sh -c "apk add --no-cache python3 py3-boto3 >/dev/null && python3 /scripts/backup_db.py"
```

*(Caso não utilize upload para OCI/S3, passe `-e BACKUP_UPLOAD_TO_S3=false` e remova `py3-boto3` do comando `apk add`.)*

**Opção B — Dump pontual rápido direto pelo contêiner `db` (`docker compose exec`):**

```bash
mkdir -p backups
docker compose -f docker-compose.prod.yml exec -T db sh -c \
  'PGPASSWORD="$POSTGRES_PASSWORD" pg_dump -Fc -Z 6 --no-owner --no-privileges -U "$POSTGRES_USER" -d "$POSTGRES_DB"' \
  > "backups/backup_carteira_$(date -u +%Y%m%d_%H%M%S).dump"
```

---

## 3. Agendamento Diário na VM de Produção

### 3.1. Opção recomendada: `systemd` Timer (diário às 03:00 UTC)

1. Crie `/etc/systemd/system/carteira-db-backup.service`:

```ini
[Unit]
Description=PostgreSQL Backup - Carteira Estudantil IFPE
After=docker.service
Requires=docker.service

[Service]
Type=oneshot
User=ubuntu
WorkingDirectory=/home/ubuntu/carteira-estudante
ExecStart=/usr/bin/docker run --rm \
  --network carteira-estudante_default \
  --env-file /home/ubuntu/carteira-estudante/.env \
  -e POSTGRES_HOST=db \
  -e DATABASE_URL= \
  -e BACKUP_DIR=/backups \
  -e BACKUP_RETENTION_DAYS=7 \
  -v /home/ubuntu/carteira-estudante/backend/scripts:/scripts:ro \
  -v /home/ubuntu/carteira-estudante/backups:/backups \
  postgres:15-alpine \
  sh -c "apk add --no-cache python3 py3-boto3 >/dev/null && python3 /scripts/backup_db.py"
```

2. Crie `/etc/systemd/system/carteira-db-backup.timer`:

```ini
[Unit]
Description=Executa backup diário do PostgreSQL às 03:00 UTC

[Timer]
OnCalendar=*-*-* 03:00:00 UTC
Persistent=true
RandomizedDelaySec=120

[Install]
WantedBy=timers.target
```

3. Habilite e valide o timer:

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now carteira-db-backup.timer
sudo systemctl list-timers carteira-db-backup.timer
```

### 3.2. Alternativa via `cron`

Adicione ao `crontab -e` do usuário operacional na VM:

```cron
0 3 * * * cd /home/ubuntu/carteira-estudante && /usr/bin/docker run --rm --network carteira-estudante_default --env-file .env -e POSTGRES_HOST=db -e DATABASE_URL= -e BACKUP_DIR=/backups -v "$PWD/backend/scripts:/scripts:ro" -v "$PWD/backups:/backups" postgres:15-alpine sh -c "apk add --no-cache python3 py3-boto3 >/dev/null && python3 /scripts/backup_db.py" >> /var/log/carteira-backup.log 2>&1
```

---

## 4. Procedimento de Restauração (`pg_restore`) e Teste Periódico

> **Atenção:** Antes de restaurar sobre o banco de produção, gere sempre um snapshot de segurança do estado atual e pause temporariamente o contêiner `backend` para encerrar conexões ativas.

### 4.1. Restauração Passo a Passo em Produção

1. Interrompa a API para evitar escritas concorrentes:
   ```bash
   cd ~/carteira-estudante
   sudo IMAGE_TAG="$(cat .last_deployed_tag)" docker compose -f docker-compose.prod.yml stop backend
   ```

2. Restaure o arquivo `.dump` (formato customizado `-Fc`) com `pg_restore`:
   ```bash
   BACKUP_FILE="backups/backup_carteira_YYYYMMDD_HHMMSS.dump"

   cat "${BACKUP_FILE}" | sudo IMAGE_TAG="$(cat .last_deployed_tag)" \
     docker compose -f docker-compose.prod.yml exec -T db sh -c \
     'PGPASSWORD="$POSTGRES_PASSWORD" pg_restore --clean --if-exists --no-owner --no-privileges -U "$POSTGRES_USER" -d "$POSTGRES_DB"'
   ```
   *(Caso o artefato seja um dump SQL texto compactado `.sql.gz`, utilize `gunzip -c "${BACKUP_FILE}" | ... psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB"`).*

3. Suba novamente o `backend` e valide o healthcheck:
   ```bash
   sudo IMAGE_TAG="$(cat .last_deployed_tag)" docker compose -f docker-compose.prod.yml start backend
   curl -fsS http://localhost:8000/health
   ```

### 4.2. Teste Periódico de Restore (Validação Mensal sem Impacto)

Recomenda-se validar mensalmente o último arquivo gerado restaurando-o em um banco temporário isolado (`carteira_restore_verify`):

```bash
LATEST_DUMP="$(ls -1t backups/backup_carteira_*.dump | head -n 1)"

# 1. Cria banco temporário isolado
docker compose exec -T db sh -c \
  'PGPASSWORD="$POSTGRES_PASSWORD" psql -U "$POSTGRES_USER" -d postgres -c "DROP DATABASE IF EXISTS carteira_restore_verify; CREATE DATABASE carteira_restore_verify;"'

# 2. Executa pg_restore no banco temporário
cat "${LATEST_DUMP}" | docker compose exec -T db sh -c \
  'PGPASSWORD="$POSTGRES_PASSWORD" pg_restore --no-owner --no-privileges -U "$POSTGRES_USER" -d carteira_restore_verify'

# 3. Confere contagem de tabelas e registros essenciais
docker compose exec -T db sh -c \
  'PGPASSWORD="$POSTGRES_PASSWORD" psql -U "$POSTGRES_USER" -d carteira_restore_verify -c "SELECT count(*) AS total_pessoas FROM pessoas;"'

# 4. Remove o banco temporário após o teste
docker compose exec -T db sh -c \
  'PGPASSWORD="$POSTGRES_PASSWORD" psql -U "$POSTGRES_USER" -d postgres -c "DROP DATABASE carteira_restore_verify;"'
```
