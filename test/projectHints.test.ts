import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { DEFAULT_IMAGE } from '../src/container';
import {
  detectProjectHints,
  diagnoseFailure,
  parseEnginesMajor,
  parseNodeMajor,
  pickImage,
  suggestInstallCommand,
} from '../src/projectHints';

function project(files: Record<string, string>): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rg-hints-'));
  for (const [name, content] of Object.entries(files)) {
    fs.writeFileSync(path.join(dir, name), content);
  }
  return dir;
}

describe('versão do Node', () => {
  it('.nvmrc só vale se for um número conhecido', () => {
    expect(parseNodeMajor('24\n')).toBe(24);
    expect(parseNodeMajor('v22.3.1')).toBe(22);
    expect(parseNodeMajor('20.x')).toBe(20);
    expect(parseNodeMajor('lts/*')).toBeUndefined();
    expect(parseNodeMajor('>=20.9.0')).toBeUndefined();
    expect(parseNodeMajor('99')).toBeUndefined();
    expect(parseNodeMajor('evil/image:latest')).toBeUndefined();
  });

  it('engines.node usa o piso do intervalo', () => {
    expect(parseEnginesMajor('>=20.9.0')).toBe(20);
    expect(parseEnginesMajor('^22')).toBe(22);
    expect(parseEnginesMajor('18 || 20')).toBe(18);
    expect(parseEnginesMajor('>=14')).toBeUndefined();
    expect(parseEnginesMajor(undefined)).toBeUndefined();
  });
});

describe('detecção de ecossistema', () => {
  it('projeto pnpm com .nvmrc 24 vira node:24 e pnpm install', () => {
    const hints = detectProjectHints(
      project({ '.nvmrc': '24\n', 'package.json': '{"packageManager":"pnpm@12.18.0"}', 'pnpm-lock.yaml': '' }),
    );
    expect(hints).toMatchObject({ ecosystem: 'node', packageManager: 'pnpm', nodeMajor: 24 });
    expect(pickImage(DEFAULT_IMAGE, hints)).toBe('node:24');
    expect(suggestInstallCommand(hints)).toBe('corepack enable && pnpm install');
  });

  it('npm com lockfile usa npm ci; sem lockfile, npm install', () => {
    expect(detectProjectHints(project({ 'package.json': '{}', 'package-lock.json': '{}' })).installCommand).toBe('npm ci || npm install');
    expect(detectProjectHints(project({ 'package.json': '{}' })).installCommand).toBe('npm install');
  });

  it('yarn, bun e package.json inválido', () => {
    expect(detectProjectHints(project({ 'package.json': '{}', 'yarn.lock': '' })).installCommand).toBe(
      'corepack enable && yarn install',
    );
    expect(detectProjectHints(project({ 'package.json': '{}', 'bun.lockb': '' })).installCommand).toBe(
      'npm install -g bun && bun install',
    );
    expect(detectProjectHints(project({ 'package.json': '{{{' })).ecosystem).toBe('node');
  });

  it('Python: requirements, pyproject com versão, poetry', () => {
    expect(detectProjectHints(project({ 'requirements.txt': 'flask' }))).toMatchObject({
      ecosystem: 'python',
      image: 'python:3.12',
      installCommand: 'pip install -r requirements.txt',
    });
    const py = detectProjectHints(project({ 'pyproject.toml': '[project]\nrequires-python = ">=3.10"\n' }));
    expect(py.image).toBe('python:3.10');
    expect(py.installCommand).toBe('pip install -e .');
    expect(detectProjectHints(project({ 'pyproject.toml': '', 'poetry.lock': '' })).installCommand).toContain('poetry');
    expect(detectProjectHints(project({ 'requirements.txt': '', '.python-version': '3.99' })).image).toBe('python:3.12');
  });

  it('Go e Rust', () => {
    expect(detectProjectHints(project({ 'go.mod': 'module x\n\ngo 1.22.1\n' }))).toMatchObject({
      ecosystem: 'go',
      image: 'golang:1.22',
      installCommand: 'go mod download',
    });
    expect(detectProjectHints(project({ 'go.mod': 'module x\n' })).image).toBe('golang:1');
    expect(detectProjectHints(project({ 'Cargo.toml': '' }))).toMatchObject({ ecosystem: 'rust', image: 'rust:1' });
  });

  it('pasta sem nada conhecido mantém a imagem configurada', () => {
    const hints = detectProjectHints(project({ 'LEIAME.txt': 'oi' }));
    expect(hints.ecosystem).toBe('desconhecido');
    expect(pickImage(DEFAULT_IMAGE, hints)).toBe(DEFAULT_IMAGE);
  });
});

describe('segurança da escolha automática', () => {
  it('nunca sobrescreve a imagem escolhida pelo usuário', () => {
    const hints = detectProjectHints(project({ 'requirements.txt': '' }));
    expect(pickImage('minha/imagem:1', hints)).toBe('minha/imagem:1');
  });

  it('o repositório não consegue injetar nome de imagem', () => {
    const dir = project({
      '.nvmrc': '--privileged',
      'package.json': '{"engines":{"node":"evil:latest"},"packageManager":"x@1"}',
    });
    expect(pickImage(DEFAULT_IMAGE, detectProjectHints(dir))).toBe('node:22');
    const py = project({ '.python-version': '3.12\n--privileged', 'requirements.txt': '' });
    expect(detectProjectHints(py).image).toMatch(/^python:3\.\d{1,2}$/);
    const go = project({ 'go.mod': 'go 1.22\n; rm -rf /' });
    expect(detectProjectHints(go).image).toBe('golang:1.22');
  });
});

describe('diagnóstico de falhas', () => {
  const pnpm = detectProjectHints(project({ 'package.json': '{}', 'pnpm-lock.yaml': '' }));
  const npm = detectProjectHints(project({ 'package.json': '{}' }));

  it('npm num projeto pnpm: manda usar pnpm', () => {
    expect(diagnoseFailure("npm error Cannot read properties of null (reading 'edgesOut')", pnpm, 'npm install')).toContain(
      'usa pnpm',
    );
  });

  it('erros de npm sem outro gerenciador', () => {
    expect(diagnoseFailure('npm error ERESOLVE could not resolve', npm, 'npm install')).toContain('--legacy-peer-deps');
    expect(diagnoseFailure("reading 'edgesOut'", npm, 'npm install')).toContain('--legacy-peer-deps');
  });

  it('rede, disco, versão e permissão', () => {
    expect(diagnoseFailure('getaddrinfo EAI_AGAIN registry.npmjs.org', npm, 'npm ci')).toContain('internet');
    expect(diagnoseFailure('ENOSPC: no space left on device', npm, 'npm ci')).toContain('espaço');
    expect(diagnoseFailure('npm warn EBADENGINE Unsupported engine', npm, 'npm ci')).toContain('versão do Node');
    expect(diagnoseFailure('EACCES: permission denied', npm, 'npm ci')).toContain('Permissão');
  });

  it('não chuta quando não reconhece', () => {
    expect(diagnoseFailure('Test failed: expected 1 to be 2', npm, 'npm test')).toBeUndefined();
  });
});
