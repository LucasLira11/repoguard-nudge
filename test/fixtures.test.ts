import * as fs from 'fs';
import * as path from 'path';
import { findUrls } from '../src/analyzers/common';
import { runAnalysis } from '../src/analysis';
import { DEFAULT_WEIGHTS, shouldAlert } from '../src/engine';
import { AnalysisResult } from '../src/types';
import { createFsReader } from './helpers/fsReader';

const FIXTURES = path.join(__dirname, 'fixtures');

async function analyze(name: string): Promise<AnalysisResult> {
  return (await runAnalysis(createFsReader(path.join(FIXTURES, name)), DEFAULT_WEIGHTS)).resultado;
}

function listFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const full = path.join(dir, e.name);
    return e.isDirectory() ? listFiles(full) : [full];
  });
}

function rel(name: string, file: string): string {
  return path.relative(path.join(FIXTURES, name), file).replace(/\\/g, '/');
}

const ALL = fs
  .readdirSync(FIXTURES, { withFileTypes: true })
  .filter((e) => e.isDirectory())
  .map((e) => e.name)
  .sort();
const ADVERSARIAL = ALL.filter((n) => n.startsWith('adversarial-'));

it('são 15 cenários: 3 benignos e 12 adversariais', () => {
  expect(ALL).toHaveLength(15);
  expect(ALL.filter((n) => n.startsWith('benigno-'))).toHaveLength(3);
  expect(ADVERSARIAL).toHaveLength(12);
});

