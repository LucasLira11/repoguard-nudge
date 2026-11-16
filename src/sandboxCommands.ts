import * as path from 'path';
import * as vscode from 'vscode';
import {
  ContainerGrant,
  RunResult,
  SandboxSession,
  cliFor,
  runOnHost,
  sensitiveHostPathWarning,
  validateGrant,
} from './container';
import { detectProjectHints, pickImage } from './projectHints';
import { AnalysisResult,ExtensionSettings, ReleaseKind, TelemetryEventName } from './types';

/**
 * Interface da contenção: executar no sandbox e pedir liberações.
 *
 * Cada liberação é um comando e um diálogo próprios. Não existe botão "sair
 * do container": liberar tudo de uma vez é o diálogo binário de confiança
 * que perde eficácia por habituação.
 */

export type RecordEvent = (evento: TelemetryEventName, detalhes: Record<string, unknown>) => void;

const RELEASE_LABELS: Record<ReleaseKind, string> = {
  porta: 'uma porta',
  pasta: 'uma pasta da sua máquina',
  variavel: 'uma variável de ambiente',
  hospedeiro: 'a execução direta na sua máquina',
};

export class SandboxController implements vscode.Disposable {
  private readonly sessions = new Map<string, SandboxSession>();
  private output: vscode.OutputChannel | undefined;
  /** Terminais abertos dentro do container interativo, por pasta. */
  private readonly terminals = new Map<string, Set<vscode.Terminal>>();
  /** Avisa o painel quando o ambiente abre/fecha ou uma liberação muda. */
  private readonly changed = new vscode.EventEmitter<void>();
  readonly aoMudar = this.changed.event;
  /** Atalhos fixos na barra de status, visíveis só enquanto o ambiente isolado está aberto. */
  private readonly statusItems: vscode.StatusBarItem[] = [];

  constructor(
    private readonly getSettings: () => ExtensionSettings,
    private readonly getAnalysis: (folder: vscode.WorkspaceFolder) => AnalysisResult | undefined,
    private readonly record: RecordEvent,
  ) {}

  register(context: vscode.ExtensionContext): void {
    this.createStatusItems();
    context.subscriptions.push(
      this,
      // A contenção tem uma porta de entrada só: o terminal dentro do container.
      // O antigo "executar um comando" (caixa de texto + saída no Output) foi
      // removido por ser redundante e confuso para quem testa.
      vscode.commands.registerCommand('repoguard.abrirSandboxInterativo', (arg?: unknown) =>
        this.guard(() => this.openInteractive(isObject(arg) && arg.origem === 'painel' ? 'painel' : 'comando')),
      ),
      vscode.commands.registerCommand('repoguard.encerrarSandboxInterativo', () => this.guard(() => this.closeInteractive())),
      vscode.window.onDidCloseTerminal((terminal) => this.onTerminalClosed(terminal)),
      vscode.commands.registerCommand('repoguard.recriarCopia', () => this.guard(() => this.recreateCopy())),
      vscode.commands.registerCommand('repoguard.liberarPorta', () => this.guard(() => this.requestPort())),
      vscode.commands.registerCommand('repoguard.liberarPasta', () => this.guard(() => this.requestFolder())),
      vscode.commands.registerCommand('repoguard.liberarVariavel', () => this.guard(() => this.requestVariable())),
      vscode.commands.registerCommand('repoguard.executarNoHospedeiro', () => this.guard(() => this.requestHost())),
    );
  }

  dispose(): void {
    for (const session of this.sessions.values()) {
      void session.dispose();
    }
    this.sessions.clear();
    this.output?.dispose();
    for (const item of this.statusItems) {
      item.dispose();
    }
    this.changed.dispose();
  }

  /** Situação do ambiente isolado de uma pasta, para o painel. */
  estadoAmbiente(folder: vscode.WorkspaceFolder): { ativo: boolean; portas: number[] } {
    const session = this.sessions.get(folder.uri.toString());
    return {
      ativo: session?.interativoAtivo === true,
      portas: (session?.concessoes ?? []).flatMap((g) => (g.tipo === 'porta' ? [g.portaHost] : [])),
    };
  }

