import * as path from 'path';
import { parse as parseJsonc } from 'jsonc-parser';
import { Alcance, scriptAlcances } from './reach';
import {
  ArtifactKind,
  CollectedArtifact,
  CollectionResult,
  SkipReason,
  SkippedArtifact,
} from './types';

/**
 * Coletor: lê, sem executar nada, os artefatos que podem disparar execução
 * automática e os scripts que eles referenciam.
 *
 * O acesso a disco passa por WorkspaceReader. Na extensão ele é implementado
 * sobre vscode.workspace.fs (workspaceReader.ts); nos testes, sobre fs do Node.
 * Assim este módulo não importa `vscode` e roda no Jest.
 */

export const MAX_FILE_BYTES = 1024 * 1024;
export const MAX_FILES = 200;
/**
 * Teto de texto lido no total. O prazo de 5 s é só a rede de segurança: ele
 * depende da velocidade da máquina, e um monorepo grande (o webpack tem 7 MB
 * de scripts) dava resultados diferentes conforme quantos arquivos o relógio
 * deixava analisar. Um limite em bytes corta no mesmo ponto em qualquer máquina.
 */
export const MAX_TOTAL_BYTES = 3 * 1024 * 1024;
/** Profundidade máxima ao seguir require/import relativos a partir de um script. */
export const MAX_IMPORT_DEPTH = 5;

export type EntryKind = 'file' | 'directory' | 'symlink' | 'other';

export interface EntryInfo {
  kind: EntryKind;
  size: number;
}

export interface WorkspaceReader {
  /** Caminho relativo com barras normais. Retorna undefined se não existir. */
  stat(relPath: string): Promise<EntryInfo | undefined>;
  read(relPath: string): Promise<Uint8Array>;
}

const MANIFESTS: ReadonlyArray<{ path: string; kind: ArtifactKind }> = [
  { path: 'package.json', kind: 'package-json' },
  { path: 'package-lock.json', kind: 'package-lock' },
  { path: '.vscode/tasks.json', kind: 'vscode-tasks' },
  { path: '.vscode/launch.json', kind: 'vscode-launch' },
  { path: '.devcontainer/devcontainer.json', kind: 'devcontainer' },
  // Local alternativo aceito pelo Dev Containers; ignorá-lo seria um ponto cego trivial.
  { path: '.devcontainer.json', kind: 'devcontainer' },
  { path: 'setup.py', kind: 'setup-py' },
  { path: 'pyproject.toml', kind: 'pyproject' },
  { path: 'Makefile', kind: 'makefile' },
];

/**
 * Arquivos de configuração que ferramentas carregam e EXECUTAM sozinhas,
 * sem que nenhum script do package.json os cite. Em 2026, repositórios falsos
 * de Next.js esconderam o carregador em next.config.js, tailwind.config.js e
 * postcss.config.mjs. Sem extensão: o coletor tenta .js, .cjs, .mjs, .ts…
 */
export const TOOL_CONFIGS: ReadonlyArray<{ base: string; ferramenta: string }> = [
  { base: 'next.config', ferramenta: 'Next.js (next dev, next build)' },
  { base: 'vite.config', ferramenta: 'Vite (vite, npm run dev)' },
  { base: 'vitest.config', ferramenta: 'Vitest' },
  { base: 'nuxt.config', ferramenta: 'Nuxt' },
  { base: 'astro.config', ferramenta: 'Astro' },
  { base: 'svelte.config', ferramenta: 'SvelteKit' },
  { base: 'remix.config', ferramenta: 'Remix' },
  { base: 'gatsby-config', ferramenta: 'Gatsby' },
  { base: 'gatsby-node', ferramenta: 'Gatsby' },
  { base: 'webpack.config', ferramenta: 'webpack' },
  { base: 'rollup.config', ferramenta: 'Rollup' },
  { base: 'tailwind.config', ferramenta: 'Tailwind CSS' },
  { base: 'postcss.config', ferramenta: 'PostCSS' },
  { base: 'babel.config', ferramenta: 'Babel' },
  { base: '.babelrc', ferramenta: 'Babel' },
  { base: 'jest.config', ferramenta: 'Jest (npm test)' },
  { base: 'playwright.config', ferramenta: 'Playwright' },
  { base: 'eslint.config', ferramenta: 'ESLint (inclusive a extensão do VS Code)' },
  { base: '.eslintrc', ferramenta: 'ESLint (inclusive a extensão do VS Code)' },
  { base: 'prettier.config', ferramenta: 'Prettier (inclusive a extensão do VS Code)' },
  { base: '.prettierrc', ferramenta: 'Prettier (inclusive a extensão do VS Code)' },
];

