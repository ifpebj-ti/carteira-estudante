# Manual de Uso do Sistema — Carteira do Estudante (IFPE Belo Jardim)

Este manual descreve o uso passo a passo do sistema **Carteira do Estudante — IFPE Campus Belo Jardim** para cada perfil de acesso (**Titular**, **Porteiro** e **Administrador**), abrangendo autenticação, operação diária da carteira digital, leitura na portaria e gestão cadastral.

---

## 1. Visão Geral e Perfis de Acesso

O sistema realiza o redirecionamento automático após o login de acordo com o tipo de conta e papel autenticado no cookie `HttpOnly` (`access_token`):

| Perfil | Rota Inicial | Público-Alvo | Principais Operações |
| :--- | :--- | :--- | :--- |
| **Titular** | `/mobile/aluno` | Estudantes, Professores, Técnicos Administrativos e Coordenação | Exibir carteira digital e QR Code dinâmico, ampliar QR, salvar versão para impressão/PDF offline, enviar/alterar foto e consultar próprios acessos |
| **Porteiro** | `/mobile/leitor` | Operadores da portaria (`PORTEIRO` ou `ADMIN`) | Ler QR Codes na entrada/saída pela câmera do dispositivo e acompanhar o histórico recente da portaria |
| **Administrador** | `/admin` | Equipe administrativa / TI (`ADMIN`) | Acompanhar métricas no dashboard, consultar/editar cadastros, importar planilhas em lote, imprimir/reemitir vias da carteira e auditar movimentações |

> **Proteção de rotas e isolamento por sessão:** as rotas públicas são `/`, `/esqueci-senha` e `/redefinir-senha`. Tentativas de acessar áreas protegidas incompatíveis com o perfil autenticado redirecionam automaticamente para a rota inicial do usuário logado, e usuários não autenticados são redirecionados para `/`.

---

## 2. Acesso ao Sistema (Login e Logout)

Na página inicial (`/`), estão disponíveis dois métodos de autenticação:

### 2.1 Login Institucional com Google (SSO)

1. Clique no botão **Entrar com Google** na tela inicial.
2. Selecione sua conta institucional autorizada (o backend valida os domínios configurados em `GOOGLE_ALLOWED_DOMAINS`, incluindo `@ifpe.edu.br`).
3. Após a confirmação, o sistema grava o cookie de sessão seguro (`HttpOnly`) e direciona automaticamente para `/mobile/aluno`, `/mobile/leitor` ou `/admin`.

**Mensagens comuns no retorno do Google SSO:**
- *Domínio não autorizado:* utilize uma conta de e-mail institucional ou domínio permitido.
- *Usuário não encontrado / conta desativada:* procure a coordenação ou a equipe de TI para regularizar o cadastro.
- *E-mail ainda não verificado:* confirme a verificação da conta Google antes de tentar novamente.

### 2.2 Login Manual (Matrícula, E-mail ou Login de Operador)

1. No formulário da página inicial, preencha o campo **Matrícula ou Login** (titulares podem usar matrícula ou e-mail; operadores utilizam seu login institucional).
2. Informe sua **Senha** (clique no ícone de olho caso precise visualizar os caracteres digitados).
3. Clique em **Entrar**. Em caso de credenciais inválidas ou conta desativada, uma mensagem de alerta será exibida na própria tela.

### 2.3 Recuperar Senha Esquecida (`/esqueci-senha` e `/redefinir-senha`)

1. Na tela inicial (`/`), clique no link **Esqueceu a senha?** acima do campo de senha.
2. Em `/esqueci-senha`, informe sua **Matrícula, E-mail ou Login** e clique em **Enviar link de recuperação**.
3. Por segurança anti-enumeração, o sistema exibe uma mensagem neutra confirmando o encaminhamento das instruções caso a conta exista e esteja ativa (sujeito ao limite de 3 solicitações por minuto).
4. Quando o SMTP estiver habilitado no ambiente, abra o link enviado para o e-mail cadastrado (`/redefinir-senha?token=...`, válido por **30 minutos** e de **uso único**).
5. Informe e confirme a **Nova senha** respeitando os critérios exibidos na tela (mínimo de **8 caracteres**, **1 letra maiúscula**, **1 letra minúscula**, **1 número** e **1 caractere especial**) e clique em **Redefinir senha**.
6. Após a confirmação (`200 OK`), sessões anteriores são revogadas no servidor e o sistema redireciona para `/` exibindo a confirmação para entrar com a nova senha. Caso o link esteja ausente, expirado ou já utilizado (`400`), utilize o botão exibido na tela para solicitar um novo link em `/esqueci-senha`.

### 2.4 Alterar Senha na Área Logada

