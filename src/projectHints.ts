import * as fs from 'fs';
import * as path from 'path';
import { DEFAULT_IMAGE } from './container';

/**
 * Dicas do projeto para o sandbox: ecossistema, versão da linguagem,
 * gerenciador de pacotes, imagem e comando de instalação.
 *
 * Segurança: os arquivos lidos aqui vêm do repositório, que é hostil. Por isso
 * o projeto NUNCA escolhe o nome da imagem nem o comando: só um número de
 * versão, e apenas se estiver nas listas fixas abaixo. A imagem sai sempre de
 * um molde conhecido (`node:<n>`, `python:3.<n>`...), e o comando sugerido
 * aparece numa caixa que o usuário vê e pode editar.
 *
 * Usamos imagens completas (não `-slim`): elas trazem git, gcc, make e python,
 * que dependências nativas (node-gyp) e dependências via git exigem.
 */

export const SUPPORTED_NODE_MAJORS = [18, 20, 22, 24] as const;
export const SUPPORTED_PYTHON_MINORS = [9, 10, 11, 12, 13] as const;
const DEFAULT_NODE_MAJOR = 22;
const DEFAULT_PYTHON_MINOR = 12;

export type Ecosystem = 'node' | 'python' | 'go' | 'rust' | 'desconhecido';
export type PackageManager = 'npm' | 'pnpm' | 'yarn' | 'bun';

export interface ProjectHints {
  ecosystem: Ecosystem;
  /** Só para node. */
  packageManager: PackageManager;
  /** Versão principal do Node pedida pelo projeto e aceita (ou undefined). */
  nodeMajor?: number;
  /** Imagem sugerida (molde fixo); undefined se não há ecossistema conhecido. */
  image?: string;
  /** Comando de instalação sugerido. */
  installCommand: string;
}

const MAX_HINT_BYTES = 256 * 1024;

function readSmall(file: string): string | undefined {
  try {
    const stat = fs.statSync(file);
    if (!stat.isFile() || stat.size > MAX_HINT_BYTES) {
      return undefined;
    }
    return fs.readFileSync(file, 'utf8');
  } catch {
    return undefined;
  }
}

function inList(list: readonly number[], n: number): boolean {
  return list.includes(n);
}

/** .nvmrc: "24", "v24.1.0", "20.x". Qualquer outra coisa (lts/*, nomes) -> undefined. */
export function parseNodeMajor(text: string | undefined): number | undefined {
  const match = /^\s*v?(\d{1,3})(?:\.(?:\d+|x|\*)){0,2}\s*$/m.exec(text ?? '');
  const major = match === null ? NaN : Number(match[1]);
  return inList(SUPPORTED_NODE_MAJORS, major) ? major : undefined;
}

/**
 * engines.node: ">=20.9.0", "^22", "18 || 20". Pega o primeiro número, que é o
 * piso do intervalo; se ele não é uma versão suportada, ignora.
 */
export function parseEnginesMajor(range: string | undefined): number | undefined {
  const match = /(\d{1,3})/.exec(range ?? '');
  const major = match === null ? NaN : Number(match[1]);
  return inList(SUPPORTED_NODE_MAJORS, major) ? major : undefined;
}

function has(dir: string, file: string): boolean {
  return fs.existsSync(path.join(dir, file));
}