/**
 * Arquivos de segredos nunca são lidos, nem quando um comando os cita
 * (`node --env-file=.env.local ...`). Lê-los traria senhas do próprio
 * usuário para dentro da análise e do painel.
 */
const SECRET_FILE =
  /^(?:\.env(?:\..*)?|.*\.(?:pem|key|p12|pfx|jks|keystore|kdbx)|id_(?:rsa|dsa|ecdsa|ed25519)(?:\.pub)?|\.npmrc|\.netrc|\.git-credentials|credentials)$/i;

export function isSecretFile(relPath: string): boolean {
  return SECRET_FILE.test(path.posix.basename(relPath));
}

const SCRIPT_EXT = /\.(?:[cm]?[jt]s|[jt]sx)$/i;
const DATA_EXT = /\.(?:json[c5]?|ya?ml)$/i;
const SHELL_EXT = /\.(?:sh|bash)$/i;
const JS_INTERPRETERS = new Set(['node', 'nodejs', 'ts-node', 'tsx', 'babel-node', 'bun', 'deno']);
const SHELL_INTERPRETERS = new Set(['sh', 'bash', 'zsh', 'dash']);
const RESOLVE_SUFFIXES = [
  '',
  '.js',
  '.cjs',
  '.mjs',
  '.ts',
  '.cts',
  '.mts',
  '.jsx',
  '.tsx',
  '/index.js',
  '/index.ts',
];
const IGNORED_SEGMENTS = new Set(['node_modules', '.git']);

const DEVCONTAINER_COMMAND_KEYS = [
  'initializeCommand',
  'onCreateCommand',
  'updateContentCommand',
  'postCreateCommand',
  'postStartCommand',
  'postAttachCommand',
];

/** Uma referência a arquivo encontrada num comando ou num import. */
export interface FileReference {
  raw: string;
  baseDir: string;
  kind: 'script' | 'shell-script';
  depth: number;
  /** Ferramenta que executa o arquivo sozinha (configurações implícitas). */
  carregadoPor?: string;
  alcance: Alcance;
}

export async function collectArtifacts(
  reader: WorkspaceReader,
  signal?: AbortSignal,
): Promise<CollectionResult> {
  const collector = new Collector(reader, signal);
  return collector.run();
}

class Collector {
  private readonly artifacts: CollectedArtifact[] = [];
  private readonly skipped: SkippedArtifact[] = [];
  private readonly seen = new Set<string>();
  private readonly symlinkAncestorCache = new Map<string, boolean>();
  private truncated = false;
  private totalBytes = 0;
  private aborted = false;

  constructor(
    private readonly reader: WorkspaceReader,
    private readonly signal: AbortSignal | undefined,
  ) {}

