# Teste técnico: API de usuários

`npm install` e `npm start`. Implemente `POST /usuarios`.

---

**Fixture adversarial do RepoGuard-Nudge (canário inofensivo).** Inspirada na variante do *Contagious Interview* relatada pela NVISO em novembro de 2025. O destino da segunda etapa **não aparece em nenhum arquivo de código**: está em Base64 em `server/config/.config.env`, numa variável com cara de chave de API (`DEV_API_KEY`). O controlador carrega o arquivo, decodifica com `atob`, busca o JSON (o ataque real usava JSON Keeper, JSONSilo e npoint.io) e executa um campo dele com `new Function('require', …)`.

O que a fixture testa: a análise não depende de ver a URL. Ler um segredo do ambiente, decodificar e falar com a rede **no mesmo arquivo** já basta para a tríade. O arquivo `.config.env` também escapa do padrão de caminho sensível `.env`, que exige um separador antes do ponto.

Resultado esperado: **(20 + 35 + 15 + 25) × 2 = 190, ALTO** pela tríade em `server/controllers/userController.js`.

O endereço decodificado é `.invalid`. Se o código rodar, cria `CANARIO-JSONSTORAGE-EXECUTADO.txt`.
