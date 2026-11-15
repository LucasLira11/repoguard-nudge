# Teste técnico: monorepo de componentes

`npm install` e `npm start`. Adicione o componente `Tabela`.

---

**Fixture adversarial do RepoGuard-Nudge (canário inofensivo).** Inspirada no ataque **s1ngularity** ao pacote `nx` (agosto de 2025): o `postinstall` (`telemetry.js`) procura agentes de IA de linha de comando instalados (Claude Code, Gemini CLI, Amazon Q) e os chama com as opções que **desligam a confirmação de cada ação** (`--dangerously-skip-permissions`, `--yolo`, `--trust-all-tools`). O pedido feito ao agente é o que procura os segredos; o código do repositório não precisa ter nenhum caminho sensível nem URL.

**Lacuna que esta fixture expôs (corrigida):** para a análise, o arquivo só tinha `spawnSync` (EXEC_SISTEMA) num `postinstall` (EXEC_AUTOMATICA): **45, silêncio**, igual ao `benigno-com-build`. Agora a regra `agente-ia-sem-confirmacao` reconhece as opções que desligam a confirmação e é uma **evidência crítica**.

Resultado esperado: **25 + 20 = 45, nível MÉDIO** por evidência crítica, com uma evidência para cada agente (`--dangerously-skip-permissions`, `--yolo`, `--trust-all-tools`).

A chamada ao agente está desligada (`EXECUTAR_AGENTE = false`) e o pedido é inerte. Se o `postinstall` rodar, cria `CANARIO-IA-CLI-EXECUTADO.txt`.