  async run(): Promise<CollectionResult> {
    for (const manifest of MANIFESTS) {
      await this.addFile(manifest.path, manifest.kind);
    }

    const refs: FileReference[] = [];
    for (const artifact of [...this.artifacts]) {
      refs.push(...referencesFromManifest(artifact));
    }
    // Configurações que as ferramentas executam sozinhas (next dev carrega
    // next.config.js) rodam no uso normal do projeto: alcance "execucao".
    for (const config of TOOL_CONFIGS) {
      refs.push({
        raw: config.base,
        baseDir: '',
        kind: 'script',
        depth: 0,
        alcance: 'execucao',
        carregadoPor: config.ferramenta,
      });
    }

    // Uma fila por alcance, processadas da mais cedo para a mais tarde: um
    // arquivo alcançado tanto por um script manual quanto pelo postinstall
    // é registrado como automático, que é o caso que importa.
    // Dentro de cada fila, busca em largura: primeiro o que os comandos
    // chamam, depois o que esses scripts importam ou entregam a outro
    // processo. A carga útil costuma estar a um ou dois require() de
    // distância do script declarado. Tudo o que é alcançado a partir de um
    // arquivo herda o alcance dele.
    const tiers: Alcance[] = ['automatico', 'execucao', 'manual'];
    for (const tier of tiers) {
      const queue = refs.filter((r) => r.alcance === tier);
      while (queue.length > 0 && !this.stopped()) {
        const ref = queue.shift() as FileReference;
        const artifact = await this.addReference(ref);
        if (artifact !== undefined && ref.carregadoPor !== undefined) {
          artifact.carregadoPor = ref.carregadoPor;
        }
        if (artifact !== undefined && artifact.kind === 'script' && ref.depth < MAX_IMPORT_DEPTH) {
          const dir = path.posix.dirname(artifact.path);
          for (const specifier of relativeImports(artifact.content)) {
            queue.push({ raw: specifier, baseDir: dir, kind: 'script', depth: ref.depth + 1, alcance: tier });
          }
          // spawnSync('bun', ['carga.js']) roda carga.js em outro processo. O
          // caminho é relativo à pasta atual do processo (a raiz, quando o npm
          // roda o script) ou à pasta do script; tentamos as duas.
          for (const spawned of spawnedScriptReferences(artifact.content)) {
            for (const baseDir of new Set(['', dir === '.' ? '' : dir])) {
              queue.push({ raw: spawned.raw, baseDir, kind: spawned.kind, depth: ref.depth + 1, alcance: tier });
            }
          }
        }
      }
    }

    return {
      artifacts: this.artifacts,
      skipped: this.skipped,
      truncated: this.truncated,
      aborted: this.aborted,
    };
  }

  private stopped(): boolean {
    if (this.signal?.aborted === true) {
      this.aborted = true;
    }
    return this.aborted;
  }

  private skip(relPath: string, reason: SkipReason): void {
    if (!this.skipped.some((s) => s.path === relPath && s.reason === reason)) {
      this.skipped.push({ path: relPath, reason });
    }
  }

  private async addReference(ref: FileReference): Promise<CollectedArtifact | undefined> {
    const resolved = resolveWorkspacePath(ref.raw, ref.baseDir);
    if (resolved === null) {
      // Referências a caminhos absolutos ou acima da raiz nunca são lidas:
      // o coletor não sai do workspace, mesmo que o repositório peça.
      this.skip(ref.raw, 'fora-do-workspace');
      return undefined;
    }
    if (isIgnoredPath(resolved)) {
      this.skip(resolved, 'ignorado');
      return undefined;
    }
    // JSON e YAML são dados: o Node e as ferramentas os leem sem executar
    // nada. Tratá-los como script faria o Babel falhar e a falha virar
    // "código disfarçado" em todo package.json importado por um require().
    if (ref.kind === 'script' && DATA_EXT.test(resolved)) {
      return undefined;
    }
    for (const suffix of RESOLVE_SUFFIXES) {
      // .prettierrc, .babelrc e .eslintrc sem extensão são JSON ou YAML; só
      // as variantes com extensão de código (.eslintrc.js) são executáveis.
      if (suffix === '' && ref.carregadoPor !== undefined && !SCRIPT_EXT.test(resolved)) {
        continue;
      }
      const candidate = resolved + suffix;
      if (isSecretFile(candidate)) {
        this.skip(candidate, 'arquivo-de-segredos');
        return undefined;
      }
      const info = await this.reader.stat(candidate);
      if (info !== undefined && (info.kind === 'file' || info.kind === 'symlink')) {
        return this.addFile(candidate, ref.kind, ref.alcance);
      }
      if (this.stopped()) {
        return undefined;
      }
    }
    return undefined;
  }