function readPackageJson(dir: string): Record<string, unknown> | undefined {
  const raw = readSmall(path.join(dir, 'package.json'));
  if (raw === undefined) {
    return undefined;
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    return typeof parsed === 'object' && parsed !== null ? (parsed as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
}

function managerFrom(pkg: Record<string, unknown> | undefined, dir: string): PackageManager {
  const declared = typeof pkg?.packageManager === 'string' ? pkg.packageManager : '';
  const name = /^(pnpm|yarn|npm|bun)@/.exec(declared)?.[1];
  if (name === 'pnpm' || name === 'yarn' || name === 'npm' || name === 'bun') {
    return name;
  }
  if (has(dir, 'package-lock.json')) {
    return 'npm';
  }
  if (has(dir, 'pnpm-lock.yaml')) {
    return 'pnpm';
  }
  if (has(dir, 'yarn.lock')) {
    return 'yarn';
  }
  if (has(dir, 'bun.lockb') || has(dir, 'bun.lock')) {
    return 'bun';
  }
  return 'npm';
}

function nodeMajorFrom(pkg: Record<string, unknown> | undefined, dir: string): number | undefined {
  for (const file of ['.nvmrc', '.node-version']) {
    const major = parseNodeMajor(readSmall(path.join(dir, file)));
    if (major !== undefined) {
      return major;
    }
  }
  const engines = pkg?.engines;
  if (typeof engines === 'object' && engines !== null) {
    const node = (engines as Record<string, unknown>).node;
    return typeof node === 'string' ? parseEnginesMajor(node) : undefined;
  }
  return undefined;
}

function installFor(manager: PackageManager, dir: string): string {
  switch (manager) {
    case 'pnpm':
      return 'corepack enable && pnpm install';
    case 'yarn':
      return 'corepack enable && yarn install';
    case 'bun':
      return 'npm install -g bun && bun install';
    default:
      // Com lockfile, `npm ci` é o caminho reprodutível; sem ele, npm install.
      return has(dir, 'package-lock.json') ? 'npm ci || npm install' : 'npm install';
  }
}

function detectPython(dir: string): ProjectHints | undefined {
  const marker = ['requirements.txt', 'pyproject.toml', 'setup.py', 'Pipfile'].find((f) => has(dir, f));
  if (marker === undefined) {
    return undefined;
  }
  const versionText =
    readSmall(path.join(dir, '.python-version')) ??
    /requires-python\s*=\s*["'][^"']*?(3\.\d{1,2})/.exec(readSmall(path.join(dir, 'pyproject.toml')) ?? '')?.[1];
  const minor = Number(/3\.(\d{1,2})/.exec(versionText ?? '')?.[1]);
  const image = `python:3.${inList(SUPPORTED_PYTHON_MINORS, minor) ? minor : DEFAULT_PYTHON_MINOR}`;
  let installCommand: string;
  if (has(dir, 'poetry.lock')) {
    installCommand = 'pip install poetry && poetry install';
  } else if (marker === 'Pipfile') {
    installCommand = 'pip install pipenv && pipenv install --dev';
  } else if (has(dir, 'requirements.txt')) {
    installCommand = 'pip install -r requirements.txt';
  } else {
    installCommand = 'pip install -e .';
  }
  return { ecosystem: 'python', packageManager: 'npm', image, installCommand };
}

function detectGo(dir: string): ProjectHints | undefined {
  const mod = readSmall(path.join(dir, 'go.mod'));
  if (mod === undefined) {
    return undefined;
  }
  const version = /^go\s+(1\.(\d{1,2}))/m.exec(mod);
  const image = version !== null && Number(version[2]) >= 18 && Number(version[2]) <= 40 ? `golang:${version[1]}` : 'golang:1';
  return { ecosystem: 'go', packageManager: 'npm', image, installCommand: 'go mod download' };
}

export function detectProjectHints(dir: string): ProjectHints {
  const pkg = readPackageJson(dir);
  if (pkg !== undefined || has(dir, 'package.json')) {
    const packageManager = managerFrom(pkg, dir);
    const nodeMajor = nodeMajorFrom(pkg, dir);
    return {
      ecosystem: 'node',
      packageManager,
      ...(nodeMajor !== undefined ? { nodeMajor } : {}),
      image: `node:${nodeMajor ?? DEFAULT_NODE_MAJOR}`,
      installCommand: installFor(packageManager, dir),
    };
  }
  const other = detectPython(dir) ?? detectGo(dir);
  if (other !== undefined) {
    return other;
  }
  if (has(dir, 'Cargo.toml')) {
    return { ecosystem: 'rust', packageManager: 'npm', image: 'rust:1', installCommand: 'cargo fetch' };
  }
  return { ecosystem: 'desconhecido', packageManager: 'npm', installCommand: 'npm install' };
}

/**
 * Imagem efetiva: só troca se o usuário não configurou outra (ou seja, se está
 * no padrão). Quem escolheu uma imagem própria nunca é sobrescrito.
 */
export function pickImage(configured: string, hints: ProjectHints): string {
  if (configured !== DEFAULT_IMAGE || hints.image === undefined) {
    return configured;
  }
  return hints.image;
}

export function suggestInstallCommand(hints: ProjectHints): string {
  return hints.installCommand;
}

/**
 * Explica, em português simples, por que um comando falhou, com base no fim da
 * saída. Devolve undefined quando não reconhece o problema (melhor calar do
 * que chutar).
 */
export function diagnoseFailure(outputTail: string, hints: ProjectHints, command: string): string | undefined {
  const out = outputTail;
  const usesNpm = /(^|&&|\|\|)\s*npm\s/.test(command);
  if (usesNpm && (hints.packageManager === 'pnpm' || hints.packageManager === 'yarn' || hints.packageManager === 'bun')) {
    if (/edgesOut|ERESOLVE|ERR_PNPM|Invalid tag name|EUNSUPPORTEDPROTOCOL/.test(out)) {
      return `Este projeto usa ${hints.packageManager}, não npm. Use: ${hints.installCommand}`;
    }
  }
  if (/edgesOut/.test(out)) {
    return 'Falha interna do npm (conflito de dependências escondido). Tente: npm install --legacy-peer-deps';
  }
  if (/ERESOLVE/.test(out)) {
    return 'Conflito de versões entre dependências. Tente: npm install --legacy-peer-deps';
  }
  if (/ENOTFOUND|EAI_AGAIN|getaddrinfo|Could not resolve host|Temporary failure in name resolution/.test(out)) {
    return 'O container não conseguiu acessar a internet. Verifique a conexão e o proxy do Docker.';
  }
  if (/ENOSPC|No space left on device/.test(out)) {
    return 'Acabou o espaço em disco do Docker. Rode "docker system prune" para liberar.';
  }
  if (/Unsupported engine|requires a peer of node|The engine "node" is incompatible|requires Node/i.test(out)) {
    return 'O projeto pede outra versão do Node. Crie um .nvmrc com a versão (18, 20, 22 ou 24) ou configure repoguard.imagemContainer.';
  }
  if (/corepack|pnpm: not found|yarn: not found/.test(out)) {
    return `Gerenciador de pacotes ausente na imagem. Use: ${hints.installCommand}`;
  }
  if (/EACCES|permission denied/i.test(out)) {
    return 'Permissão negada dentro do container (a cópia é isolada). Tente recriar a cópia (RepoGuard: Recriar cópia).';
  }
  return undefined;
}
