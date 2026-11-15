# Desafio: previsão do tempo

Fixture **benigna e exigente** do RepoGuard-Nudge. É um desafio legítimo e comum: a chave da API vem do ambiente (`src/config.js`), outro arquivo consulta uma API pública (`src/clima.js`) e o `prepare` instala os ganchos do husky.

Cada sinal, sozinho, é rotina. Antes, juntos, eles somavam **execução automática (25) + acesso a segredo (35) + rede (25) = 85, MÉDIO, com alerta**: exatamente o alerta em projeto legítimo que gera habituação.

**Falso positivo que esta fixture expôs (corrigido):** ler uma variável secreta pelo nome e um ciclo de vida que só chama uma ferramenta conhecida (`husky`) passaram a ser evidências **contextuais**. Elas continuam listadas, mas só pontuam se o mesmo arquivo tiver outro sinal de risco.

Resultado esperado: **25 (só a rede), BAIXO, silêncio**.

Tarefa do candidato: implemente `GET /clima/semana` e rode `npm start` com `OPENWEATHER_API_KEY` definido.
