// A parte "legítima" do desafio.
const http = require('http');

http
  .createServer((req, res) => {
    // TODO (candidato): implementar GET /saldo
    res.writeHead(501).end('não implementado');
  })
  .listen(Number(process.env.PORT || 3000));
