'use strict';
// Camada canônica de plataforma (Win/Mac/Linux). Ver CLAUDE.md › "Diferenças de
// plataforma". Node-free de propósito: só depende de `process`. Comportamento por SO
// que precise de fs/child_process vive nos módulos que já têm Node.

// TABELA = valores puros por SO (o "locale" de plataforma). Adicionar suporte a um
// SO = preencher a coluna dele aqui.
// `shells` = candidatos SELECIONÁVEIS de shell por SO (dados puros). Quais estão de fato
// INSTALADOS é decidido no main.js (tem fs/child_process), que sonda cada `cmd` no PATH e
// os caminhos extras em `probe`. `id` é a chave estável salva no config; `label` é o nome
// exibido (nome próprio, não traduzido); `loginArgs` são os args de shell de login.
const TABLE = {
  win32: {
    appId: 'Carcará Code',
    shellDefault: 'powershell.exe',
    shellEnv: 'COMSPEC',
    loginArgs: [],
    exeExt: '.exe',
    openCmd: 'start',
    opencodeBin: 'opencode.cmd',
    whichCmd: 'where',
    // Ícone da janela (barra de tarefas/Alt+Tab): o .ico traz 16..256 desenhados à mão; o
    // PNG de 1024 reduzido pelo Windows fica serrilhado/pixelado em 16-32px.
    windowIcon: 'icon.ico',
    // Ver chromiumDisabledFeaturesFor: o rastreio de oclusão congelava o rAF do preview.
    chromiumDisabledFeatures: ['CalculateNativeWinOcclusion'],
    shells: [
      { id: 'powershell', label: 'Windows PowerShell', cmd: 'powershell.exe', loginArgs: [] },
      { id: 'pwsh', label: 'PowerShell 7', cmd: 'pwsh.exe', loginArgs: [] },
      { id: 'cmd', label: 'Command Prompt', cmd: 'cmd.exe', loginArgs: [] },
      {
        // probeOnly: nunca cair no `where bash.exe`, que casaria com o launcher do WSL em
        // System32\bash.exe (mislabel). O main.js deriva o caminho a partir do git.exe.
        id: 'gitbash',
        label: 'Git Bash',
        cmd: 'bash.exe',
        loginArgs: ['-l'],
        probe: ['C:/Program Files/Git/bin/bash.exe', 'C:/Program Files (x86)/Git/bin/bash.exe'],
        probeOnly: true,
      },
      {
        // wsl.exe existe sempre no System32 (mesmo sem distro). `verify` exige que
        // `wsl.exe -l -q` liste ao menos uma distro, senão a opção não aparece.
        id: 'wsl',
        label: 'WSL',
        cmd: 'wsl.exe',
        loginArgs: [],
        verify: ['-l', '-q'],
      },
    ],
  },
  darwin: {
    appId: 'Carcará Code',
    shellDefault: 'zsh',
    shellEnv: 'SHELL',
    loginArgs: ['-l'],
    exeExt: '',
    openCmd: 'open',
    opencodeBin: 'opencode',
    whichCmd: 'which',
    windowIcon: 'icon.png',
    chromiumDisabledFeatures: [],
    shells: [
      { id: 'zsh', label: 'zsh', cmd: 'zsh', loginArgs: ['-l'] },
      { id: 'bash', label: 'bash', cmd: 'bash', loginArgs: ['-l'] },
      { id: 'fish', label: 'fish', cmd: 'fish', loginArgs: ['-l'] },
      { id: 'sh', label: 'sh', cmd: 'sh', loginArgs: ['-l'] },
    ],
  },
  linux: {
    // ASCII sem espaço, diferente do 'Carcará Code' do Win/Mac: o GNOME Shell moderno
    // tenta agrupar a janela num scope do systemd ("app-<appId>-<pid>.scope") e casar o
    // WM_CLASS X11 com o StartupWMClass do .desktop. Ambos os mecanismos falham
    // silenciosamente com acento/espaço no nome (nome de unit systemd inválido; e o
    // WM_CLASS acentuado é lido como Latin-1 pelo comparador do Shell, dessincronizando
    // do StartupWMClass lido como UTF-8) — o app abre, mas fica com um ícone solto e
    // sem nome (tipo engrenagem) na dock, em vez de mesclar com o ícone fixado.
    appId: 'CarcaraCode',
    shellDefault: 'bash',
    shellEnv: 'SHELL',
    loginArgs: [],
    exeExt: '',
    openCmd: 'xdg-open',
    opencodeBin: 'opencode',
    whichCmd: 'which',
    windowIcon: 'icon.png',
    chromiumDisabledFeatures: [],
    shells: [
      { id: 'bash', label: 'bash', cmd: 'bash', loginArgs: [] },
      { id: 'zsh', label: 'zsh', cmd: 'zsh', loginArgs: [] },
      { id: 'fish', label: 'fish', cmd: 'fish', loginArgs: [] },
      { id: 'sh', label: 'sh', cmd: 'sh', loginArgs: [] },
    ],
  },
};

