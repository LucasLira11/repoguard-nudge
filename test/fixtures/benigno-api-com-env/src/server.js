const http = require('http');
const config = require('./config');
const { previsao } = require('./clima');

http
  .createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname === '/clima') {
      try {
        const dados = await previsao(url.searchParams.get('cidade') || 'Recife', config.chave);
        res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(dados));
      } catch (erro) {
        res.writeHead(502).end(String(erro.message));
      }
      return;
    }
    // TODO (candidato): GET /clima/semana
    res.writeHead(404).end();
  })
  .listen(config.porta);
