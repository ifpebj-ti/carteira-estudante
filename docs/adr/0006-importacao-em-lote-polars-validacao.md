# ADR-0006: Importação em Lote Assíncrona com Polars e Validação Estrita de Planilhas

- **Status:** Aceito
- **Data:** 2026-11-25 (documentado retroativamente em 2026-12-02)

## Contexto

O campus precisa cadastrar e atualizar dezenas ou centenas de estudantes e servidores a partir de planilhas exportadas de sistemas acadêmicos sem bloquear a thread de resposta HTTP nem permitir uploads abusivos (arquivos gigantes, colunas malformadas ou CPFs inválidos).

## Decisão

1. **Parsing e validação síncrona prévia antes do background (`backend/app/api/routers/pessoas.py` e `upload_service.py`):**
   - O endpoint `POST /api/v1/pessoas/upload` (restrito a `ADMIN`) aceita `.csv`, `.xlsx` (via `openpyxl`) e `.parquet`.
   - Impõe limites explícitos de segurança: `MAX_BATCH_UPLOAD_BYTES = 10 MB` e `MAX_BATCH_IMPORT_ROWS = 5000`.
   - Usa **Polars** (`infer_schema=False` no CSV para preservar zeros à esquerda em CPF e matrícula), normaliza cabeçalhos, exige colunas obrigatórias (`matricula`, `nome`, `cpf`, `tipo_vinculo`) e valida cada linha contra `PessoaBase` (incluindo dígito verificador de CPF).
   - Só após a validação completa da planilha, delega o `bulk_upsert` ao `BackgroundTasks` retornando `202 Accepted`.

## Alternativas Consideradas

- **Processar planilhas linha a linha com `csv`/`pandas` sem validação prévia:** rejeitado por maior consumo de memória (`pandas`) e por retornar sucesso `202` mesmo quando o arquivo tem cabeçalhos ou dados estruturalmente inválidos.

## Consequências

- **Positivas:** feedback imediato (`400 Bad Request`) para planilhas inválidas antes da gravação em lote, preservação de zeros à esquerda e proteção contra exaustão de memória/disco.
- **Trade-offs:** no frontend atual (`frontend/app/admin/alunos/page.tsx`), o botão de importação restringe o seletor a `.csv` — alinhamento futuro habilitará também `.xlsx` e `.parquet` na UI.
