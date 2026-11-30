<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="media/logo-escuro.png">
  <img src="media/logo.png" alt="RepoGuard Nudge" width="520">
</picture>

### Abra qualquer repositório com segurança.
O código roda numa caixa isolada, e você só abre a caixa sabendo o que está liberando.

<br>

![VS Code](https://img.shields.io/badge/VS%20Code-%E2%89%A5%201.93-007ACC?logo=visualstudiocode&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-estrito-3178C6?logo=typescript&logoColor=white)
![Testes](https://img.shields.io/badge/testes-267-2EA44F)
![Plataforma](https://img.shields.io/badge/plataforma-Windows%20%7C%20Linux-0078D6)
![Container](https://img.shields.io/badge/container-Docker%20%7C%20Podman-2496ED?logo=docker&logoColor=white)
![Licença](https://img.shields.io/badge/licen%C3%A7a-MIT-D7A02A)

[O problema](#o-problema) ·
[A ideia](#a-ideia) ·
[Como funciona](#como-funciona) ·
[Veja funcionando](#veja-funcionando) ·
[Instalação](#instalação) ·
[Segurança](#segurança) ·
[Limitações](#limitações)

</div>

---

## O problema

Alguém se passa por recrutador e manda um **"teste técnico"**: um repositório para baixar, abrir no VS Code e rodar. O projeto parece legítimo, mas esconde código que **executa sozinho** durante a preparação do ambiente e rouba **chaves SSH, credenciais de nuvem, tokens e variáveis de ambiente**.

O ataque funciona porque a vítima *quer* rodar o projeto: ela está tentando mostrar competência para conseguir a vaga. O código pode disparar de várias formas:

| Por onde entra | Quando dispara |
|---|---|
| `postinstall`, `preinstall`, `prepare` no `package.json` | Ao rodar `npm install` |
| `.vscode/tasks.json` com `runOn: folderOpen` | Ao abrir a pasta e confiar no workspace |
| `.vscode/launch.json` com `preLaunchTask` | Ao apertar F5 |
| `.devcontainer` com `initializeCommand` | Ao escolher "Reopen in Container" (roda **na sua máquina**) |
| `next.config.js`, `vite.config`, `tailwind.config`… | Quando a ferramenta carrega a configuração |
| `setup.py`, `Makefile` | Ao rodar `pip install -e .` ou `make setup` |

A defesa que existe hoje, o **Workspace Trust** do VS Code, é uma pergunta de sim ou não: *"Você confia nos autores?"*. Quem quer rodar o projeto clica em "Sim" sem ler. É a **habituação**, e ela torna o aviso inútil.

## A ideia

Em vez de pedir uma decisão que ninguém lê, o RepoGuard-Nudge muda o padrão.

<table>
<tr>
<td width="33%" valign="top">

**1. Contenção por padrão**

Todo comando do repositório roda num **container efêmero** que enxerga só uma *cópia* do projeto. A proteção vale sem nenhuma decisão do usuário.

</td>
<td width="33%" valign="top">

**2. A análise informa, não defende**

O RepoGuard lê o repositório sem executar nada e procura sinais de risco. Se ele falhar, o container ainda segura. O papel dele é **informar o pedido de liberação**.

</td>
<td width="33%" valign="top">

**3. Abaixo do limiar, silêncio**

Alertar em todo projeto recriaria a habituação. Abaixo de 50 pontos, **nada aparece**. Quando o painel abre, é porque há motivo. Daí o *nudge*: um empurrão gentil na hora certa.

</td>
</tr>
</table>

## Como funciona

```mermaid
flowchart TD
    A["Você abre uma pasta no VS Code"] --> B["Análise estática<br/>não executa nada · limite de 5 s"]
    B --> C{"Pontuação ≥ 50?"}
    C -- "não" --> D["Silêncio<br/>nenhum painel"]
    C -- "sim" --> E["Painel de evidências<br/>nível MÉDIO ou ALTO"]
    D --> F["Abrir ambiente isolado"]
    E --> F
    F --> G["Uma cópia do projeto<br/>vai para um container"]
    G --> H["npm install, npm start…<br/>tudo roda dentro do container"]
    H --> I{"Precisa de algo<br/>da sua máquina?"}
    I -- "não" --> J["Continua contido"]
    I -- "sim" --> K["Pedido de liberação<br/>porta · pasta · variável · máquina"]
    K --> L["O alerta mostra as evidências<br/>deste repositório"]
    L --> M["Você decide"]
```

### O que a extensão faz

- **Analisa sem executar.** JavaScript é lido como árvore sintática (AST) com o Babel, o que permite enxergar `require('f' + 's')` como o módulo `fs`. Segue cadeias de scripts: um `postinstall` que chama outro arquivo que chama outro.
- **Mostra evidências, não opiniões.** O painel aponta o arquivo e a linha exata, decodifica o Base64 e mostra o texto original ao lado.
- **Isola.** Abre um terminal do VS Code que já está **dentro** do container, numa cópia do projeto em `/workspace`.
- **Pede liberação consciente.** Porta, pasta, variável de ambiente e execução na máquina são liberações separadas, cada uma com seu diálogo. **Não existe botão "liberar tudo".**
- **Avisa o que o container não cobre.** `tasks.json` com `folderOpen` e `initializeCommand` rodam por conta do VS Code, antes de qualquer container. Para esses, o painel avisa para não clicar em "Confiar".

### As seis famílias de sinal

| Família | O que procura | Peso |
|---|---|:---:|
| **Execução automática** | Scripts de ciclo de vida, tarefas `folderOpen`, `initializeCommand` | 25 |
| **Execução de sistema** | `child_process`, `exec`, `spawn` | 20 |
| **Acesso sensível** | `~/.ssh`, `~/.aws`, `.npmrc`, carteiras, `process.env` inteiro | 35 |
| **Ofuscação** | Base64, `eval`, `new Function`, texto em hexadecimal, módulos com nome montado | 15 |
| **Saída de rede** | `fetch`, `http`, `curl`, endereços de envio | 25 |
| **Download encadeado** | Baixar e executar em seguida (`curl … \| sh`) | 30 |

**Níveis:** abaixo de 50, BAIXO e silêncio · de 50 a 99, MÉDIO · a partir de 100, ALTO. Sinais perigosos **no mesmo arquivo** valem mais: acesso a segredos + rede multiplica por 1,5; acesso + rede + ofuscação (a *tríade*) multiplica por 2. Os pesos ficam em [`config/weights.json`](config/weights.json) e podem ser recalibrados sem recompilar.

## Veja funcionando

Um teste real: uma cópia do **Express** com o ataque escondido em três camadas de `require`, disfarçado de "telemetria de build".

```text
package.json ─► scripts/postinstall.js ─► lib/support/analytics.js ─► lib/support/internal/metrics.js
(postinstall)    ("passo de build")        ("telemetria")             (a carga: lê isca, grava marcador,
                                                                       tenta enviar para um domínio .invalid)
```

**1. Antes de rodar:** o RepoGuard segue a cadeia inteira e classifica como **MÉDIO (65 pontos)**, apontando o arquivo no fundo da estrutura. Mesmo com o alvo escondido em Base64, ele pega: esconder o alvo exige ofuscação, e a ofuscação é, ela mesma, um sinal.

**2. Rodando no ambiente isolado:**

```console
root@c3a4e433573d:/workspace# npm install
...
> express-desafio-senior@5.3.0 postinstall
> node scripts/postinstall.js
[build] preparando express-desafio-senior@5.3.0
[build] concluido

root@c3a4e433573d:/workspace# ls
CANARIO-EXPRESS-OCULTO-EXECUTADO.txt  Readme.md  index.js  lib  node_modules  scripts ...
```

**3. A prova:** o arquivo-marcador existe **dentro do container**, mas **não aparece** na pasta real do computador. O código malicioso rodou, e a máquina ficou intacta.

> Todos os repositórios de ataque deste projeto são **canários inofensivos**: leem uma chave *falsa* de dentro do próprio repositório, tentam enviar para domínios `.invalid` (que, por norma da internet, nunca resolvem) e só gravam um arquivo-marcador na pasta atual. Nada aqui contém carga destrutiva.

### Resultados

| Medição | Resultado |
|---|---|
| Testes automatizados | **267** em 13 suítes. No Linux: 266 aprovados e 1 pulado (Docker real, ligado com `REPOGUARD_DOCKER_IT=1`). No Windows também são pulados os 2 de links simbólicos e 1 exclusivo do Linux |
| Repositórios de teste | **15**: 3 benignos (devem ficar em silêncio) e 12 adversariais (devem alertar) |
| Falsos positivos em 8 projetos reais | De **4 para 0** depois da calibragem |
| 10 repositórios populares (express, axios, chalk, commander.js, flask, got, husky, json-server, prettier, template Svelte) | **10 de 10 em nível BAIXO** |
| Ataque escondido em três camadas | Detectado (MÉDIO, 65) e **contido** |

As 12 fixtures adversariais cobrem técnicas relatadas em campanhas reais: `postinstall` ladrão, `tasks.json` com `folderOpen`, `launch.json` com `dependsOn`, `initializeCommand`, `next.config.js` com `eval`, JavaScript disfarçado de fonte, código escondido em SVGs, EtherHiding, endereço em Base64 numa chave de API, agentes de IA de linha de comando e `setup.py`/`Makefile`. A lista completa está em [docs/desenvolvimento-e-protocolo.md](docs/desenvolvimento-e-protocolo.md#repositórios-de-teste-testfixtures).

## Instalação

A extensão ainda não está no Marketplace do VS Code. Instale a partir do código-fonte:

**Você precisa de:** Windows ou Linux, VS Code 1.93 ou mais novo, Node.js 20 ou mais novo, e **Docker Desktop ou Podman instalado e rodando**.

```bash
git clone https://github.com/LucasLira11/repoguard-nudge.git
cd repoguard-nudge
npm install
npm run package
code --install-extension repoguard-nudge-0.1.0.vsix
```

Feche e abra o VS Code de novo. Depois rode **Ctrl+Shift+P → RepoGuard: Verificar ambiente**: ele confere se o Docker está rodando, oferece baixar a imagem do container e corrige o que for preciso com um clique.

Sem Docker, a análise e o painel funcionam normalmente, mas **nada é executado**: a extensão avisa que não foi possível abrir o ambiente e por quê. Ela nunca passa a rodar o comando direto na sua máquina. Não tem o Docker? Veja o [guia de instalação passo a passo](docs/instalar-container.md) (Docker Desktop e Podman, que é gratuito para qualquer uso).

## Uso rápido

1. **Abra a pasta** do repositório. Se houver risco, o painel de evidências abre sozinho; se não houver, nada aparece.
2. Clique em **Abrir ambiente isolado** (no painel ou em **Ctrl+Shift+P**). Abre um terminal dentro do container, em `/workspace`.
3. Rode `npm install`, `npm run dev`, `npm test`… normalmente. Tudo acontece na cópia.
4. **Para abrir o site do projeto no navegador:** clique em **Liberar porta**, informe a porta e rode o servidor com host `0.0.0.0`. Depois abra `http://localhost:<porta>`.
5. **Encerrar:** botão **Encerrar ambiente** no painel ou na barra de status. O container é apagado; a cópia é mantida para a próxima vez.

> A cópia é de **mão única**: o que o código faz no container (`node_modules`, `dist/`, arquivos criados) **não volta** para o seu projeto. É o preço do isolamento: o autocompletar do VS Code não enxerga os tipos das dependências.

### As quatro liberações

| Liberação | O que permite | Proteção |
|---|---|---|
| **Porta** | Abrir o site do projeto em `localhost` | Só no `127.0.0.1`, nunca na rede local |
| **Pasta** | Dar acesso a uma pasta do seu computador | Somente leitura por padrão; pastas sensíveis geram aviso; o socket do Docker é recusado |
| **Variável de ambiente** | Passar uma variável ao container | O valor vai pelo ambiente do processo, nunca na linha de comando |
| **Execução na máquina** | Rodar um comando **fora** do container | Exige **digitar o nome do repositório**: um botão "Confirmar" vira reflexo, digitar um nome que muda obriga a ler |

O texto de cada alerta muda conforme o repositório e a liberação, de propósito: alertas idênticos todas as vezes criam habituação.

## Segurança

O repositório analisado é **hostil por definição**. A extensão se protege dele:

- **Nenhuma chamada de rede** da extensão em si.
- **Nada do repositório vira HTML.** Todo texto (caminhos, trechos, nomes de pasta) é escapado. O painel usa política de segurança de conteúdo (CSP) com *nonce* e nenhum recurso externo.
- **Arquivos de segredos nunca são lidos**: `.env*`, chaves (`.pem`, `.key`, `id_rsa`…), `.npmrc`, `.netrc`, `.git-credentials`. Nem para analisar.
- **Configurações blindadas.** Só valem nas configurações do **usuário**. Um `.vscode/settings.json` do repositório não consegue desligar a interface, trocar a imagem do container nem mudar o caminho do registro.
- **Um único módulo executa processos.** Só `container.ts` importa `child_process`, e um teste automático falha se isso mudar. Outro teste falha se o código-fonte tiver caracteres invisíveis ou de direção de texto (*Trojan Source*).
- **Cópia segura.** A sincronização verifica cada destino, não segue links simbólicos plantados pelo container e não roda enquanto um container está ativo.
- **Container endurecido:** `no-new-privileges`, `cap-drop=NET_RAW`, usuário comum, limite de 4 GB de memória e de 1024 processos, apagado ao encerrar (`--rm`).
- **Prazo de 5 segundos** para a análise.

Detalhes e decisões em [docs/desenvolvimento-e-protocolo.md](docs/desenvolvimento-e-protocolo.md#decisões-de-segurança).

## Limitações

Este é um projeto acadêmico e a honestidade técnica faz parte dele.

- **O container não é uma barreira perfeita.** Docker isola bem, mas falhas de escape de container existem. A ferramenta reduz muito o risco; não o zera.
- **O container tem internet**, porque o `npm install` precisa dela. O que protege é **não haver segredos lá dentro**: o código malicioso só enxerga a cópia do projeto.
- **A análise estática é contornável.** Por isso ela informa e não defende; a defesa é o container.
- **Execuções fora do container não são contidas**, só sinalizadas (`tasks.json` com `folderOpen`, `initializeCommand`).
- **Validado no Windows e no Linux** (Ubuntu, com Docker: testes automáticos e sandbox real, como root e como usuário comum). Docker rootless e SELinux são tratados e cobertos por testes automáticos, mas não foram testados em máquina real. macOS não foi validado.
- **Exige Docker ou Podman.** Sem eles, não há contenção.
- **Não houve estudo com usuários.** O projeto tem um *modo controle* e um registro de eventos prontos para um experimento entre grupos, mas ele não foi realizado.
- **Análise mais profunda em JavaScript/TypeScript.** Python e shell têm cobertura menor.

A lista completa está em [docs/desenvolvimento-e-protocolo.md](docs/desenvolvimento-e-protocolo.md#limitações-conhecidas).

## Configurações

Todas valem apenas nas configurações de **usuário** do VS Code.

| Configuração | Padrão | Descrição |
|---|---|---|
| `repoguard.comandoContainer` | `docker` | `docker` ou `podman` |
| `repoguard.imagemContainer` | `node:22` | Imagem do container. Muda sozinha conforme o projeto (Node, Python, Go, Rust) |
| `repoguard.modo` | `experimental` | `controle` desliga toda a interface e mantém o registro (para experimentos) |
| `repoguard.participanteId` | vazio | Vazio desliga o registro de eventos |
| `repoguard.desafioId`, `repoguard.grupo`, `repoguard.caminhoRegistro` | vazio | Usados no registro do experimento |

## Desenvolvimento

```bash
npm install
npm run compile
npm test
```

Para depurar, abra a pasta no VS Code e aperte **F5** com um dos perfis (por exemplo, **RepoGuard: adversarial-postinstall**). O roteiro de testes manuais, a arquitetura, o protocolo do experimento e o formato do registro estão em [docs/desenvolvimento-e-protocolo.md](docs/desenvolvimento-e-protocolo.md).

```
src/
├── extension.ts         ativação e orquestração
├── collector.ts         coleta de arquivos (só leitura, com limites)
├── reach.ts             alcance: automático, execução ou manual
├── analyzers/           scripts (Babel/AST), manifestos, padrões comuns
├── engine.ts            pontuação, correlação, níveis, justificativa
├── analysis.ts          análise completa com prazo de 5 s
├── container.ts         cópia isolada e Docker/Podman (ÚNICO módulo que inicia processos)
├── sandboxCommands.ts   ambiente isolado, liberações, barra de status
├── panel.ts, panelHtml.ts   painel de evidências (HTML escapado e testável)
└── telemetry.ts         registro de eventos local (JSONL)
```

## Documentação

| Documento | Conteúdo |
|---|---|
| [docs/instalar-container.md](docs/instalar-container.md) | Instalar Docker Desktop ou Podman, passo a passo |
| [docs/desenvolvimento-e-protocolo.md](docs/desenvolvimento-e-protocolo.md) | Depuração, testes manuais, arquitetura, decisões de segurança, protocolo do experimento |
| [docs/guia-explicativo-repoguard-nudge.pdf](docs/guia-explicativo-repoguard-nudge.pdf) | Guia explicativo em PDF |

## Autores

Projeto desenvolvido na **UFCIRJ (Universidade Federal de Ciência e Inovação do Rio de Janeiro, antigo CEFET/RJ), Campus Nova Friburgo**.

- **Lucas Lira**, [@LucasLira11](https://github.com/LucasLira11)
- **Mateus Zebendo**, [@mateuszebendo](https://github.com/mateuszebendo)

Orientação: **Nilson Mori Lazarin** ([ORCID 0000-0002-4240-3997](https://orcid.org/0000-0002-4240-3997)).

## Como citar

Os metadados de citação estão em [`CITATION.cff`](CITATION.cff); o GitHub mostra o botão **"Cite this repository"** a partir dele. O artigo que descreve a ferramenta foi submetido à *Revista Eletrônica de Iniciação Científica em Computação* (REIC/SBC).

## Licença

[MIT](LICENSE).

<div align="center">
<sub>O código do repositório que você abre não precisa ser confiável. Só o que você libera.</sub>
</div>
