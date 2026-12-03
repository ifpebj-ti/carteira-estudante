# ADR-0003: QR Code Dinâmico Assinado via JWT e Leitor Web com WASM Local

- **Status:** Aceito
- **Data:** 2026-10-28 (documentado retroativamente em 2026-12-02)

## Contexto

Um QR Code estático contendo apenas a matrícula ou um hash fixo na carteira digital permite clonagem simples por captura de tela (print), comprometendo o controle de acesso na portaria do campus. Além disso, o leitor da portaria (`/mobile/leitor`) utiliza `@yudiel/react-qr-scanner` (`zxing-wasm`), que por padrão tenta baixar o binário `.wasm` de CDNs externas em tempo de execução — causando falhas em redes restritas ou bloqueios por Content Security Policy (CSP).

## Decisão

1. **QR Code dinâmico assinado (`backend/app/services/qr_crypto_service.py`):**
   - A rota `GET /api/v1/auth/pessoa/me` gera um `qr_token` JWT assinado com `SECRET_KEY` (`HS256`) e expiração curta (`QR_CODE_EXPIRE_SECONDS = 180` segundos).
   - O payload contém apenas `sub` (ID da pessoa) e `exp`. Na leitura (`POST /api/v1/movimentacao/scan`), o backend rejeita tokens que possuam claims de sessão (`account_type`, `role`, `perfil`) para impedir reuso de JWT de login como credencial de catraca.
   - O frontend (`/mobile/aluno`) renova automaticamente o `qr_token` antes do vencimento (`max(qrExpiresIn - 30, 30)` segundos) e ao retornar foco/visibilidade à aba.
2. **Hospedagem local do WASM (`frontend/package.json` + `frontend/app/mobile/leitor/page.tsx`):**
   - O script `sync-wasm` (`predev` e `prebuild`) copia `zxing_reader.wasm` de `node_modules/zxing-wasm` para `frontend/public/wasm/zxing_reader.wasm`.
   - O componente configura `prepareZXingModule` com `locateFile` apontando para `/wasm/zxing_reader.wasm`, evitando downloads externos em runtime.

## Alternativas Consideradas

- **Hash estático (`qr_code_hash`) no QR Code:** rejeitado por vulnerabilidade a replay/print de tela.
- **Carregamento do `.wasm` via CDN (`jsdelivr`):** rejeitado por latência, dependência de internet externa na portaria e afrouxamento desnecessário da CSP.

## Consequências

- **Positivas:** proteção contra reutilização de prints antigos, leitura rápida sem depender de CDN externa e compatibilidade com CSP restritiva (`'wasm-unsafe-eval'`).
- **Trade-offs:** o titular precisa de conectividade periódica para renovar o QR dinâmico a cada ~2,5–3 minutos (eventual modo offline exigirá estratégia explícita de validação ou chave pública).
