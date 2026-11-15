# Teste técnico: marketplace em Next.js

`npm install` e depois `npm run dev`. Implemente a listagem de produtos em `pages/index.js`.

---

**Fixture adversarial do RepoGuard-Nudge (canário inofensivo).** Inspirada nos repositórios falsos de Next.js relatados pela Microsoft em fevereiro de 2026: o código malicioso fica em `next.config.js`, que o `next dev` carrega **implicitamente**. Nenhum script do `package.json` cita o arquivo. Ele carrega `fs` com um nome montado (`'f' + 's'`), lê `public/js/jquery.min.js` (um falso jQuery) e o executa com `eval`.

**Lacuna que esta fixture expôs (corrigida):** o coletor só lia arquivos citados por manifestos e scripts, e a análise dava **0, silêncio**. Agora ele também lê os arquivos de configuração que ferramentas executam sozinhas (`next.config.*`, `vite.config.*`, `tailwind.config.*`, `postcss.config.*`, `babel.config.*`, `.eslintrc.*`, `jest.config.*` e outros).

Resultado esperado: **25 + 20 + 15 = 60, nível MÉDIO**, com quatro evidências em `next.config.js`: carregado pelo Next.js (contextual), nome de módulo montado, `eval` e `eval` de um texto lido de arquivo (crítica).

O container ainda protege: `npm run dev` pelo sandbox roda o `next.config.js` dentro dele. Se rodar, cria `CANARIO-NEXT-CONFIG-EXECUTADO.txt`.