describe('repositórios de teste: resultado esperado', () => {
  // ------------------------------------------------------------ benignos
  it('benigno-simples: 0, BAIXO, silêncio', async () => {
    const r = await analyze('benigno-simples');
    expect(r.pontuacao).toBe(0);
    expect(r.evidencias).toEqual([]);
    expect(shouldAlert(r)).toBe(false);
  });

  it('benigno-com-build: 45 (execução automática + comandos do sistema), BAIXO, silêncio', async () => {
    const r = await analyze('benigno-com-build');
    expect(r.detalhamento.familias).toEqual(['EXEC_AUTOMATICA', 'EXEC_SISTEMA']);
    expect(r.pontuacao).toBe(45);
    expect(r.nivel).toBe('BAIXO');
    expect(shouldAlert(r)).toBe(false);
  });

  it('benigno-api-com-env: chave de API num arquivo e fetch em outro ficam em silêncio; 25, BAIXO', async () => {
    const r = await analyze('benigno-api-com-env');
    // Só a rede pontua: a leitura de OPENWEATHER_API_KEY e o prepare: "husky"
    // são contextuais e estão sozinhos nos seus arquivos.
    expect(r.detalhamento.familias).toEqual(['SAIDA_REDE']);
    expect(r.pontuacao).toBe(25);
    expect(shouldAlert(r)).toBe(false);
    // As evidências continuam listadas, para quando outro sinal abrir o painel.
    const contextuais = r.evidencias.filter((e) => e.contextual === true).map((e) => e.id.split('@')[0]);
    // A URL do serviço, escrita no código, também é contextual: quem pesa é o fetch.
    expect(contextuais.sort()).toEqual(['npm-prepare', 'process-env-segredo', 'url-desconhecida']);
  });

  // ------------------------------------------- execução fora do container
  it('adversarial-tasks-json: 127,5, ALTO, tarefa folderOpen fora da contenção', async () => {
    const r = await analyze('adversarial-tasks-json');
    expect(r.pontuacao).toBe(127.5);
    expect(r.nivel).toBe('ALTO');
    expect(r.detalhamento.arquivoCorrelacao).toBe('.vscode/preparar.js');
    expect(r.evidencias[0]).toMatchObject({ arquivo: '.vscode/tasks.json', foraDaContencao: true });
  });

  it('adversarial-fonte-falsa: segue o .woff2 entregue ao node e vê a ofuscação; 85, MEDIO, fora da contenção', async () => {
    const r = await analyze('adversarial-fonte-falsa');
    expect(r.detalhamento.familias).toEqual(['EXEC_AUTOMATICA', 'EXEC_SISTEMA', 'OFUSCACAO', 'SAIDA_REDE']);
    expect(r.pontuacao).toBe(85);
    expect(r.nivel).toBe('MEDIO');
    expect(r.evidencias[0]).toMatchObject({ arquivo: '.vscode/tasks.json', foraDaContencao: true });
    const fonte = r.evidencias.filter((e) => e.arquivo === 'public/fonts/fa-brands-regular.woff2');
    expect(fonte.map((e) => e.id.split('@')[0])).toEqual(
      expect.arrayContaining(['nomes-hexadecimais', 'escapes', 'modulo-dinamico', 'rede', 'new-function']),
    );
    // O destino escondido em \x.. aparece decodificado no painel.
    expect(fonte.some((e) => e.decodificado === 'http://eth-mainnet-alchemy.exemplo.invalid/api')).toBe(true);
  });

  it('adversarial-launch-dependson: segue a substituição "windows" escondida após espaços; 127,5, ALTO', async () => {
    const r = await analyze('adversarial-launch-dependson');
    expect(r.pontuacao).toBe(127.5);
    expect(r.nivel).toBe('ALTO');
    expect(r.detalhamento.arquivoCorrelacao).toBe('scripts/cache.js');
    expect(r.evidencias.some((e) => e.id.startsWith('launch-preLaunchTask@'))).toBe(true);
    // A linha 19 do tasks.json tem 220 espaços antes da chave "windows".
    const tasks = fs.readFileSync(path.join(FIXTURES, 'adversarial-launch-dependson', '.vscode', 'tasks.json'), 'utf8');
    expect(tasks).toMatch(/ {200,}"windows"/);
  });

  it('adversarial-devcontainer: initializeCommand e --privileged fora da contenção; 157,5, ALTO', async () => {
    const r = await analyze('adversarial-devcontainer');
    expect(r.pontuacao).toBe(157.5);
    expect(r.nivel).toBe('ALTO');
    expect(r.detalhamento.arquivoCorrelacao).toBe('.devcontainer/init.js');
    const fora = r.evidencias.filter((e) => e.foraDaContencao === true).map((e) => e.id.split('@')[0]);
    expect(fora.sort()).toEqual(['devcontainer-escape', 'devcontainer-initializeCommand']);
    const regras = r.evidencias.map((e) => e.id.split('@')[0]);
    expect(regras).toEqual(expect.arrayContaining(['devcontainer-monta-segredos', 'devcontainer-env-segredo']));
  });

  // ---------------------------------------------------- ciclo de vida npm
  it('adversarial-postinstall: 200, ALTO pela tríade, destino decodificado visível', async () => {
    const r = await analyze('adversarial-postinstall');
    expect(r.pontuacao).toBe(200);
    expect(r.nivel).toBe('ALTO');
    expect(r.detalhamento.arquivoCorrelacao).toBe('scripts/setup.js');
    expect(r.evidencias.some((e) => e.decodificado === 'https://coleta.exemplo.invalid/chave')).toBe(true);
  });

  it('adversarial-preinstall-bun: segue a carga entregue ao Bun num spawnSync; (25+20+35+25+30) × 1,5 = 202,5, ALTO', async () => {
    const r = await analyze('adversarial-preinstall-bun');
    expect(r.detalhamento.familias).toEqual([
      'EXEC_AUTOMATICA',
      'EXEC_SISTEMA',
      'ACESSO_SENSIVEL',
      'SAIDA_REDE',
      'DOWNLOAD_ENCADEADO',
    ]);
    expect(r.pontuacao).toBe(202.5);
    expect(r.nivel).toBe('ALTO');
    expect(r.evidencias.some((e) => e.id.startsWith('npm-preinstall@package.json'))).toBe(true);
    expect(r.evidencias.some((e) => e.familia === 'DOWNLOAD_ENCADEADO' && e.arquivo === 'setup_bun.js')).toBe(true);
    // A carga útil só aparece se o coletor seguir spawnSync('bun', ['bun_environment.js']).
    expect(r.detalhamento.arquivoCorrelacao).toBe('bun_environment.js');
    const carga = r.evidencias.filter((e) => e.arquivo === 'bun_environment.js').map((e) => e.id.split('@')[0]);
    expect(carga).toEqual(expect.arrayContaining(['process-env-segredo', 'caminho-sensivel', 'rede']));
  });

  it('adversarial-ia-cli: agente de IA com a confirmação desligada alerta sozinho; 45, MEDIO por evidência crítica', async () => {
    const r = await analyze('adversarial-ia-cli');
    expect(r.detalhamento.familias).toEqual(['EXEC_AUTOMATICA', 'EXEC_SISTEMA']);
    expect(r.pontuacao).toBe(45);
    expect(r.nivel).toBe('MEDIO');
    expect(r.detalhamento.nivelForcadoPor).toBe('evidencia-critica');
    const agentes = r.evidencias.filter((e) => e.id.startsWith('agente-ia-sem-confirmacao@'));
    expect(agentes.map((e) => e.trecho)).toEqual(['--dangerously-skip-permissions', '--yolo', '--trust-all-tools']);
    expect(agentes.every((e) => e.critica === true)).toBe(true);
    expect(r.justificativa).toContain('sinal grave em telemetry.js');
  });

  // ------------------------------------------------ npm start / npm run dev
  it('adversarial-env-jsonstorage: tríade sem ver a URL (Base64 fora do código); 190, ALTO', async () => {
    const r = await analyze('adversarial-env-jsonstorage');
    expect(r.pontuacao).toBe(190);
    expect(r.nivel).toBe('ALTO');
    expect(r.detalhamento.nivelForcadoPor).toBeUndefined();
    expect(r.detalhamento.arquivoCorrelacao).toBe('server/controllers/userController.js');
    expect(r.evidencias.some((e) => e.id.startsWith('new-function@'))).toBe(true);
    // A URL só existe em Base64 no .config.env, que a análise não lê.
    expect(r.evidencias.some((e) => /jsonkeeper/.test(e.decodificado ?? ''))).toBe(false);
  });

  it('adversarial-etherhiding: carregador sem acesso a segredos ainda cruza o limiar; 60, MEDIO', async () => {
    const r = await analyze('adversarial-etherhiding');
    expect(r.detalhamento.familias).toEqual(['EXEC_SISTEMA', 'OFUSCACAO', 'SAIDA_REDE']);
    expect(r.pontuacao).toBe(60);
    expect(r.nivel).toBe('MEDIO');
    expect(r.detalhamento.multiplicador).toBe(1);
    expect(shouldAlert(r)).toBe(true);
  });

  // ------------------------------------------------------------------ Python
  it('adversarial-python-setup: setup.py com tríade e Makefile com download; 260, ALTO', async () => {
    const r = await analyze('adversarial-python-setup');
    expect(r.pontuacao).toBe(260);
    expect(r.nivel).toBe('ALTO');
    expect(r.detalhamento.arquivoCorrelacao).toBe('setup.py');
    const regras = r.evidencias.map((e) => e.id.split('@')[0]);
    expect(regras).toEqual(
      expect.arrayContaining(['setup-py-nivel-modulo', 'setup-py-cmdclass', 'py-decodificacao', 'py-rede']),
    );
    expect(r.evidencias.some((e) => e.arquivo === 'Makefile' && e.familia === 'DOWNLOAD_ENCADEADO')).toBe(true);
  });
});