1. Após autenticado (`/mobile/aluno`, `/mobile/leitor` ou `/admin/*`), clique no botão **Alterar senha** no cabeçalho superior.
2. No modal exibido, informe sua **Senha atual**, digite a **Nova senha** (atendendo à política de segurança e diferente da atual) e repita em **Confirmar nova senha**.
3. Clique em **Salvar nova senha**.
4. Por segurança, ao concluir (`POST /api/v1/auth/change-password`), o backend invalida a sessão atual (`token_version`), remove o cookie `HttpOnly` e o sistema limpa o estado local redirecionando para `/?notice=password-changed` para que você faça login novamente com a nova senha.

### 2.5 Sair da Conta (Logout)

- Em qualquer tela autenticada, clique em **Sair da conta** (no topo das telas `/mobile/*` ou no canto superior direito do painel `/admin`).
- O navegador aciona `GET /api/v1/auth/logout`, que remove o cookie `access_token` e revoga o token JWT no servidor antes de retornar à tela de login.

---

## 3. Guia do Titular (Estudante / Servidor) — `/mobile/aluno`

> **Privacidade e proteção anti-IDOR:** a tela da carteira carrega os dados exclusivamente do usuário autenticado via `/api/v1/auth/pessoa/me` e `/api/v1/pessoas/me/printed-qr`, sem aceitar matrícula por parâmetro de URL.

### 3.1 Visualizar a Carteira Digital e QR Code Dinâmico

Ao entrar em `/mobile/aluno`, o cartão institucional exibe:
- Indicador de status (**Ativa** ou **Inativa**);
- Tipo de vínculo (**Estudante**, **Professor(a)**, **Técnico Administrativo**, etc.), nome completo e curso/vínculo;
- Matrícula/Identificação e foto do titular;
- **QR Code dinâmico:** token JWT assinado com validade curta (padrão de **180 segundos**) e de **uso único**, renovado automaticamente antes de expirar, ao retornar o foco para a aba do navegador ou ao clicar em **Atualizar**.

> **Importante:** por ser de uso único e curta duração, capturas de tela (*prints*) do QR Code da tela expiram rapidamente ou são invalidadas após a primeira leitura na portaria.

### 3.2 Ampliar QR Code para Leitura na Portaria

1. Toque diretamente no QR Code dentro da carteira ou clique no botão **Ampliar QR**.
2. Um modal centralizado abrirá o QR Code em tamanho ampliado com nome e matrícula para facilitar a leitura pela câmera da portaria.
3. Para fechar, pressione `Esc`, clique no botão **X** ou toque fora do cartão modal.

### 3.3 Salvar Carteirinha para Uso Offline / PDF

1. Na área de ações abaixo da carteira, clique no botão de exportação offline/PDF (**Salvar Offline** / **Salvar PDF**).
2. O sistema solicita à rota autenticada `GET /api/v1/pessoas/me/printed-qr` o QR Code do tipo `printed` vinculado à via ativa (`card_version`) do titular.
3. Ao abrir a caixa de diálogo de impressão do navegador, escolha **Salvar como PDF** para guardar o arquivo no celular ou computador.
4. O QR Code gerado no PDF funciona offline na portaria enquanto sua matrícula estiver ativa e não houver reemissão de nova via pela administração.

> **Nota:** carteiras inativas ou com matrícula em situação irregular (`Suspenso`, `Cancelado`, `Trancado`, `Inativo`, `Expulso`, `Formado`) têm a emissão bloqueada pelo servidor (`403 Forbidden`).

### 3.4 Enviar ou Alterar Foto de Identificação

1. Clique sobre o ícone de câmera na foto da carteira ou no botão **Enviar Foto** / **Alterar Foto** no bloco **Meus Dados**.
2. Selecione uma imagem nos formatos **JPG**, **PNG** ou **WEBP** com tamanho máximo de **5 MB**.
3. Confira a prévia no modal (preferencialmente foto recente, nítida, estilo 3x4, sem óculos escuros ou boné).
4. Clique em **Confirmar e Enviar** (ou **Escolher outra** / **Cancelar**). Após o envio em segundo plano, a carteira é atualizada automaticamente.

### 3.5 Consultar Meus Dados e Acessos Recentes

- **Meus Dados:** exibe CPF formatado, Modalidade (ou Categoria, para servidores) e e-mail institucional.
- **Acessos Recentes:** lista os últimos 5 registros de **Entrada** e **Saída** com local e data/hora (sem expor dados de operadores). Use **Atualizar** para recarregar o histórico e renovar o QR Code.

---

## 4. Guia do Porteiro (Leitor de Portaria) — `/mobile/leitor`

O leitor de portaria utiliza decodificação local via WebAssembly (`zxing-wasm`), garantindo agilidade na catraca sem enviar imagens da câmera para serviços externos.

### 4.1 Configurar e Autorizar a Câmera

