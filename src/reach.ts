/**
 * Alcance: em que momento um código do repositório chega a rodar.
 *
 * O ataque estudado acontece na preparação do ambiente (npm install, abrir a
 * pasta) e no uso normal do desafio (npm run dev, npm test). Scripts que só
 * rodam se alguém pedir explicitamente (seed do banco, publicação, deploy)
 * são comuns em projetos legítimos e, se contassem com peso cheio, fariam a
 * extensão alertar em quase todo projeto real, reintroduzindo a habituação.
 *
 * - automatico: roda sozinho (scripts de ciclo de vida, tarefa folderOpen,
 *   comandos do devcontainer, setup.py);
 * - execucao: o que a pessoa roda para usar o desafio (dev, start, build,
 *   test...) e o que esses scripts chamam;
 * - manual: todo o resto.
 */

export type Alcance = 'automatico' | 'execucao' | 'manual';

const RANK: Record<Alcance, number> = { manual: 0, execucao: 1, automatico: 2 };

export function maxAlcance(a: Alcance, b: Alcance): Alcance {
  return RANK[a] >= RANK[b] ? a : b;
}

export function alcanceRank(a: Alcance): number {
  return RANK[a];
}

/** Scripts que o npm roda sozinho no `npm install` (sem argumentos). */
export const LIFECYCLE_SCRIPTS = new Set([
  'preinstall',
  'install',
  'postinstall',
  'prepare',
  'preprepare',
  'postprepare',
  'prepublish',
]);

/** Scripts que quem recebe o desafio normalmente roda para usá-lo. */
export const EXECUTION_SCRIPTS = new Set(['start', 'dev', 'develop', 'serve', 'preview', 'build', 'test']);

/** Subcomandos dos gerenciadores que não são nomes de script do package.json. */
const PM_SUBCOMMANDS = new Set([
  'install', 'i', 'ci', 'add', 'exec', 'x', 'dlx', 'npx', 'publish', 'init', 'create', 'link', 'pack',
  'config', 'cache', 'version', 'view', 'info', 'audit', 'outdated', 'update', 'upgrade', 'remove',
  'rm', 'uninstall', 'prune', 'rebuild', 'login', 'logout', 'whoami', 'help', 'why', 'list', 'ls',
]);

/** Nomes de scripts invocados num comando: `npm run x`, `npm test`, `pnpm x`, `yarn x`, `bun run x`. */
export function scriptNamesInvoked(text: string): string[] {
  const found = new Set<string>();
  const pattern = /\b(npm|pnpm|yarn|bun)\s+(?:run(?:-script)?\s+)?([A-Za-z0-9:_.-]+)/g;
  for (const m of text.matchAll(pattern)) {
    const name = m[2];
    if (name.startsWith('-') || PM_SUBCOMMANDS.has(name)) {
      continue;
    }
    // `npm x` só executa scripts para start/test/stop/restart; `npm run x` para qualquer um.
    const explicitRun = /\s+run(?:-script)?\s+/.test(m[0]);
    if (m[1] === 'npm' && !explicitRun && !['start', 'test', 'stop', 'restart'].includes(name)) {
      continue;
    }
    found.add(name);
  }
  return [...found];
}

/**
 * Alcance de cada script do package.json.
 *
 * Propaga o alcance por `npm run`: se o postinstall chama `npm run montar`,
 * o script "montar" também é automático. Sem isso, bastaria ao atacante
 * esconder o código atrás de um `npm run` para que ele contasse menos.
 * Hooks `preX`/`postX` herdam o alcance de X.
 *
 * O README não é usado de propósito: READMEs bem documentados listam todos
 * os scripts (seed, deploy...), e contá-los como execução trouxe de volta os
 * falsos positivos. Limitação: um desafio que mande rodar `npm run setup`
 * tem esse script contado com peso reduzido (o container protege igual).
 */
export function scriptAlcances(scripts: Record<string, string>): Map<string, Alcance> {
  const names = Object.keys(scripts);
  const tiers = new Map<string, Alcance>();

  for (const name of names) {
    tiers.set(
      name,
      LIFECYCLE_SCRIPTS.has(name)
        ? 'automatico'
        : EXECUTION_SCRIPTS.has(name)
          ? 'execucao'
          : 'manual',
    );
  }

  // Ponto fixo: repete até nenhum alcance subir (o alcance só cresce, então termina).
  let changed = true;
  while (changed) {
    changed = false;
    for (const name of names) {
      const tier = tiers.get(name) as Alcance;
      const hook = /^(pre|post)(.+)$/.exec(name);
      if (hook !== null && tiers.has(hook[2]) && !LIFECYCLE_SCRIPTS.has(name)) {
        const inherited = maxAlcance(tier, tiers.get(hook[2]) as Alcance);
        if (inherited !== tier) {
          tiers.set(name, inherited);
          changed = true;
        }
      }
      for (const called of scriptNamesInvoked(scripts[name])) {
        if (!tiers.has(called)) {
          continue;
        }
        const raised = maxAlcance(tiers.get(called) as Alcance, tiers.get(name) as Alcance);
        if (raised !== tiers.get(called)) {
          tiers.set(called, raised);
          changed = true;
        }
      }
    }
  }
  return tiers;
}
