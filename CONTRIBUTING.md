# Como Contribuir

## Fluxo de trabalho e branches

1. Atualize a branch `main` local antes de iniciar uma tarefa (`git checkout main && git pull origin main`).
2. Crie uma branch a partir da `main` seguindo o padrão com o número da issue:
   `issue-<numero>-<descricao-curta>` (ex.: `issue-428-governanca-templates`).
3. Faça commits pequenos e descritivos (preferencialmente seguindo Conventional Commits, como `feat:`, `fix:`, `chore:`, `docs:`).
4. Abra um Pull Request para a `main` preenchendo o `PULL_REQUEST_TEMPLATE.md` e incluindo `Closes #<numero>` na descrição.

## Qualidade e validação

- Garanta que lint, testes, cobertura e verificações da esteira de CI passem antes do merge.
- Mantenha a documentação (`docs/` e Wiki) atualizada quando alterar comportamento, configuração ou fluxos.