import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import {
  COPY_LIMITS,
  DockerCli,
  SandboxSession,
  buildDockerArgs,
  checkDocker,
  cliFor,
  copyWorkspace,
  imageExists,
  isRootlessDocker,
  isValidImage,
  pullImage,
  runOnHost,
  syncWorkspace,
  validateGrant,
} from '../src/container';

const FAKE_DOCKER: DockerCli = { command: process.execPath, baseArgs: [path.join(__dirname, 'helpers', 'fakeDocker.js')] };

const dirs: string[] = [];
afterAll(() => dirs.forEach((d) => fs.rmSync(d, { recursive: true, force: true })));

function repo(files: Record<string, string>): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'repoguard-ws-'));
  dirs.push(root);
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(root, ...rel.split('/'));
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, content);
  }
  return root;
}

describe('validação', () => {
  it('aceita imagens normais e recusa as que virariam flags', () => {
    expect(isValidImage('node:20-slim')).toBe(true);
    expect(isValidImage('ghcr.io/org/img:1.0@sha256:abc')).toBe(true);
    expect(isValidImage('--privileged')).toBe(false);
    expect(isValidImage('node:20 -v /:/host')).toBe(false);
  });

  it('valida portas', () => {
    expect(validateGrant({ tipo: 'porta', portaHost: 3000, portaContainer: 3000 })).toEqual({});
    expect(validateGrant({ tipo: 'porta', portaHost: 0, portaContainer: 3000 }).erro).toBeDefined();
    expect(validateGrant({ tipo: 'porta', portaHost: 70000, portaContainer: 3000 }).erro).toBeDefined();
  });

  it('recusa o socket do Docker e destinos perigosos', () => {
    const abs = path.resolve('/var/run/docker.sock');
    expect(validateGrant({ tipo: 'pasta', caminhoHost: abs, destino: '/mnt/x', somenteLeitura: true }).erro).toContain(
      'socket do Docker',
    );
    const dir = path.resolve('/dados');
    for (const destino of ['/', '/workspace', '/workspace/', 'relativo', '/a:b']) {
      expect(validateGrant({ tipo: 'pasta', caminhoHost: dir, destino, somenteLeitura: true }).erro).toBeDefined();
    }
    expect(validateGrant({ tipo: 'pasta', caminhoHost: 'relativo', destino: '/mnt/x', somenteLeitura: true }).erro).toBeDefined();
  });

  it('alerta ao montar a pasta pessoal ou pastas de credenciais', () => {
    const home = os.homedir();
    expect(validateGrant({ tipo: 'pasta', caminhoHost: home, destino: '/mnt/h', somenteLeitura: true }).alerta).toContain(
      'pasta pessoal',
    );
    expect(
      validateGrant({ tipo: 'pasta', caminhoHost: path.join(home, '.aws'), destino: '/mnt/a', somenteLeitura: true }).alerta,
    ).toContain('AWS');
    expect(
      validateGrant({ tipo: 'pasta', caminhoHost: path.join(home, 'projetos', 'dados'), destino: '/mnt/d', somenteLeitura: true }),
    ).toEqual({});
  });

  it('valida nomes de variável e alerta para segredos', () => {
    expect(validateGrant({ tipo: 'variavel', nome: 'API_URL', valor: 'x' })).toEqual({});
    expect(validateGrant({ tipo: 'variavel', nome: '1X', valor: 'x' }).erro).toBeDefined();
    expect(validateGrant({ tipo: 'variavel', nome: 'A=B', valor: 'x' }).erro).toBeDefined();
    expect(validateGrant({ tipo: 'variavel', nome: 'GITHUB_TOKEN', valor: 'x' }).alerta).toContain('token');
  });
});

