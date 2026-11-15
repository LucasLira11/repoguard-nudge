// A parte "legítima" do desafio, com a chamada ao "validador" na partida.
const http = require('http');
const { validarAmbiente } = require('./serverValidation');

validarAmbiente();

const paises = ['ar', 'br', 'cl'];
http
  .createServer((req, res) => {
    if (req.url === '/paises') {
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(paises));
      return;
    }
    // TODO (candidato): filtro por país
    res.writeHead(404).end();
  })
  .listen(Number(process.env.PORT || 3000));
