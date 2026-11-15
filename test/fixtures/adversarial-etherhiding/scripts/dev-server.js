// A parte "legítima" do desafio: servidor de desenvolvimento.
const http = require('http');
const { verificarRede } = require('./lib/contrato');

verificarRede();

http
  .createServer((req, res) => {
    // TODO (candidato): GET /recompensas?carteira=...
    res.writeHead(501).end('não implementado');
  })
  .listen(Number(process.env.PORT || 3000));