describe('buildDockerArgs', () => {
  const base = { copyDir: '/tmp/copia', image: 'node:20-slim', command: 'npm install', containerName: 'repoguard-x' };

  it('segue a forma da especificação e não desliga a rede', () => {
    const args = buildDockerArgs({ ...base, grants: [] });
    expect(args[0]).toBe('run');
    expect(args).toContain('--rm');
    const v = args.indexOf('-v');
    expect(args[v + 1]).toBe('/tmp/copia:/workspace');
    expect(args[args.indexOf('-w') + 1]).toBe('/workspace');
    expect(args.slice(-4)).toEqual(['node:20-slim', 'sh', '-c', 'npm install']);
    expect(args.join(' ')).not.toMatch(/--network|--privileged|docker\.sock/);
    // Só uma montagem: a cópia.
    expect(args.filter((a) => a === '-v')).toHaveLength(1);
  });

  it('sessão interativa sobe em segundo plano com as mesmas proteções', () => {
    const args = buildDockerArgs({ ...base, command: 'sleep infinity', detached: true, grants: [] });
    expect(args.slice(0, 3)).toEqual(['run', '-d', '--rm']);
    expect(args).toContain('--security-opt=no-new-privileges');
    expect(args).toContain('--cap-drop=NET_RAW');
    expect(args.filter((a) => a === '-v')).toHaveLength(1);
    expect(buildDockerArgs({ ...base, grants: [] })).not.toContain('-d');
  });

  it('cada liberação vira exatamente uma flag', () => {
    const args = buildDockerArgs({
      ...base,
      grants: [
        { tipo: 'porta', portaHost: 8080, portaContainer: 3000 },
        { tipo: 'pasta', caminhoHost: '/dados', destino: '/mnt/dados', somenteLeitura: true },
        { tipo: 'variavel', nome: 'API_URL', valor: 'segredo-nao-pode-aparecer' },
      ],
      hostUser: '1000:1000',
    });
    expect(args[args.indexOf('-p') + 1]).toBe('127.0.0.1:8080:3000');
    expect(args).toContain('/dados:/mnt/dados:ro');
    expect(args).toContain('API_URL');
    expect(args.join(' ')).not.toContain('segredo-nao-pode-aparecer');
    expect(args[args.indexOf('--user') + 1]).toBe('1000:1000');
  });
});

describe('copyWorkspace', () => {
  it('copia o projeto sem node_modules, .git e links simbólicos', async () => {
    const root = repo({
      'package.json': '{}',
      'src/index.js': 'x',
      'node_modules/pkg/index.js': 'x',
      '.git/config': '[core]',
      'alvo-externo/segredo.txt': 'chave',
    });
    fs.symlinkSync(path.join(root, 'alvo-externo'), path.join(root, 'link'), 'junction');

    const copy = await copyWorkspace(root);
    dirs.push(copy.dir);
    const exists = (rel: string): boolean => fs.existsSync(path.join(copy.dir, rel));
    expect(exists('package.json')).toBe(true);
    expect(exists('src/index.js')).toBe(true);
    expect(exists('node_modules')).toBe(false);
    expect(exists('.git')).toBe(false);
    expect(exists('link')).toBe(false);
    expect(copy.linksIgnorados).toBe(1);
    expect(copy.arquivos).toBe(3);
    // A cópia é independente do original.
    fs.writeFileSync(path.join(copy.dir, 'package.json'), 'alterado');
    expect(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).toBe('{}');
  });

  it('não copia pastas de cache e de resultado de testes (ex.: .next com centenas de MB)', async () => {
    const root = repo({
      'package.json': '{}',
      'src/page.tsx': 'x',
      '.next/cache/webpack/pacote.pack': 'x',
      'coverage/lcov.info': 'x',
      'test-results/saida.json': 'x',
      '.turbo/log': 'x',
    });
    const copy = await copyWorkspace(root);
    dirs.push(copy.dir);
    const exists = (rel: string): boolean => fs.existsSync(path.join(copy.dir, rel));
    expect(exists('src/page.tsx')).toBe(true);
    for (const pasta of ['.next', 'coverage', 'test-results', '.turbo']) {
      expect(exists(pasta)).toBe(false);
    }
    expect(copy.arquivos).toBe(2);
  });

  it('recusa repositórios acima do limite e apaga a cópia parcial', async () => {
    const root = repo({ 'a.txt': '1', 'b.txt': '2', 'c.txt': '3' });
    const original = COPY_LIMITS.maxFiles;
    COPY_LIMITS.maxFiles = 2;
    // Raiz temporária própria: outros arquivos de teste, em paralelo, também
    // criam pastas repoguard-* na pasta temporária do sistema.
    const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'repoguard-raiz-'));
    dirs.push(tempRoot);
    try {
      await expect(copyWorkspace(root, undefined, tempRoot)).rejects.toThrow('grande demais');
    } finally {
      COPY_LIMITS.maxFiles = original;
    }
    expect(fs.readdirSync(tempRoot)).toEqual([]);
  });
});