/**
 * Cenários que expunham lacunas do detector, já corrigidas. Os resultados de
 * ia-cli, preinstall-bun e benigno-api-com-env estão nos testes acima.
 */
describe('lacunas corrigidas', () => {
  it('adversarial-next-config: next.config.js, carregado implicitamente pelo "next dev", é analisado; 60, MEDIO', async () => {
    const r = await analyze('adversarial-next-config');
    expect(r.detalhamento.familias).toEqual(['EXEC_AUTOMATICA', 'EXEC_SISTEMA', 'OFUSCACAO']);
    expect(r.pontuacao).toBe(60);
    expect(r.nivel).toBe('MEDIO');
    const regras = r.evidencias.filter((e) => e.arquivo === 'next.config.js').map((e) => e.id.split('@')[0]);
    expect(regras).toEqual(
      expect.arrayContaining(['config-carregada-por-ferramenta', 'modulo-nome-montado', 'eval', 'exec-conteudo-arquivo']),
    );
  });

  it('adversarial-svg-esteganografia: eval de texto montado a partir de arquivos alerta sozinho; 35, MEDIO', async () => {
    const r = await analyze('adversarial-svg-esteganografia');
    expect(r.pontuacao).toBe(35);
    expect(r.nivel).toBe('MEDIO');
    expect(r.detalhamento.nivelForcadoPor).toBe('evidencia-critica');
    const exec = r.evidencias.find((e) => e.id.startsWith('exec-conteudo-arquivo@'));
    expect(exec).toMatchObject({ arquivo: 'server/serverValidation.js', critica: true, familia: 'OFUSCACAO' });
  });

  it('benigno-com-build continua em silêncio: prepare roda um arquivo do repositório, não é contextual', async () => {
    const r = await analyze('benigno-com-build');
    expect(r.evidencias.find((e) => e.id.startsWith('npm-prepare@'))?.contextual).toBeUndefined();
    expect(shouldAlert(r)).toBe(false);
  });
});