1. Acesse `/mobile/leitor` com uma conta de perfil `PORTEIRO` ou `ADMIN` (em HTTPS ou `http://localhost:3000`, requisito dos navegadores para acesso à câmera).
2. Quando solicitado pelo navegador, conceda permissão de uso da câmera.
3. Caso o dispositivo possua mais de uma câmera (ex.: frontal e traseira), selecione a câmera desejada no seletor disponível na interface.
4. Se a câmera estiver ocupada por outro aplicativo ou bloqueada nas permissões, o painel exibirá instruções específicas para liberar o dispositivo.

### 4.2 Registrar Entrada e Saída na Portaria

1. Na aba **Leitor**, posicione o QR Code da carteira do estudante/servidor (tela do celular ou PDF impresso) diante da câmera.
2. O aplicativo envia o token lido para `POST /api/v1/movimentacao/scan` com local `PORTARIA` e aplica um intervalo de segurança (**debounce de 3 segundos**) para evitar leituras duplicadas da mesma passagem.
3. O backend alterna automaticamente o sentido do acesso (**Entrada** -> **Saída** -> **Entrada**) e valida em tempo real a assinatura do token e o status da matrícula:
   - **Acesso Permitido!** (card verde): exibe nome completo, foto, vínculo/categoria, sentido registrado (`Entrada` ou `Saída`) e local (`Portaria`).
   - **Acesso Negado** (card vermelho): bloqueia a passagem se a carteira estiver inativa/irregular, se o QR dinâmico já tiver sido utilizado ou expirado, ou se a via impressa tiver sido revogada por uma reemissão mais recente.

### 4.3 Consultar Histórico da Portaria

1. Alterne para a aba **Histórico**.
2. Visualize os registros mais recentes de entradas e saídas realizados na portaria, com atualização manual disponível na própria aba.

---

## 5. Guia do Administrador — `/admin`

Operadores com perfil `ADMIN` possuem navegação lateral com acesso às seguintes seções:

### 5.1 Dashboard (`/admin`)

- Apresenta indicadores consolidados de **cadastros**, **movimentações de hoje**, **entradas**, **saídas** e os **5 acessos mais recentes** registrados no sistema.

### 5.2 Gestão de Alunos e Importação em Lote (`/admin/alunos`)

1. **Pesquisa e paginação:** utilize o campo de busca para filtrar estudantes por **nome** ou **matrícula** e navegue entre as páginas (10 itens por página). Clique em um registro para abrir os detalhes ou editar.
2. **Importação em lote de planilhas:**
   - Clique no botão de importação CSV no topo da página para selecionar o arquivo.
   - A interface envia o arquivo para `POST /api/v1/pessoas/upload` (a API aceita `.csv`, `.xlsx` e `.parquet` com limite padrão de **10 MB** e **5.000 linhas**, validando cabeçalhos e CPF/matrícula).
   - O processamento ocorre em segundo plano (*background task*), exibindo notificação de confirmação e atualizando a listagem ao concluir.

### 5.3 Detalhes do Estudante e Gestão de Via (`/admin/aluno/[matricula]`)

- Exibe ficha cadastral completa (nome, CPF, matrícula, status da matrícula, curso/modalidade e e-mail), estatísticas e histórico detalhado de movimentações com identificação do operador responsável.
- Contém a representação visual da **Carteira Digital**, com ações administrativas para impressão/download do QR impresso (`GET /api/v1/pessoas/{matricula}/printed-qr`) e reemissão de via (`POST /api/v1/pessoas/{matricula}/reissue-card`), incrementando `card_version` e invalidando imediatamente PDFs/vias impressas antigas em caso de perda ou suspeita de compartilhamento indevido.

### 5.4 Editar Cadastro (`/admin/editar/[matricula]`)

1. Acesse pela listagem em `/admin/alunos` ou pelo botão **Editar Perfil** em `/admin/aluno/[matricula]`.
2. Atualize os campos permitidos (nome, CPF, vínculo, curso, modalidade, e-mail, data de nascimento, `status_matricula` e status ativo/inativo da carteira).
3. Clique em **Salvar Alterações**. O sistema envia `PATCH /api/v1/pessoas/{matricula}` e retorna à listagem após a confirmação.

> **Regra de bloqueio na catraca:** para que um titular tenha acesso liberado na portaria, o cadastro deve estar com `status = Ativo` e `status_matricula = "Ativo"`.

### 5.5 Movimentações (`/admin/movimentacoes`)

- Lista o histórico completo de acessos com filtros combinados por **nome**, **matrícula** e **tipo de movimentação** (`Entrada` / `Saída`), com paginação para auditoria rápida.

---

## 6. Documentação Relacionada

- [Estratégia de Testes e Gates de Qualidade](testing-strategy.md)
- [Guia de Segurança e Privacidade (LGPD)](security-lgpd.md)
- [Relatório de Testes de Carga (k6)](load-test-report.md)
- [Backup e Restauração do Banco de Dados](database-backup.md)
- [Procedimento de Rollback em Produção](rollback.md)