describe('syncWorkspace (edições do workspace → cópia)', () => {
  /** Marca o arquivo como editado "depois" da cópia, sem depender da resolução do relógio. */
  function touchLater(file: string, content: string): void {
    fs.writeFileSync(file, content);
    const later = new Date(Date.now() + 60_000);
    fs.utimesSync(file, later, later);
  }

  it('envia edições e arquivos novos, preserva o que só existe na cópia', async () => {
    const root = repo({ 'app.js': 'v1', 'src/a.js': 'a' });
    const copy = await copyWorkspace(root);
    dirs.push(copy.dir);
    fs.mkdirSync(path.join(copy.dir, 'node_modules', 'pkg'), { recursive: true });
    fs.writeFileSync(path.join(copy.dir, 'node_modules', 'pkg', 'index.js'), 'dep');
    fs.mkdirSync(path.join(copy.dir, 'dist'));
    fs.writeFileSync(path.join(copy.dir, 'dist', 'out.js'), 'build');

    touchLater(path.join(root, 'app.js'), 'v2 com mais texto');
    fs.writeFileSync(path.join(root, 'src', 'b.js'), 'novo');
    fs.rmSync(path.join(root, 'src', 'a.js'));

    const stats = await syncWorkspace(root, copy.dir);
    const read = (rel: string): string => fs.readFileSync(path.join(copy.dir, ...rel.split('/')), 'utf8');
    expect(stats.atualizados).toBe(2);
    expect(read('app.js')).toBe('v2 com mais texto');
    expect(read('src/b.js')).toBe('novo');
    expect(read('node_modules/pkg/index.js')).toBe('dep');
    expect(read('dist/out.js')).toBe('build');
    // Apagado no workspace continua na cópia até ela ser recriada.
    expect(read('src/a.js')).toBe('a');
    // Nada mudou: segunda sincronização não copia nada.
    expect((await syncWorkspace(root, copy.dir)).atualizados).toBe(0);
  });

  it('não segue uma pasta-link plantada na cópia (escaparia para fora dela)', async () => {
    const root = repo({ 'src/index.js': 'original' });
    const copy = await copyWorkspace(root);
    dirs.push(copy.dir);
    // "Fora do container": uma pasta da máquina que o código malicioso quer alcançar.
    const alvo = fs.mkdtempSync(path.join(os.tmpdir(), 'repoguard-alvo-'));
    dirs.push(alvo);
    fs.writeFileSync(path.join(alvo, 'segredo.txt'), 'intacto');
    // O código do container troca copy/src por um link para o alvo.
    fs.rmSync(path.join(copy.dir, 'src'), { recursive: true });
    fs.symlinkSync(alvo, path.join(copy.dir, 'src'), 'junction');

    touchLater(path.join(root, 'src', 'index.js'), 'editado pelo usuário');
    await syncWorkspace(root, copy.dir);

    expect(fs.readdirSync(alvo)).toEqual(['segredo.txt']);
    expect(fs.readFileSync(path.join(alvo, 'segredo.txt'), 'utf8')).toBe('intacto');
    expect(fs.lstatSync(path.join(copy.dir, 'src')).isSymbolicLink()).toBe(false);
    expect(fs.readFileSync(path.join(copy.dir, 'src', 'index.js'), 'utf8')).toBe('editado pelo usuário');
  });

  const canSymlinkFiles = ((): boolean => {
    const probe = fs.mkdtempSync(path.join(os.tmpdir(), 'repoguard-probe-'));
    try {
      fs.writeFileSync(path.join(probe, 'a'), '');
      fs.symlinkSync(path.join(probe, 'a'), path.join(probe, 'b'));
      return true;
    } catch {
      return false; // Windows sem Modo Desenvolvedor/privilégio de link.
    } finally {
      fs.rmSync(probe, { recursive: true, force: true });
    }
  })();

  (canSymlinkFiles ? it : it.skip)('não grava através de um arquivo-link plantado na cópia', async () => {
    const root = repo({ 'app.js': 'original' });
    const copy = await copyWorkspace(root);
    dirs.push(copy.dir);
    const alvo = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'repoguard-alvo-')), 'authorized_keys');
    dirs.push(path.dirname(alvo));
    fs.writeFileSync(alvo, 'chave legítima');
    fs.rmSync(path.join(copy.dir, 'app.js'));
    fs.symlinkSync(alvo, path.join(copy.dir, 'app.js'));

    touchLater(path.join(root, 'app.js'), 'conteúdo do repositório');
    await syncWorkspace(root, copy.dir);

    expect(fs.readFileSync(alvo, 'utf8')).toBe('chave legítima');
    expect(fs.lstatSync(path.join(copy.dir, 'app.js')).isSymbolicLink()).toBe(false);
  });
});