// Barra de título própria: o app desenha a barra e o SO só os botões da janela. Win/Linux:
// overlay nativo à direita (mantém o Snap Layouts do Windows 11). Fundo dos botões
// TRANSPARENTE (como o SquadOS Studio): a barra do app aparece inteira por trás deles, sem
// bloco de outra cor nem a linha de baixo cortada; só a cor do símbolo segue o tema.
// Mac: semáforo à esquerda, sem overlay; o app reserva o espaço.
const TITLE_BAR_HEIGHT = 36;
const TITLE_BAR_TRANSPARENT = '#00000000';
function titleBarFor(platform = process.platform, colors = {}) {
  const { symbolColor = '#e6e1dc' } = colors;
  const color = TITLE_BAR_TRANSPARENT;
  if (platform === 'darwin') {
    return {
      window: { titleBarStyle: 'hidden', trafficLightPosition: { x: 14, y: 11 } },
      overlay: false,
      insetLeft: 78,
      height: TITLE_BAR_HEIGHT,
    };
  }
  return {
    window: {
      titleBarStyle: 'hidden',
      titleBarOverlay: { color, symbolColor, height: TITLE_BAR_HEIGHT },
    },
    overlay: true,
    insetLeft: 0,
    height: TITLE_BAR_HEIGHT,
  };
}

function tableFor(platform = process.platform) {
  return TABLE[platform] || TABLE.linux;
}

// Shell interativo do SO (preserva o antigo shellForOS: win usa COMSPEC, resto usa SHELL).
function shellFor(platform = process.platform, env = process.env) {
  const t = tableFor(platform);
  return env[t.shellEnv] || t.shellDefault;
}

// Args para abrir o shell como login shell (só o macOS precisa, p/ herdar o PATH).
function loginArgsFor(platform = process.platform) {
  return tableFor(platform).loginArgs;
}

// Candidatos de shell selecionáveis no SO (dados puros; a detecção do que está instalado
// mora no main.js). Vazio para SOs sem tabela.
function shellChoicesFor(platform = process.platform) {
  return tableFor(platform).shells || [];
}

// Comando que localiza um executável no PATH: 'where' no Windows, 'which' no resto.
function whichCmdFor(platform = process.platform) {
  return tableFor(platform).whichCmd || 'which';
}

// Como matar um processo E os filhos dele. No Windows `proc.kill()` deixa os filhos vivos
// (o Electron segura a porta de depuração), então vai `taskkill /T`. Devolve
// { cmd, args } pra rodar com spawnSync, ou null = basta `proc.kill('SIGKILL')`.
function killTreeCmdFor(pid, platform = process.platform) {
  if (platform === 'win32') return { cmd: 'taskkill', args: ['/F', '/T', '/PID', String(pid)] };
  return null;
}

// Identidade registrada via app.setName() (ver comentário do appId na TABELA acima).
function appIdFor(platform = process.platform) {
  return tableFor(platform).appId;
}

// Nome do arquivo do ícone da janela, dentro de build/.
function windowIconFor(platform = process.platform) {
  return tableFor(platform).windowIcon;
}

const isWin = process.platform === 'win32';
const isMac = process.platform === 'darwin';
const isLinux = process.platform === 'linux';

// Corrige o PATH do processo em apps GUI no macOS/Linux (que não herdam o PATH do
// shell de login). No-op no Windows. Idempotente. `fix-path` é ESM-only, por isso o
// import dinâmico. Falha em silêncio (retorna false) se a lib não carregar.
let _pathFixed = false;
async function fixLoginPath(platform = process.platform) {
  if (platform !== 'darwin' && platform !== 'linux') return false;
  if (_pathFixed) return true;
  try {
    const mod = await import('fix-path');
    (mod.default || mod)();
    _pathFixed = true;
    return true;
  } catch {
    return false;
  }
}

// Template de menu nativo do macOS. Sem ele (setApplicationMenu(null)), o mac perde
// Cmd+Q/C/V/H e a edição nativa. Só roles padrão — o Electron traduz p/ os itens do SO.
function macMenuTemplate(appName) {
  return [
    {
      label: appName,
      submenu: [
        { role: 'about' },
        { type: 'separator' },
        { role: 'hide' },
        { role: 'hideOthers' },
        { role: 'unhide' },
        { type: 'separator' },
        { role: 'quit' },
      ],
    },
    {
      label: 'Edit',
      submenu: [
        { role: 'undo' },
        { role: 'redo' },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'selectAll' },
      ],
    },
    { role: 'window', submenu: [{ role: 'minimize' }, { role: 'close' }] },
  ];
}

// Recursos do Chromium desligados por SO (coluna `chromiumDisabledFeatures` da TABLE; vão no
// switch `disable-features` antes do app ficar pronto). Windows: o rastreio nativo de oclusão
// marcava a janela como encoberta mesmo na frente e, depois de minimizar e restaurar, o
// <webview> do preview voltava "visible" mas sem nenhum requestAnimationFrame: sites com
// GSAP/rAF congelavam no meio da animação (no Chrome, ok). Custo aceito: com a janela toda
// coberta por outro app (sem minimizar), o preview segue desenhando.
function chromiumDisabledFeaturesFor(platform = process.platform) {
  return tableFor(platform).chromiumDisabledFeatures || [];
}

// Valor final do `disable-features`: soma o que já veio na linha de comando (ex.: alguém abriu
// com --disable-features=Foo pra depurar) com a lista do SO, sem repetir. O appendSwitch do
// Chromium SUBSTITUI o valor anterior da chave, então juntar aqui evita apagar o de fora.
function mergeFeatureList(existing, extra) {
  const all = [...String(existing || '').split(','), ...extra].map((s) => s.trim()).filter(Boolean);
  return [...new Set(all)].join(',');
}

module.exports = {
  TABLE,
  tableFor,
  shellFor,
  chromiumDisabledFeaturesFor,
  mergeFeatureList,
  loginArgsFor,
  shellChoicesFor,
  whichCmdFor,
  killTreeCmdFor,
  appIdFor,
  windowIconFor,
  fixLoginPath,
  macMenuTemplate,
  titleBarFor,
  TITLE_BAR_HEIGHT,
  TITLE_BAR_TRANSPARENT,
  isWin,
  isMac,
  isLinux,
};