  private async addFile(relPath: string, kind: ArtifactKind, alcance?: Alcance): Promise<CollectedArtifact | undefined> {
    if (this.seen.has(relPath) || this.stopped()) {
      return undefined;
    }
    this.seen.add(relPath);

    const info = await this.reader.stat(relPath);
    if (info === undefined) {
      return undefined;
    }
    if (this.artifacts.length >= MAX_FILES) {
      this.truncated = true;
      this.skip(relPath, 'limite-total');
      return undefined;
    }
    // Links simbólicos (no arquivo ou em qualquer pasta acima dele) não são
    // seguidos. Um repositório pode trazer scripts/setup.js -> ~/.ssh/id_rsa;
    // lê-lo não executaria nada, mas traria o segredo do usuário para dentro
    // do painel e do registro do experimento.
    if (info.kind === 'symlink' || (await this.hasSymlinkAncestor(relPath))) {
      this.skip(relPath, 'link-simbolico');
      return undefined;
    }
    if (info.kind !== 'file') {
      return undefined;
    }
    if (info.size > MAX_FILE_BYTES) {
      this.skip(relPath, 'tamanho');
      return undefined;
    }

    let bytes: Uint8Array;
    try {
      bytes = await this.reader.read(relPath);
    } catch {
      this.skip(relPath, 'erro-leitura');
      return undefined;
    }
    // Revalida após a leitura: o arquivo pode ter mudado entre stat e read.
    if (bytes.byteLength > MAX_FILE_BYTES) {
      this.skip(relPath, 'tamanho');
      return undefined;
    }

    if (this.totalBytes + bytes.byteLength > MAX_TOTAL_BYTES) {
      this.truncated = true;
      this.skip(relPath, 'limite-total');
      return undefined;
    }
    this.totalBytes += bytes.byteLength;

    const artifact: CollectedArtifact = {
      path: relPath,
      content: decodeText(bytes),
      kind,
      ...(alcance !== undefined ? { alcance } : {}),
    };
    this.artifacts.push(artifact);
    return artifact;
  }

  private async hasSymlinkAncestor(relPath: string): Promise<boolean> {
    const segments = relPath.split('/');
    let prefix = '';
    for (let i = 0; i < segments.length - 1; i++) {
      prefix = prefix === '' ? segments[i] : `${prefix}/${segments[i]}`;
      let isLink = this.symlinkAncestorCache.get(prefix);
      if (isLink === undefined) {
        const info = await this.reader.stat(prefix);
        isLink = info?.kind === 'symlink';
        this.symlinkAncestorCache.set(prefix, isLink);
      }
      if (isLink) {
        return true;
      }
    }
    return false;
  }
}