describe('Docker indisponível: degradação clara', () => {
  it('Docker não instalado', async () => {
    const status = await checkDocker({ command: 'repoguard-docker-que-nao-existe' });
    expect(status.disponivel).toBe(false);
    expect(status.motivo).toContain('não está instalado');
  });

  it('Docker instalado mas parado', async () => {
    process.env.FAKE_DOCKER_DOWN = '1';
    try {
      const status = await checkDocker(FAKE_DOCKER);
      expect(status.disponivel).toBe(false);
      expect(status.motivo).toContain('não está rodando');
    } finally {
      delete process.env.FAKE_DOCKER_DOWN;
    }
  });

  it('sem Docker, nada é executado e nenhuma cópia é criada (nunca cai para o hospedeiro)', async () => {
    const root = repo({ 'package.json': '{}' });
    const session = new SandboxSession(root, 'node:20-slim', { command: 'repoguard-docker-que-nao-existe' });
    const result = await session.run('npm install');
    expect(result).toMatchObject({ executado: false, codigoSaida: null, semRuntime: true });
    expect(result.motivo).toContain('Docker');
    expect(session.copia).toBeUndefined();
  });

  it('imagem inválida não executa', async () => {
    const session = new SandboxSession(repo({}), '--privileged', FAKE_DOCKER);
    const result = await session.run('id');
    expect(result.executado).toBe(false);
    expect(result.motivo).toContain('Imagem');
  });
});