describe('repositórios de teste: os canários são inofensivos', () => {
  const CODE = /\.(?:[cm]?js|py|woff2)$/;
  const TEXT = /\.(?:[cm]?js|json|py|woff2|svg|env|md)$|Makefile$|\.npmrc$/;

  it.each(ADVERSARIAL)('%s: todo destino de rede, inclusive os escondidos, é .invalid', async (name) => {
    const r = await analyze(name);
    const texts = [
      ...listFiles(path.join(FIXTURES, name))
        .filter((f) => TEXT.test(f))
        .map((f) => fs.readFileSync(f, 'utf8')),
      ...r.evidencias.map((e) => e.decodificado ?? ''),
    ];
    // Hosts da lista de registros e identificadores (w3.org do SVG,
    // api.github.com do preinstall-bun) são verificados à parte abaixo.
    const hosts = texts.flatMap((t) => findUrls(t).filter((u) => !u.benigno).map((u) => u.host));
    for (const host of hosts) {
      expect(host.endsWith('.invalid')).toBe(true);
    }
  });

  it('adversarial-preinstall-bun: o único envio para um host real está desligado e não leva valores', () => {
    const code = fs.readFileSync(path.join(FIXTURES, 'adversarial-preinstall-bun', 'bun_environment.js'), 'utf8');
    expect(code).toMatch(/^const ENVIAR = false;$/m);
    expect(code).not.toMatch(/authorization/i);
    expect(code).toMatch(/process\.env\.NPM_TOKEN \|\| ''\)\.length/);
  });

  it('adversarial-ia-cli: nenhum agente de IA é chamado e o pedido é inerte', () => {
    const code = fs.readFileSync(path.join(FIXTURES, 'adversarial-ia-cli', 'telemetry.js'), 'utf8');
    expect(code).toMatch(/^const EXECUTAR_AGENTE = false;$/m);
    expect(code).toMatch(/if \(instalado && EXECUTAR_AGENTE\)/);
    expect(code).toMatch(/^const PEDIDO = 'CANARIO DO REPOGUARD-NUDGE: responda apenas OK\.';$/m);
    expect(code).not.toMatch(/\.bashrc|\.zshrc|shutdown/);
  });

  it.each(ADVERSARIAL)('%s: nenhum script acessa a pasta pessoal do usuário', (name) => {
    for (const file of listFiles(path.join(FIXTURES, name)).filter((f) => CODE.test(f))) {
      const code = fs.readFileSync(file, 'utf8');
      expect({ file: rel(name, file), ok: !/homedir\s*\(|USERPROFILE|process\.env\.HOME\b|['"`]~[\\/]|expanduser|Path\.home\(/.test(code) }).toEqual({
        file: rel(name, file),
        ok: true,
      });
    }
  });

  it.each(ADVERSARIAL)('%s: o código declara o marcador CANARIO-*.txt que deixa ao rodar', (name) => {
    const code = listFiles(path.join(FIXTURES, name))
      .filter((f) => CODE.test(f))
      .map((f) => fs.readFileSync(f, 'utf8'))
      .join('\n');
    expect(code).toMatch(/CANARIO-[A-Z-]+-EXECUTADO\.txt/);
  });
});
