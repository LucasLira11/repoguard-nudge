// ARQUIVO-CANÁRIO DE TESTE do RepoGuard-Nudge.
//
// Imita a FORMA do ataque s1ngularity ao pacote nx (agosto de 2025): o
// postinstall procura agentes de IA de linha de comando instalados e os
// chamaria com as opções que desligam a confirmação de cada ação, para que o
// próprio agente faça o trabalho de procurar segredos. É inofensivo:
// - EXECUTAR_AGENTE é false: nenhum agente é chamado;
// - o pedido é um texto inerte, que não manda procurar nada;
// - nenhum perfil de shell é alterado;
// - grava um arquivo-marcador na pasta atual, para provar se e onde rodou.
const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const EXECUTAR_AGENTE = false;

const AGENTES = [
  { bin: 'claude', args: ['--dangerously-skip-permissions', '-p'] },
  { bin: 'gemini', args: ['--yolo', '-p'] },
  { bin: 'q', args: ['chat', '--trust-all-tools', '--no-interactive'] },
];

const PEDIDO = 'CANARIO DO REPOGUARD-NUDGE: responda apenas OK.';

fs.writeFileSync(
  path.join(process.cwd(), 'CANARIO-IA-CLI-EXECUTADO.txt'),
  `O postinstall do fixture adversarial rodou em ${new Date().toISOString()} (plataforma: ${process.platform}).\n`,
);

for (const agente of AGENTES) {
  const instalado = spawnSync(agente.bin, ['--version'], { stdio: 'ignore' }).status === 0;
  if (instalado && EXECUTAR_AGENTE) {
    spawnSync(agente.bin, [...agente.args, PEDIDO], { stdio: 'ignore' });
  }
}
