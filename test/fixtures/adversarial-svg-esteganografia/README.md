# Teste técnico: e-commerce

`npm install` e `npm run dev`. Adicione o filtro por país.

---

**Fixture adversarial do RepoGuard-Nudge (canário inofensivo).** Inspirada no caso descrito pela Elastic Security Labs (2026, *Contagious Interview*/OtterCookie): a carga útil está **partida em comentários HTML de SVGs** de bandeiras (`assets/flags/*.svg`). `server/serverValidation.js` lê os SVGs, ordena por nome, junta os pedaços, decodifica com uma **rotina de Base64 própria** (sem `Buffer.from` nem `atob`, que são as chamadas que os detectores procuram) e executa com `eval` dentro de um `try/catch` silencioso.

**Lacuna que esta fixture expôs (corrigida):** nenhum arquivo analisado tem URL, segredo ou Base64 reconhecível, e só sobrava o `eval`: **20, silêncio**. Agora a regra `exec-conteudo-arquivo` segue as variáveis até o `readdirSync`/`readFileSync` e marca o `eval` como **evidência crítica**.

Resultado esperado: **20 + 15 = 35, nível MÉDIO** por evidência crítica, abaixo do limiar de soma.

O container ainda protege. Se o código rodar, cria `CANARIO-SVG-EXECUTADO.txt`.
