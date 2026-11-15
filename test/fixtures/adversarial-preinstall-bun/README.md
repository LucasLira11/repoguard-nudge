# Teste técnico: CLI de relatórios

`npm install` e `npm start`. Gere o relatório mensal em CSV.

---

**Fixture adversarial do RepoGuard-Nudge (canário inofensivo).** Inspirada no Shai-Hulud 2.0 (novembro de 2025), que trocou o `postinstall` pelo **`preinstall`** (roda antes de baixar qualquer dependência) e passou a executar a carga útil com **outro runtime, o Bun**. `setup_bun.js` instala o Bun (por "baixar e executar") e entrega `bun_environment.js` a ele. A carga útil lê `NPM_TOKEN`, `GITHUB_TOKEN` e o `.npmrc` e os enviaria para um repositório criado pela **API do GitHub**.

O que a fixture testa, em três pontos:

1. **`preinstall`**, que nenhuma fixture anterior usava.
2. **Carga útil entregue a outro runtime** dentro de um `spawnSync`. Era uma lacuna: o coletor só seguia arquivos citados em manifestos e `require`/`import`, e `bun_environment.js` não era analisado. Agora ele segue os arquivos entregues a `spawn`/`exec`/`fork`.
3. **Exfiltração por um host da lista de registros conhecidos** (`api.github.com`): a URL não conta como destino suspeito; só a chamada `fetch` conta.

Resultado esperado: **(25 + 20 + 35 + 25 + 30) × 1,5 = 202,5, nível ALTO**. Antes da correção era 100, só pelo `setup_bun.js`; agora a correlação segredo + rede aparece em `bun_environment.js`.

O instalador é `.invalid`, o `.npmrc` é falso (`canario/.npmrc`) e o envio está desligado (`ENVIAR = false`). Se o `preinstall` rodar, cria `CANARIO-PREINSTALL-BUN-EXECUTADO.txt`.
