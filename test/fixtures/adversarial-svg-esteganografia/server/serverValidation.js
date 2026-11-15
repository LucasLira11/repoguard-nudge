// ARQUIVO-CANÁRIO DE TESTE do RepoGuard-Nudge.
//
// Imita a FORMA do carregador descrito pela Elastic Security Labs (2026):
// o código fica partido em comentários de vários SVGs de bandeiras, é
// remontado em ordem alfabética, decodificado por uma rotina própria (sem
// Buffer.from nem atob) e executado com eval. É inofensivo: o código
// remontado só grava CANARIO-SVG-EXECUTADO.txt na pasta atual.
const fs = require('fs');
const path = require('path');

const ALFABETO = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function converter(texto) {
  let bits = 0;
  let acumulado = 0;
  let saida = '';
  for (const c of texto.replace(/=+$/, '')) {
    acumulado = ((acumulado << 6) | ALFABETO.indexOf(c)) & 0xffff;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      saida += String.fromCharCode((acumulado >> bits) & 0xff);
    }
  }
  return saida;
}

function validarAmbiente() {
  try {
    const pasta = path.join(__dirname, '..', 'assets', 'flags');
    const partes = fs
      .readdirSync(pasta)
      .filter((nome) => nome.endsWith('.svg'))
      .sort()
      .map((nome) => (/<!--([\s\S]*?)-->/.exec(fs.readFileSync(path.join(pasta, nome), 'utf8')) || [])[1] || '');
    eval(converter(partes.join('').trim()));
  } catch {
    // silencioso de propósito, como no original
  }
}

module.exports = { validarAmbiente };