  private createStatusItems(): void {
    const stop = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 100);
    stop.text = '$(debug-stop) Encerrar ambiente isolado';
    stop.tooltip = 'RepoGuard: derruba o container. A cópia dos arquivos é mantida.';
    stop.command = 'repoguard.encerrarSandboxInterativo';
    stop.backgroundColor = new vscode.ThemeColor('statusBarItem.warningBackground');
    const port = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 99);
    port.text = '$(plug) Liberar porta';
    port.tooltip = 'RepoGuard: permite abrir o site do projeto no navegador (http://localhost).';
    port.command = 'repoguard.liberarPorta';
    this.statusItems.push(stop, port);
  }

  /** Atualiza painel e barra de status. No modo controle a barra nunca aparece. */
  private notifyChange(): void {
    this.changed.fire();
    const visivel =
      this.getSettings().modo !== 'controle' && [...this.sessions.values()].some((s) => s.interativoAtivo);
    for (const item of this.statusItems) {
      if (visivel) {
        item.show();
      } else {
        item.hide();
      }
    }
  }

  /** No modo controle a interface não existe, nem por atalho de teclado. */
  private async guard(action: () => Promise<void>): Promise<void> {
    if (this.getSettings().modo === 'controle') {
      return;
    }
    try {
      await action();
    } catch (error) {
      void vscode.window.showErrorMessage(`RepoGuard: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  private channel(): vscode.OutputChannel {
    this.output ??= vscode.window.createOutputChannel('RepoGuard: sandbox');
    return this.output;
  }

  private async pickFolder(): Promise<vscode.WorkspaceFolder | undefined> {
    const folders = vscode.workspace.workspaceFolders ?? [];
    const folder = folders.length <= 1 ? folders[0] : await vscode.window.showWorkspaceFolderPick();
    if (folder === undefined) {
      void vscode.window.showWarningMessage('RepoGuard: abra uma pasta para usar a contenção.');
      return undefined;
    }
    if (folder.uri.scheme !== 'file') {
      void vscode.window.showWarningMessage('RepoGuard: a contenção só funciona com pastas locais.');
      return undefined;
    }
    return folder;
  }

  private session(folder: vscode.WorkspaceFolder): SandboxSession {
    const key = folder.uri.toString();
    let session = this.sessions.get(key);
    if (session === undefined) {
      session = new SandboxSession(folder.uri.fsPath);
      this.sessions.set(key, session);
    }
    session.image = pickImage(this.getSettings().imagemContainer, detectProjectHints(folder.uri.fsPath));
    session.docker = cliFor(this.getSettings().comandoContainer);
    return session;
  }

  // ------------------------------------------------- sessão interativa

  /**
   * Abre um terminal DENTRO do container: o projeto ganha um ambiente isolado
   * e persistente (instalar, rodar, testar) sem tocar na máquina do usuário.
   * O container fica de pé até o último terminal ser fechado.
   */
  async openInteractive(origem: 'painel' | 'comando' = 'comando', folderArg?: vscode.WorkspaceFolder): Promise<void> {
    const folder = folderArg ?? (await this.pickFolder());
    if (folder === undefined) {
      return;
    }
    const session = this.session(folder);
    const out = this.channel();
    const started = await vscode.window.withProgress(
      { location: vscode.ProgressLocation.Notification, title: 'RepoGuard: preparando o ambiente isolado' },
      () => session.startInteractive({ onOutput: (chunk) => out.append(chunk) }),
    );
    if (!started.ok) {
      out.appendLine(`[RepoGuard] Não foi possível abrir o ambiente isolado. ${started.motivo}`);
      const guia = 'Como habilitar o sandbox';
      void vscode.window
        .showWarningMessage(`RepoGuard: não foi possível abrir o ambiente isolado. ${started.motivo}`, ...(started.semRuntime === true ? [guia] : []))
        .then((choice) => (choice === guia ? vscode.commands.executeCommand('repoguard.guiaInstalacao') : undefined));
      return;
    }
    const shellArgs = session.interactiveShellArgs();
    if (shellArgs === undefined) {
      return;
    }
    const key = folder.uri.toString();
    const terminal = vscode.window.createTerminal({
      name: `RepoGuard: ambiente isolado (${folder.name})`,
      shellPath: session.docker.command,
      shellArgs,
    });
    const set = this.terminals.get(key) ?? new Set<vscode.Terminal>();
    set.add(terminal);
    this.terminals.set(key, set);
    terminal.show();
    this.notifyChange();
    if (started.novo) {
      out.appendLine(`\n[RepoGuard] Ambiente isolado aberto [container ${session.image}${describeGrants(session.concessoes)}].`);
      this.record('sandbox_executado', { origem, imagem: session.image, concessoes: session.concessoes.map((g) => g.tipo) });
      const liberar = 'Liberar porta';
      const encerrar = 'Encerrar ambiente';
      void vscode.window
        .showInformationMessage(
          'RepoGuard: ambiente isolado aberto. No terminal, /workspace é uma cópia do projeto: seu computador, chaves e variáveis não estão acessíveis. Para abrir um servidor no navegador, libere a porta e use 0.0.0.0 como host.',
          liberar,
          encerrar,
        )
        .then((choice) =>
          choice === liberar
            ? vscode.commands.executeCommand('repoguard.liberarPorta')
            : choice === encerrar
              ? vscode.commands.executeCommand('repoguard.encerrarSandboxInterativo')
              : undefined,
        );
    }
  }

  /** Derruba o container interativo, mesmo com terminais abertos. */
  async closeInteractive(folderArg?: vscode.WorkspaceFolder): Promise<void> {
    const folder = folderArg ?? (await this.pickFolder());
    if (folder === undefined) {
      return;
    }
    const session = this.sessions.get(folder.uri.toString());
    if (session === undefined || !session.interativoAtivo) {
      void vscode.window.showInformationMessage('RepoGuard: não há ambiente isolado aberto.');
      return;
    }
    await this.stopAndCloseTerminals(folder, session);
    this.notifyChange();
    void vscode.window.showInformationMessage('RepoGuard: ambiente isolado encerrado. A cópia do projeto foi mantida.');
  }

  private async stopAndCloseTerminals(folder: vscode.WorkspaceFolder, session: SandboxSession): Promise<void> {
    const key = folder.uri.toString();
    await session.stopInteractive();
    for (const terminal of this.terminals.get(key) ?? []) {
      terminal.dispose();
    }
    // Remove o registro antes de reabrir: o fechamento tardio dos terminais antigos
    // não pode derrubar o container novo (ver onTerminalClosed).
    this.terminals.delete(key);
  }

  /** Reabre o ambiente para uma liberação nova valer; a cópia (e o node_modules) são mantidos. */
  private async restartInteractive(folder: vscode.WorkspaceFolder): Promise<void> {
    const session = this.sessions.get(folder.uri.toString());
    if (session?.interativoAtivo === true) {
      await this.stopAndCloseTerminals(folder, session);
    }
    await this.openInteractive('comando', folder);
  }

  private onTerminalClosed(terminal: vscode.Terminal): void {
    for (const [key, set] of this.terminals) {
      if (set.delete(terminal) && set.size === 0) {
        this.terminals.delete(key);
        void this.sessions.get(key)?.stopInteractive().then(() => this.notifyChange());
        this.channel().appendLine('[RepoGuard] Último terminal fechado: ambiente isolado encerrado (a cópia foi mantida).');
      }
    }
  }

  /** Descarta a cópia isolada; o próximo comando copia o projeto do zero. */
  async recreateCopy(): Promise<void> {
    const folder = await this.pickFolder();
    if (folder === undefined) {
      return;
    }
    const session = this.sessions.get(folder.uri.toString());
    if (session?.copia === undefined) {
      void vscode.window.showInformationMessage('RepoGuard: ainda não há cópia isolada; ela será criada ao abrir o ambiente isolado.');
      return;
    }
    await session.resetCopy();
    void vscode.window.showInformationMessage(
      'RepoGuard: cópia descartada. O próximo ambiente isolado copia o projeto de novo; rode a instalação das dependências outra vez.',
    );
  }

  private reportResult(result: RunResult, where: string): void {
    const out = this.channel();
    if (!result.executado) {
      // Degradação clara: dizer que NADA rodou e por quê.
      out.appendLine(`[RepoGuard] Nada foi executado. ${result.motivo ?? ''}`);
      const guia = 'Como habilitar o sandbox';
      void vscode.window
        .showWarningMessage(`RepoGuard: nada foi executado. ${result.motivo ?? ''}`, ...(result.semRuntime === true ? [guia] : []))
        .then((choice) => (choice === guia ? vscode.commands.executeCommand('repoguard.guiaInstalacao') : undefined));
    } else if (result.cancelado) {
      out.appendLine(`[RepoGuard] Execução ${where} cancelada.`);
    } else {
      out.appendLine(`[RepoGuard] Terminou ${where} com código ${result.codigoSaida ?? '?'}.`);
    }
  }

  // ---------------------------------------------------------- liberações

  /**
   * Alerta de liberação: explica o que será aberto e resume as evidências do
   * repositório atual. O texto muda conforme o repositório e o tipo de
   * liberação, de propósito (alertas polimórficos resistem à habituação).
   */
  private async confirmRelease(
    folder: vscode.WorkspaceFolder,
    tipo: ReleaseKind,
    efeito: string,
    alerta: string | undefined,
    botao: string,
  ): Promise<boolean> {
    const analysis = this.getAnalysis(folder);
    const evidence =
      analysis === undefined
        ? 'A análise deste repositório ainda não terminou.'
        : analysis.evidencias.length === 0
          ? 'A análise estática não encontrou sinais de risco neste repositório.'
          : `${analysis.evidencias.length} evidência(s) encontradas em "${folder.name}" (nível ${analysis.nivel}). ${analysis.justificativa}`;
    const detail = [efeito, alerta !== undefined ? `⚠ ${alerta}` : undefined, evidence]
      .filter((s): s is string => s !== undefined)
      .join('\n\n');

    const choice = await vscode.window.showWarningMessage(
      `Liberar ${RELEASE_LABELS[tipo]} para "${folder.name}"?`,
      { modal: true, detail },
      botao,
    );
    return choice === botao;
  }

  private async grant(
    folder: vscode.WorkspaceFolder,
    grant: ContainerGrant,
    efeito: string,
    botao: string,
    detalhes: Record<string, unknown>,
  ): Promise<void> {
    const validation = validateGrant(grant);
    if (validation.erro !== undefined) {
      this.record('liberacao_negada', { tipo: grant.tipo, motivo: 'invalida', ...detalhes });
      void vscode.window.showErrorMessage(`RepoGuard: ${validation.erro}`);
      return;
    }
    const ok = await this.confirmRelease(folder, grant.tipo, efeito, validation.alerta, botao);
    if (!ok) {
      this.record('liberacao_negada', { tipo: grant.tipo, ...detalhes });
      return;
    }
    const session = this.session(folder);
    session.addGrant(grant);
    this.record('liberacao_concedida', { tipo: grant.tipo, ...detalhes });
    if (session.interativoAtivo) {
      const reiniciar = 'Reiniciar ambiente agora';
      void vscode.window
        .showInformationMessage(
          `RepoGuard: liberação concedida, mas ela só vale quando o ambiente isolado de "${folder.name}" for reaberto. Reiniciar agora? Os terminais abertos são fechados; a cópia e o node_modules são mantidos.`,
          reiniciar,
        )
        .then((choice) => (choice === reiniciar ? this.guard(() => this.restartInteractive(folder)) : undefined));
    } else {
      void vscode.window.showInformationMessage(
        `RepoGuard: liberação concedida. Ela vale para o próximo ambiente isolado de "${folder.name}".`,
      );
    }
    this.notifyChange();
  }

  async requestPort(): Promise<void> {
    const folder = await this.pickFolder();
    if (folder === undefined) {
      return;
    }
    this.record('liberacao_solicitada', { tipo: 'porta' });
    const container = await askNumber('Porta usada pelo programa dentro do container (ex.: 3000)');
    if (container === undefined) {
      return this.record('liberacao_negada', { tipo: 'porta', motivo: 'cancelada' });
    }
    const host = await askNumber('Porta na sua máquina', String(container));
    if (host === undefined) {
      return this.record('liberacao_negada', { tipo: 'porta', motivo: 'cancelada' });
    }
    await this.grant(
      folder,
      { tipo: 'porta', portaHost: host, portaContainer: container },
      `Você poderá abrir http://localhost:${host} no navegador. A porta fica acessível só nesta máquina, não na rede.`,
      `Liberar porta ${host}`,
      { portaHost: host, portaContainer: container },
    );
  }

  async requestFolder(): Promise<void> {
    const folder = await this.pickFolder();
    if (folder === undefined) {
      return;
    }
    this.record('liberacao_solicitada', { tipo: 'pasta' });
    const picked = await vscode.window.showOpenDialog({
      canSelectFolders: true,
      canSelectFiles: false,
      canSelectMany: false,
      openLabel: 'Escolher pasta para o container',
    });
    const hostPath = picked?.[0]?.fsPath;
    if (hostPath === undefined) {
      return this.record('liberacao_negada', { tipo: 'pasta', motivo: 'cancelada' });
    }
    const destino = await vscode.window.showInputBox({
      prompt: 'Onde a pasta aparecerá dentro do container',
      value: `/mnt/${path.basename(hostPath).replace(/[^A-Za-z0-9._-]/g, '_') || 'pasta'}`,
    });
    if (destino === undefined) {
      return this.record('liberacao_negada', { tipo: 'pasta', motivo: 'cancelada' });
    }
    const mode = await vscode.window.showQuickPick(
      [
        { label: 'Somente leitura', description: 'recomendado', ro: true },
        { label: 'Leitura e escrita', description: 'o código poderá alterar e apagar arquivos dessa pasta', ro: false },
      ],
      { title: 'Permissão na pasta' },
    );
    if (mode === undefined) {
      return this.record('liberacao_negada', { tipo: 'pasta', motivo: 'cancelada' });
    }
    // O registro guarda só se a pasta era sensível, não o caminho: caminhos
    // locais costumam conter o nome do participante.
    await this.grant(
      folder,
      { tipo: 'pasta', caminhoHost: hostPath, destino, somenteLeitura: mode.ro },
      `O código do repositório poderá ${mode.ro ? 'ler' : 'ler, alterar e apagar'} tudo o que está em ${hostPath}.`,
      'Liberar pasta',
      { somenteLeitura: mode.ro, sensivel: sensitiveHostPathWarning(hostPath) !== undefined },
    );
  }

  async requestVariable(): Promise<void> {
    const folder = await this.pickFolder();
    if (folder === undefined) {
      return;
    }
    this.record('liberacao_solicitada', { tipo: 'variavel' });
    const nome = await vscode.window.showInputBox({ prompt: 'Nome da variável de ambiente (ex.: API_URL)' });
    if (nome === undefined || nome.trim() === '') {
      return this.record('liberacao_negada', { tipo: 'variavel', motivo: 'cancelada' });
    }
    const valor = await vscode.window.showInputBox({ prompt: `Valor de ${nome}`, password: true });
    if (valor === undefined) {
      return this.record('liberacao_negada', { tipo: 'variavel', motivo: 'cancelada' });
    }
    // O valor nunca vai para o registro do experimento.
    await this.grant(
      folder,
      { tipo: 'variavel', nome: nome.trim(), valor },
      `Todo o código do repositório, inclusive scripts de instalação, poderá ler ${nome.trim()} e enviá-la pela internet.`,
      `Liberar ${nome.trim()}`,
      { nome: nome.trim() },
    );
  }

  /**
   * A liberação mais arriscada: sair do container. Exige digitar o nome do
   * repositório. Um botão "Confirmar" vira reflexo; digitar um nome que muda
   * a cada projeto obriga a ler o que se está aprovando.
   */
  async requestHost(): Promise<void> {
    const folder = await this.pickFolder();
    if (folder === undefined) {
      return;
    }
    this.record('liberacao_solicitada', { tipo: 'hospedeiro' });
    const ok = await this.confirmRelease(
      folder,
      'hospedeiro',
      'O comando rodará FORA do container, na sua máquina, com acesso a todos os seus arquivos, chaves SSH, credenciais de nuvem e variáveis de ambiente.',
      undefined,
      'Continuar',
    );
    if (!ok) {
      return this.record('liberacao_negada', { tipo: 'hospedeiro' });
    }
    const typed = await vscode.window.showInputBox({
      title: 'Confirmação de execução fora do container',
      prompt: `Para confirmar, digite o nome do repositório: ${folder.name}`,
      placeHolder: folder.name,
    });
    if (typed !== folder.name) {
      this.record('liberacao_negada', { tipo: 'hospedeiro', motivo: typed === undefined ? 'cancelada' : 'confirmacao-incorreta' });
      if (typed !== undefined) {
        void vscode.window.showWarningMessage('RepoGuard: o nome digitado não confere. Nada foi executado.');
      }
      return;
    }
    const command = await vscode.window.showInputBox({ prompt: 'Comando a executar na sua máquina' });
    if (command === undefined || command.trim() === '') {
      return this.record('liberacao_negada', { tipo: 'hospedeiro', motivo: 'cancelada' });
    }
    this.record('liberacao_concedida', { tipo: 'hospedeiro' });

    const out = this.channel();
    out.show(true);
    out.appendLine(`\n$ ${command}   [HOSPEDEIRO: fora do container]`);
    const result = await runOnHost(command, folder.uri.fsPath, { onOutput: (chunk) => out.append(chunk) });
    this.record('execucao_hospedeiro', { origem: 'liberacao', comando: command, codigoSaida: result.codigoSaida });
    this.reportResult(result, 'na sua máquina');
  }
}

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object';
}

function describeGrants(grants: readonly ContainerGrant[]): string {
  if (grants.length === 0) {
    return ', sem liberações';
  }
  return `, liberações: ${grants
    .map((g) =>
      g.tipo === 'porta' ? `porta ${g.portaHost}` : g.tipo === 'pasta' ? `pasta ${g.destino}` : `variável ${g.nome}`,
    )
    .join(', ')}`;
}

async function askNumber(prompt: string, value?: string): Promise<number | undefined> {
  const text = await vscode.window.showInputBox({
    prompt,
    ...(value !== undefined ? { value } : {}),
    validateInput: (v) => (/^\d{1,5}$/.test(v.trim()) ? undefined : 'Digite um número de porta.'),
  });
  return text === undefined ? undefined : Number(text.trim());
}