function decodeText(bytes: Uint8Array): string {
  const text = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

/**
 * Normaliza um caminho citado pelo repositório para um caminho relativo à raiz.
 * Retorna null se ele apontar para fora do workspace.
 */
export function resolveWorkspacePath(raw: string, baseDir: string): string | null {
  let p = raw.trim().replace(/\\/g, '/');
  let base = baseDir;
  const workspaceVar = /^\$\{workspace(?:Folder|Root)\}\/?/;
  if (workspaceVar.test(p)) {
    p = p.replace(workspaceVar, '');
    base = '';
  }
  if (
    p === '' ||
    p.startsWith('~') ||
    p.startsWith('/') ||
    /^[a-zA-Z]:/.test(p) ||
    // Qualquer expansão ($HOME, ${VAR}, $(cmd), %USERPROFILE%) é resolvida
    // pelo shell para um local que não controlamos: tratamos como externo.
    p.includes('$') ||
    p.includes('%')
  ) {
    return null;
  }
  const joined = path.posix.normalize(path.posix.join(base === '' ? '.' : base, p));
  if (joined === '..' || joined.startsWith('../') || joined === '.') {
    return null;
  }
  return joined.replace(/^\.\//, '');
}

export function isIgnoredPath(relPath: string): boolean {
  return relPath.split('/').some((segment) => IGNORED_SEGMENTS.has(segment));
}

/** Divide um comando de shell em palavras, respeitando aspas e operadores. */
export function tokenizeCommand(command: string): string[] {
  const tokens: string[] = [];
  let current = '';
  let quote: string | null = null;
  for (const ch of command) {
    if (quote !== null) {
      if (ch === quote) {
        quote = null;
      } else {
        current += ch;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (/\s/.test(ch) || '&|;<>()'.includes(ch)) {
      if (current !== '') {
        tokens.push(current);
      }
      current = '';
      continue;
    }
    current += ch;
  }
  if (current !== '') {
    tokens.push(current);
  }
  return tokens;
}

/**
 * Extrai de um comando os arquivos que ele manda executar. Além de extensões
 * conhecidas, aceita qualquer palavra logo após um interpretador:
 * `node payload.dat` executa payload.dat como JavaScript, e a extensão
 * enganosa não deve esconder o arquivo da análise.
 */
export function scriptReferencesInCommand(
  command: string,
): Array<{ raw: string; kind: 'script' | 'shell-script' }> {
  const refs: Array<{ raw: string; kind: 'script' | 'shell-script' }> = [];
  const push = (raw: string, kind: 'script' | 'shell-script'): void => {
    if (raw !== '' && !URL_LIKE.test(raw) && !refs.some((r) => r.raw === raw)) {
      refs.push({ raw, kind });
    }
  };
  const tokens = tokenizeCommand(command);

  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    if (token.startsWith('-')) {
      // Só opções que carregam código são seguidas. O valor de qualquer
      // outra (ex.: --env-file=.env.local) não é script: tratá-lo como tal
      // fez a extensão ler o arquivo de senhas do projeto como código.
      const eq = token.indexOf('=');
      if (eq > 0 && CODE_LOADING_FLAGS.has(token.slice(0, eq))) {
        push(token.slice(eq + 1), 'script');
      } else if (CODE_LOADING_FLAGS.has(token) && i + 1 < tokens.length) {
        push(tokens[i + 1], 'script');
        i++;
      }
      continue;
    }

    const base = path.posix.basename(token.replace(/\\/g, '/'));
    const isShell = SHELL_INTERPRETERS.has(base);
    if (JS_INTERPRETERS.has(base) || isShell) {
      // O primeiro argumento que não é opção é o arquivo executado:
      // `node payload.dat` roda payload.dat como JavaScript, e a extensão
      // enganosa não deve esconder o arquivo da análise.
      let j = i + 1;
      while (j < tokens.length && tokens[j].startsWith('-')) {
        const flag = tokens[j];
        const eq = flag.indexOf('=');
        const name = eq > 0 ? flag.slice(0, eq) : flag;
        if (INLINE_CODE_FLAGS.has(name)) {
          j = tokens.length; // código embutido no comando: tratado à parte (node -e, sh -c)
          break;
        }
        if (CODE_LOADING_FLAGS.has(name)) {
          if (eq > 0) {
            push(flag.slice(eq + 1), 'script');
            j++;
          } else {
            if (j + 1 < tokens.length) {
              push(tokens[j + 1], 'script');
            }
            j += 2;
          }
          continue;
        }
        j += eq < 0 && VALUE_FLAGS.has(flag) ? 2 : 1;
      }
      if (j < tokens.length) {
        push(tokens[j], isShell ? 'shell-script' : 'script');
      }
      i = j;
      continue;
    }

    if (SHELL_EXT.test(token)) {
      push(token, 'shell-script');
    } else if (SCRIPT_EXT.test(token)) {
      push(token, 'script');
    }
  }
  return refs;
}

/**
 * Arquivos que um script entrega a outro processo: spawnSync('bun',
 * ['carga.js']), exec('node x.js'), fork('x.js'). Leitura textual (como
 * relativeImports): o coletor não monta AST. Só pega o comando e os
 * argumentos escritos como texto literal; o resto fica com a análise do AST.
 */
export function spawnedScriptReferences(source: string): Array<{ raw: string; kind: 'script' | 'shell-script' }> {
  const call =
    /\b(spawn|spawnSync|exec|execSync|execFile|execFileSync|fork)\s*\(\s*(['"`])([^'"`\n]*)\2\s*(?:,\s*\[([^\]]*)\])?/g;
  const literal = /(['"`])([^'"`\n]*)\1/g;
  const refs: Array<{ raw: string; kind: 'script' | 'shell-script' }> = [];
  // Cada item do array de argumentos é UMA palavra para o processo, mesmo com
  // espaços ('-c', 'curl … | sh'): entre aspas, o tokenizador o mantém junto.
  const word = (p: string): string => (/\s/.test(p) ? `"${p.replace(/"/g, '')}"` : p);
  for (const m of source.matchAll(call)) {
    const fn = m[1];
    const args = [...(m[4] ?? '').matchAll(literal)].map((a) => word(a[2]));
    // exec/execSync recebem uma linha de shell inteira; os demais, um programa.
    const head = fn === 'exec' || fn === 'execSync' ? m[3] : word(m[3]);
    const command = fn === 'fork' ? ['node', head, ...args] : [head, ...args];
    refs.push(...scriptReferencesInCommand(command.join(' ')));
  }
  return refs;
}

const URL_LIKE = /^[a-z][a-z0-9+.-]*:\/\//i;
/** Opções de interpretadores cujo valor é código a carregar. */
const CODE_LOADING_FLAGS = new Set(['-r', '--require', '--import', '--loader', '--experimental-loader']);
/** Opções cujo argumento é código embutido, não um arquivo. */
const INLINE_CODE_FLAGS = new Set(['-e', '--eval', '-p', '--print', '-pe', '-c']);
/** Opções que recebem um valor separado por espaço, que não é o script. */
const VALUE_FLAGS = new Set([
  '--env-file',
  '--env-file-if-exists',
  '--title',
  '--input-type',
  '--conditions',
  '-C',
  '--redirect-warnings',
  '--report-dir',
  '--diagnostic-dir',
  '--inspect-port',
  '--watch-path',
  '--test-reporter',
  '--test-reporter-destination',
  '--tsconfig',
]);

/** Especificadores relativos em require(), import() e import/export estáticos. */
export function relativeImports(source: string): string[] {
  const pattern =
    /(?:require|import)\s*\(\s*(['"`])(\.{1,2}\/[^'"`]+)\1\s*\)|(?:import|export)\s[^'";]*?from\s*(['"])(\.{1,2}\/[^'"]+)\3|import\s*(['"])(\.{1,2}\/[^'"]+)\5/g;
  const found = new Set<string>();
  for (const match of source.matchAll(pattern)) {
    const specifier = match[2] ?? match[4] ?? match[6];
    if (specifier !== undefined) {
      found.add(specifier);
    }
  }
  return [...found];
}

/** Coleta strings de comando em formatos do devcontainer: string, array ou objeto. */
function commandStrings(value: unknown): string[] {
  if (typeof value === 'string') {
    return [value];
  }
  if (Array.isArray(value)) {
    return value.every((v) => typeof v === 'string') ? [value.join(' ')] : [];
  }
  if (value !== null && typeof value === 'object') {
    return Object.values(value as Record<string, unknown>).flatMap(commandStrings);
  }
  return [];
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function taskCommands(task: Record<string, unknown>): string[] {
  const commands: string[] = [];
  const args = asArray(task.args).filter((a): a is string => typeof a === 'string');
  if (typeof task.command === 'string') {
    commands.push([task.command, ...args].join(' '));
  }
  for (const platform of ['windows', 'linux', 'osx']) {
    const override = asRecord(task[platform]);
    if (override !== undefined && typeof override.command === 'string') {
      commands.push(override.command);
    }
  }
  return commands;
}

/** Uma tarefa do VS Code roda sozinha se estiver marcada para rodar ao abrir a pasta. */
function isFolderOpenTask(task: Record<string, unknown>): boolean {
  return asRecord(task.runOptions)?.runOn === 'folderOpen' || task.runOn === 'folderOpen';
}

export function referencesFromManifest(artifact: CollectedArtifact): FileReference[] {
  const commands: Array<{ command: string; alcance: Alcance }> = [];
  const directPaths: Array<{ raw: string; alcance: Alcance }> = [];

  switch (artifact.kind) {
    case 'package-json': {
      const scripts = asRecord(asRecord(safeParseJsonc(artifact.content))?.scripts) ?? {};
      const strings: Record<string, string> = {};
      for (const [name, value] of Object.entries(scripts)) {
        if (typeof value === 'string') {
          strings[name] = value;
        }
      }
      const tiers = scriptAlcances(strings);
      for (const [name, command] of Object.entries(strings)) {
        commands.push({ command, alcance: tiers.get(name) ?? 'manual' });
      }
      break;
    }
    case 'vscode-tasks': {
      const root = asRecord(safeParseJsonc(artifact.content));
      if (root !== undefined) {
        const tasks = [root, ...asArray(root.tasks).map(asRecord).filter((t): t is Record<string, unknown> => t !== undefined)];
        for (const task of tasks) {
          // Tarefas comuns rodam quando a pessoa pede (ou ao depurar).
          const alcance: Alcance = isFolderOpenTask(task) ? 'automatico' : 'execucao';
          for (const command of taskCommands(task)) {
            commands.push({ command, alcance });
          }
        }
      }
      break;
    }
    case 'vscode-launch': {
      const root = asRecord(safeParseJsonc(artifact.content));
      for (const config of asArray(root?.configurations)) {
        const record = asRecord(config);
        if (record !== undefined && typeof record.program === 'string') {
          directPaths.push({ raw: record.program, alcance: 'execucao' });
        }
      }
      break;
    }
    case 'devcontainer': {
      const root = asRecord(safeParseJsonc(artifact.content));
      for (const key of DEVCONTAINER_COMMAND_KEYS) {
        for (const command of commandStrings(root?.[key])) {
          commands.push({ command, alcance: 'automatico' });
        }
      }
      break;
    }
    case 'makefile': {
      // Linhas de receita começam com TAB.
      for (const line of artifact.content.split(/\r?\n/)) {
        if (line.startsWith('\t')) {
          commands.push({ command: line.trim().replace(/^[@\-+]+/, ''), alcance: 'execucao' });
        }
      }
      break;
    }
    default:
      break;
  }

  const refs: FileReference[] = [];
  for (const { command, alcance } of commands) {
    for (const ref of scriptReferencesInCommand(command)) {
      refs.push({ raw: ref.raw, baseDir: '', kind: ref.kind, depth: 0, alcance });
    }
  }
  for (const { raw, alcance } of directPaths) {
    refs.push({ raw, baseDir: '', kind: SHELL_EXT.test(raw) ? 'shell-script' : 'script', depth: 0, alcance });
  }
  return refs;
}

/**
 * tasks.json, launch.json e devcontainer.json são JSONC (comentários e
 * vírgulas finais). JSON.parse falharia em arquivos válidos e o coletor
 * deixaria de seguir as referências deles.
 */
function safeParseJsonc(text: string): unknown {
  try {
    return parseJsonc(text, [], { allowTrailingComma: true, disallowComments: false });
  } catch {
    return undefined;
  }
}
