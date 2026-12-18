# Infraestrutura, Proxy de Borda e Gestão de Stacks (Dockge)

Este guia documenta a configuração de borda em produção na VM Oracle Cloud e o gerenciamento de contêineres/stacks via **Dockge**.

---

## 1. Proteção de Borda (`/metrics` -> `HTTP 403`)

O endpoint `GET /metrics` da API FastAPI expõe métricas operacionais no formato Prometheus e deve permanecer acessível **apenas na rede interna** (nunca na internet pública), evitando reconhecimento de superfície de rotas e telemetria interna.

- **Proxy ativo em produção (Nginx Proxy Manager / OpenResty):** na VM Oracle Cloud, o proxy reverso e os certificados Let's Encrypt são operados via **Nginx Proxy Manager (NPM)** (executando **OpenResty / Nginx** internamente), mantendo paridade com as regras versionadas em [infra/openresty/api.carteira-ifpebj.me.conf](../infra/openresty/api.carteira-ifpebj.me.conf).
  - Bloqueia explicitamente `/metrics` e subcaminhos/variações de caixa (`location = /metrics` e `location ~* ^/metrics(/|$)`) com `deny all; return 403;` **antes** de encaminhar para `http://127.0.0.1:8000`.
  - Encaminha as demais requisições com `Host`, `X-Real-IP`, `X-Forwarded-For`, `X-Forwarded-Proto` e `X-Request-ID`.
- **Configuração alternativa (Caddy):** [infra/caddy/Caddyfile](../infra/caddy/Caddyfile)
  - Mantido em paridade com o OpenResty usando `@metrics path /metrics /metrics/*` retornando `HTTP 403` antes dos `reverse_proxy`, caso a equipe migre o edge proxy futuramente.

### Validação do bloqueio em produção

```bash
curl -i [https://api.carteira-ifpebj.me/metrics](https://api.carteira-ifpebj.me/metrics)
```

Resultado esperado: resposta `HTTP/1.1 403 Forbidden` (ou `HTTP/2 403`) antes de atingir o backend Python.

---

## 2. Gestão de Stacks com Dockge (`docker-compose.infra.yml`)

O serviço `dockge` (`louislam/dockge:1`) está versionado em [docker-compose.infra.yml](../docker-compose.infra.yml) com a porta `5001` vinculada **estritamente em loopback (`127.0.0.1:${DOCKGE_PORT:-5001}:5001`)**.

### Como subir na VM Oracle

Configure `DOCKGE_PORT` e `DOCKGE_STACKS_DIR` no `.env` (padrões `5001` e `/opt/stacks`) e execute:

```bash
docker compose -f docker-compose.infra.yml up -d
```

### Stacks gerenciadas na VM Oracle

O Dockge centraliza o ciclo de vida, logs e status visual das stacks organizadas em `DOCKGE_STACKS_DIR` (padrão `/opt/stacks`):

- **Aplicação em Produção (`carteira-estudante` / [docker-compose.prod.yml](../docker-compose.prod.yml)):** `carteira_db_prod`, `carteira_backend_prod` e `carteira_frontend_prod`.
- **Observabilidade ([docker-compose.observability.yml](../docker-compose.observability.yml)):** `carteira_glances` e `carteira_dozzle` (e coletores/dashboards quando habilitados).
- **Infraestrutura ([docker-compose.infra.yml](../docker-compose.infra.yml)):** `carteira_dockge`.

### Acesso seguro via Túnel SSH ou Access List (NPM)

Nunca deixe a porta `5001` exposta livremente na internet pública pela Security List da Oracle Cloud. Na VM, os painéis auxiliares podem ser acessados de forma restrita por **Access List no Nginx Proxy Manager** (restrição por IP/autenticação via HTTPS) ou diretamente via **túnel SSH** quando vinculados em loopback:

```bash
ssh -N -L 5001:127.0.0.1:5001 ubuntu@<IP_VM_ORACLE>
```

Com o túnel ativo, acesse no navegador: `http://127.0.0.1:5001`.

### Cuidados de Segurança (`/var/run/docker.sock`)

- O acesso ao socket Docker concede privilégios administrativos sobre os contêineres do host; por isso, o Dockge é mantido em loopback (`127.0.0.1`, exigindo túnel SSH) ou protegido atrás de **Access List no Nginx Proxy Manager**, além de conta administrativa criada no primeiro acesso à UI.

---

## 3. Evidências de Validação em Produção

### Bloqueio externo em `https://api.carteira-ifpebj.me/metrics`

```text
HTTP/1.1 403 Forbidden
Server: openresty
Date: Sun, 13 Dec 2026 14:57:25 GMT
Content-Type: text/html
Content-Length: 150
Connection: keep-alive
Strict-Transport-Security: max-age=63072000; preload

<html>
<head><title>403 Forbidden</title></head>
<body>
<center><h1>403 Forbidden</h1></center>
<hr><center>openresty</center>
</body>
</html>
```

### Painel do Dockge em operação

![Painel do Dockge em operação na VM Oracle](./assets/dockge-producao.png)