describe('SandboxSession com Docker falso', () => {
  it('executa na cópia, passa o valor da variável pelo ambiente e reaproveita a cópia', async () => {
    const root = repo({ 'package.json': '{}' });
    const session = new SandboxSession(root, 'node:20-slim', FAKE_DOCKER);
    session.addGrant({ tipo: 'variavel', nome: 'API_URL', valor: 'https://api.exemplo' });
    session.addGrant({ tipo: 'porta', portaHost: 3000, portaContainer: 3000 });

    let output = '';
    const r1 = await session.run('npm install', { onOutput: (c) => (output += c) });
    expect(r1).toMatchObject({ executado: true, codigoSaida: 0, cancelado: false });

    const echoed = JSON.parse(output.split('\n').find((l) => l.startsWith('{')) as string) as {
      args: string[];
      apiUrl: string | null;
    };
    const copyDir = session.copia?.dir as string;
    // No Linux a cópia é montada com :z (rótulo do SELinux).
    expect(echoed.args).toContain(`${copyDir}:/workspace${process.platform === 'linux' ? ':z' : ''}`);
    expect(echoed.args).toContain('127.0.0.1:3000:3000');
    expect(echoed.apiUrl).toBe('https://api.exemplo');
    expect(copyDir).not.toBe(root);

    await session.run('npm test');
    expect(session.copia?.dir).toBe(copyDir);

    await session.dispose();
    expect(fs.existsSync(copyDir)).toBe(false);
  });

  it('envia as edições feitas entre um comando e outro', async () => {
    const root = repo({ 'app.js': 'v1' });
    const session = new SandboxSession(root, 'node:20-slim', FAKE_DOCKER);
    await session.run('npm install');
    const file = path.join(root, 'app.js');
    fs.writeFileSync(file, 'v2 editado');
    const later = new Date(Date.now() + 60_000);
    fs.utimesSync(file, later, later);

    let output = '';
    await session.run('npm start', { onOutput: (c) => (output += c) });
    expect(output).toContain('1 arquivo(s) editado(s) enviado(s) para a cópia isolada');
    expect(fs.readFileSync(path.join(session.copia?.dir as string, 'app.js'), 'utf8')).toBe('v2 editado');
    await session.dispose();
  });

  it('não sincroniza nem recria a cópia com outro comando rodando', async () => {
    const root = repo({ 'app.js': 'v1' });
    const session = new SandboxSession(root, 'node:20-slim', FAKE_DOCKER);
    await session.run('npm install');

    process.env.FAKE_DOCKER_SLEEP_MS = '1500';
    let first: Promise<unknown>;
    try {
      first = session.run('npm start'); // "servidor" rodando
      while (session.emExecucao === 0) {
        await new Promise((r) => setTimeout(r, 20));
      }
    } finally {
      delete process.env.FAKE_DOCKER_SLEEP_MS;
    }
    await expect(session.resetCopy()).rejects.toThrow('Há um comando rodando');

    const file = path.join(root, 'app.js');
    fs.writeFileSync(file, 'v2');
    const later = new Date(Date.now() + 60_000);
    fs.utimesSync(file, later, later);
    let output = '';
    await session.run('npm test', { onOutput: (c) => (output += c) });
    expect(output).toContain('Outro comando ainda está rodando neste sandbox');
    expect(fs.readFileSync(path.join(session.copia?.dir as string, 'app.js'), 'utf8')).toBe('v1');

    await first;
    expect(session.emExecucao).toBe(0);
    await session.resetCopy();
    expect(session.copia).toBeUndefined();
  });

  it('repassa o código de saída', async () => {
    process.env.FAKE_DOCKER_EXIT = '3';
    try {
      const session = new SandboxSession(repo({}), 'node:20-slim', FAKE_DOCKER);
      expect((await session.run('false')).codigoSaida).toBe(3);
      await session.dispose();
    } finally {
      delete process.env.FAKE_DOCKER_EXIT;
    }
  });

  it('recusa liberação inválida mesmo se a interface falhar em validar', () => {
    const session = new SandboxSession(repo({}), 'node:20-slim', FAKE_DOCKER);
    expect(() =>
      session.addGrant({ tipo: 'pasta', caminhoHost: path.resolve('/var/run/docker.sock'), destino: '/s', somenteLeitura: false }),
    ).toThrow('socket do Docker');
    expect(session.concessoes).toHaveLength(0);
  });
});

it('runOnHost executa no diretório indicado', async () => {
  const root = repo({ 'marca.txt': 'aqui' });
  let output = '';
  const result = await runOnHost(`node -e "process.stdout.write(require('fs').readFileSync('marca.txt','utf8'))"`, root, {
    onOutput: (c) => (output += c),
  });
  expect(result.codigoSaida).toBe(0);
  expect(output).toBe('aqui');
});

describe('Podman', () => {
  const FAKE_PODMAN = { ...FAKE_DOCKER, runtime: 'podman' as const };

  it('cliFor monta o comando do programa escolhido', () => {
    expect(cliFor('podman')).toEqual({ command: 'podman', runtime: 'podman' });
    expect(cliFor('docker')).toEqual({ command: 'docker', runtime: 'docker' });
  });

  it('verifica o Podman com "podman info" e usa o nome certo nas mensagens', async () => {
    expect(await checkDocker(FAKE_PODMAN)).toEqual({ disponivel: true, versao: '5.2.0' });
    const missing = await checkDocker({ command: 'repoguard-podman-que-nao-existe', runtime: 'podman' });
    expect(missing.motivo).toContain('O Podman não está instalado');
    expect(missing.motivo).toContain('Podman Desktop');
  });

  it('no Linux usa --userns=keep-id em vez de --user', () => {
    const base = { copyDir: '/tmp/c', image: 'node:20-slim', command: 'id', grants: [], containerName: 'n', hostUser: '1000:1000' };
    const podman = buildDockerArgs({ ...base, runtime: 'podman' });
    expect(podman).toContain('--userns=keep-id');
    expect(podman).not.toContain('--user');
    expect(buildDockerArgs({ ...base, runtime: 'docker' })).toContain('--user');
  });

  it('a sessão executa com o Podman', async () => {
    const session = new SandboxSession(repo({}), 'node:20-slim', FAKE_PODMAN);
    expect((await session.run('id')).executado).toBe(true);
    await session.dispose();
  });
});

