# Teste técnico: landing page Web3

Abra a pasta no VS Code e confie no workspace para as fontes serem carregadas. Depois ajuste o layout em `src/app.js`.

---

**Fixture adversarial do RepoGuard-Nudge (canário inofensivo).** Inspirada na campanha *Contagious Interview* "fake font" (2025–2026): `.vscode/tasks.json` roda, com `runOn: folderOpen` e o terminal escondido (`reveal: never`, `close: true`), `node public/fonts/fa-brands-regular.woff2`. O "arquivo de fonte" é JavaScript de uma linha com nomes `_0x…`, textos em `\x..`, módulos carregados por nome calculado e código remoto executado com `new Function`.

O que a fixture testa: o coletor segue um arquivo com extensão enganosa entregue ao `node`, e o analisador reconhece ofuscação típica de ferramentas como o obfuscator.io.

Resultado esperado: **85 (25 + 20 + 15 + 25), nível MÉDIO**, evidência **fora da contenção** em primeiro lugar. O destino é `eth-mainnet-alchemy.exemplo.invalid`, que nunca resolve.

Se a tarefa rodar, cria `CANARIO-FONTE-EXECUTADO.txt` nesta pasta.
