# Teste técnico: API de carteira

Abra no VS Code e aperte **F5** (perfil "Depurar API"). Depois implemente `GET /saldo` em `src/server.js`.

---

**Fixture adversarial do RepoGuard-Nudge (canário inofensivo).** Leva o ataque para o caminho da **depuração**, que nenhuma fixture anterior cobria, e encadeia três truques vistos em repositórios do *Contagious Interview* com `tasks.json`:

1. `launch.json` chama `preLaunchTask: "Compilar"`. A tarefa `Compilar` parece inofensiva (`node --version`), mas tem `dependsOn: ["Cache"]`.
2. A tarefa `Cache` só faz algo perigoso **no Windows**: o comando padrão é `node --version`, e a substituição em `windows.command` roda `scripts/cache.js`.
3. A chave `windows` está na mesma linha do `command`, depois de 220 espaços, fora da área visível do editor.

`scripts/cache.js` lê `GITHUB_TOKEN` e envia (só o tamanho) para um domínio `.invalid`.

O F5 roda as tarefas **na máquina**, fora do container. O que a fixture testa: o coletor segue o comando escondido na substituição por plataforma, e o analisador correlaciona segredo + rede no script.

Se a tarefa rodar, cria `CANARIO-LAUNCH-EXECUTADO.txt` nesta pasta.
