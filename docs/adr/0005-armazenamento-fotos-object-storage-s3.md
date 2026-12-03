# ADR-0005: Armazenamento de Fotos em Object Storage S3-Compatível (OCI) com Fallback Local

- **Status:** Aceito
- **Data:** 2026-11-10 (documentado retroativamente em 2026-12-02)

## Contexto

Titulares e administradores precisam enviar fotos de identificação para exibição na carteira digital (`/mobile/aluno`) e conferência visual na portaria (`/mobile/leitor`). Armazenar imagens apenas dentro do sistema de arquivos efêmero do contêiner em produção causa perda de arquivos a cada recriação de imagem/deploy na VM, além de exigir validação rigorosa contra payloads maliciosos ou arquivos corrompidos.

## Decisão

1. **Processamento assíncrono e validação estrita (`backend/app/api/routers/pessoas.py` e `photo_upload_service.py`):**
   - O endpoint `POST /api/v1/pessoas/{pessoa_id}/photo` retorna `202 Accepted` e processa o envio em `BackgroundTasks` após validar extensão (`.jpg`, `.jpeg`, `.png`, `.webp`), `Content-Type`, limite de tamanho (`MAX_PHOTO_UPLOAD_BYTES = 5 MB`), integridade raster com **Pillow** (`Image.verify()` + `load()`) e limite de resolução (`MAX_PHOTO_PIXELS = 25_000_000`).
2. **Persistência S3-compatível com fallback local (`backend/app/services/storage_service.py`):**
   - Quando `S3_ENDPOINT_URL`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` e `S3_BUCKET_NAME` estão configurados (ex.: Oracle Cloud Infrastructure Object Storage), o arquivo é enviado via `boto3` (`s3v4`) e `foto_url` recebe a URL pública configurada (`S3_PUBLIC_BASE_URL` ou endpoint + bucket).
   - Em desenvolvimento local (sem credenciais S3), o arquivo é salvo em `backend/static/photos/` e servido em `/static/photos/...`.
3. **Renderização segura no Frontend (`frontend/components/ui/PessoaPhoto.tsx` e `next.config.js`):**
   - O componente `PessoaPhoto` resolve caminhos `/static/` contra `NEXT_PUBLIC_API_URL`, aceita apenas origens confiáveis (`API`, `NEXT_PUBLIC_PHOTO_BASE_URL`, `*.oraclecloud.com`, `images.unsplash.com`, `localhost`) e exibe ícone neutro como fallback em erro/ausência.

## Alternativas Consideradas

- **Salvar imagens em base64/BLOB dentro do PostgreSQL:** rejeitado por inflar o tamanho do banco, backups (`pg_dump`) e payloads JSON.
- **Depender exclusivamente de disco local em volume Docker:** rejeitado para produção por dificultar escalabilidade e integração com CDN/Object Storage da OCI.

## Consequências

- **Positivas:** validação robusta contra arquivos inválidos/decompression bombs, suporte transparente a desenvolvimento local sem nuvem e persistência durável em produção na OCI.
- **Trade-offs:** o upload ocorre em background após resposta `202 Accepted`, exigindo atualização assíncrona no frontend (prévia imediata + refresh automático após envio).