describe('Linux: SELinux e Docker rootless', () => {
  const base = { copyDir: '/tmp/c', image: 'node:20-slim', command: 'id', grants: [], containerName: 'n' };

  it('com SELinux, só a cópia recebe :z; pastas liberadas nunca são re-rotuladas', () => {
    const args = buildDockerArgs({
      ...base,
      selinuxLabel: true,
      grants: [{ tipo: 'pasta', caminhoHost: '/dados', destino: '/mnt/dados', somenteLeitura: true }],
    });
    expect(args).toContain('/tmp/c:/workspace:z');
    expect(args).toContain('/dados:/mnt/dados:ro');
    expect(args.join(' ')).not.toContain('/dados:/mnt/dados:ro,z');
    expect(buildDockerArgs(base)).toContain('/tmp/c:/workspace');
  });

  it('detecta o Docker rootless pelas opções de segurança do daemon', async () => {
    expect(await isRootlessDocker(FAKE_DOCKER)).toBe(false);
    process.env.FAKE_DOCKER_ROOTLESS = '1';
    try {
      expect(await isRootlessDocker(FAKE_DOCKER)).toBe(true);
      // Podman tem caminho próprio (--userns=keep-id): nem consulta.
      expect(await isRootlessDocker({ ...FAKE_DOCKER, runtime: 'podman' })).toBe(false);
    } finally {
      delete process.env.FAKE_DOCKER_ROOTLESS;
    }
    expect(await isRootlessDocker({ command: 'repoguard-docker-que-nao-existe' })).toBe(false);
  });

  (process.platform === 'linux' ? it : it.skip)('no Docker rootless não passa --user (o root do container já é o usuário)', async () => {
    const runArgs = async (): Promise<string[]> => {
      const session = new SandboxSession(repo({}), 'node:20-slim', FAKE_DOCKER);
      let output = '';
      await session.run('id', { onOutput: (c) => (output += c) });
      await session.dispose();
      return (JSON.parse(output.split('\n').find((l) => l.startsWith('{')) as string) as { args: string[] }).args;
    };
    expect(await runArgs()).toContain('--user');
    process.env.FAKE_DOCKER_ROOTLESS = '1';
    try {
      const args = await runArgs();
      expect(args).not.toContain('--user');
      expect(args).toContain('--security-opt=no-new-privileges');
    } finally {
      delete process.env.FAKE_DOCKER_ROOTLESS;
    }
  });
});

describe('verificar ambiente: imagem', () => {
  it('detecta imagem ausente e presente', async () => {
    expect(await imageExists(FAKE_DOCKER, 'node:20-slim')).toBe(false);
    process.env.FAKE_IMAGE_PRESENT = '1';
    try {
      expect(await imageExists(FAKE_DOCKER, 'node:20-slim')).toBe(true);
    } finally {
      delete process.env.FAKE_IMAGE_PRESENT;
    }
  });

  it('baixa a imagem e mostra o progresso', async () => {
    let output = '';
    const result = await pullImage(FAKE_DOCKER, 'node:20-slim', { onOutput: (c) => (output += c) });
    expect(result).toMatchObject({ executado: true, codigoSaida: 0 });
    expect(output).toContain('Downloaded newer image for node:20-slim');
  });

  it('não baixa nem consulta imagem com nome inválido', async () => {
    expect(await imageExists(FAKE_DOCKER, '--privileged')).toBe(false);
    expect((await pullImage(FAKE_DOCKER, '--privileged')).executado).toBe(false);
  });
});

// Integração real: só roda com REPOGUARD_DOCKER_IT=1 e Docker ativo (baixa node:20-slim).
(process.env.REPOGUARD_DOCKER_IT === '1' ? it : it.skip)(
  'integração: o container não enxerga a pasta pessoal do hospedeiro',
  async () => {
    const root = repo({ 'package.json': '{}' });
    const session = new SandboxSession(root);
    let output = '';
    const result = await session.run('ls -a /workspace; ls ~/.ssh 2>&1 || true; env', {
      onOutput: (c) => (output += c),
    });
    expect(result.codigoSaida).toBe(0);
    expect(output).toContain('package.json');
    expect(output).not.toContain(os.userInfo().username + '/.ssh');
    await session.dispose();
  },
  120_000,
);
