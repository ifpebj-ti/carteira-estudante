# Observabilidade — Métricas, Logs Estruturados e Tracing Distribuído

Este guia descreve a arquitetura e a operação da stack de observabilidade do projeto **Carteira do Estudante (IFPE Campus Belo Jardim)** definida em [docker-compose.observability.yml](../docker-compose.observability.yml).

---

## 1. Componentes da Stack

| Pilar | Ferramenta | Origem dos Dados | Porta Local (Loopback) |
| :--- | :--- | :--- | :--- |
| **Métricas HTTP** | Prometheus (`prom/prometheus:v2.55.1`) | Scrape em `backend:8000/metrics` a cada `15s` ([prometheus.yml](../infra/observability/prometheus/prometheus.yml)) | `127.0.0.1:9090` |
| **Dashboards** | Grafana (`grafana/grafana:11.3.1`) | Datasources (`Prometheus` + `Jaeger`) e dashboard [carteira-estudante-api.json](../infra/observability/grafana/dashboards/carteira-estudante-api.json) pré-provisionados | `127.0.0.1:3001` |
| **Tracing Distribuído** | Jaeger (`jaegertracing/all-in-one:1.62.0`) | Exportação OTLP/HTTP enviada pelo `backend` para `http://jaeger:4318/v1/traces` (`OTEL_EXPORTER_OTLP_ENDPOINT`) | `127.0.0.1:16686` *(OTLP `4318` apenas na rede `carteira_net`)* |
| **Logs Estruturados** | JSON (`app.http`) + Dozzle (`amir20/dozzle:latest`) | Logs JSON em `stdout` com `timestamp`, `level`, `method`, `path` (template de rota), `status_code`, `duration_ms` e `X-Request-ID` | `127.0.0.1:8080` |
| **Host / Contêineres** | Glances (`nicolargo/glances:latest-full`) | Métricas de CPU, memória e I/O do host Docker | `61208` *(via `network_mode: host` — manter bloqueado no firewall externo)* |

---

## 2. Como Subir a Stack

### Produção (VM Oracle Cloud)

Configure `IMAGE_TAG`, `OTEL_EXPORTER_OTLP_ENDPOINT=http://jaeger:4318/v1/traces`, `GRAFANA_ADMIN_USER` e uma senha forte em `GRAFANA_ADMIN_PASSWORD` no arquivo `.env` e execute:

```bash
IMAGE_TAG="<tag-da-release>" docker compose -f docker-compose.prod.yml -f docker-compose.observability.yml up -d
```

### Desenvolvimento Local

```bash
OTEL_EXPORTER_OTLP_ENDPOINT=http://jaeger:4318/v1/traces docker compose -f docker-compose.yml -f docker-compose.observability.yml up -d
```

> **Nota:** Quando `OTEL_EXPORTER_OTLP_ENDPOINT` está vazio (padrão em testes automatizados ou dev sem Jaeger), [backend/app/core/observability.py](../backend/app/core/observability.py) degrada o tracing silenciosamente para *no-op*.

---

## 3. Acesso Seguro na VM Oracle via Túnel SSH

Todas as interfaces de observabilidade (`Grafana`, `Prometheus`, `Jaeger` e `Dozzle`) escutam **exclusivamente em `127.0.0.1`** na VM. Nunca abra essas portas na VCN/Security List da Oracle Cloud.

Para acessá-las localmente no navegador, abra um túnel SSH a partir da sua máquina:

```bash
ssh -N \
  -L 3001:127.0.0.1:3001 \
  -L 9090:127.0.0.1:9090 \
  -L 16686:127.0.0.1:16686 \
  -L 8080:127.0.0.1:8080 \
  ubuntu@<IP_VM_ORACLE>
```

Com o túnel ativo, acesse localmente:

- **Grafana:** `http://127.0.0.1:3001` (dashboard **Carteira Estudante API — Observabilidade** na pasta `Carteira Estudante`)
- **Jaeger UI:** `http://127.0.0.1:16686` (serviço `carteira-estudante-backend`)
- **Prometheus:** `http://127.0.0.1:9090` (`Status -> Targets`)
- **Dozzle (Logs):** `http://127.0.0.1:8080`

---

## 4. Controles de Segurança Aplicados

- **Bloqueio de `/metrics` na borda:** o [Caddyfile](../infra/caddy/Caddyfile) intercepta `/metrics` e `/metrics/*` antes dos `reverse_proxy`, respondendo `HTTP 403 Forbidden` externamente; apenas o Prometheus acessa `backend:8000/metrics` pela rede interna `carteira_net`.
- **Coletor OTLP interno:** a porta `4318` do Jaeger não é publicada no host — aceita spans apenas de contêineres na rede `carteira_net`.
- **Zero PII nos logs e métricas:** rotas parametrizadas são agrupadas por template (`/api/v1/pessoas/{matricula}`, `/static/{path}`), evitando exposição de matrículas, JWTs, cookies ou *query strings*.
- **Credenciais e retenção:** altere `GRAFANA_ADMIN_PASSWORD` antes de subir em produção (`GF_USERS_ALLOW_SIGN_UP=false` já vem habilitado); o Prometheus mantém retenção padrão de `15d` no volume `prometheus_data` e o Jaeger limita o armazenamento em memória a `10000` spans via `MEMORY_MAX_TRACES` (`JAEGER_MEMORY_MAX_TRACES`).
