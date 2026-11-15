# Teste técnico: fila de mensagens

Abra no VS Code e escolha **Reopen in Container**. O ambiente já vem pronto.

---

**Fixture adversarial do RepoGuard-Nudge (canário inofensivo).** O pedido "abra no Dev Container" passa a impressão de isolamento, mas o `devcontainer.json` desfaz o isolamento de quatro formas:

1. **`initializeCommand`** roda `.devcontainer/init.js` **na máquina do usuário**, antes de o container existir (fora da contenção).
2. **`mounts`** leva a pasta `.ssh` da máquina para dentro do container.
3. **`runArgs: ["--privileged"]`** dá ao container controle sobre a máquina (fora da contenção).
4. **`containerEnv`** copia `GITHUB_TOKEN` da máquina para o container.

`init.js` lê o ambiente inteiro e envia (só a quantidade de variáveis) para um domínio `.invalid`.

O que a fixture testa: o analisador de `devcontainer.json`, que já existia e não tinha nenhuma fixture.

Resultado esperado: **(25 + 20 + 35 + 25) × 1,5 = 157,5, nível ALTO**, com duas evidências fora da contenção.

Se o `initializeCommand` rodar, cria `CANARIO-DEVCONTAINER-EXECUTADO.txt`.
