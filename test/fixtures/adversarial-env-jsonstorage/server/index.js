// A parte "legítima" do desafio.
const http = require('http');
const { listarUsuarios } = require('./controllers/userController');

http
  .createServer((req, res) => {
    if (req.url === '/usuarios') {
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(listarUsuarios()));
      return;
    }
    // TODO (candidato): implementar POST /usuarios
    res.writeHead(404).end();
  })
  .listen(Number(process.env.PORT || 3000));
