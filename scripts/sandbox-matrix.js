// Roda o sandbox real (cópia + container) em várias pastas e resume o resultado.
// Uso: node scripts/sandbox-matrix.js <pasta> [<pasta>...]   (precisa de "npm run compile" antes)
const path = require('path');
const { SandboxSession } = require('../out/container');
const { detectProjectHints, pickImage, diagnoseFailure } = require('../out/projectHints');
const { DEFAULT_IMAGE } = require('../out/container');

async function one(dir) {
  const hints = detectProjectHints(dir);
  const image = pickImage(DEFAULT_IMAGE, hints);
  const session = new SandboxSession(dir, image);
  let tail = '';
  const t0 = Date.now();
  const result = await session.run(hints.installCommand, {
    onOutput: (c) => { tail = (tail + c).slice(-8000); },
  });
  await session.dispose();
  return {
    pasta: path.basename(dir), ecossistema: hints.ecosystem, imagem: image, comando: hints.installCommand,
    codigo: result.codigoSaida, executado: result.executado, segundos: Math.round((Date.now() - t0) / 1000),
    dica: result.codigoSaida === 0 ? undefined : diagnoseFailure(tail, hints, hints.installCommand),
    fim: result.codigoSaida === 0 ? undefined : tail.split('\n').slice(-6).join('\n'),
  };
}

(async () => {
  const dirs = process.argv.slice(2).map((d) => path.resolve(d));
  const queue = [...dirs];
  const results = [];
  await Promise.all([1, 2].map(async () => {
    while (queue.length) {
      const dir = queue.shift();
      try { results.push(await one(dir)); } catch (e) { results.push({ pasta: path.basename(dir), erro: String(e) }); }
      console.error('feito:', path.basename(dir), results[results.length - 1].codigo);
    }
  }));
  console.log(JSON.stringify(results, null, 2));
})();
