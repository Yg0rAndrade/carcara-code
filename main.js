const {
  app,
  BrowserWindow,
  ipcMain,
  dialog,
  shell,
  clipboard,
  nativeImage,
  Menu,
  webContents,
  WebContentsView,
  Notification,
  protocol,
  safeStorage,
  net: electronNet,
} = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { spawn } = require('child_process');
const { ignoredNames } = require('./electron/git-ignored.cjs');
const { Readable } = require('stream');
const crypto = require('crypto');
const http = require('http');
const net = require('net');
const detectPort = require('detect-port');
const mcpCore = require('./electron/mcp-core.cjs');
const mcpOauth = require('./electron/mcp-oauth.cjs');
const mediaCore = require('./electron/media-core.cjs');
const { readerFor, historyOwnedByOther } = require('./electron/session-history.cjs');
const codexAppServer = require('./electron/codex-app-server.cjs');
const aiCli = require('./electron/ai-cli.cjs');
const aiCatalog = require('./electron/ai-catalog.cjs');
const aiInstaller = require('./electron/ai-installer.cjs');
const chatCli = require('./electron/chat-cli.cjs');
const carcara = require('./electron/carcara/manager.cjs');
const todosCore = require('./electron/claude-todos-core.cjs');
const { initUpdater } = require('./electron/updater.cjs');
const { makePreviewViews, registerPreviewViewIpc } = require('./electron/preview-views.cjs');
const { makeHttpAuth } = require('./electron/http-auth.cjs');
const phpRuntime = require('./electron/php-runtime.cjs');
const runCommand = require('./electron/run-command.cjs');
const { reconcile: reconcileRail } = require('./electron/rail-core.cjs');
const lanShare = require('./electron/lan-share.cjs');
const { LocalPty } = require('./electron/remote/localPty.cjs');
const platform = require('./electron/platform.cjs');
const { decideWindowOpen } = require('./electron/window-open.cjs');
const pluginHost = require('./electron/plugin-host.cjs');
const { isRemote, parseSshUri, buildSshUri, hostKey } = require('./electron/remote/sshUri.cjs');
const { parseSshConfig } = require('./electron/remote/sshConfig.cjs');
const { SshShell } = require('./electron/remote/sshShell.cjs');
const { makeSecretStore } = require('./electron/remote/secretStore.cjs');
const { makeKnownHosts } = require('./electron/remote/knownHosts.cjs');
const { makeConnections } = require('./electron/remote/connections.cjs');
const { makeRemoteFs } = require('./electron/remote/remoteFs.cjs');
const { makeTunnels } = require('./electron/remote/tunnel.cjs');
const remotePorts = require('./electron/remote/remotePorts.cjs');
const { Client: SshClient } = require('ssh2');
const { scanPortsForRoots, parseNetstatListening } = require('./electron/port-scan.cjs');

let mainWindow;
let updater = null;
const runningServers = new Map(); // projectPath -> { proc, url, port, log }
const terminals = new Map(); // sessionId -> { pty, buffer, projectPath } (sessões do Claude Code)
const shells = new Map(); // termId -> { pty, buffer, cols, rows, projectPath } (terminais livres; N por projeto)
let aiConsole = null; // { pty, buffer, cols, rows, shell } — shell do "Gerenciar IAs"
let ptyLib = null;
// Camada 1 SSH: instanciados em app.whenReady() (precisam de app.getPath('userData')).
// Módulo-scope (não const dentro do whenReady) pra ficarem visíveis aos handlers IPC.
let secretStore = null;
let knownHosts = null;
let connections = null;
let remoteFs = null;
let tunnels = null;

const APP_NAME = 'Carcará Code';
const APP_ICON = path.join(__dirname, 'build', 'icon.png');
const WINDOW_ICON = path.join(__dirname, 'build', platform.windowIconFor());

// Nome e identidade registrados no SO (agrupa o ícone certo na taskbar/dock).
// Ver electron/platform.cjs › TABLE.<so>.appId: no Linux é ASCII sem espaço,
// diferente do nome de exibição, por causa de um bug de rastreamento do GNOME Shell.
app.setName(platform.appIdFor());
if (process.platform === 'win32') app.setAppUserModelId('com.carcara.code');

// Scrollbar igual ao Chrome atual. Sem isto, o Chromium do Electron renderiza o
// scrollbar "clássico" (cinza grosso, estilo antigo) e o overlay/fluent fino que o
// Chrome traz por padrão fica desligado — então sites que estilizam o scroll
// (::-webkit-scrollbar) ou esperam o visual moderno apareciam "errados" no preview.
// Precisa ser setado ANTES do app ficar pronto (switch de linha de comando).
app.commandLine.appendSwitch(
  'enable-features',
  'OverlayScrollbar,FluentOverlayScrollbar,FluentScrollbar',
);
// Ver electron/platform.cjs › chromiumDisabledFeaturesFor (animações do preview congelando).
const disabledFeatures = platform.chromiumDisabledFeaturesFor();
if (disabledFeatures.length) {
  app.commandLine.appendSwitch(
    'disable-features',
    platform.mergeFeatureList(app.commandLine.getSwitchValue('disable-features'), disabledFeatures),
  );
}

// Remove os tokens próprios do User-Agent ("Carcará Code/x" e "Electron/x") pra o
// WebView se apresentar como Chrome puro. O nome com acento gerava um byte inválido
// no header e gateways (Supabase/Cloudflare) rejeitavam com 500. A versão do Chrome
// vem do UA padrão, então acompanha sozinha quando o Electron for atualizado.
app.userAgentFallback = app.userAgentFallback
  .replace(/Carcar[^/]*\/\S+\s*/i, '')
  .replace(/Electron\/\S+\s*/i, '')
  .replace(/\s+/g, ' ')
  .trim();

// Protocolo interno pra servir áudio/vídeo com streaming + Range (seek). Precisa ser
// registrado como privilegiado ANTES do app ficar pronto. 'stream' habilita o range.
// Plugins locais (electron/plugins/, fora do repo) podem pedir schemes próprios; o
// registerSchemesAsPrivileged só pode ser chamado UMA vez, então vão juntos aqui.
const plugins = pluginHost.discover(path.join(__dirname, 'electron', 'plugins'), console.error);
protocol.registerSchemesAsPrivileged([
  {
    scheme: 'ygc-media',
    privileges: { secure: true, stream: true, supportFetchAPI: true, bypassCSP: true },
  },
  ...pluginHost.schemes(plugins),
]);

const configPath = () => path.join(app.getPath('userData'), 'config.json');

// Gravação atômica + config.json.bak (ver electron/json-store.cjs: incidente do disco cheio
// em 19/11/2026 que zerou projetos e sessões).
const jsonStore = require('./electron/json-store.cjs');

function loadConfig() {
  let { value: c, source } = jsonStore.readJson(configPath(), {});
  if (!c || typeof c !== 'object' || Array.isArray(c)) c = {};
  // Recuperado do .bak: regrava logo, pra o arquivo principal voltar a ser o bom.
  if (source === 'backup') saveConfig(c);
  if (!Array.isArray(c.projects)) c.projects = [];
  // Migração única: tinha um 'root' antigo? Importa as subpastas pra lista e descarta o root.
  if (c.root && c.projects.length === 0) {
    try {
      for (const e of fs.readdirSync(c.root, { withFileTypes: true })) {
        if (e.isDirectory() && !e.name.startsWith('.')) c.projects.push(path.join(c.root, e.name));
      }
    } catch {}
    delete c.root;
    saveConfig(c);
  }
  return c;
}
function saveConfig(cfg) {
  try {
    jsonStore.writeJson(configPath(), cfg);
  } catch (e) {
    // Não salvou (ex.: disco cheio), mas o config.json anterior continua intacto.
    console.error('[config] falha ao salvar config.json:', e && e.message);
  }
}

// Perfil de um projeto remoto, guardado em cfg.remotes[hostKey] (não-secreto).
function remoteProfile(hk) {
  const c = loadConfig();
  return (c.remotes && c.remotes[hk]) || null;
}

// Confirmação TOFU do host key via diálogo nativo. Retorna Promise<boolean>.
function confirmHostKey(hk, fingerprint, state) {
  const changed = state === 'changed';
  const title = changed ? 'Host key MUDOU' : 'Novo host SSH';
  const detail = changed
    ? `A identidade de ${hk} mudou (${fingerprint}). Pode ser um servidor recriado — ou um ataque. Confiar mesmo assim?`
    : `Primeira conexão com ${hk}.\nFingerprint: ${fingerprint}\nConfiar neste servidor?`;
  return dialog
    .showMessageBox(mainWindow, {
      type: changed ? 'warning' : 'question',
      buttons: ['Confiar', 'Cancelar'],
      defaultId: changed ? 1 : 0,
      cancelId: 1,
      title,
      message: title,
      detail,
    })
    .then((r) => r.response === 0);
}

const NATIVE_STRINGS = require('./electron/main.i18n.cjs');
// Idiomas suportados = os que têm bloco nativo traduzido (fonte única no main).
const SUPPORTED_LANGS = new Set(Object.keys(NATIVE_STRINGS));

// Idioma do processo main: config.json > idioma do sistema > 'en' (pt tem match dedicado).
function currentLang() {
  const cfg = loadConfig();
  if (cfg.language && SUPPORTED_LANGS.has(cfg.language)) return cfg.language;
  const sys = (app.getLocale() || '').toLowerCase();
  if (sys.startsWith('pt')) return 'pt';
  const two = sys.slice(0, 2);
  return SUPPORTED_LANGS.has(two) ? two : 'en';
}
// Traduz uma chave nativa no idioma atual, com interpolação de {tokens}.
function tn(key, vars) {
  const lang = currentLang();
  const dict = NATIVE_STRINGS[lang] || NATIVE_STRINGS.pt;
  let s =
    dict[key] != null ? dict[key] : NATIVE_STRINGS.pt[key] != null ? NATIVE_STRINGS.pt[key] : key;
  if (vars) s = s.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m));
  return s;
}

// Mata o processo E TODA A ÁRVORE dele, e só resolve quando a árvore morreu de fato.
// No Windows o dev server real é NETO do wrapper de shell (spawn shell:true); matar só
// o pai deixa o neto vivo segurando a porta — por isso `taskkill /t`. Retornar Promise
// deixa quem PRECISA (o `preview:stop`, e por tabela o "reiniciar", que faz stop→start)
// esperar a porta liberar antes de relançar; os demais chamadores seguem fire-and-forget.
function killProc(proc) {
  return new Promise((resolve) => {
    if (!proc) return resolve();
    if (process.platform === 'win32') {
      try {
        const tk = spawn('taskkill', ['/pid', String(proc.pid), '/f', '/t']);
        tk.on('exit', () => resolve());
        tk.on('error', () => resolve());
      } catch {
        resolve();
      }
    } else {
      let done = false;
      let timer = null;
      const finish = () => {
        if (done) return;
        done = true;
        if (timer) clearTimeout(timer);
        resolve();
      };
      proc.once('exit', finish);
      try {
        proc.kill();
      } catch {
        return finish();
      }
      // Rede de segurança: se não morrer em 2s, SIGKILL e segue.
      timer = setTimeout(() => {
        try {
          proc.kill('SIGKILL');
        } catch {}
        finish();
      }, 2000);
    }
  });
}

// Envia pro renderer só se a janela ainda existir (evita "Object has been destroyed").
function safeSend(channel, payload) {
  if (
    mainWindow &&
    !mainWindow.isDestroyed() &&
    mainWindow.webContents &&
    !mainWindow.webContents.isDestroyed()
  ) {
    mainWindow.webContents.send(channel, payload);
  }
}

// Encerra todos os processos (terminais + servidores de preview).
function cleanup() {
  for (const p of [...lanShares.keys()]) stopLanShare(p, { notify: false });
  for (const s of runningServers.values()) {
    if (s.probe) clearInterval(s.probe);
    killProc(s.proc);
  }
  runningServers.clear();
  for (const t of terminals.values()) {
    if (t.idleTimer) clearTimeout(t.idleTimer);
    try {
      t.pty.kill();
    } catch {}
  }
  terminals.clear();
  for (const s of shells.values()) {
    try {
      s.pty.kill();
    } catch {}
  }
  shells.clear();
  stopTodosWatcher();
  try {
    codexAppServer.shutdown(); // senão o `codex app-server` fica de pé depois da janela
  } catch {}
  pluginHost.dispose(plugins);
  try {
    mcpCore.mcpDisconnectAll();
  } catch {}
  try {
    tunnels.closeAll();
  } catch {}
  try {
    connections.endAll();
  } catch {}
}

// Serve um arquivo de mídia pelo scheme ygc-media://, respeitando o header Range pra
// permitir seek sem carregar o arquivo inteiro na memória. Escopo restrito às pastas
// de projeto abertas (segurança). URL: ygc-media://local/?p=<encodeURIComponent(path)>
function registerMediaProtocol() {
  protocol.handle('ygc-media', async (request) => {
    let filePath = '';
    try {
      filePath = decodeURIComponent(new URL(request.url).searchParams.get('p') || '');
    } catch {
      return new Response('bad request', { status: 400 });
    }
    if (!filePath) return new Response('bad request', { status: 400 });

    const roots = loadConfig().projects || [];
    if (!mediaCore.isWithinRoots(filePath, roots))
      return new Response('forbidden', { status: 403 });

    let st;
    try {
      st = fs.statSync(filePath);
    } catch {
      return new Response('not found', { status: 404 });
    }
    if (!st.isFile()) return new Response('not found', { status: 404 });

    const size = st.size;
    const mime = mediaCore.mimeForMedia(filePath);
    const range = mediaCore.parseRange(request.headers.get('range'), size);

    if (range && range.invalid) {
      return new Response('range not satisfiable', {
        status: 416,
        headers: { 'Content-Range': `bytes */${size}` },
      });
    }

    if (range) {
      const { start, end } = range;
      const stream = fs.createReadStream(filePath, { start, end });
      return new Response(Readable.toWeb(stream), {
        status: 206,
        headers: {
          'Content-Type': mime,
          'Content-Length': String(end - start + 1),
          'Content-Range': `bytes ${start}-${end}/${size}`,
          'Accept-Ranges': 'bytes',
        },
      });
    }

    const stream = fs.createReadStream(filePath);
    return new Response(Readable.toWeb(stream), {
      status: 200,
      headers: {
        'Content-Type': mime,
        'Content-Length': String(size),
        'Accept-Ranges': 'bytes',
      },
    });
  });
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1400,
    height: 860,
    minWidth: 900,
    minHeight: 600,
    title: APP_NAME,
    icon: WINDOW_ICON,
    backgroundColor: '#191615',
    autoHideMenuBar: true,
    // Nasce com as últimas cores do tema (config.json): sem isso, os botões nativos
    // aparecem com a cor padrão até a página carregar e mandar as dela.
    ...platform.titleBarFor(undefined, loadConfig().titleBarColors || {}).window,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: true,
      plugins: true, // habilita o leitor de PDF embutido do Chromium (PdfViewer no preview)
    },
  });
  mainWindow.setMenuBarVisibility(false);

  // Em dev (Vite rodando) carrega o servidor; senão, o build em dist/.
  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) {
    mainWindow.loadURL(devUrl);
  } else {
    mainWindow.loadFile(path.join(__dirname, 'dist', 'index.html'));
  }

  // Encaminha erros/logs do renderer pro stdout (útil pra debug).
  mainWindow.webContents.on('console-message', (_e, level, message) => {
    if (level >= 2) console.log('[renderer]', message);
  });

  // Botões laterais do mouse via WM_APPCOMMAND (mouses que mandam assim). Mouses que
  // mandam como XBUTTON são tratados pelo listener injetado na página (ver PreviewPanel).
  mainWindow.on('app-command', (_e, cmd) => {
    if (cmd === 'browser-backward') safeSend('nav:back');
    else if (cmd === 'browser-forward') safeSend('nav:forward');
  });

  // As views do Preview vivem no main, presas à janela e não à página: se o renderer
  // recarregar (HMR do Vite em dev, crash, reload pela ErrorBoundary) elas ficariam
  // ÓRFÃS, desenhando por cima da página nova. Fecha todas quando a página do app troca.
  mainWindow.webContents.on('did-start-navigation', (details) => {
    const d = details || {};
    if (d.isMainFrame !== false && !d.isSameDocument) previewViews.destroyAll();
  });
  mainWindow.webContents.on('render-process-gone', () => previewViews.destroyAll());

  // Ao fechar a janela: mata os processos na hora e zera a referência.
  mainWindow.on('closed', () => {
    previewViews.destroyAll();
    cleanup();
    mainWindow = null;
  });

  // Auto-atualização (só no app empacotado). Envia status pro renderer por um canal só.
  updater = initUpdater({
    // O workflow publica dois DMGs nativos, mas ainda não publica latest-mac.yml
    // multi-arquitetura. Tratar o Mac como canal sem updater evita um erro 404 no boot;
    // Windows/Linux continuam com o comportamento atual.
    isPackaged: app.isPackaged && !platform.isMac,
    send: (payload) => safeSend('update:status', payload),
    notify: (version) => {
      const n = new Notification({ title: APP_NAME, body: tn('update_notify_body', { version }) });
      n.on('click', () => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          if (mainWindow.isMinimized()) mainWindow.restore();
          mainWindow.focus();
        }
      });
      n.show();
    },
  });
  // Espera o boot assentar antes de checar (não competir com o startup).
  setTimeout(() => {
    try {
      updater && updater.checkOnBoot();
    } catch {}
  }, 4000);
}

app.whenReady().then(async () => {
  await platform.fixLoginPath(); // macOS/Linux: herda o PATH do usuário (acha claude/node/git)
  // Aquece o cache de shells DEPOIS do fixLoginPath: no macOS o app GUI herda um PATH
  // truncado, então detectar antes disso perderia shells do Homebrew (/opt/homebrew/bin).
  detectShells();
  secretStore = makeSecretStore({
    crypto: safeStorage,
    filePath: path.join(app.getPath('userData'), 'remotes.secrets'),
  });
  knownHosts = makeKnownHosts({
    filePath: path.join(app.getPath('userData'), 'known_hosts.json'),
  });
  connections = makeConnections({
    Client: SshClient,
    getProfile: (hk) => remoteProfile(hk),
    getSecret: (hk) => secretStore.load(hk),
    readKey: (p) => fs.readFileSync(p),
    knownHosts,
    confirmHostKey: (hk, fp, state) => confirmHostKey(hk, fp, state),
    onStatus: (hk, status) => safeSend('remote:status', { hostKey: hk, status }),
    agentFor: () => (process.platform === 'win32' ? 'pageant' : process.env.SSH_AUTH_SOCK || ''),
  });
  remoteFs = makeRemoteFs({
    getSftp: (hk) => connections.sftp(hk),
    isBinaryExt: isBinaryExtForRead,
  });
  // Encaminhamento de portas (o `ssh -L` do preview remoto), sobre a MESMA conexão.
  tunnels = makeTunnels({ net, connFor: (hk) => connections.connFor(hk) });
  registerMediaProtocol();
  activatePlugins();
  // Remove o menu de aplicação padrão do Electron. A barra já fica escondida, mas os
  // ACELERADORES do menu padrão seguem ativos — e o Ctrl+V do "Edit → Paste" (role:
  // paste) dispara webContents.paste() ALÉM da colagem nativa do navegador, gerando
  // DOIS eventos 'paste' no terminal = texto colado em dobro (visível no .exe). Sem o
  // menu, sobra um único caminho de colagem. O copiar/colar normal dos inputs continua
  // pelo navegador, e o menu de contexto do preview é montado à parte (não depende deste).
  // Windows: sem menu (evita o paste duplo no terminal — ver comentário acima).
  // macOS: menu nativo (Cmd+Q/C/V/H) — sem ele o app fica sem atalhos essenciais.
  if (platform.isMac) {
    Menu.setApplicationMenu(Menu.buildFromTemplate(platform.macMenuTemplate(APP_NAME)));
  } else {
    Menu.setApplicationMenu(null);
  }
  createWindow();
});

app.on('window-all-closed', () => {
  cleanup();
  if (!platform.isMac) app.quit();
});

// macOS: clicar no ícone do dock com nenhuma janela aberta recria a janela.
app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) createWindow();
});

// Dá cara de navegador (menu de botão direito, F12, Ctrl+F/P, zoom, foco, toque, popups →
// aba interna) a uma webContents de site. Vale pros dois motores do preview: os
// `<webview>` (visualizador de HTML, plugins e o motor antigo do Preview) recebem pelo
// `web-contents-created` abaixo; as `WebContentsView` das abas do Preview recebem
// explicitamente na criação (electron/preview-views.cjs) — o tipo delas é 'window', não
// 'webview', então o filtro abaixo não as pega.
app.on('web-contents-created', (_event, contents) => {
  if (contents.getType() !== 'webview') return;
  attachBrowserChrome(contents);
});

// Site que pede usuário e senha por HTTP (401 Basic/Digest). Ver electron/http-auth.cjs.
const httpAuth = makeHttpAuth({
  send: (channel, payload) => safeSend(channel, payload),
  focusApp: () => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.focus();
  },
});
ipcMain.on('http-auth:answer', (_e, reply) => httpAuth.answer(reply));
ipcMain.on('http-auth:reset', (_e, { webContentsId }) => {
  const wc = webContents.fromId(webContentsId);
  if (wc) httpAuth.reset(wc).catch(() => {});
});

function attachBrowserChrome(contents) {
  httpAuth.attach(contents);

  // Menu de contexto (botão direito) com as opções de um navegador.
  contents.on('context-menu', (_e, params) => {
    const can = params.editFlags;
    Menu.buildFromTemplate([
      { label: tn('ctx_back'), enabled: contents.canGoBack(), click: () => contents.goBack() },
      {
        label: tn('ctx_forward'),
        enabled: contents.canGoForward(),
        click: () => contents.goForward(),
      },
      { label: tn('ctx_reload'), click: () => contents.reload() },
      { type: 'separator' },
      { label: tn('ctx_cut'), role: 'cut', enabled: can.canCut },
      { label: tn('ctx_copy'), role: 'copy', enabled: can.canCopy },
      { label: tn('ctx_paste'), role: 'paste', enabled: can.canPaste },
      { label: tn('ctx_select_all'), role: 'selectAll' },
      ...(params.linkURL
        ? [
            { type: 'separator' },
            {
              label: tn('ctx_open_new_tab'),
              click: () =>
                safeSend('preview:new-tab', {
                  sourceId: contents.id,
                  url: params.linkURL,
                  disposition: 'foreground-tab',
                }),
            },
            { label: tn('ctx_copy_link'), click: () => clipboard.writeText(params.linkURL) },
          ]
        : []),
      { type: 'separator' },
      {
        label: tn('ctx_inspect'),
        click: () => {
          // DevTools já aberto neste site: só aponta o elemento (o toggle FECHAVA o painel).
          if (docked && docked.previewId === contents.id) {
            try {
              contents.inspectElement(params.x, params.y);
            } catch {}
            return;
          }
          lastInspect = { x: params.x, y: params.y };
          safeSend('devtools:toggle');
        },
      },
    ]).popup();
  });

  // F12 / Ctrl+Shift+I: pede pro renderer abrir/fechar o DevTools encaixado.
  contents.on('before-input-event', (_e, input) => {
    if (input.type !== 'keyDown') return;
    const isF12 = input.key === 'F12';
    const isInspect = input.control && input.shift && input.key.toLowerCase() === 'i';
    if (isF12 || isInspect) {
      lastInspect = null;
      safeSend('devtools:toggle');
      return;
    }
    // Ctrl/Cmd+F com o foco DENTRO do preview: o webview engoliria o atalho (e o
    // site abriria o SEU próprio "buscar"). Barramos e avisamos o renderer, que
    // abre a barra de busca da app (mesmo esquema do F12/botões do mouse).
    if (
      (input.control || input.meta) &&
      !input.alt &&
      !input.shift &&
      input.key.toLowerCase() === 'f'
    ) {
      safeSend('preview:find', { id: contents.id });
      _e.preventDefault();
      return;
    }
    // Ctrl/Cmd+P com o foco DENTRO do preview: o site abriria o diálogo de impressão do
    // navegador. Barramos e avisamos o renderer pra abrir o print do preview — recorte, ou
    // tela toda com Shift (mesmo esquema do Ctrl+F).
    if ((input.control || input.meta) && !input.alt && input.key.toLowerCase() === 'p') {
      safeSend('preview:screenshot', { id: contents.id, full: input.shift });
      _e.preventDefault();
      return;
    }
    // Ctrl +/-/0 com o foco DENTRO do preview zoomam o SITE (estilo navegador),
    // não a janela do app. preventDefault impede o site de também reagir ao atalho.
    if ((input.control || input.meta) && !input.alt) {
      const k = input.key;
      const isZoom = k === '=' || k === '+' || k === '-' || k === '_' || k === '0';
      if (isZoom) {
        const cur = contents.getZoomLevel();
        const next = k === '0' ? 0 : k === '-' || k === '_' ? cur - 0.5 : cur + 0.5;
        contents.setZoomLevel(Math.max(-3, Math.min(3, next)));
        _e.preventDefault();
      }
    }
  });

  // Borda discreta no preview: avisa quando o foco está DENTRO do webview (aí o
  // Ctrl +/- zooma o site; fora, zooma o app). Eventos focus/blur do webContents
  // são a fonte autoritativa; o renderer casa pelo id do webview do projeto ativo.
  contents.on('focus', () => safeSend('webview:focus', { id: contents.id, focused: true }));
  contents.on('blur', () => safeSend('webview:focus', { id: contents.id, focused: false }));

  // Emulação de toque (celular/tablet mata o `:hover`, igual ao "device mode" do
  // Chrome): usa o webContents.debugger, que NÃO convive com o DevTools embutido —
  // então solta o debugger ao abrir o DevTools e o reata ao fechar (mantendo o desejo
  // guardado em touchEmuWant). Ver applyTouchEmu.
  contents.on('devtools-opened', () => applyTouchEmu(contents));
  contents.on('devtools-closed', () => applyTouchEmu(contents));
  contents.once('destroyed', () => touchEmuWant.delete(contents.id));

  // Links que abririam "nova janela" (target=_blank, window.open, Ctrl+clique) NÃO
  // viram mais aquela janela flutuante nativa do Chromium: viram uma ABA interna do
  // preview. Negamos o popup e avisamos o renderer, que cria a aba no projeto dono
  // deste webview (casado pelo sourceId). A política de esquemas mora em
  // electron/window-open.cjs (testada em window-open.test.js).
  // ATENÇÃO: isto só dispara porque o <webview> das abas leva `allowpopups`; sem o
  // atributo o Chromium mata o popup DENTRO do guest e este handler nunca roda.
  // Ver src/lib/previewWebview.js e scripts/popup-smoke.cjs.
  contents.setWindowOpenHandler(({ url, disposition }) => {
    const { action } = decideWindowOpen(url);
    if (action === 'tab') {
      safeSend('preview:new-tab', { sourceId: contents.id, url, disposition });
    } else if (action === 'external') {
      shell.openExternal(url).catch(() => {});
    }
    return { action: 'deny' };
  });
}

// Abas do Preview como WebContentsView (motor 'view'). O registro mora no main; o
// renderer só guarda o id. Ver electron/preview-views.cjs e src/lib/previewHandle.js.
const previewViews = makePreviewViews({
  WebContentsView,
  getWindow: () => mainWindow,
  send: (channel, payload) => safeSend(channel, payload),
  attachChrome: (wc) => attachBrowserChrome(wc),
});
registerPreviewViewIpc(ipcMain, previewViews);

// Encaixa o DevTools do preview DENTRO de uma segunda view (à direita), estilo Chrome.
// A página não aceita DevTools "docked" na própria janela; setDevToolsWebContents resolve.
// O host é uma WebContentsView NOVA a cada abertura (motor 'view') ou um <webview>
// about:blank (motor 'webview'): nos dois casos chega aqui como webContentsId.
let lastInspect = null;
// Quem está com o DevTools encaixado agora ({ previewId, devtoolsId }). Com host próprio o
// isDevToolsOpened() não é confiável, então o estado mora aqui.
let docked = null;
ipcMain.on('devtools:dock', (_e, { previewId, devtoolsId }) => {
  try {
    const target = webContents.fromId(previewId);
    const host = webContents.fromId(devtoolsId);
    if (!target || !host) return;
    if (docked && docked.previewId === previewId && docked.devtoolsId === devtoolsId) return;
    // Re-encaixe (troca de aba/projeto ou pedido repetido): FECHA antes. Com o DevTools
    // já aberto o Chromium ignora o setDevToolsWebContents e o host novo fica em branco
    // (a "janela DevTools branca" de 26/11). O alvo anterior também fecha, senão fica
    // preso num host que o renderer já destruiu.
    if (docked && docked.previewId !== previewId) {
      const prev = webContents.fromId(docked.previewId);
      try {
        if (prev && !prev.isDestroyed()) prev.closeDevTools();
      } catch {}
    }
    try {
      target.closeDevTools();
    } catch {}
    target.setDevToolsWebContents(host);
    // O DevTools embutido não convive com o webContents.debugger da emulação de toque:
    // solta antes de abrir (reata sozinho no 'devtools-closed' se ainda estiver em
    // celular/tablet).
    try {
      if (target.debugger.isAttached()) target.debugger.detach();
    } catch {}
    // `mode: 'detach'` é OBRIGATÓRIO com host próprio (é o que o exemplo do Electron usa). Sem
    // `mode`, uma WebContentsView herda o encaixe padrão/salvo do Chromium ('undocked',
    // 'bottom'…), que abre a janela nativa "DevTools" e rouba o frontend do host: janela
    // branca solta + painel preto (09/12). O <webview> não sofria disso porque o Electron
    // força 'detach' para ele. Provado em scripts/preview-view-smoke.cjs (passo 6).
    target.openDevTools({ mode: 'detach' });
    docked = { previewId, devtoolsId };
    host.once('destroyed', () => {
      if (docked && docked.devtoolsId === devtoolsId) docked = null;
    });
    host.focus();
    if (lastInspect) {
      try {
        target.inspectElement(lastInspect.x, lastInspect.y);
      } catch {}
    }
    lastInspect = null;
  } catch {}
});
ipcMain.on('devtools:undock', (_e, { previewId }) => {
  try {
    const t = webContents.fromId(previewId);
    if (t && !t.isDestroyed()) t.closeDevTools();
  } catch {}
  if (docked && docked.previewId === previewId) docked = null;
});

// ---------- Modo celular/tablet no preview (telas de toque não têm hover) ----------
// Liga só `Emulation.setTouchEmulationEnabled`: APIs de toque (maxTouchPoints) e as media
// queries `(hover: none)` / `(pointer: coarse)`. Não mexe no cursor nem nos eventos de
// entrada (medido). NÃO mexe no tamanho do viewport (a moldura já é feita por CSS no
// renderer). O desejo por webview fica em touchEmuWant; applyTouchEmu concilia com o
// DevTools (que toma o debugger).
//
// O QUE NÃO SE USA MAIS, E POR QUÊ: `Emulation.setEmitTouchEventsForMouse` (converter
// mouse→toque, que é o que mataria o `:hover` puro). Ele NÃO é do <webview>: no Chromium
// o TouchEmulator mora no RenderWidgetHostInputEventRouter, compartilhado por toda a
// árvore de WebContents — e o <webview> é WebContents interno da janela do app. Ligar
// "no site" convertia mouse→toque na JANELA INTEIRA: medido, com ele ligado o documento
// do app não recebe nem um mousemove (só um clique gera os eventos de compatibilidade),
// e o cursor de toque do Chromium — a bolinha cinza — passa a valer pra janela toda, sem
// jeito de o app tomar de volta. No Chrome isso não incomoda porque o DevTools é outra
// WebContents, fora da árvore da página emulada. O `:hover` puro agora morre dentro da
// página, via src/lib/noHoverScript.js.
const touchEmuWant = new Map(); // contents.id -> boolean (modo celular/tablet ligado)
function applyTouchEmu(contents) {
  if (!contents || contents.isDestroyed()) return;
  const dbg = contents.debugger;
  const want = touchEmuWant.get(contents.id) === true && !contents.isDevToolsOpened();
  try {
    if (want) {
      if (!dbg.isAttached()) dbg.attach('1.3');
      dbg
        .sendCommand('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 })
        .catch(() => {});
    } else if (dbg.isAttached()) {
      dbg.detach(); // detach zera os overrides de emulação
    }
  } catch {
    /* alvo sumiu, ou o DevTools embutido já tomou o debugger — ignora */
  }
}
ipcMain.handle('preview:touchEmu', (_e, { webContentsId, enabled }) => {
  touchEmuWant.set(webContentsId, !!enabled);
  const c = webContents.fromId(webContentsId);
  if (c) applyTouchEmu(c);
  return { ok: true };
});

// Versão do app (lida do package.json). Funciona empacotado e rodando do fonte.
ipcMain.handle('app:getVersion', () => app.getVersion());

// Auto-atualização
ipcMain.handle('update:check', () => {
  updater && updater.check();
});
ipcMain.handle('update:download', () => {
  updater && updater.download();
});
ipcMain.handle('update:install', () => {
  updater && updater.install();
});

// ---------- Config / projetos ----------
ipcMain.handle('config:get', () => loadConfig());

// Tela de preparo do 1º uso: a flag mora no config.json (userData), não no localStorage —
// o localStorage do renderer pode ser limpo (cache/origin) e a tela voltava a cada abertura.
ipcMain.handle('setup:isDone', () => !!loadConfig().setupDone);

// Barra de título própria (TitleBar.jsx): quanto recuar à esquerda (semáforo do Mac) e
// as cores dos botões nativos, que seguem o tema do app.
ipcMain.handle('window:titlebar', () => {
  const { overlay, insetLeft, height } = platform.titleBarFor();
  return { overlay, insetLeft, height };
});
// Como o VS Code (windowImpl.updateWindowControls): manda SEMPRE fundo, símbolo e altura
// juntos. O fundo é fixo (transparente, ver platform.titleBarFor); só o símbolo segue o
// tema, em hex opaco (o renderer compõe em titleBarColors.js).
const HEX6 = /^#[0-9a-f]{6}$/i;
ipcMain.handle('window:titlebar-colors', (evt, { symbolColor } = {}) => {
  const win = BrowserWindow.fromWebContents(evt.sender);
  const tb = platform.titleBarFor(undefined, { symbolColor });
  if (!win || !tb.overlay || !HEX6.test(symbolColor)) return false;
  try {
    win.setTitleBarOverlay(tb.window.titleBarOverlay);
  } catch {
    return false;
  }
  const cfg = loadConfig();
  if (cfg.titleBarColors?.symbolColor !== symbolColor) {
    cfg.titleBarColors = { symbolColor };
    saveConfig(cfg);
  }
  return true;
});
ipcMain.handle('setup:markDone', () => {
  const c = loadConfig();
  c.setupDone = true;
  saveConfig(c);
  return { ok: true };
});

// ---------- CLI de IA (Claude Code / OpenCode / Antigravity / custom) ----------

// Acha a metadata da sessão (tab) no config.
function getSessionMeta(cfg, projectPath, sessionId) {
  const list = (cfg.sessions && cfg.sessions[projectPath]) || [];
  return list.find((x) => x.id === sessionId) || null;
}

// OpenCode/Antigravity geram o próprio id da conversa. A gente captura esse id
// do output do terminal (captureResumeId) e guarda amarrado à nossa sessão+CLI,
// pra retomar o tab certo depois. Pro Claude o id já é o nosso (--session-id).
// ATENÇÃO: raspar o stdout só funciona se a CLI imprimir a dica E o usuário sair dela
// graciosamente — fechar o app mata o PTY antes. Quem tem histórico legível em disco
// (claude, codex) usa o session-history.cjs, que não depende disso; aqui ficou só o
// que ainda não tem leitor.
function saveResumeId(projectPath, sessionId, cli, resumeId) {
  const cfg = loadConfig();
  const s = getSessionMeta(cfg, projectPath, sessionId);
  if (!s) return;
  s.resume = s.resume || {};
  if (s.resume[cli] === resumeId) return;
  s.resume[cli] = resumeId;
  saveConfig(cfg);
}

function captureResumeId(entry) {
  if (!entry || entry.resumeCaptured) return;
  const tail = entry.buffer.slice(-8000);
  let id = null;
  if (entry.cli === 'agy') {
    // O agy imprime algo como: "Resume: agy --conversation=<id>"
    const m = tail.match(/--conversation[=\s]+([0-9a-fA-F][\w-]{7,})/);
    if (m) id = m[1];
  } else if (entry.cli === 'opencode') {
    // OpenCode usa ids no formato ses_XXXX
    const m = tail.match(/\bses_[A-Za-z0-9]{6,}\b/);
    if (m) id = m[0];
  } else if (entry.cli === 'codex') {
    // Reforço, não caminho principal: o Codex só imprime "To continue this session, run
    // codex resume <id>" ao ENCERRAR. Quem garante o resume é o codex-sessions.cjs, que
    // lê o rollout em disco enquanto a conversa acontece. Isto aqui só ajuda no caso de
    // a conversa ter trocado de thread (/new) e o usuário sair do Codex pelo teclado.
    const m = tail.match(/codex\s+(?:exec\s+)?resume\s+([0-9a-fA-F][\w-]{7,})/i);
    if (m) id = m[1];
  } else {
    return;
  }
  if (!id) return;
  entry.resumeCaptured = id;
  saveResumeId(entry.projectPath, entry.sessionId, entry.cli, id);
}

// Comando que sobe automaticamente em cada nova sessão. Lido fresco do config,
// então trocar o CLI nas configs vale pras próximas sessões abertas.
// Devolve { cmd, capture, histId }: `capture` pede pro term:ensure vigiar o histórico
// em disco (pra descobrir o id real da conversa e o título). Retoma a MESMA conversa
// do tab SÓ ao reabrir o app inteiro (quando há id com conversa salva); aba nova = em
// branco. Vale pra toda CLI com leitor em session-history.cjs (claude, codex).
async function buildLaunchCommand(sessionId, projectPath) {
  const c = loadConfig();
  const { ais, custom } = aiCli.resolveProjectAis(c, projectPath);
  const s = getSessionMeta(c, projectPath, sessionId);
  const cli = aiCli.effectiveCli(s, ais);
  const reader = readerFor(cli);
  if (reader) {
    // Id da conversa desacoplado do id da aba (o legacyId migra o esquema antigo do
    // claude, em que os dois eram o mesmo). O resolveId migra o esquema antigo do
    // codex, em que o id salvo era o do arquivo de rollout e não o da thread.
    let cid = reader.getId(s) || (await reader.legacyId(sessionId));
    if (cid && reader.resolveId) cid = await reader.resolveId(cid, projectPath);
    const exists = cid && (await reader.historyExists(cid, projectPath));
    // Outra aba já é dona desta conversa (config antigo com id repetido): retomar aqui
    // poria dois CLIs no MESMO transcript e as abas se misturariam. Abre uma cópia com
    // id próprio; o watcher troca o id no config quando a cópia ganhar título. Sem
    // suporte a cópia na CLI, cai no fluxo de aba nova lá embaixo.
    const owned =
      exists &&
      historyOwnedByOther(reader, {
        sessionId,
        histId: cid,
        tabs: c.sessions?.[projectPath] || [],
        live: liveTabs(projectPath),
      });
    if (owned && reader.forkSession) {
      const fork = reader.forkSession(cid);
      return { cmd: fork.cmd, capture: false, histId: fork.id, cli };
    }
    if (exists && !owned) {
      // tem conversa salva → retoma
      if (s && reader.getId(s) !== cid) {
        reader.setId(s, cid);
        saveConfig(c);
      }
      return { cmd: reader.resumeCmd(cid), capture: false, histId: cid, cli };
    }
    // CLI que aceita fixar o id da conversa nova (claude --session-id): não precisa
    // adivinhar pelo histórico em disco. O id só vai pro config quando a conversa
    // existir de fato (watcher), senão o modo chat tentaria retomar uma conversa vazia.
    if (reader.newSession) {
      const fresh = reader.newSession();
      return { cmd: fresh.cmd, capture: false, histId: fresh.id, cli };
    }
    // Sem conversa válida (aba nova, ou "morta" sem mensagens) → sobe a CLI pura, sem
    // flag de retomada. O id real é capturado depois, do histórico em disco
    // (capture:true), pra permitir o resume no próximo restart.
    return { cmd: reader.cmd, capture: true, histId: null, cli };
  }
  return {
    cmd: aiCli.buildResumeCommand(cli, s, custom, { agyYolo: agyYoloEnabled(c) }),
    capture: false,
    cli,
  };
}

// Salva o id real da conversa (Claude/Codex) amarrado à aba, pra retomar no restart.
function saveHistoryId(projectPath, sessionId, cli, histId) {
  const reader = readerFor(cli);
  if (!reader) return;
  const cfg = loadConfig();
  const s = getSessionMeta(cfg, projectPath, sessionId);
  if (s && reader.getId(s) !== histId) {
    reader.setId(s, histId);
    saveConfig(cfg);
  }
}

// Renomeia a aba com o título que o próprio Claude gera (aiTitle), persistindo e
// avisando o renderer. Não toca se o nome já é esse, nem se o usuário renomeou a aba
// manualmente (s.manual): o nome escolhido à mão sempre vence o aiTitle automático.
function applySessionTitle(projectPath, sessionId, title) {
  const cfg = loadConfig();
  const s = getSessionMeta(cfg, projectPath, sessionId);
  if (s && !s.manual && s.name !== title) {
    s.name = title;
    saveConfig(cfg);
    safeSend('session:meta', { projectPath, sessionId, name: title });
  }
}

// Nome da aba a partir do histórico em disco: no claude, o ai-title que ele gera
// (preferido) ou o primeiro prompt do usuário; no codex, o primeiro prompt (a CLI não
// gera título). Devolve null se ainda não houver nem id nem prompt.
async function readSessionTitle(projectPath, cli, histId) {
  const reader = readerFor(cli);
  if (!reader || !histId) return null;
  return reader.title(projectPath, histId);
}

// Título da aba a partir do que está salvo no config (usa a CLI da própria aba).
async function readSessionTitleFor(projectPath, s) {
  if (!s) return null;
  const reader = readerFor(s.cli || 'claude');
  return reader ? readSessionTitle(projectPath, s.cli || 'claude', reader.getId(s)) : null;
}

// O id de conversa já está amarrado a OUTRA aba deste projeto (no config ou num pty vivo)?
function historyIdClaimed(projectPath, sessionId, cli, histId) {
  const reader = readerFor(cli);
  const list = loadConfig().sessions?.[projectPath] || [];
  if (list.some((s) => s.id !== sessionId && reader?.getId(s) === histId)) return true;
  return liveTabs(projectPath).some((t) => t.sessionId !== sessionId && t.histId === histId);
}

// Ptys vivos do projeto, na forma que o historyOwnedByOther espera.
function liveTabs(projectPath) {
  return [...terminals.values()]
    .filter((t) => t.projectPath === projectPath)
    .map((t) => ({ sessionId: t.sessionId, histId: t.histId }));
}

// Vigia o histórico em disco de uma sessão (claude/codex): (1) se ainda não sabemos o
// id real da conversa, acha o arquivo novo que apareceu depois do launch; (2) lê o
// título e renomeia a aba. Roda a cada ~1.5s enquanto o pty viver.
// É `async` porque o leitor do codex fala com o `codex app-server`. Quem chama PRECISA
// dar await antes de escrever o comando no pty: o snapshot tem que ser tirado com a
// conversa ainda inexistente, senão ela já nasce dentro do "o que já existia" e o
// findNew nunca a enxerga.
async function startSessionWatcher(entry, capture) {
  const reader = readerFor(entry.cli);
  if (!reader) return;
  if (capture) entry.preSnapshot = await reader.snapshot(entry.projectPath);
  const tick = async () => {
    const e = terminals.get(entry.sessionId);
    if (!e || e.tickBusy) return; // pty morto, ou tick anterior ainda rodando
    e.tickBusy = true;
    try {
      if (!e.histId && e.preSnapshot) {
        const found = await reader.findNew(e.projectPath, e.preSnapshot);
        // Conversa que já é de outra aba (ex.: a aba vizinha mandou a 1ª mensagem
        // depois do nosso snapshot) não é nossa: sem isto a aba herdava o nome dela.
        if (found && !historyIdClaimed(e.projectPath, e.sessionId, e.cli, found)) {
          e.histId = found;
          saveHistoryId(e.projectPath, e.sessionId, e.cli, found);
        }
      }
      if (e.histId) {
        const title = await readSessionTitle(e.projectPath, e.cli, e.histId);
        if (title && title !== e.lastTitle) {
          e.lastTitle = title;
          // Tem título = a conversa já existe em disco: amarra o id à aba (idempotente).
          saveHistoryId(e.projectPath, e.sessionId, e.cli, e.histId);
          applySessionTitle(e.projectPath, e.sessionId, title);
        }
      }
    } catch {
    } finally {
      e.tickBusy = false;
    }
  };
  entry.titleTimer = setInterval(tick, 1500);
}
ipcMain.handle('ai:get', (evt, { projectPath }) =>
  aiCli.resolveProjectAis(loadConfig(), projectPath),
);
ipcMain.handle('ai:set', (evt, { projectPath, ais, custom }) => {
  const c = loadConfig();
  c.projectCli = c.projectCli || {};
  const list = Array.isArray(ais) ? ais.filter((k) => aiCli.VALID_CLIS.includes(k)) : [];
  c.projectCli[projectPath] = { ais: list.length ? list : ['claude'], custom: custom || '' };
  saveConfig(c);
  // Avisa o renderer: o ChatPanel guarda os AIs do projeto em cache (só relê ao trocar
  // de projeto), então sem isto trocar a IA nas Configs não valia pra próxima aba nova
  // até reabrir o projeto/app.
  safeSend('ai:changed', { projectPath });
  return { ok: true };
});
// Porta FIXA por projeto (opcional). Guardada em cfg.projectPorts[path] = número, no
// mesmo padrão do projectCli. Espelha ai:get/ai:set.
ipcMain.handle('port:get', (evt, { projectPath }) => {
  const c = loadConfig();
  const staticPort = Number(c.projectPorts?.[projectPath]) || null;
  const running = runningServers.get(projectPath);
  return { staticPort, currentPort: running?.chosenPort || running?.port || null };
});
// Portas muito conhecidas (avisa, não bloqueia). As privilegiadas (<1024) já caem na
// validação de faixa.
const WELL_KNOWN_PORTS = [3306, 5432, 6379, 27017, 5173, 3000, 8080];
ipcMain.handle('port:set', (evt, { projectPath, port }) => {
  const c = loadConfig();
  c.projectPorts = c.projectPorts || {};
  // port null/0/'' → desliga a porta fixa (volta pro aleatório).
  if (!port) {
    delete c.projectPorts[projectPath];
    saveConfig(c);
    return { ok: true, staticPort: null };
  }
  const n = Number(port);
  if (!Number.isInteger(n) || n < 1024 || n > 65535) return { ok: false, error: 'range' };
  // Unicidade: dois projetos não podem fixar a mesma porta.
  const clash = Object.entries(c.projectPorts).find(
    ([p, v]) => p !== projectPath && Number(v) === n,
  );
  if (clash) return { ok: false, error: 'duplicate', otherPath: clash[0] };
  c.projectPorts[projectPath] = n;
  saveConfig(c);
  return { ok: true, staticPort: n, warnWellKnown: WELL_KNOWN_PORTS.includes(n) };
});
// Comando de run do projeto: modo (automatico/personalizado), a linha personalizada e o
// interruptor de abrir o Preview sozinho. Espelha o par port:get/port:set.
ipcMain.handle('run:get', (evt, { projectPath }) => {
  const run = runConfigFor(projectPath);
  // `detected` e o que o modo Automatico resolveria agora: a tela mostra essa linha pra
  // o automatico deixar de ser caixa-preta.
  return { ...run, detected: detectedCommandLabel(projectPath) };
});
ipcMain.handle('run:set', (evt, { projectPath, mode, command, autoStart }) => {
  const c = loadConfig();
  c.projectRun = c.projectRun || {};
  const next = runCommand.normalizeRun({ mode, command, autoStart });
  // Config no padrao (automatico, abrir sozinho) nao vira entrada no arquivo: sem isso o
  // config engorda com um objeto por projeto que ninguem configurou.
  if (next.mode === 'auto' && !next.command && next.autoStart) delete c.projectRun[projectPath];
  else c.projectRun[projectPath] = next;
  saveConfig(c);
  return { ok: true, ...next, detected: detectedCommandLabel(projectPath) };
});
// Portas abertas por um projeto (dev servers, filhos de terminal/shell/chat/preview).
// União com o Preview do app (sempre presente, mesmo que a varredura de árvore não pegue).
ipcMain.handle('ports:list', async (_e, { projectPath }) => {
  const roots = rootPidsFor(projectPath);
  const found = roots.size ? await scanPortsForRoots(roots) : [];
  const srv = runningServers.get(projectPath);
  const previewPort = srv ? Number(srv.port) || 0 : 0;
  const byPort = new Map();
  for (const f of found) byPort.set(f.port, { ...f, isPreview: f.port === previewPort });
  // O Preview do app entra sempre, mesmo que a árvore não o pegue.
  if (previewPort && !byPort.has(previewPort))
    byPort.set(previewPort, {
      port: previewPort,
      pid: srv.proc?.pid || 0,
      name: '',
      isPreview: true,
    });
  return [...byPort.values()].sort((a, b) => a.port - b.port);
});
ipcMain.handle('ports:kill', async (_e, { port }) => {
  const ok = await killPortOccupant(Number(port));
  return { ok };
});
ipcMain.handle('session:setCli', (evt, { projectPath, sessionId, cli }) => {
  const c = loadConfig();
  const s = getSessionMeta(c, projectPath, sessionId);
  // { ok: false } = sessão não encontrada (getSessionMeta null); não deveria acontecer hoje, pois
  // sessions:create persiste o meta antes de o renderer conseguir chamar setCli.
  if (!s) return { ok: false };
  if (aiCli.VALID_CLIS.includes(cli) && s.cli !== cli) {
    s.cli = cli;
    saveConfig(c);
  }
  return { ok: true };
});

// ---- Catálogo/instalação de CLIs de IA (codex/opencode/agy) ----
ipcMain.handle('ai:catalog', () => aiCatalog.catalogFor());

// Fase rápida: só detecção LOCAL (spawn --version), SEM rede. A aba usa isso pra
// renderizar a lista na hora; o ai:status (lento, com latestVersion) vem depois e
// preenche latest/updateAvailable.
ipcMain.handle('ai:detected', () =>
  aiCatalog.catalogFor().map((entry) => {
    const det = aiInstaller.detect(entry.key);
    return {
      key: entry.key,
      installed: det.installed,
      version: det.version,
      installable: entry.install.length > 0,
    };
  }),
);

ipcMain.handle('ai:status', async (evt, arg) => {
  const force = !!(arg && arg.force);
  const userDataDir = app.getPath('userData');
  const now = Date.now();
  const out = [];
  for (const entry of aiCatalog.catalogFor()) {
    const det = aiInstaller.detect(entry.key);
    let latest = null;
    try {
      latest = await aiInstaller.latestVersion(entry.key, { userDataDir, nowMs: now, force });
    } catch {
      latest = null; // degradação
    }
    out.push({
      key: entry.key,
      installed: det.installed,
      version: det.version,
      latest,
      updateAvailable: aiCatalog.computeUpdateAvailable(det.version, latest),
      installable: entry.install.length > 0,
    });
  }
  return out;
});

// Caminho resolvido do binário da CLI (pro painel "Desinstalar" mostrar onde remover
// à mão). null se não achar. Ramificação por SO fica no ai-installer (tem Node).
ipcMain.handle('ai:whichBin', (evt, { key }) => aiInstaller.whichBin(key));

// Console do "Gerenciar IAs": um shell COMUM na pasta do usuário, igual ao terminal
// livre do projeto (mesmo `resolveLocalShell`, que respeita o shell escolhido nas
// Configurações). O app só escreve a linha do comando nele — quem aperta Enter é o
// usuário. Nada de instalador embutido: ver a nota em electron/ai-installer.cjs.
ipcMain.handle('aiConsole:ensure', async (evt, { cols, rows }) => {
  if (aiConsole) {
    if (cols && rows && (cols !== aiConsole.cols || rows !== aiConsole.rows)) {
      aiConsole.cols = cols;
      aiConsole.rows = rows;
      try {
        aiConsole.pty.resize(cols, rows);
      } catch {}
    }
    return { existed: true, buffer: aiConsole.buffer };
  }
  let pty;
  try {
    pty = ptyLib || (ptyLib = require('node-pty'));
  } catch (e) {
    return { error: 'node-pty: ' + e.message };
  }
  const { shell, shellArgs } = await resolveLocalShell();
  let proc;
  try {
    proc = new LocalPty({
      ptyLib: pty,
      shell,
      shellArgs,
      env: cleanEnv(),
      cwd: app.getPath('home'),
      cols,
      rows,
    });
  } catch (e) {
    // O construtor do LocalPty lança SÍNCRONO quando o shell não existe. Devolver o
    // erro pelo retorno (e não por evento) tira a corrida que travava a tela antiga.
    return { error: e.message };
  }
  const entry = { pty: proc, buffer: '', cols, rows, shell };
  aiConsole = entry;
  proc.onData((data) => {
    entry.buffer += data;
    if (entry.buffer.length > 200000) entry.buffer = entry.buffer.slice(-150000);
    safeSend('aiConsole:data', { data });
  });
  proc.onExit(() => {
    if (aiConsole === entry) aiConsole = null;
    safeSend('aiConsole:exit', {});
  });
  return { existed: false, buffer: '', shell };
});

ipcMain.on('aiConsole:input', (evt, { data }) => {
  if (aiConsole) aiConsole.pty.write(data);
});
ipcMain.on('aiConsole:resize', (evt, { cols, rows }) => {
  if (!aiConsole) return;
  aiConsole.cols = cols;
  aiConsole.rows = rows;
  try {
    aiConsole.pty.resize(cols, rows);
  } catch {}
});

// ---- Layout (lado do rail/Claude) ----
// Global: lado do rail (global) + lado padrão do Claude. Por projeto: só o lado
// do Claude (override). Espelha o padrão de projectCli — string 'left'/'right',
// qualquer outra coisa cai em 'left'.
const sideOf = (v) => (v === 'right' ? 'right' : 'left');
ipcMain.handle('layout:get', () => {
  const l = loadConfig().layout || {};
  return { railSide: sideOf(l.railSide), claudeSide: sideOf(l.claudeSide) };
});
ipcMain.handle('layout:set', (evt, { railSide, claudeSide }) => {
  const c = loadConfig();
  c.layout = { railSide: sideOf(railSide), claudeSide: sideOf(claudeSide) };
  saveConfig(c);
  return { ok: true };
});
ipcMain.handle('layout:getProject', (evt, { projectPath }) => {
  const p = loadConfig().projectLayout?.[projectPath];
  return p && (p.claudeSide === 'left' || p.claudeSide === 'right')
    ? { claudeSide: p.claudeSide }
    : null;
});
ipcMain.handle('layout:setProject', (evt, { projectPath, claudeSide }) => {
  const c = loadConfig();
  c.projectLayout = c.projectLayout || {};
  if (claudeSide === 'left' || claudeSide === 'right')
    c.projectLayout[projectPath] = { claudeSide };
  else delete c.projectLayout[projectPath];
  saveConfig(c);
  return { ok: true };
});

// Adiciona uma ou mais pastas de projeto (de qualquer lugar do disco).
ipcMain.handle('projects:add', async () => {
  const res = await dialog.showOpenDialog(mainWindow, {
    title: tn('dialog_choose_folders'),
    properties: ['openDirectory', 'multiSelections'],
  });
  if (res.canceled) return { added: 0, paths: [] };
  const cfg = loadConfig();
  // Devolve QUAIS pastas entraram (não só quantas): o renderer abre a escolha de IA em
  // cima delas logo depois. Pasta já cadastrada não entra na lista — a IA dela já foi
  // escolhida uma vez.
  const paths = [];
  for (const p of res.filePaths) {
    if (!cfg.projects.includes(p)) {
      cfg.projects.push(p);
      paths.push(p);
    }
  }
  saveConfig(cfg);
  return { added: paths.length, paths };
});

// Cadastra/atualiza um projeto remoto. profile: { host, port, user, authType,
// keyPath, remoteDir, label }. secret: senha ou passphrase (opcional).
ipcMain.handle('remotes:add', async (evt, { profile, secret }) => {
  const port = parseInt(profile.port, 10) || 22;
  const hk = `${profile.user}@${profile.host}:${port}`;
  const c = loadConfig();
  c.remotes = c.remotes || {};
  c.projects = c.projects || [];
  c.remotes[hk] = {
    host: profile.host,
    port,
    user: profile.user,
    authType: profile.authType,
    keyPath: profile.keyPath || '',
    remoteDir: (profile.remoteDir || '').trim(),
    label: profile.label || '',
  };
  saveConfig(c);
  // Segredo primeiro, pra o connFor conseguir autenticar ao resolver a home.
  let secretSaved = true;
  if (secret && (profile.authType === 'password' || profile.authType === 'key')) {
    // safeStorage.encryptString pode lançar em alguns ambientes; não deixa o "Salvar"
    // inteiro falhar por causa do segredo.
    try {
      secretSaved = secretStore.save(hk, secret);
    } catch {
      secretSaved = false;
    }
  }
  // Diretório em branco = pasta home: resolve via SFTP (realpath do '.'). Se falhar,
  // cai em '/' pra não travar o cadastro.
  let remoteDir = (profile.remoteDir || '').trim();
  if (!remoteDir) {
    try {
      const sftp = await connections.sftp(hk);
      remoteDir = await new Promise((resolve, reject) =>
        sftp.realpath('.', (err, p) => (err ? reject(err) : resolve(p))),
      );
    } catch {
      remoteDir = '/';
    }
    c.remotes[hk].remoteDir = remoteDir;
    saveConfig(c);
  }
  const uri = buildSshUri({ user: profile.user, host: profile.host, port, remoteDir });
  if (!c.projects.includes(uri)) {
    c.projects.push(uri);
    saveConfig(c);
  }
  return { uri, hostKey: hk, secretSaved };
});

// Perfil salvo de um projeto remoto (sem o segredo) — pra pré-preencher o "Configurações
// do projeto" de um projeto SSH.
ipcMain.handle('remotes:get', (evt, { projectPath }) => {
  const c = loadConfig();
  const prof = c.remotes && c.remotes[hostKey(projectPath)];
  if (!prof) return { error: 'perfil remoto não encontrado' };
  return {
    host: prof.host,
    port: prof.port,
    user: prof.user,
    authType: prof.authType || 'password',
    keyPath: prof.keyPath || '',
    remoteDir: prof.remoteDir || '/',
    label: prof.label || '',
  };
});

// Atualiza só as CREDENCIAIS de um projeto remoto (senha/chave) — não muda o endereço,
// então a URI/identidade do projeto continua a mesma. Reconecta com as novas credenciais.
ipcMain.handle('remotes:updateAuth', (evt, { projectPath, authType, keyPath, secret }) => {
  const hk = hostKey(projectPath);
  const c = loadConfig();
  if (!c.remotes || !c.remotes[hk]) return { error: 'perfil remoto não encontrado' };
  c.remotes[hk].authType = authType;
  if (authType === 'key') c.remotes[hk].keyPath = keyPath || '';
  saveConfig(c);
  let secretSaved = true;
  if (secret && (authType === 'password' || authType === 'key')) {
    try {
      secretSaved = secretStore.save(hk, secret);
    } catch {
      secretSaved = false;
    }
  }
  // Força reconectar com as credenciais novas (a próxima operação sobe uma sessão nova).
  try {
    connections.reconnect(hk);
  } catch {}
  return { ok: true, secretSaved };
});

ipcMain.handle('ssh:configHosts', () => {
  try {
    const txt = fs.readFileSync(path.join(os.homedir(), '.ssh', 'config'), 'utf8');
    return { hosts: parseSshConfig(txt) };
  } catch {
    return { hosts: [] };
  }
});

// Testa a conexão sem persistir: conecta, roda `pwd`, desconecta.
ipcMain.handle(
  'remote:test',
  (evt, { profile, secret }) =>
    new Promise((resolve) => {
      const conn = new SshClient();
      let done = false;
      const finish = (ok, message) => {
        if (done) return;
        done = true;
        try {
          conn.end();
        } catch {}
        resolve({ ok, message });
      };
      const port = parseInt(profile.port, 10) || 22;
      const hk = `${profile.user}@${profile.host}:${port}`;
      const cfg = {
        host: profile.host,
        port,
        username: profile.user,
        readyTimeout: 10000,
        hostVerifier: (keyBuf, verify) => {
          const state = knownHosts.check(hk, keyBuf);
          if (state === 'trusted') return verify(true);
          Promise.resolve(confirmHostKey(hk, knownHosts.fingerprint(keyBuf), state))
            .then((ok) => {
              if (ok) knownHosts.trust(hk, keyBuf);
              verify(!!ok);
            })
            .catch(() => verify(false));
        },
      };
      if (profile.authType === 'key') {
        try {
          cfg.privateKey = fs.readFileSync(profile.keyPath);
        } catch (e) {
          return finish(false, 'Chave: ' + e.message);
        }
        if (secret) cfg.passphrase = secret;
      } else if (profile.authType === 'password') cfg.password = secret;
      else if (profile.authType === 'agent')
        cfg.agent = process.platform === 'win32' ? 'pageant' : process.env.SSH_AUTH_SOCK || '';
      conn.on('ready', () =>
        conn.exec('pwd', (err, stream) => {
          if (err) return finish(false, err.message);
          let out = '';
          stream.on('data', (d) => {
            out += d.toString();
          });
          stream.on('close', () => finish(true, 'Conectado — pwd: ' + out.trim()));
        }),
      );
      conn.on('error', (err) => finish(false, err.message));
      try {
        conn.connect(cfg);
      } catch (e) {
        finish(false, e.message);
      }
    }),
);

ipcMain.handle('remote:reconnect', async (evt, { projectPath }) => {
  if (!isRemote(projectPath)) return { ok: false };
  try {
    await connections.reconnect(hostKey(projectPath));
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e.message };
  }
});

// ---------- Preview remoto: portas da VPS + tuneis (o `ssh -L` do app) ----------
// O <webview> nao fala SSH, mas fala http://127.0.0.1:<porta>. Entao listamos o que
// esta em escuta LA e abrimos um tunel por cima da conexao que o projeto ja tem.

ipcMain.handle('remote:ports', async (evt, { projectPath }) => {
  if (!isRemote(projectPath)) return { error: 'projeto nao e remoto' };
  try {
    const client = await connections.connFor(hostKey(projectPath));
    const out = await new Promise((resolve, reject) => {
      client.exec(remotePorts.LIST_CMD, (err, stream) => {
        if (err) return reject(err);
        let buf = '';
        // Teto de tempo: servidor lento (ou comando que nao fecha) nao trava a UI.
        const timer = setTimeout(() => resolve(buf), 6000);
        stream.on('data', (d) => {
          buf += d.toString('utf8');
        });
        // Precisa drenar: stderr cheio e sem leitor trava o canal.
        stream.stderr.on('data', () => {});
        stream.on('close', () => {
          clearTimeout(timer);
          resolve(buf);
        });
      });
    });
    return { ports: remotePorts.parseListening(out) };
  } catch (e) {
    return { error: String((e && e.message) || e) };
  }
});

ipcMain.handle('remote:tunnel:open', async (evt, { projectPath, port }) => {
  if (!isRemote(projectPath)) return { error: 'projeto nao e remoto' };
  try {
    const { localPort, reused } = await tunnels.open(hostKey(projectPath), port);
    return { ok: true, localPort, reused, url: `http://127.0.0.1:${localPort}` };
  } catch (e) {
    return { error: String((e && e.message) || e) };
  }
});

ipcMain.handle('remote:tunnel:close', (evt, { projectPath, port }) => {
  if (!isRemote(projectPath)) return { ok: false };
  return { ok: tunnels.close(hostKey(projectPath), port) };
});

ipcMain.handle('remote:tunnel:list', (evt, { projectPath }) => {
  if (!isRemote(projectPath)) return { tunnels: [] };
  return { tunnels: tunnels.list(hostKey(projectPath)) };
});

// Remove um projeto da lista (não apaga nada do disco).
ipcMain.handle('projects:remove', (evt, { projectPath }) => {
  const cfg = loadConfig();
  cfg.projects = cfg.projects.filter((p) => p !== projectPath);
  // Mata os PTYs das sessões desse projeto e descarta a metadata.
  for (const [id, e] of terminals) {
    if (e.projectPath === projectPath) {
      try {
        e.pty.kill();
      } catch {}
      terminals.delete(id);
    }
  }
  if (cfg.sessions) delete cfg.sessions[projectPath];
  if (cfg.projectMeta) delete cfg.projectMeta[projectPath];
  if (isRemote(projectPath)) {
    const hk = hostKey(projectPath);
    try {
      tunnels.closeHost(hk);
    } catch {}
    try {
      connections.end(hk);
    } catch {}
    try {
      secretStore.remove(hk);
    } catch {}
    if (cfg.remotes) delete cfg.remotes[hk];
    // mata todos os terminais livres do projeto, se houver
    for (const [termId, sh] of shells) {
      if (sh.projectPath !== projectPath) continue;
      try {
        sh.pty.kill();
      } catch {}
      shells.delete(termId);
    }
  }
  saveConfig(cfg);
  return { ok: true };
});

// Reordena a lista (drag-and-drop no rail). Salva a nova ordem no config.json.
ipcMain.handle('projects:reorder', (evt, { paths }) => {
  const cfg = loadConfig();
  const known = new Set(cfg.projects);
  // Mantém só os caminhos conhecidos, na ordem pedida…
  const ordered = (Array.isArray(paths) ? paths : []).filter((p) => known.has(p));
  // …e acrescenta no fim qualquer projeto que tenha ficado de fora (segurança).
  for (const p of cfg.projects) if (!ordered.includes(p)) ordered.push(p);
  cfg.projects = ordered;
  saveConfig(cfg);
  return { ok: true };
});

// Persiste o layout do Rail (ordem + pastas) vindo do renderer. Reconcilia contra a
// lista canônica de projetos antes de salvar (rede de segurança contra estado sujo).
ipcMain.handle('rail:set', (evt, { rail }) => {
  const cfg = loadConfig();
  cfg.rail = reconcileRail(rail, cfg.projects);
  saveConfig(cfg);
  return { ok: true, rail: cfg.rail };
});

// ---- Favicon do projeto como ícone ----
const iconCache = new Map(); // projectPath -> dataUrl | null
function toDataUrl(fp, buf) {
  const ext = path.extname(fp).toLowerCase();
  const mime =
    ext === '.svg'
      ? 'image/svg+xml'
      : ext === '.png'
        ? 'image/png'
        : ext === '.ico'
          ? 'image/x-icon'
          : ext === '.jpg' || ext === '.jpeg'
            ? 'image/jpeg'
            : ext === '.webp'
              ? 'image/webp'
              : ext === '.gif'
                ? 'image/gif'
                : ext === '.bmp'
                  ? 'image/bmp'
                  : ext === '.avif'
                    ? 'image/avif'
                    : 'application/octet-stream';
  return `data:${mime};base64,${buf.toString('base64')}`;
}
function findFavicon(p) {
  if (iconCache.has(p)) return iconCache.get(p);
  const dirs = ['', 'public', 'src', 'static', 'app', 'src/assets', 'assets', 'public/assets'];
  const names = [
    'favicon.svg',
    'favicon.ico',
    'favicon.png',
    'icon.svg',
    'icon.png',
    'logo.svg',
    'apple-touch-icon.png',
  ];
  let icon = null;
  outer: for (const d of dirs) {
    for (const n of names) {
      const fp = path.join(p, d, n);
      try {
        const buf = fs.readFileSync(fp);
        if (buf.length <= 512 * 1024) {
          icon = toDataUrl(fp, buf);
          break outer;
        }
      } catch {}
    }
  }
  iconCache.set(p, icon);
  return icon;
}

// ---- Customização do projeto no rail (nome, cor e ícone escolhidos à mão) ----
// Guardado em config.projectMeta[path] = { name?, color?, icon? }. São overrides:
// vazio/ausente cai no padrão (basename, colorFor, favicon auto-detectado).
function setProjectMeta(cfg, projectPath, patch) {
  cfg.projectMeta = cfg.projectMeta || {};
  const next = { ...(cfg.projectMeta[projectPath] || {}), ...patch };
  for (const k of Object.keys(next)) if (next[k] == null || next[k] === '') delete next[k];
  if (Object.keys(next).length) cfg.projectMeta[projectPath] = next;
  else delete cfg.projectMeta[projectPath];
}

ipcMain.handle('projects:list', () => {
  const cfg = loadConfig();
  const meta = cfg.projectMeta || {};
  // Preserva a ordem salva no config.json (definida pelo drag-and-drop do rail).
  const existing = cfg.projects.filter((p) => {
    if (isRemote(p)) return true;
    try {
      return fs.statSync(p).isDirectory();
    } catch {
      return false;
    }
  });
  const views = existing.map((p) => {
    // Projeto remoto (SSH): nome do perfil, sem preview local, com status de conexão.
    if (isRemote(p)) {
      const hk = hostKey(p);
      const prof = (cfg.remotes && cfg.remotes[hk]) || {};
      const parsed = parseSshUri(p) || {};
      const mr = meta[p] || {};
      return {
        // "Nome" das Configurações (projectMeta) vence o rótulo do perfil e o user@host.
        name: mr.name || prof.label || `${parsed.user}@${parsed.host}`,
        path: p,
        hasPkg: false,
        running: false,
        previewType: null,
        autoStart: true,
        icon: mr.icon || null,
        color: mr.color || null,
        remote: true,
        status: connections.status(hk),
      };
    }
    let hasPkg = false;
    try {
      fs.accessSync(path.join(p, 'package.json'));
      hasPkg = true;
    } catch {}
    const m = meta[p] || {};
    const run = runConfigFor(p, cfg);
    return {
      name: m.name || path.basename(p),
      path: p,
      hasPkg,
      running: runningServers.has(p),
      // Comando escrito pela pessoa vence a deteccao: uma pasta sem package.json e sem PHP
      // e servivel quando ela mesma disse o que roda ali.
      previewType: runCommand.isCustom(run) ? 'custom' : phpRuntime.detectProjectType(p),
      autoStart: run.autoStart, // abrir o Preview sozinho ao entrar no projeto
      // App Electron (ex.: o próprio Carcará): o Preview não sobe sozinho e mostra os
      // scripts em botões. null em site comum ou com comando personalizado.
      electron: hasPkg ? electronInfoFor(p, run) : null,
      icon: m.icon || findFavicon(p), // imagem escolhida à mão vence o favicon
      color: m.color || null, // null → o rail usa colorFor(name)
      remote: false,
    };
  });
  // Reconcilia o layout (ordem + pastas) contra os projetos que realmente existem
  // (locais no disco + remotos). Auto-heal: se mudou, persiste.
  const rail = reconcileRail(
    cfg.rail,
    views.map((v) => v.path),
  );
  if (JSON.stringify(rail) !== JSON.stringify(cfg.rail || [])) {
    cfg.rail = rail;
    saveConfig(cfg);
  }
  return { projects: views, rail };
});

// Renomeia o rótulo do projeto no rail (não mexe na pasta). Nome vazio volta ao basename.
// Teto de 256 caracteres (o input do modal já segura; aqui é a rede de segurança).
ipcMain.handle('projects:rename', (evt, { projectPath, name }) => {
  const cfg = loadConfig();
  setProjectMeta(cfg, projectPath, {
    name:
      String(name || '')
        .trim()
        .slice(0, 256) || null,
  });
  saveConfig(cfg);
  return { ok: true };
});

// Cor do avatar do projeto (string CSS, ex.: "#3b82f6"). Vazio volta à cor automática.
ipcMain.handle('projects:setColor', (evt, { projectPath, color }) => {
  const cfg = loadConfig();
  setProjectMeta(cfg, projectPath, { color: color ? String(color) : null });
  saveConfig(cfg);
  return { ok: true };
});

// Ícone do projeto a partir de uma imagem enviada pelo usuário (data URL). O picker
// e o FileReader vivem no renderer; aqui só validamos o tamanho e persistimos. Vazio
// remove a imagem (volta ao favicon auto-detectado).
ipcMain.handle('projects:setIcon', (evt, { projectPath, dataUrl }) => {
  const cfg = loadConfig();
  if (dataUrl) {
    if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/')) return { ok: false };
    if (dataUrl.length > 3 * 1024 * 1024) return { ok: false, error: 'too_large' }; // ~2MB de imagem
    setProjectMeta(cfg, projectPath, { icon: dataUrl });
  } else {
    setProjectMeta(cfg, projectPath, { icon: null });
  }
  saveConfig(cfg);
  return { ok: true };
});

// Restaura o padrão: apaga todos os overrides (nome, cor e ícone) do projeto.
ipcMain.handle('projects:resetCustom', (evt, { projectPath }) => {
  const cfg = loadConfig();
  if (cfg.projectMeta) {
    delete cfg.projectMeta[projectPath];
    saveConfig(cfg);
  }
  return { ok: true };
});

// ---------- Código: árvore de arquivos e leitura ----------
const IGNORE_DIRS = new Set([
  'node_modules',
  '.git',
  'dist',
  'build',
  '.next',
  '.astro',
  '.cache',
  '.turbo',
  '.output',
  '.vercel',
  '.svelte-kit',
  'coverage',
  '.parcel-cache',
]);
const BINARY_EXT = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.webp',
  '.ico',
  '.bmp',
  '.avif',
  '.woff',
  '.woff2',
  '.ttf',
  '.otf',
  '.eot',
  '.zip',
  '.gz',
  '.tgz',
  '.rar',
  '.7z',
  '.node',
  '.exe',
  '.dll',
  '.so',
  '.dylib',
  '.wasm',
  '.class',
  '.jar',
]);

ipcMain.handle('fs:dir', async (evt, { dirPath }) => {
  if (isRemote(dirPath)) {
    try {
      return await remoteFs.listDir(dirPath);
    } catch {
      return [];
    }
  }
  let ents = [];
  try {
    ents = fs.readdirSync(dirPath, { withFileTypes: true });
  } catch {
    return [];
  }
  const list = ents
    .filter((en) => !(en.isDirectory() && IGNORE_DIRS.has(en.name)))
    .map((en) => {
      const p = path.join(dirPath, en.name);
      // Link simbólico/junction: o Dirent reporta isDirectory()=false. Resolve o alvo
      // (seguindo o link) só pra saber se aponta pra pasta — e marca isLink pra UI deixar
      // claro e abrir no Explorador em vez de tentar expandir/abrir como arquivo.
      const isLink = en.isSymbolicLink();
      let isDir = en.isDirectory();
      if (isLink) {
        try {
          isDir = fs.statSync(p).isDirectory();
        } catch {
          isDir = false;
        }
      }
      return { name: en.name, path: p, isDir, isLink };
    })
    .sort((a, b) => (a.isDir === b.isDir ? a.name.localeCompare(b.name) : a.isDir ? -1 : 1));
  // Marca o que o git ignora — a árvore pinta em cinza (ver electron/git-ignored.cjs).
  const ignored = await ignoredNames(dirPath, list);
  return list.map((it) => ({ ...it, ignored: ignored.has(it.name) }));
});

// Observa o projeto ativo e avisa o renderer quando algo muda no disco (ex.: o
// Claude cria/remove um arquivo). A árvore então se atualiza sozinha. fs.watch
// recursivo funciona no Windows/macOS. Mantemos só UM watcher (o do projeto em
// foco), trocando quando o projeto muda. Eventos vêm em rajada — debounce de 250ms
// agrupa tudo num único aviso. Ignora ruído de IGNORE_DIRS (node_modules, .git…).
let fsWatcher = null;
let fsWatchedDir = null;
let fsWatchTimer = null;
function closeFsWatcher() {
  if (fsWatcher) {
    try {
      fsWatcher.close();
    } catch {}
    fsWatcher = null;
  }
  if (fsWatchTimer) {
    clearTimeout(fsWatchTimer);
    fsWatchTimer = null;
  }
  fsWatchedDir = null;
}
ipcMain.handle('fs:watch', (evt, { dirPath }) => {
  if (isRemote(dirPath)) return { ok: true }; // sem watch remoto por ora
  if (dirPath === fsWatchedDir) return { ok: true };
  closeFsWatcher();
  if (!dirPath) return { ok: true };
  try {
    fsWatcher = fs.watch(dirPath, { recursive: true }, (_type, filename) => {
      // filename é relativo ao dirPath; ignora mudanças dentro de pastas ruidosas.
      if (filename) {
        const first = String(filename).split(/[\\/]/)[0];
        if (IGNORE_DIRS.has(first)) return;
      }
      if (fsWatchTimer) clearTimeout(fsWatchTimer);
      fsWatchTimer = setTimeout(() => {
        fsWatchTimer = null;
        safeSend('fs:changed', { dirPath });
      }, 250);
    });
    fsWatchedDir = dirPath;
    return { ok: true };
  } catch (err) {
    return { error: String(err) };
  }
});

// Subsequência fuzzy (estilo "quick open" do VS Code): todos os caracteres da
// query aparecem na ordem dentro do texto. Pontua mais quando os caracteres ficam
// grudados (streak). Devolve null quando não casa.
function subseqScore(q, text) {
  let ti = 0,
    score = 0,
    streak = 0;
  for (let qi = 0; qi < q.length; qi++) {
    const found = text.indexOf(q[qi], ti);
    if (found === -1) return null;
    if (found === ti) {
      streak++;
      score += 1 + streak;
    } else {
      streak = 0;
      score += 1;
    }
    ti = found + 1;
  }
  return score;
}

// Busca recursiva de arquivos pra barra de pesquisa da árvore. Caminha o projeto
// (ignorando IGNORE_DIRS), casa por subsequência fuzzy e ranqueia — casar no nome
// do arquivo vale muito mais que casar só no caminho. Limita visita e resultados
// pra não travar em projetos grandes.
ipcMain.handle('fs:search', (evt, { root, query, limit = 200 }) => {
  if (isRemote(root)) return []; // busca remota fica pra depois
  const q = String(query || '')
    .trim()
    .toLowerCase();
  if (!q) return [];
  const out = [];
  const MAX_VISIT = 50000;
  let visited = 0;
  const walk = (dir) => {
    if (visited > MAX_VISIT) return;
    let ents;
    try {
      ents = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const en of ents) {
      if (visited > MAX_VISIT) return;
      visited++;
      const full = path.join(dir, en.name);
      if (en.isDirectory()) {
        if (!IGNORE_DIRS.has(en.name)) walk(full);
        continue;
      }
      const rel = path.relative(root, full);
      const nameScore = subseqScore(q, en.name.toLowerCase());
      const score = nameScore != null ? nameScore + 1000 : subseqScore(q, rel.toLowerCase());
      if (score != null) out.push({ name: en.name, path: full, rel, score });
    }
  };
  walk(root);
  out.sort((a, b) => b.score - a.score || a.rel.length - b.rel.length);
  return out.slice(0, limit).map(({ score, ...r }) => r);
});

const IMAGE_EXT = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.webp',
  '.avif',
  '.bmp',
  '.ico',
  '.svg',
]);

// ---------- Leitura de planilhas (.xlsx/.xlsm) com estilos, pro XlsxViewer ----------
// O render é paginado (o renderer pede ~150 linhas por vez via 'xlsx:rows'), então
// mostramos TODAS as linhas até este teto de segurança — não cortamos mais em 2000.
const XLSX_MAX_ROWS = 100000;
const XLSX_MAX_COLS = 100;
const XLSX_CHUNK_MAX = 500; // teto de linhas por requisição de página
// CSV acima disso abre só na grade (read-only, paginada). Editar como texto exigiria
// segurar o arquivo inteiro na memória do CodeMirror, então abaixo do teto vai pro
// editor (texto) e acima vai direto pra planilha — que escala via paginação.
const CSV_TEXT_MAX = 2 * 1024 * 1024;

// Cor do ExcelJS -> CSS. Só trata ARGB direto (FFRRGGBB); theme/indexed caem pro null
// (herdam o tema do app), o que é suficiente pra um preview.
function argbToCss(color) {
  if (!color || !color.argb || typeof color.argb !== 'string') return null;
  const argb = color.argb.padStart(8, 'F');
  const a = parseInt(argb.slice(0, 2), 16);
  const rgb = argb.slice(2);
  if (a >= 255) return '#' + rgb;
  return `rgba(${parseInt(rgb.slice(0, 2), 16)}, ${parseInt(rgb.slice(2, 4), 16)}, ${parseInt(rgb.slice(4, 6), 16)}, ${(a / 255).toFixed(3)})`;
}

// Extrai só o que o viewer usa do estilo de uma célula. Devolve undefined quando não
// há nada (mantém o JSON enxuto).
function cellStyle(cell) {
  const s = {};
  const fill = cell.fill;
  if (fill && fill.type === 'pattern' && fill.pattern === 'solid') {
    const bg = argbToCss(fill.fgColor);
    if (bg) s.bg = bg;
  }
  const f = cell.font;
  if (f) {
    if (f.bold) s.b = 1;
    if (f.italic) s.i = 1;
    if (f.underline) s.u = 1;
    const fc = argbToCss(f.color);
    if (fc) s.c = fc;
    if (f.size) s.fs = f.size;
  }
  const al = cell.alignment;
  if (al) {
    if (al.horizontal) s.ta = al.horizontal;
    if (al.vertical) s.va = al.vertical;
    if (al.wrapText) s.wrap = 1;
  }
  return Object.keys(s).length ? s : undefined;
}

// Letra de coluna do Excel ('A','AB') -> índice 1-based.
function colToNum(letters) {
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n;
}
// 'A1' -> { c, r }. 'B2:D5' -> { c, r, cs, rs } pelo bloco.
function parseMerge(range) {
  const [a, b] = range.split(':');
  const ma = a.match(/^([A-Z]+)(\d+)$/i);
  if (!ma) return null;
  const c1 = colToNum(ma[1].toUpperCase()),
    r1 = Number(ma[2]);
  if (!b) return { c: c1, r: r1, cs: 1, rs: 1 };
  const mb = b.match(/^([A-Z]+)(\d+)$/i);
  if (!mb) return { c: c1, r: r1, cs: 1, rs: 1 };
  const c2 = colToNum(mb[1].toUpperCase()),
    r2 = Number(mb[2]);
  return { c: c1, r: r1, cs: c2 - c1 + 1, rs: r2 - r1 + 1 };
}

// Metadados de uma planilha (sem as linhas): nome, larguras, totais e mapa de merges.
// O mapa de merges fica só no main (não-serializável e pesado); o renderer recebe os
// spans já anexados por célula nas faixas de linha.
function buildXlsxSheetMeta(ws) {
  const nCols = Math.min(ws.columnCount || 0, XLSX_MAX_COLS);
  const totalRows = ws.rowCount || 0;
  const shownRows = Math.min(totalRows, XLSX_MAX_ROWS);
  // Merges -> mapa "r:c" do master -> {cs, rs}.
  const mergeMap = new Map();
  const rawMerges = Array.isArray(ws.model && ws.model.merges) ? ws.model.merges : [];
  for (const range of rawMerges) {
    const m = parseMerge(range);
    if (m && (m.cs > 1 || m.rs > 1)) mergeMap.set(m.r + ':' + m.c, { cs: m.cs, rs: m.rs });
  }
  // Larguras de coluna (em "caracteres" do Excel ~ 7px). Default ~8.43.
  const cols = [];
  for (let c = 1; c <= nCols; c++) {
    const w = ws.getColumn(c).width;
    cols.push(Math.round((w || 8.43) * 7) + 8);
  }
  return {
    name: ws.name,
    cols,
    mergeMap,
    totalRows,
    totalCols: ws.columnCount || 0,
    shownRows,
    shownCols: nCols,
    truncated: totalRows > XLSX_MAX_ROWS || (ws.columnCount || 0) > XLSX_MAX_COLS,
  };
}

// Fatia uma faixa de linhas [start, start+count) de uma worksheet já parseada, com
// estilos e spans. Esparso: células vazias sem estilo são omitidas (payload enxuto).
function sliceXlsxRows(ws, meta, start, count) {
  const nCols = meta.shownCols;
  const end = Math.min(start + count - 1, meta.shownRows);
  const rows = [];
  for (let r = start; r <= end; r++) {
    const row = ws.getRow(r);
    const cells = [];
    for (let c = 1; c <= nCols; c++) {
      const cell = row.getCell(c);
      // Célula coberta por um merge (não-master): não renderiza; o master faz o span.
      if (cell.isMerged && cell.master && cell.master.address !== cell.address) continue;
      const text = cell.text != null ? String(cell.text) : '';
      const st = cellStyle(cell);
      const span = meta.mergeMap.get(r + ':' + c);
      // Vazia, sem estilo e sem merge: omite (o renderer desenha célula vazia por posição).
      if (text === '' && !st && !span) continue;
      const entry = { c, t: text };
      if (st) entry.s = st;
      if (span) {
        if (span.cs > 1) entry.cs = span.cs;
        if (span.rs > 1) entry.rs = span.rs;
      }
      cells.push(entry);
    }
    if (cells.length) rows.push({ r, h: row.height ? Math.round(row.height * 1.33) : null, cells });
  }
  return rows;
}

// ----- Formato antigo (.xls / BIFF) via SheetJS: SÓ valores (o formato guarda pouco
// estilo e a engine community quase não o expõe). Reaproveita o mesmo modelo do .xlsx. -----
function buildXlsSheetMeta(ws, name) {
  const XLSX = require('xlsx');
  if (!ws || !ws['!ref']) {
    return {
      name,
      cols: [],
      mergeMap: new Map(),
      totalRows: 0,
      totalCols: 0,
      shownRows: 0,
      shownCols: 0,
      truncated: false,
    };
  }
  const range = XLSX.utils.decode_range(ws['!ref']);
  const totalRows = range.e.r + 1;
  const totalCols = range.e.c + 1;
  const nCols = Math.min(totalCols, XLSX_MAX_COLS);
  // Merges (0-based) -> mapa "r:c" do master (1-based) -> {cs, rs}.
  const mergeMap = new Map();
  for (const m of ws['!merges'] || []) {
    const cs = m.e.c - m.s.c + 1,
      rs = m.e.r - m.s.r + 1;
    if (cs > 1 || rs > 1) mergeMap.set(m.s.r + 1 + ':' + (m.s.c + 1), { cs, rs });
  }
  // Larguras: !cols traz wpx/wch quando existe; senão usa o default.
  const cols = [];
  const wc = ws['!cols'] || [];
  for (let c = 0; c < nCols; c++) {
    const spec = wc[c];
    const w = spec ? spec.wpx || (spec.wch ? spec.wch * 7 : 0) : 0;
    cols.push((w ? Math.round(w) : Math.round(8.43 * 7)) + 8);
  }
  return {
    name,
    cols,
    mergeMap,
    totalRows,
    totalCols,
    shownRows: Math.min(totalRows, XLSX_MAX_ROWS),
    shownCols: nCols,
    truncated: totalRows > XLSX_MAX_ROWS || totalCols > XLSX_MAX_COLS,
  };
}

function sliceXlsRows(ws, meta, start, count) {
  const XLSX = require('xlsx');
  const nCols = meta.shownCols;
  const end = Math.min(start + count - 1, meta.shownRows);
  const rows = [];
  for (let r = start; r <= end; r++) {
    const cells = [];
    for (let c = 1; c <= nCols; c++) {
      const cell = ws[XLSX.utils.encode_cell({ r: r - 1, c: c - 1 })];
      const span = meta.mergeMap.get(r + ':' + c);
      // w = texto formatado; v = valor cru. Sem estilo no .xls.
      const text = cell
        ? cell.w != null
          ? String(cell.w)
          : cell.v != null
            ? String(cell.v)
            : ''
        : '';
      if (text === '' && !span) continue;
      const entry = { c, t: text };
      if (span) {
        if (span.cs > 1) entry.cs = span.cs;
        if (span.rs > 1) entry.rs = span.rs;
      }
      cells.push(entry);
    }
    if (cells.length) rows.push({ r, h: null, cells });
  }
  return rows;
}

// Cache LRU de workbooks parseados (no main), pra paginar linhas sem reabrir o arquivo
// a cada scroll. Chaveado por caminho + mtime (re-parseia sozinho se o arquivo mudar).
const xlsxCache = new Map(); // filePath -> { mtimeMs, kind, wb, sheets: meta[] }
const XLSX_CACHE_MAX = 4;

function parseXlsLegacy(filePath, mtimeMs) {
  const XLSX = require('xlsx');
  const wb = XLSX.read(fs.readFileSync(filePath), {
    type: 'buffer',
    cellStyles: false,
    cellDates: true,
  });
  return {
    mtimeMs,
    kind: 'xls',
    wb,
    sheets: wb.SheetNames.map((nm) => buildXlsSheetMeta(wb.Sheets[nm], nm)),
  };
}

// CSV/TSV: reaproveita o mesmo modelo "só valores" do .xls; as linhas são fatiadas sob
// demanda pelo mesmo sliceXlsRows. O parse (encoding + SheetJS raw) mora no csv-core,
// compartilhado com o smoke (scripts/csv-smoke.cjs).
function parseCsv(filePath, mtimeMs) {
  const { parseCsvBuffer } = require('./electron/csv-core.cjs');
  const wb = parseCsvBuffer(fs.readFileSync(filePath));
  const name = wb.SheetNames[0];
  const ws = name ? wb.Sheets[name] : null;
  return { mtimeMs, kind: 'csv', wb, sheets: [buildXlsSheetMeta(ws, name || 'CSV')] };
}

async function parseXlsxModern(filePath, mtimeMs) {
  const ExcelJS = require('exceljs');
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(filePath);
  return { mtimeMs, kind: 'xlsx', wb, sheets: wb.worksheets.map(buildXlsxSheetMeta) };
}

// Abre (ou reusa do cache) uma planilha, escolhendo a engine pelo formato.
async function openSpreadsheet(filePath) {
  const st = fs.statSync(filePath);
  const hit = xlsxCache.get(filePath);
  if (hit && hit.mtimeMs === st.mtimeMs) {
    xlsxCache.delete(filePath);
    xlsxCache.set(filePath, hit); // "toca" a entrada (LRU)
    return hit;
  }
  const ext = path.extname(filePath).toLowerCase();
  const entry =
    ext === '.xls'
      ? parseXlsLegacy(filePath, st.mtimeMs)
      : ext === '.csv' || ext === '.tsv'
        ? parseCsv(filePath, st.mtimeMs)
        : await parseXlsxModern(filePath, st.mtimeMs);
  xlsxCache.set(filePath, entry);
  while (xlsxCache.size > XLSX_CACHE_MAX) xlsxCache.delete(xlsxCache.keys().next().value);
  return entry;
}

// Fatia linhas da aba `idx`, escolhendo o slicer pela engine.
function sliceRows(entry, idx, start, count) {
  const meta = entry.sheets[idx];
  if (!meta) return [];
  if (entry.kind === 'xls' || entry.kind === 'csv') {
    const ws = entry.wb.Sheets[entry.wb.SheetNames[idx]];
    return ws ? sliceXlsRows(ws, meta, start, count) : [];
  }
  const ws = entry.wb.worksheets[idx];
  return ws ? sliceXlsxRows(ws, meta, start, count) : [];
}

// Metadados serializáveis (sem o mergeMap) pro renderer montar cabeçalhos/larguras.
function xlsxMetaForRenderer(entry, filePath) {
  return {
    filePath,
    sheets: entry.sheets.map((m) => ({
      name: m.name,
      cols: m.cols,
      totalRows: m.totalRows,
      totalCols: m.totalCols,
      shownRows: m.shownRows,
      shownCols: m.shownCols,
      truncated: m.truncated,
    })),
  };
}

// "Não é texto editável" -> no remoto abrimos como binário (preview remoto fica pra depois).
function isBinaryExtForRead(ext) {
  if (IMAGE_EXT.has(ext) || BINARY_EXT.has(ext)) return true;
  if (ext === '.pdf' || ext === '.xlsx' || ext === '.xlsm' || ext === '.xls') return true;
  if (mediaCore.mediaKind('x' + ext) || mediaCore.isUnsupportedMedia('x' + ext)) return true;
  return false;
}

ipcMain.handle('fs:read', async (evt, { filePath }) => {
  if (isRemote(filePath)) return remoteFs.readFile(filePath);
  const ext = path.extname(filePath).toLowerCase();
  // Imagens: devolve como data URL pra exibir no visualizador.
  if (IMAGE_EXT.has(ext)) {
    try {
      const st = fs.statSync(filePath);
      if (st.size > 16 * 1024 * 1024) return { error: 'imagem muito grande (>16MB)' };
      return { image: toDataUrl(filePath, fs.readFileSync(filePath)), size: st.size };
    } catch (err) {
      return { error: String(err) };
    }
  }
  // PDF: servido pelo protocolo de streaming (ygc-media://) pro leitor nativo do Chromium.
  // Antes ia como data: URL, mas o PDFium não renderiza PDF via data: dentro de iframe
  // (tela em branco). Com uma URL de verdade + Content-Type application/pdf ele abre.
  if (ext === '.pdf') {
    try {
      const st = fs.statSync(filePath);
      const url = 'ygc-media://local/?p=' + encodeURIComponent(filePath);
      return { pdf: url, size: st.size };
    } catch (err) {
      return { error: String(err) };
    }
  }
  // Planilhas: parse no main (uma vez, com cache) e devolve só os metadados. As linhas
  // vêm sob demanda via 'xlsx:rows' (paginação de ~150 em 150), mantendo payload e
  // memória baixos. .xlsx/.xlsm com estilos (ExcelJS); .xls antigo só valores (SheetJS).
  if (ext === '.xlsx' || ext === '.xlsm' || ext === '.xls') {
    try {
      const st = fs.statSync(filePath);
      if (st.size > 25 * 1024 * 1024)
        return { error: 'planilha muito grande (>25MB) pra pré-visualizar' };
      const entry = await openSpreadsheet(filePath);
      return { xlsx: xlsxMetaForRenderer(entry, filePath) };
    } catch (err) {
      return { error: 'Não foi possível ler a planilha: ' + ((err && err.message) || String(err)) };
    }
  }
  // CSV/TSV: pequenos abrem como texto editável (CodeMirror) com botão pra virar grade;
  // grandes (acima do teto, pesados pra editar como texto) abrem direto na grade
  // read-only, paginada. Ambos parseados sob demanda e cacheados como planilha.
  if (ext === '.csv' || ext === '.tsv') {
    try {
      const st = fs.statSync(filePath);
      if (st.size > CSV_TEXT_MAX) {
        const entry = await openSpreadsheet(filePath);
        return { xlsx: xlsxMetaForRenderer(entry, filePath), csvLarge: true };
      }
      return { content: fs.readFileSync(filePath, 'utf8'), csv: true };
    } catch (err) {
      return { error: 'Não foi possível ler o CSV: ' + ((err && err.message) || String(err)) };
    }
  }
  // Áudio/vídeo web-native: servidos pelo protocolo de streaming (ygc-media://) com Range/seek.
  const mkind = mediaCore.mediaKind(filePath);
  if (mkind) {
    try {
      const st = fs.statSync(filePath);
      const url = 'ygc-media://local/?p=' + encodeURIComponent(filePath);
      return { [mkind]: url, mime: mediaCore.mimeForMedia(filePath), size: st.size };
    } catch (err) {
      return { error: String(err) };
    }
  }
  // Formatos de mídia que o Chromium não decodifica: aviso claro em vez de tela preta.
  if (mediaCore.isUnsupportedMedia(filePath)) return { unsupportedMedia: true };
  if (BINARY_EXT.has(ext)) return { binary: true };
  try {
    const st = fs.statSync(filePath);
    if (st.size > 1024 * 1024) return { error: 'arquivo muito grande (>1MB) pra exibir' };
    return { content: fs.readFileSync(filePath, 'utf8') };
  } catch (err) {
    return { error: String(err) };
  }
});

// Página de linhas de uma planilha (sob demanda, pro XlsxViewer ir carregando aos
// poucos). `sheet` é o índice 0-based; `start` é 1-based; devolve linhas esparsas.
ipcMain.handle('xlsx:rows', async (evt, { filePath, sheet, start, count }) => {
  try {
    const entry = await openSpreadsheet(filePath);
    const idx = Number(sheet) || 0;
    const n = Math.max(1, Math.min(Number(count) || 150, XLSX_CHUNK_MAX));
    const s = Math.max(1, Number(start) || 1);
    return { rows: sliceRows(entry, idx, s, n) };
  } catch (err) {
    return { error: String(err) };
  }
});

// Meta da grade de um CSV sob demanda: usado quando o usuário clica "Ver como
// planilha" num CSV que abriu como texto. As linhas seguem vindo do 'xlsx:rows'.
ipcMain.handle('csv:grid', async (evt, { filePath }) => {
  try {
    const entry = await openSpreadsheet(filePath);
    return { xlsx: xlsxMetaForRenderer(entry, filePath) };
  } catch (err) {
    return { error: 'Não foi possível ler o CSV: ' + ((err && err.message) || String(err)) };
  }
});

ipcMain.handle('fs:write', (evt, { filePath, content }) => {
  if (isRemote(filePath)) return remoteFs.writeFile(filePath, content);
  try {
    fs.writeFileSync(filePath, content, 'utf8');
    return { ok: true };
  } catch (err) {
    return { error: String(err) };
  }
});

// Arrastar um arquivo da árvore PRA FORA (outro app / site). Precisa de um ícone.
let DRAG_ICON = null;
function dragIcon() {
  if (DRAG_ICON) return DRAG_ICON;
  try {
    const img = nativeImage.createFromPath(APP_ICON);
    if (img && !img.isEmpty()) {
      DRAG_ICON = img.resize({ width: 28, height: 28 });
      return DRAG_ICON;
    }
  } catch {}
  // Fallback: ícone genérico 16x16 (PNG embutido) pra não quebrar o startDrag.
  DRAG_ICON = nativeImage.createFromDataURL(
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAAS0lEQVR4nO3OMQ0AIBDAwIfMv2YkIO0MM3T8z1RVe2Z2dvfMzCQBAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAB4HFM5AYG3M2tCAAAAAElFTkSuQmCC',
  );
  return DRAG_ICON;
}
ipcMain.on('drag:start', (evt, filePath) => {
  try {
    evt.sender.startDrag({ file: filePath, icon: dragIcon() });
  } catch {}
});

// Abre uma URL no navegador padrão do sistema (sem lock-in: o usuário escolhe).
// Só http/https/mailto — evita abrir esquemas perigosos (file:, etc.) por engano.
ipcMain.handle('shell:openExternal', async (evt, { url }) => {
  try {
    const u = String(url || '').trim();
    if (!/^(https?|mailto):/i.test(u)) return { error: 'URL inválida' };
    await shell.openExternal(u);
    return { ok: true };
  } catch (err) {
    return { error: String(err) };
  }
});

// Traz a janela pra frente. Usado quando um arquivo externo (Chrome/Explorador) é
// arrastado pro app: o renderer avisa no primeiro dragenter e a janela sobe/foca,
// pra o usuário conseguir soltar mesmo que ela estivesse minimizada/atrás.
ipcMain.on('window:focus', () => {
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  }
});

// ---------- Operações do menu de contexto (botão direito) ----------
ipcMain.handle('fs:reveal', (evt, { targetPath }) => {
  try {
    shell.showItemInFolder(targetPath);
    return { ok: true };
  } catch (err) {
    return { error: String(err) };
  }
});

// Delete = manda pra Lixeira (reversível), nunca apaga de vez.
ipcMain.handle('fs:trash', async (evt, { targetPath }) => {
  if (isRemote(targetPath)) return remoteFs.remove(targetPath);
  try {
    await shell.trashItem(targetPath);
    return { ok: true };
  } catch (err) {
    return { error: String(err) };
  }
});

ipcMain.handle('fs:rename', (evt, { targetPath, newName }) => {
  if (isRemote(targetPath)) return remoteFs.rename(targetPath, newName);
  try {
    const name = String(newName || '').trim();
    if (!name || name.includes('/') || name.includes('\\')) return { error: 'nome inválido' };
    const dest = path.join(path.dirname(targetPath), name);
    if (fs.existsSync(dest)) return { error: 'já existe um item com esse nome' };
    fs.renameSync(targetPath, dest);
    return { ok: true, path: dest };
  } catch (err) {
    return { error: String(err) };
  }
});

// Cria um arquivo vazio ou uma pasta dentro de `destDir`. Usado pelo "Novo arquivo /
// Nova pasta" do menu de contexto da árvore.
ipcMain.handle('fs:create', (evt, { destDir, name, isDir }) => {
  if (isRemote(destDir)) {
    const clean = String(name || '').trim();
    if (!clean || clean.includes('/') || clean.includes('\\')) return { error: 'nome inválido' };
    const pr = parseSshUri(destDir);
    const childUri = buildSshUri({
      user: pr.user,
      host: pr.host,
      port: pr.port,
      remoteDir: require('path').posix.join(pr.remoteDir, clean),
    });
    return isDir ? remoteFs.mkdir(childUri) : remoteFs.createFile(childUri);
  }
  try {
    const clean = String(name || '').trim();
    if (!clean || clean.includes('/') || clean.includes('\\')) return { error: 'nome inválido' };
    const dest = path.join(destDir, clean);
    if (fs.existsSync(dest)) return { error: 'já existe um item com esse nome' };
    if (isDir) fs.mkdirSync(dest, { recursive: true });
    else fs.writeFileSync(dest, '', 'utf8');
    return { ok: true, path: dest };
  } catch (err) {
    return { error: String(err) };
  }
});

ipcMain.handle('clip:write', (evt, { text }) => {
  try {
    clipboard.writeText(String(text));
    return { ok: true };
  } catch (err) {
    return { error: String(err) };
  }
});

ipcMain.handle('clip:read', () => {
  try {
    return { text: clipboard.readText() };
  } catch {
    return { text: '' };
  }
});

// Print do preview: captura o <webview> (inteiro ou um recorte) e joga a imagem no
// clipboard. `rect` null = viewport visível inteiro; senão { x, y, width, height } em
// DIP relativo ao topo-esquerda do webview (mesma unidade do getBoundingClientRect).
ipcMain.handle('preview:capture', async (evt, { webContentsId, rect, toClipboard = true }) => {
  try {
    const wc = webContents.fromId(webContentsId);
    if (!wc) return { error: 'no-webcontents' };
    const img = await wc.capturePage(rect || undefined);
    if (!img || img.isEmpty()) return { error: 'empty' };
    const size = img.getSize();
    if (toClipboard) {
      clipboard.writeImage(img);
      return { ok: true, width: size.width, height: size.height };
    }
    return { ok: true, dataURL: img.toDataURL(), width: size.width, height: size.height };
  } catch (err) {
    return { error: String(err) };
  }
});

// Copia uma imagem já pronta (dataURL PNG) pro clipboard — usada pelo anotador do print,
// que devolve a versão marcada da captura em vez da imagem crua.
ipcMain.handle('clip:writeImage', (evt, { dataURL }) => {
  try {
    const img = nativeImage.createFromDataURL(dataURL);
    if (!img || img.isEmpty()) return { error: 'empty' };
    clipboard.writeImage(img);
    return { ok: true };
  } catch (err) {
    return { error: String(err) };
  }
});

function uniqueDest(destDir, base) {
  const ext = path.extname(base);
  const stem = base.slice(0, base.length - ext.length);
  let candidate = path.join(destDir, base);
  let i = 1;
  while (fs.existsSync(candidate)) {
    candidate = path.join(destDir, `${stem} copy${i > 1 ? ' ' + i : ''}${ext}`);
    i++;
  }
  return candidate;
}

// Paste: move (cut) ou copia (copy) o item para uma pasta de destino.
ipcMain.handle('fs:paste', async (evt, { srcPath, destDir, move }) => {
  // UPLOAD: arquivo LOCAL solto numa pasta REMOTA -> envia via SFTP. (Origem remota ou
  // pasta ficam pra depois; aqui é só o "arrastar um arquivo do PC pra dentro".)
  if (isRemote(destDir) && !isRemote(srcPath)) {
    try {
      const st = fs.statSync(srcPath);
      if (st.isDirectory()) return { error: 'enviar pasta pro remoto ainda não é suportado' };
      const buf = fs.readFileSync(srcPath);
      const pr = parseSshUri(destDir);
      const childUri = buildSshUri({
        user: pr.user,
        host: pr.host,
        port: pr.port,
        remoteDir: path.posix.join(pr.remoteDir, path.basename(srcPath)),
      });
      const r = await remoteFs.writeFile(childUri, buf); // writeFile aceita Buffer (binário ok)
      return r && r.error ? r : { ok: true, path: childUri };
    } catch (err) {
      return { error: String(err) };
    }
  }
  try {
    if (!fs.existsSync(srcPath)) return { error: 'origem não existe' };
    const base = path.basename(srcPath);
    const sameDir = path.resolve(path.dirname(srcPath)) === path.resolve(destDir);
    let dest = path.join(destDir, base);
    if ((sameDir && !move) || fs.existsSync(dest)) dest = uniqueDest(destDir, base);
    // não deixa colar uma pasta dentro dela mesma
    if (path.resolve(dest).startsWith(path.resolve(srcPath) + path.sep))
      return { error: 'destino inválido' };
    if (move) {
      try {
        fs.renameSync(srcPath, dest);
      } catch (e) {
        if (e.code === 'EXDEV') {
          fs.cpSync(srcPath, dest, { recursive: true });
          fs.rmSync(srcPath, { recursive: true, force: true });
        } else throw e;
      }
    } else {
      fs.cpSync(srcPath, dest, { recursive: true });
    }
    return { ok: true, path: dest };
  } catch (err) {
    return { error: String(err) };
  }
});

// ---------- Terminal (Claude Code de verdade, via node-pty) ----------

// Ambiente que FORÇA a assinatura (sem chave de API) e limpa a flag do Electron.
function cleanEnv() {
  const env = { ...process.env };
  delete env.ANTHROPIC_API_KEY;
  delete env.ANTHROPIC_AUTH_TOKEN;
  delete env.ELECTRON_RUN_AS_NODE;
  return env;
}

// Deriva o bash do Git a partir do git.exe no PATH (<raiz do Git>\bin\bash.exe). Necessário
// porque o Git Bash é `probeOnly` (não caímos no `where bash.exe`, que casaria com o launcher
// do WSL em System32). Devolve o caminho ou null.
async function gitBashProbe(pexec, finder) {
  try {
    const { stdout } = await pexec(finder, ['git.exe']);
    const gitExe = String(stdout || '')
      .trim()
      .split(/\r?\n/)[0]
      .trim();
    if (gitExe) return path.join(path.resolve(path.dirname(gitExe), '..'), 'bin', 'bash.exe');
  } catch {}
  return null;
}

// Detecta quais shells candidatos (platform.shellChoicesFor) estão INSTALADOS: sonda os
// caminhos extras (`probe`) e, se não for `probeOnly`, o PATH (`where`/`which`); candidatos
// com `verify` só entram se o comando de verificação sair 0 com saída não-vazia (ex.: WSL
// só aparece se houver distro). Assíncrono e em paralelo — não bloqueia o processo main.
// Memoiza a PROMISE (shells não mudam na sessão; `shell:rescan` limpa). [{ id,label,cmd,loginArgs }].
let _shellsPromise = null;
function detectShells() {
  if (_shellsPromise) return _shellsPromise;
  const { execFile } = require('child_process');
  const { promisify } = require('util');
  const pexec = promisify(execFile);
  const finder = platform.whichCmdFor();
  _shellsPromise = Promise.all(
    platform.shellChoicesFor().map(async (c) => {
      const probes = [...(c.probe || [])];
      if (c.id === 'gitbash') {
        const derived = await gitBashProbe(pexec, finder);
        if (derived) probes.push(derived);
      }
      let resolved = null;
      for (const p of probes) {
        try {
          if (fs.existsSync(p)) {
            resolved = p;
            break;
          }
        } catch {}
      }
      if (!resolved && !c.probeOnly) {
        try {
          const { stdout } = await pexec(finder, [c.cmd]);
          const r = String(stdout || '')
            .trim()
            .split(/\r?\n/)[0]
            .trim();
          if (r) resolved = r;
        } catch {}
      }
      if (!resolved) return null;
      if (c.verify) {
        try {
          const { stdout } = await pexec(resolved, c.verify);
          // -l -q sai em UTF-16 com NULs; tira NULs antes de checar "não-vazio".
          if (
            !String(stdout || '')
              .replace(/\0/g, '')
              .trim()
          )
            return null;
        } catch {
          return null;
        }
      }
      return { id: c.id, label: c.label, cmd: resolved, loginArgs: c.loginArgs || [] };
    }),
  ).then((list) => list.filter(Boolean));
  return _shellsPromise;
}

// Resolve o shell escolhido nas Configurações (cfg.shell) para o par {shell, shellArgs}.
// 'auto'/ausente/indisponível cai no shell do SO (comportamento antigo).
async function resolveLocalShell() {
  const pref = loadConfig().shell || 'auto';
  if (pref !== 'auto') {
    const found = (await detectShells()).find((s) => s.id === pref);
    if (found) return { shell: found.cmd, shellArgs: found.loginArgs };
  }
  return { shell: platform.shellFor(), shellArgs: platform.loginArgsFor() };
}

// Escolhe o transporte da sessão: node-pty local ou canal ssh2 remoto.
async function makeTransport(projectPath, cols, rows) {
  if (!isRemote(projectPath)) {
    let pty;
    try {
      pty = ptyLib || (ptyLib = require('node-pty'));
    } catch (e) {
      throw new Error('node-pty não carregou: ' + e.message);
    }
    const { shell, shellArgs } = await resolveLocalShell();
    return new LocalPty({
      ptyLib: pty,
      shell,
      shellArgs,
      env: cleanEnv(),
      cwd: projectPath,
      cols,
      rows,
    });
  }
  const client = await connections.connFor(hostKey(projectPath)); // pode lançar (auth/conexão)
  const { remoteDir } = parseSshUri(projectPath);
  return new SshShell(client, { cols, rows, remoteDir });
}

// Onde o Claude Code guarda as configs globais (respeita CLAUDE_CONFIG_DIR).
function claudeSettingsPath() {
  const base = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
  return path.join(base, 'settings.json');
}

// O Claude Code tem o PRÓPRIO tema (chave "theme" no settings.json), independente
// do tema do nosso app. Se o terminal é claro mas o Claude está em "dark", as cores
// (cinzas/esmaecidos pensados p/ fundo escuro) ficam ilegíveis no branco. Aqui a gente
// casa os dois: escreve 'light'/'dark' no settings.json do Claude, preservando o resto.
// Só grava se mudou, pra não tocar o arquivo (e disparar watchers) à toa.
function applyClaudeTheme(theme) {
  const want = theme === 'light' ? 'light' : 'dark';
  try {
    const fp = claudeSettingsPath();
    let cfg = {};
    try {
      cfg = JSON.parse(fs.readFileSync(fp, 'utf8'));
    } catch {
      cfg = {};
    }
    if (cfg && typeof cfg === 'object' && cfg.theme === want) return;
    cfg = cfg && typeof cfg === 'object' ? cfg : {};
    cfg.theme = want;
    fs.mkdirSync(path.dirname(fp), { recursive: true });
    fs.writeFileSync(fp, JSON.stringify(cfg, null, 2));
  } catch {}
}

// ---------- Ponte de CHAT (assistant-ui ↔ CLIs de IA headless) ----------
// ALTERNATIVA ao terminal. Cada IA tem um adapter em chat-cli.cjs (args + parser). Dois
// modelos: 'persistent' (claude: 1 processo, stdin stream-json, vários turnos) e 'perTurn'
// (codex/agy: 1 processo por mensagem). Eventos normalizados vão pro renderer via 'chat:event'.
// cleanEnv() tira a chave de API e força a assinatura; shell:true no Windows resolve o
// binário pelo PATH (mesmo esquema do system:checkTools). Additivo — não toca em term:*.
const chatProcs = new Map(); // persistente: sessionId -> { proc, adapter, buf, alive }
const chatResumeIds = new Map(); // sessionId -> id de retomada (claude session_id / codex thread_id)
const chatTurnProcs = new Map(); // perTurn: sessionId -> processo do turno atual (p/ abort)
const chatSeen = new Set(); // sessionId que já teve ≥1 turno (agy usa --continue)

function chatSpawnOpts(projectPath, withStdin) {
  return {
    cwd: projectPath || process.cwd(),
    env: cleanEnv(),
    shell: process.platform === 'win32',
    stdio: [withStdin ? 'pipe' : 'ignore', 'pipe', 'pipe'],
    windowsHide: true,
  };
}

// Id de retomada da aba no modo chat. O Map é só cache do processo: ao reabrir o app
// ele nasce vazio, então cai no que está PERSISTIDO no config (mesmo campo que o modo
// terminal usa — s.claudeId / s.resume.codex), senão a conversa recomeçava do zero a
// cada abertura, que é o mesmo bug que o terminal tinha.
function chatResumeIdFor(sessionId, projectPath, cli) {
  const cached = chatResumeIds.get(sessionId);
  if (cached) return cached;
  const reader = readerFor(cli);
  if (!reader || !projectPath) return null;
  const saved = reader.getId(getSessionMeta(loadConfig(), projectPath, sessionId));
  if (saved) chatResumeIds.set(sessionId, saved);
  return saved || null;
}

// Repassa as linhas já parseadas pro renderer, capturando o id de retomada quando
// aparece — e GRAVANDO no config, pra sobreviver ao fechar o app.
function emitChatLines(sessionId, projectPath, adapter, lines) {
  for (const line of lines) {
    const s = line.trim();
    if (!s) continue;
    for (const ev of adapter.parseLine(s)) {
      if (ev.sessionId && chatResumeIds.get(sessionId) !== ev.sessionId) {
        chatResumeIds.set(sessionId, ev.sessionId);
        saveHistoryId(projectPath, sessionId, adapter.cli, ev.sessionId);
      }
      safeSend('chat:event', { sessionId, event: ev });
    }
  }
}

// --- Persistente (claude): 1 processo, stdin aberto ---
function spawnPersistentChat(sessionId, projectPath, adapter) {
  const resumeId = chatResumeIdFor(sessionId, projectPath, adapter.cli);
  const proc = spawn(
    adapter.bin,
    adapter.buildArgs({ resumeId }),
    chatSpawnOpts(projectPath, true),
  );
  const entry = { proc, adapter, buf: '', alive: true };
  chatProcs.set(sessionId, entry);
  proc.stdout.on('data', (chunk) => {
    entry.buf += chunk.toString();
    const lines = entry.buf.split('\n');
    entry.buf = lines.pop() || '';
    emitChatLines(sessionId, projectPath, adapter, lines);
  });
  proc.stderr.on('data', (c) =>
    safeSend('chat:event', { sessionId, event: { kind: 'stderr', text: c.toString() } }),
  );
  proc.on('error', (err) => {
    entry.alive = false;
    safeSend('chat:event', {
      sessionId,
      event: { kind: 'error', text: String((err && err.message) || err) },
    });
  });
  proc.on('close', (code) => {
    entry.alive = false;
    if (chatProcs.get(sessionId) === entry) chatProcs.delete(sessionId);
    safeSend('chat:event', { sessionId, event: { kind: 'exit', code } });
  });
  return entry;
}

function ensurePersistentChat(sessionId, projectPath, adapter) {
  const cur = chatProcs.get(sessionId);
  if (cur && cur.alive) return cur;
  return spawnPersistentChat(sessionId, projectPath, adapter);
}

// --- Por turno (codex/agy): 1 processo por mensagem ---
function runChatTurn(sessionId, projectPath, adapter, text) {
  const resumeId = chatResumeIdFor(sessionId, projectPath, adapter.cli);
  const args = adapter.buildArgs({
    resumeId,
    prompt: text,
    hasHistory: chatSeen.has(sessionId),
    yolo: adapter.cli === 'agy' && agyYoloEnabled(),
  });
  const proc = spawn(adapter.bin, args, chatSpawnOpts(projectPath, false));
  chatTurnProcs.set(sessionId, proc);
  let buf = '';
  proc.stdout.on('data', (chunk) => {
    const s = chunk.toString();
    if (adapter.text) {
      safeSend('chat:event', { sessionId, event: { kind: 'text', text: s } }); // texto puro (agy)
    } else {
      buf += s;
      const lines = buf.split('\n');
      buf = lines.pop() || '';
      emitChatLines(sessionId, projectPath, adapter, lines);
    }
  });
  proc.stderr.on('data', (c) =>
    safeSend('chat:event', { sessionId, event: { kind: 'stderr', text: c.toString() } }),
  );
  proc.on('error', (err) => {
    if (chatTurnProcs.get(sessionId) === proc) chatTurnProcs.delete(sessionId);
    safeSend('chat:event', {
      sessionId,
      event: { kind: 'error', text: String((err && err.message) || err) },
    });
  });
  proc.on('close', (code) => {
    if (!adapter.text && buf.trim()) emitChatLines(sessionId, projectPath, adapter, [buf]); // última linha
    if (chatTurnProcs.get(sessionId) === proc) chatTurnProcs.delete(sessionId);
    chatSeen.add(sessionId);
    safeSend('chat:event', { sessionId, event: { kind: 'result', code } });
  });
}

ipcMain.handle('chat:start', (evt, { sessionId, projectPath, cli }) => ({
  ok: true,
  claudeId: chatResumeIdFor(sessionId, projectPath, cli || 'claude'),
}));

ipcMain.handle('chat:send', (evt, { sessionId, projectPath, text, images, cli }) => {
  try {
    const adapter = chatCli.getAdapter(cli || 'claude');
    if (!adapter) return { error: `Chat ainda não suportado para "${cli}".` };
    if (adapter.mode === 'persistent') {
      const e = ensurePersistentChat(sessionId, projectPath, adapter);
      const rid = chatResumeIdFor(sessionId, projectPath, adapter.cli) || '';
      e.proc.stdin.write(adapter.buildInput(text, rid, images));
    } else {
      if (chatTurnProcs.has(sessionId)) return { error: 'Aguarde o turno atual terminar.' };
      runChatTurn(sessionId, projectPath, adapter, text);
    }
    return { ok: true };
  } catch (err) {
    return { error: String((err && err.message) || err) };
  }
});

// Encerra o turno atual matando o processo (o resume no próximo send retoma a conversa).
ipcMain.on('chat:abort', (evt, { sessionId }) => {
  const p = chatProcs.get(sessionId);
  if (p && p.alive) killProc(p.proc);
  const tp = chatTurnProcs.get(sessionId);
  if (tp) killProc(tp);
});

ipcMain.handle('chat:close', (evt, { sessionId }) => {
  const p = chatProcs.get(sessionId);
  if (p) {
    try {
      killProc(p.proc);
    } catch {}
    chatProcs.delete(sessionId);
  }
  const tp = chatTurnProcs.get(sessionId);
  if (tp) {
    try {
      killProc(tp);
    } catch {}
    chatTurnProcs.delete(sessionId);
  }
  return { ok: true };
});

// ── Carcará Code AI (motor OpenCode headless; isolado do chat:*) ────────────
const carcaraPrefixDir = () => path.join(app.getPath('userData'), 'carcara', 'oc');
// Fase 1: provider DIRETO. Prioridade: ARQUIVO ~/.carcara/provider.json (não depende de
// env herdada — o vilão do setup) → env CARCARA_DEV_*/DEEPSEEK_API_KEY → default DeepSeek.
// Editar o arquivo vale na próxima sessão aberta, sem relançar o app. Fase 2 = Edge Function.
const carcaraProviderPath = () => path.join(require('os').homedir(), '.carcara', 'provider.json');
const carcaraProvider = () => {
  let file = {};
  try {
    file = JSON.parse(fs.readFileSync(carcaraProviderPath(), 'utf8'));
  } catch {
    /* sem arquivo → env/default */
  }
  const p = {
    baseUrl: file.baseUrl || process.env.CARCARA_DEV_BASE_URL || 'https://api.deepseek.com',
    apiKey: file.apiKey || process.env.DEEPSEEK_API_KEY || process.env.CARCARA_DEV_KEY || '',
    model: file.model || process.env.CARCARA_DEV_MODEL || 'deepseek-v4-flash',
  };
  console.error(
    '[carcara] provider baseURL=%s model=%s keyLen=%d (fonte: %s)',
    p.baseUrl,
    p.model,
    p.apiKey.length,
    file.baseUrl ? 'arquivo' : 'env/default',
  );
  return p;
};
// guarda o projectPath por sessão pra saber onde cravar checkpoint na aprovação
const carcaraProjects = new Map();

ipcMain.handle('carcara:ensure', async (evt, { sessionId, projectPath }) => {
  try {
    carcaraProjects.set(sessionId, projectPath);
    await carcara.ensure({
      sessionId,
      projectPath,
      prefixDir: carcaraPrefixDir(),
      provider: carcaraProvider(),
      emit: (sid, event) => safeSend('carcara:event', { sessionId: sid, event }),
      onPhase: (msg) =>
        safeSend('carcara:event', { sessionId, event: { kind: 'phase', text: msg } }),
    });
    return { ok: true };
  } catch (err) {
    return { error: String((err && err.message) || err) };
  }
});

ipcMain.handle('carcara:send', async (evt, { sessionId, text, images }) => {
  try {
    await carcara.send({ sessionId, text, images: images || [] });
    return { ok: true };
  } catch (err) {
    return { error: String((err && err.message) || err) };
  }
});

ipcMain.on('carcara:abort', (evt, { sessionId }) => carcara.abort({ sessionId }));

ipcMain.handle('carcara:approve', async (evt, { sessionId, permissionId, ok }) => {
  try {
    if (ok) {
      const projectPath = carcaraProjects.get(sessionId);
      if (projectPath) await checkpointCreate(projectPath, 'Antes da edição da Carcará AI');
    }
    await carcara.approve({ sessionId, permissionId, ok });
    return { ok: true };
  } catch (err) {
    return { error: String((err && err.message) || err) };
  }
});

ipcMain.on('carcara:dispose', (evt, { sessionId }) => {
  carcara.dispose({ sessionId });
  carcaraProjects.delete(sessionId);
});

ipcMain.handle('claude:applyTheme', (evt, { theme }) => {
  applyClaudeTheme(theme);
  return { ok: true };
});

// ---------- Sessões do Claude Code (várias por projeto) ----------
// A lista de sessões vive no config.json (cfg.sessions[projectPath] = [{ id, name }]),
// então sobrevive a restart. Os PTYs são (re)criados sob demanda em term:ensure.
function getSessions(cfg, projectPath) {
  if (!cfg.sessions || typeof cfg.sessions !== 'object') cfg.sessions = {};
  if (!Array.isArray(cfg.sessions[projectPath])) cfg.sessions[projectPath] = [];
  return cfg.sessions[projectPath];
}

ipcMain.handle('sessions:list', async (evt, { projectPath }) => {
  const cfg = loadConfig();
  const list = getSessions(cfg, projectPath);
  // Ao reabrir o app, re-verifica as abas ainda sem título: o Claude pode ter
  // gravado o aiTitle depois que o watcher anterior morreu. Nunca inventa nome —
  // só promove se o transcript já tiver um.
  let changed = false;
  for (const s of list) {
    if (!s.manual && (!s.name || s.name === 'Untitled')) {
      const t = await readSessionTitleFor(projectPath, s);
      if (t && t !== s.name) {
        s.name = t;
        changed = true;
      }
    }
  }
  if (changed) saveConfig(cfg);
  return list;
});

// Re-verifica o título de UMA aba sob demanda (ex.: ao clicar nela). Útil quando o
// Claude emitiu o aiTitle tarde ou a sessão já encerrou (watcher parado). Aplica e
// avisa o renderer via 'session:meta'; se ainda não houver aiTitle, não faz nada.
ipcMain.handle('session:refreshTitle', async (evt, { projectPath, sessionId }) => {
  const s = getSessionMeta(loadConfig(), projectPath, sessionId);
  const title = await readSessionTitleFor(projectPath, s);
  if (title) applySessionTitle(projectPath, sessionId, title);
  return { ok: !!title, name: title || null };
});

// ---------- Painel de Tasks (todos do Claude ao vivo) ----------
// Uma única assinatura (só existe um painel): o renderer assina a sessão da aba
// de chat ativa e o main vigia o transcript por mtime no mesmo ritmo do
// startSessionWatcher (1,5s), re-parseando e empurrando 'todos:snapshot' SÓ
// quando algo mudou no disco. Sem assinatura, custo zero.
let todosSub = null; // { projectPath, sessionId, claudeId, timer, lastStamp, lastJson }

function stopTodosWatcher() {
  if (todosSub && todosSub.timer) clearInterval(todosSub.timer);
  todosSub = null;
}

// Assinatura de conteúdo pro dedup: ignora os carimbos voláteis (`updatedAt` do
// snapshot e de cada agente = Date.now()/mtime, que mudam a cada tick mesmo sem
// mudança relevante) — senão o JSON difere sempre e o dedup nunca dispara.
function todosContentKey(snap) {
  return JSON.stringify(snap, (k, v) => (k === 'updatedAt' ? undefined : v));
}

function todosTick() {
  const sub = todosSub;
  if (!sub) return;
  try {
    // Re-resolve o claudeId TODO tick: além de nascer depois da assinatura (aba
    // nova sobe `claude` puro e o id só existe quando o transcript aparece), ele
    // MUDA quando a aba troca de conversa (/clear, novo --resume) — o sessionId do
    // tab continua o mesmo, mas o transcript é outro. Se mudou, zera os caches pra
    // empurrar o snapshot da conversa nova.
    const e = terminals.get(sub.sessionId);
    const meta = getSessionMeta(loadConfig(), sub.projectPath, sub.sessionId);
    // O painel de Tasks é só do claude: `e.histId` pode ser o id de outra CLI (codex),
    // que não tem transcript nesse formato — por isso a checagem de `cli`.
    const claudeId = (e && e.cli === 'claude' && e.histId) || (meta && meta.claudeId) || null;
    if (claudeId !== sub.claudeId) {
      sub.claudeId = claudeId;
      sub.lastStamp = undefined;
      sub.lastJson = undefined;
    }
    const stamp = sub.claudeId ? todosCore.transcriptStamp(sub.projectPath, sub.claudeId) : null;
    if (stamp !== null && stamp === sub.lastStamp) return; // nada mudou no disco
    sub.lastStamp = stamp;
    const snap = sub.claudeId ? todosCore.buildSnapshot(sub.projectPath, sub.claudeId) : null;
    const json = todosContentKey(snap);
    if (json === sub.lastJson) return; // mtime mexeu mas o conteúdo relevante não
    sub.lastJson = json;
    safeSend('todos:snapshot', { sessionId: sub.sessionId, snapshot: snap });
  } catch {}
}

ipcMain.handle('todos:subscribe', (evt, { projectPath, sessionId }) => {
  stopTodosWatcher();
  if (!projectPath || !sessionId) return { ok: false };
  todosSub = {
    projectPath,
    sessionId,
    claudeId: null,
    timer: null,
    lastStamp: undefined,
    lastJson: undefined,
  };
  todosTick(); // primeiro snapshot sem esperar o intervalo
  todosSub.timer = setInterval(todosTick, 1500);
  return { ok: true };
});

ipcMain.handle('todos:unsubscribe', () => {
  stopTodosWatcher();
  return { ok: true };
});

ipcMain.handle('sessions:create', (evt, { projectPath, name }) => {
  const cfg = loadConfig();
  const list = getSessions(cfg, projectPath);
  // Igual ao Claude Code: a aba nasce "Untitled" e, assim que a conversa ganha um
  // título (aiTitle no transcript), o startSessionWatcher renomeia. Sem contador
  // crescente "Sessão N" — aquilo ia ao infinito e não dizia nada do conteúdo.
  const session = { id: crypto.randomUUID(), name: name || 'Untitled' };
  list.push(session);
  saveConfig(cfg);
  return session;
});

// Renomeia a aba à mão. Um nome não-vazio fixa `manual`, que blinda a aba contra o
// aiTitle automático (ver applySessionTitle). Nome vazio limpa `manual` e volta ao
// título automático do transcript (ou "Untitled" se ainda não houver). Avisa o
// renderer via 'session:meta' pra manter todos os panes em sincronia.
ipcMain.handle('sessions:rename', async (evt, { projectPath, sessionId, name }) => {
  const cfg = loadConfig();
  const s = getSessions(cfg, projectPath).find((x) => x.id === sessionId);
  if (s) {
    const clean = String(name || '').trim();
    if (clean) {
      s.name = clean;
      s.manual = true;
    } else {
      s.manual = false;
      s.name = (await readSessionTitleFor(projectPath, s)) || 'Untitled';
    }
    saveConfig(cfg);
    safeSend('session:meta', { projectPath, sessionId, name: s.name });
    return { ok: true, name: s.name };
  }
  return { ok: false, name: null };
});

ipcMain.handle('sessions:close', (evt, { projectPath, sessionId }) => {
  const e = terminals.get(sessionId);
  if (e) {
    try {
      e.pty.kill();
    } catch {}
    terminals.delete(sessionId);
  }
  const cfg = loadConfig();
  cfg.sessions = cfg.sessions || {};
  if (Array.isArray(cfg.sessions[projectPath])) {
    cfg.sessions[projectPath] = cfg.sessions[projectPath].filter((x) => x.id !== sessionId);
    saveConfig(cfg);
  }
  return { ok: true };
});

// ---------- Atividade do Claude (notifica quando termina) ----------
// Só vale pra sessões cujo CLI é o `claude`. Detecta por ociosidade: depois de você
// enviar algo (input com Enter = "armado"), o output volta a fluir = "trabalhando";
// quando o output para por ~3s = "terminou". O estado é por sessão; o rail agrega
// por projeto no renderer. A notificação do SO só dispara se o projeto não estiver
// em foco (decisão de produto: silencioso quando você já está olhando).
let activeProjectPath = null;
const ACTIVITY_IDLE_MS = 3000; // silêncio que marca "terminou"
const ACTIVITY_MIN_BYTES = 40; // ignora eco/ruído trivial pra não disparar à toa
const lastNotifyAt = new Map(); // projectPath -> ts (coalescência por projeto)

function notifyEnabled() {
  return loadConfig().notify !== false; // padrão: ligado
}

// Antigravity sem parar pra pedir permissão: sobe o `agy` com o
// `--dangerously-skip-permissions` da própria CLI. Padrão DESLIGADO — quem liga é o
// usuário, nas Configurações › IAs, sabendo que a partir dali o agy edita arquivo e
// roda comando sem confirmar nada. Aceita um config já carregado pra não reler o disco.
function agyYoloEnabled(cfg) {
  return (cfg || loadConfig()).agyYolo === true;
}

function emitActivity(entry, state, extra) {
  safeSend('activity:state', {
    projectPath: entry.projectPath,
    sessionId: entry.sessionId,
    state,
    ...extra,
  });
}

// Tira os códigos ANSI (cores, posicionamento de cursor) pra sobrar só o texto visível.
function stripAnsi(s) {
  return s.replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '').replace(/\x1b[=>NOPF]/g, '');
}

// Distingue "o Claude PEDIU algo (pergunta/permissão) e está esperando você" de "só
// terminou o turno". Lê o rodapé do último frame redesenhado pela TUI (já sem ANSI) e
// procura a assinatura dos prompts de permissão/seleção do Claude Code: a pergunta
// ("Do you want to…/Would you like to…") ou o menu de opções (❯ na 1ª + 2ª numerada).
// Olha só os últimos ~1200 chars visíveis pra pegar o estado ATUAL da tela, não um
// prompt já respondido que ficou no histórico.
function looksLikeAsking(entry) {
  const tail = stripAnsi(entry.buffer.slice(-6000)).slice(-1200);
  if (/Do you want to|Would you like to/i.test(tail)) return true;
  if (/❯\s*1\.\s/.test(tail) && /\b2\.\s/.test(tail)) return true;
  return false;
}

// Reinicia o debounce de ociosidade e marca a sessão como "trabalhando".
function activityWorking(entry) {
  if (!entry.working) {
    entry.working = true;
    emitActivity(entry, 'working');
  }
  if (entry.idleTimer) clearTimeout(entry.idleTimer);
  entry.idleTimer = setTimeout(() => activityIdle(entry), ACTIVITY_IDLE_MS);
}

// O output parou: a sessão terminou. Emite 'done' e talvez notifica.
function activityIdle(entry) {
  entry.idleTimer = null;
  if (!entry.working) return;
  entry.working = false;
  entry.armed = false;
  const asking = looksLikeAsking(entry); // pediu confirmação vs. terminou de fato
  emitActivity(entry, 'done', { asking });
  maybeNotifyDone(entry, asking);
  scheduleAutoCheckpoint(entry); // snapshot do resultado do turno
}

function maybeNotifyDone(entry, asking) {
  const name = path.basename(entry.projectPath);
  const body = asking ? tn('notify_asking', { name }) : tn('notify_done', { name });
  showProjectNotification(entry.projectPath, body, entry.sessionId);
}

// Notificação nativa de um projeto: respeita a preferência, não avisa se você já está
// olhando o projeto, agrupa rajadas e, no clique, traz a janela e abre o projeto.
function showProjectNotification(projectPath, body, sessionId) {
  if (!notifyEnabled()) return;
  const focused = mainWindow && !mainWindow.isDestroyed() && mainWindow.isFocused();
  if (focused && activeProjectPath === projectPath) return; // você já está olhando
  const now = Date.now();
  if (now - (lastNotifyAt.get(projectPath) || 0) < 1500) return; // coalesce por projeto
  lastNotifyAt.set(projectPath, now);
  try {
    if (Notification && !Notification.isSupported()) return;
    const n = new Notification({ title: tn('notify_title'), body });
    n.on('click', () => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        if (mainWindow.isMinimized()) mainWindow.restore();
        mainWindow.show();
        mainWindow.focus();
      }
      safeSend('activity:focus', { projectPath, sessionId });
    });
    n.show();
  } catch {}
}

// Alimenta o rastreador com um chunk de output da sessão (só pra claude).
function activityOnData(entry, data) {
  if (entry.cli !== 'claude') return;
  if (entry.working) {
    activityWorking(entry);
    return;
  } // mantém vivo o debounce
  if (!entry.armed) return; // só conta depois de você enviar algo
  entry.outBytes = (entry.outBytes || 0) + data.length;
  if (entry.outBytes >= ACTIVITY_MIN_BYTES) activityWorking(entry);
}

// Qual projeto está aberto no momento (renderer avisa). Usado pra não notificar/badgear
// o projeto que você está olhando.
ipcMain.on('activity:setActive', (evt, { projectPath }) => {
  activeProjectPath = projectPath || null;
});
ipcMain.handle('agyYolo:get', () => ({ enabled: agyYoloEnabled() }));
ipcMain.handle('agyYolo:set', (evt, { enabled }) => {
  const c = loadConfig();
  c.agyYolo = !!enabled;
  saveConfig(c);
  return { ok: true };
});
ipcMain.handle('notify:get', () => ({ enabled: notifyEnabled() }));
ipcMain.handle('notify:set', (evt, { enabled }) => {
  const c = loadConfig();
  c.notify = !!enabled;
  saveConfig(c);
  return { ok: true };
});
ipcMain.handle('lang:get', () => ({ lang: currentLang() }));
ipcMain.handle('lang:set', (evt, { lang }) => {
  if (!SUPPORTED_LANGS.has(lang)) return { ok: false };
  const c = loadConfig();
  c.language = lang;
  saveConfig(c);
  return { ok: true };
});

// Shell do terminal: lista os instalados (+ 'auto' é implícito na UI) e a escolha atual.
// A troca vale só para NOVAS sessões (as abertas mantêm o pty já criado).
ipcMain.handle('shell:list', async () => ({
  current: loadConfig().shell || 'auto',
  choices: (await detectShells()).map(({ id, label }) => ({ id, label })),
}));
ipcMain.handle('shell:setPref', async (evt, { id }) => {
  const ok = id === 'auto' || (await detectShells()).some((s) => s.id === id);
  if (!ok) return { ok: false };
  const c = loadConfig();
  if (id === 'auto') delete c.shell;
  else c.shell = id;
  saveConfig(c);
  return { ok: true };
});
// Re-varre (ex.: instalou um shell com o app aberto). Zera o cache e devolve a lista fresca.
ipcMain.handle('shell:rescan', async () => {
  _shellsPromise = null;
  return {
    current: loadConfig().shell || 'auto',
    choices: (await detectShells()).map(({ id, label }) => ({ id, label })),
  };
});

// ---- Modo do painel de chat: 'cli' (terminal Claude Code real, padrão) ou 'chat'
// (UI assistant-ui, experimental). Global, no config.json. ADITIVO: só decide qual
// componente o renderer monta no painel esquerdo; o terminal (term:*) não muda em nada.
const chatModeOf = (v) => pluginHost.chatModeOf(plugins, v);
// ---- Plugins locais (ver electron/plugin-host.cjs). Só o essencial passa pelo contexto:
// o plugin não enxerga o config.json, só pergunta se uma pasta é de projeto aberto.
function activatePlugins() {
  pluginHost.activate(plugins, {
    protocol,
    ipcMain,
    net: electronNet,
    shell,
    webContents,
    userDataDir: app.getPath('userData'),
    baseEnv: cleanEnv,
    log: (...a) => console.log(...a),
    isProjectPath: (p) =>
      (loadConfig().projects || []).some((r) => mediaCore.isWithinRoots(p, [r])),
    openFileInApp: (p) => safeSend('plugin:open-file', { path: p, name: path.basename(p) }),
    notify: (projectPath, body) => showProjectNotification(projectPath, String(body || '')),
  });
}
ipcMain.handle('plugins:list', () => pluginHost.list(plugins));
ipcMain.handle('plugins:chatView', (evt, { id, projectPath, tabId }) =>
  pluginHost.chatView(plugins, id, { projectPath, tabId }),
);
ipcMain.on('plugins:theme', (evt, tokens) => pluginHost.setTheme(plugins, tokens));

ipcMain.handle('chatMode:get', () => ({ mode: chatModeOf(loadConfig().chatMode) }));
ipcMain.handle('chatMode:set', (evt, { mode }) => {
  const c = loadConfig();
  c.chatMode = chatModeOf(mode);
  saveConfig(c);
  return { ok: true };
});

ipcMain.handle('term:ensure', async (evt, { sessionId, projectPath, cols, rows, theme }) => {
  if (terminals.has(sessionId)) {
    const e = terminals.get(sessionId);
    // Renderer recriado (reload/janela nova) com o pane em OUTRO tamanho: sem
    // adotar a grade do xterm novo, o PTY fica preso no tamanho antigo e a CLI
    // desenha frames maiores que a tela — conteúdo empurrado pra baixo/cortado
    // até o usuário redimensionar a janela na mão. O syncSize do renderer nunca
    // corrige sozinho: o lastCols/lastRows dele já nascem na grade nova, então
    // nenhum term:resize é disparado. Só redimensiona se mudou de fato (resize
    // redundante faz o conpty reemitir a tela e duplicar conteúdo).
    if (cols && rows && (cols !== e.cols || rows !== e.rows)) {
      e.cols = cols;
      e.rows = rows;
      try {
        e.pty.resize(cols, rows);
      } catch {}
    }
    return { existed: true, buffer: e.buffer };
  }
  const remote = isRemote(projectPath);
  let proc;
  try {
    proc = await makeTransport(projectPath, cols, rows);
  } catch (e) {
    return { error: e.message };
  }
  // Local: resolve o comando de lançamento + a CLI da sessão (múltiplas IAs) de uma vez.
  // Remoto (SSH, Camada 1): sobe o `claude` puro no VPS (título/resume remoto = Camada 4).
  let launch = null;
  let cli = 'claude';
  if (!remote) {
    launch = await buildLaunchCommand(sessionId, projectPath);
    cli = launch.cli;
  }
  const entry = { pty: proc, buffer: '', projectPath, sessionId, cli, remote, cols, rows };
  terminals.set(sessionId, entry);

  proc.onData((data) => {
    entry.buffer += data;
    if (entry.buffer.length > 200000) entry.buffer = entry.buffer.slice(-150000);
    if (!remote) {
      captureResumeId(entry);
      activityOnData(entry, data);
    }
    safeSend('term:data', { sessionId, data });
  });
  proc.onExit(() => {
    if (entry.idleTimer) {
      clearTimeout(entry.idleTimer);
      entry.idleTimer = null;
    }
    if (entry.titleTimer) {
      clearInterval(entry.titleTimer);
      entry.titleTimer = null;
    }
    terminals.delete(sessionId);
    emitActivity(entry, 'idle'); // limpa o indicador no rail
    safeSend('term:exit', { sessionId });
  });

  if (remote) {
    // Camada 1: sobe o claude puro no VPS; título/resume remoto ficam pra Camada 4.
    proc.write('claude\r');
  } else {
    // Casa o tema do Claude Code com o do terminal ANTES de subir o CLI, pra ele já
    // nascer com as cores certas pro fundo (claro/escuro). Só faz sentido pro claude.
    if (cli === 'claude' && theme) applyClaudeTheme(theme);
    // Aba nova = CLI pura; retoma a conversa só ao reabrir o app (id com histórico).
    if (readerFor(cli)) {
      entry.histId = launch.histId || null;
      // await: o snapshot precisa estar fechado ANTES de o comando ir pro pty.
      await startSessionWatcher(entry, launch.capture); // captura id (se nova) + título
    }
    // Terminal limpo (cli 'shell') ⇒ cmd vazio ⇒ não escreve nada: só o shell do SO.
    if (launch.cmd) proc.write(launch.cmd + '\r');
  }
  return { existed: false, buffer: '' };
});

ipcMain.on('term:input', (evt, { sessionId, data }) => {
  const e = terminals.get(sessionId);
  if (e) {
    e.pty.write(data);
    // Enviar algo (Enter) "arma" a detecção: o output que vier a seguir conta como trabalho.
    if (e.cli === 'claude' && /[\r\n]/.test(data)) {
      e.armed = true;
      e.outBytes = 0;
    }
  }
});

ipcMain.on('term:resize', (evt, { sessionId, cols, rows }) => {
  const e = terminals.get(sessionId);
  if (e) {
    // Guarda a grade corrente pro term:ensure de um renderer recriado saber se
    // precisa readotar o tamanho (ver comentário lá).
    e.cols = cols;
    e.rows = rows;
    try {
      e.pty.resize(cols, rows);
    } catch {}
  }
});

// ---------- Terminal livre (shell comum p/ npm, instalar skills, etc.) ----------
// Igual ao do Claude Code, mas NÃO sobe o `claude` — abre só o shell no projeto.
// Terminais livres: N por projeto, keyed por termId (o renderer gera o id). O
// projectPath vem junto pra spawnar no cwd certo e pro fluxo de reconexão ssh.
ipcMain.handle('shell:ensure', async (evt, { termId, projectPath, cols, rows }) => {
  if (shells.has(termId)) {
    const e = shells.get(termId);
    // Mesmo caso do term:ensure: xterm recriado em outro tamanho precisa que o
    // PTY adote a grade nova, senão a tela fica desenhada pro tamanho antigo.
    if (cols && rows && (cols !== e.cols || rows !== e.rows)) {
      e.cols = cols;
      e.rows = rows;
      try {
        e.pty.resize(cols, rows);
      } catch {}
    }
    return { existed: true, buffer: e.buffer };
  }
  let proc;
  try {
    proc = await makeTransport(projectPath, cols, rows);
  } catch (e) {
    return { error: e.message };
  }
  const entry = { pty: proc, buffer: '', cols, rows, projectPath };
  shells.set(termId, entry);

  proc.onData((data) => {
    entry.buffer += data;
    if (entry.buffer.length > 200000) entry.buffer = entry.buffer.slice(-150000);
    safeSend('shell:data', { termId, projectPath, data });
  });
  proc.onExit(() => {
    shells.delete(termId);
    safeSend('shell:exit', { termId, projectPath });
  });

  return { existed: false, buffer: '' };
});

ipcMain.on('shell:input', (evt, { termId, data }) => {
  const e = shells.get(termId);
  if (e) e.pty.write(data);
});

ipcMain.on('shell:resize', (evt, { termId, cols, rows }) => {
  const e = shells.get(termId);
  if (e) {
    e.cols = cols;
    e.rows = rows;
    try {
      e.pty.resize(cols, rows);
    } catch {}
  }
});

// Fecha uma aba de terminal: mata o PTY e some do map (o onExit também remove,
// mas removemos já pra não reemitir 'shell:exit' pro renderer que já fechou).
ipcMain.handle('shell:close', async (evt, { termId }) => {
  const e = shells.get(termId);
  if (e) {
    shells.delete(termId);
    try {
      e.pty.kill();
    } catch {}
  }
  return { ok: true };
});

// ---------- Git (source control) ----------
// Usa simple-git, que é só um wrapper do git do sistema — então herda o
// credential manager pra push/pull no GitHub, igual o VS Code faz.
let _sg = null;
// Env do git SEM variáveis perigosas que o simple-git bloqueia (ele recusa a operação
// inteira quando elas estão no ambiente). Acontece quando o app herda o ambiente de um
// pai que as define — ex.: lançado de um terminal do Claude Code, que injeta config via
// GIT_CONFIG_COUNT/KEY/VALUE e podia setar GIT_EDITOR.
//  - Editores: o app sempre commita com -m (nunca abre editor) → "Use of GIT_EDITOR is not permitted".
//  - Injeção de config: GIT_CONFIG_COUNT + GIT_CONFIG_KEY_<i>/VALUE_<i> e GIT_CONFIG_PARAMETERS →
//    "Use of GIT_CONFIG_COUNT is not permitted without enabling allowUnsafeConfigEnvCount".
//  - Askpass herdado: quando o app sobe de um terminal do Claude Code, ele herda GIT_ASKPASS
//    (helper de credencial do Claude). O git 2.54+ recusa → "Use of GIT_ASKPASS is not permitted
//    without enabling allowUnsafeAskPass". Tirar é o certo: o app usa o credential manager do
//    sistema (como o VS Code), então o askpass do pai só atrapalharia push/pull.
// Tirar essas vars é seguro: o app gerencia o próprio git e a config normal do usuário continua valendo.
function gitEnv(extra) {
  const e = { ...process.env, ...(extra || {}) };
  delete e.EDITOR;
  delete e.VISUAL;
  delete e.GIT_EDITOR;
  delete e.GIT_SEQUENCE_EDITOR;
  delete e.GIT_ASKPASS;
  delete e.SSH_ASKPASS;
  const n = Number(e.GIT_CONFIG_COUNT);
  if (Number.isFinite(n) && n > 0) {
    for (let i = 0; i < n; i++) {
      delete e[`GIT_CONFIG_KEY_${i}`];
      delete e[`GIT_CONFIG_VALUE_${i}`];
    }
  }
  delete e.GIT_CONFIG_COUNT;
  delete e.GIT_CONFIG_PARAMETERS;
  return e;
}
function gitFor(cwd) {
  if (!_sg) {
    const m = require('simple-git');
    _sg = m.simpleGit || m.default || m;
  }
  return _sg(cwd).env(gitEnv());
}
// Roda uma operação git e devolve sempre { ok, ... } — nunca derruba o handler.
async function gitTry(fn) {
  try {
    return { ok: true, ...(await fn()) };
  } catch (e) {
    const msg = e && e.message ? e.message : String(e);
    // Git não instalado na máquina (comum em PC de não-dev): o spawn falha com ENOENT.
    // Sinaliza com gitMissing pra UI mostrar um aviso amigável em vez do stack trace.
    if ((e && e.code === 'ENOENT') || /spawn git ENOENT/i.test(msg)) {
      return { ok: false, gitMissing: true, error: 'O Git não está instalado neste computador.' };
    }
    return { ok: false, error: msg };
  }
}

// ---------- Checkpoints (shadow git: "voltar no tempo") ----------
// Snapshots do projeto guardados num repositório git PARALELO (GIT_DIR próprio, fora
// do projeto), com a árvore de trabalho apontando pro projeto. Assim o histórico e o
// staging do usuário ficam intocados, arquivos untracked entram, e funciona até sem
// git no projeto. Mesma técnica do Cline. Ver memória "checkpoints-shadow-git".
const CHECKPOINT_EXCLUDE =
  [
    '.git/',
    'node_modules/',
    'dist/',
    'build/',
    'out/',
    '.next/',
    '.nuxt/',
    '.svelte-kit/',
    '.turbo/',
    '.cache/',
    'coverage/',
    '.venv/',
    'venv/',
    '__pycache__/',
    '.DS_Store',
    '*.log',
  ].join('\n') + '\n';

function shadowDir(projectPath) {
  const hash = crypto
    .createHash('sha1')
    .update(path.resolve(projectPath))
    .digest('hex')
    .slice(0, 16);
  return path.join(app.getPath('userData'), 'checkpoints', hash + '.git');
}

function shadowGit(projectPath) {
  const dir = shadowDir(projectPath);
  return gitFor(projectPath).env(
    gitEnv({ GIT_DIR: dir, GIT_WORK_TREE: path.resolve(projectPath) }),
  );
}

async function ensureShadow(projectPath) {
  const dir = shadowDir(projectPath);
  if (!fs.existsSync(path.join(dir, 'HEAD'))) {
    fs.mkdirSync(dir, { recursive: true });
    const g = shadowGit(projectPath);
    await g.raw(['init']);
    await g.raw(['config', 'user.email', 'checkpoints@carcara.code']);
    await g.raw(['config', 'user.name', 'Carcará Checkpoints']);
    await g.raw(['config', 'commit.gpgsign', 'false']);
    fs.mkdirSync(path.join(dir, 'info'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'info', 'exclude'), CHECKPOINT_EXCLUDE);
  }
}

// Serializa as operações por projeto: várias sessões terminando juntas não podem
// mexer no mesmo índice ao mesmo tempo (corromperia o shadow repo).
const checkpointQueues = new Map();
function withCheckpointLock(projectPath, fn) {
  const prev = checkpointQueues.get(projectPath) || Promise.resolve();
  const next = prev.then(fn, fn);
  checkpointQueues.set(
    projectPath,
    next.catch(() => {}),
  );
  return next;
}

async function checkpointCreate(projectPath, label, { allowEmpty = false } = {}) {
  return withCheckpointLock(projectPath, async () => {
    await ensureShadow(projectPath);
    const g = shadowGit(projectPath);
    await g.raw(['add', '-A']);
    if (!allowEmpty) {
      const st = (await g.raw(['status', '--porcelain'])).trim();
      if (!st) return { skipped: true };
    }
    const msg = label || 'Checkpoint ' + new Date().toISOString();
    const args = ['commit', '-m', msg];
    if (allowEmpty) args.push('--allow-empty');
    await g.raw(args);
    const hash = (await g.raw(['rev-parse', 'HEAD'])).trim();
    return { hash, label: msg };
  });
}

async function checkpointList(projectPath) {
  const dir = shadowDir(projectPath);
  if (!fs.existsSync(path.join(dir, 'HEAD'))) return [];
  const g = shadowGit(projectPath);
  const out = (await g.raw(['log', '--pretty=format:%H%x1f%ct%x1f%s', '-n', '200'])).trim();
  if (!out) return [];
  return out.split('\n').map((line) => {
    const [hash, ts, subject] = line.split('\x1f');
    return { hash, ts: Number(ts) * 1000, subject };
  });
}

// Restaura a árvore EXATAMENTE pro commit alvo (inclusive removendo arquivos criados
// depois). Tira um snapshot do estado atual antes — então voltar é reversível. O HEAD
// do shadow não se move: a história inteira segue alcançável (dá pra ir e voltar).
async function checkpointRestore(projectPath, hash) {
  await checkpointCreate(projectPath, 'Antes de voltar ' + new Date().toISOString(), {
    allowEmpty: true,
  });
  return withCheckpointLock(projectPath, async () => {
    const g = shadowGit(projectPath);
    await g.raw(['read-tree', hash]);
    await g.raw(['checkout-index', '-f', '-a']);
    await g.raw(['clean', '-fd']);
    return { ok: true };
  });
}

// Auto-checkpoint quando um turno do Claude termina (engatado em activityIdle). Só
// claude, gateado por config e silencioso quando nada mudou.
function checkpointsEnabled() {
  return loadConfig().checkpoints !== false;
}
async function scheduleAutoCheckpoint(entry) {
  const projectPath = entry && entry.projectPath;
  if (!projectPath || !checkpointsEnabled()) return;
  // Reaproveita o título que o próprio Claude gera pra aba (aiTitle): assim o
  // Histórico mostra o MESMO nome da aba. Cai pro rótulo genérico só quando o
  // Claude ainda não titulou esta conversa.
  const title =
    (await readSessionTitle(projectPath, entry.cli, entry.histId).catch(() => null)) ||
    entry.lastTitle ||
    null;
  const label = title || 'Após resposta do Claude ' + new Date().toISOString();
  checkpointCreate(projectPath, label)
    .then((r) => {
      if (r && r.hash) safeSend('checkpoint:added', { projectPath, hash: r.hash });
    })
    .catch(() => {});
}

ipcMain.handle('checkpoint:list', (evt, { projectPath }) =>
  gitTry(async () => ({ items: await checkpointList(projectPath) })),
);
ipcMain.handle('checkpoint:create', (evt, { projectPath, label }) =>
  gitTry(() => checkpointCreate(projectPath, label, { allowEmpty: true })),
);
ipcMain.handle('checkpoint:restore', (evt, { projectPath, hash }) =>
  gitTry(() => checkpointRestore(projectPath, hash)),
);
// Diff de um checkpoint vs o anterior no shadow repo (pra IA titular o histórico).
ipcMain.handle('checkpoint:diff', (evt, { projectPath, hash }) =>
  gitTry(async () => {
    const g = shadowGit(projectPath);
    let diff;
    try {
      diff = await g.raw(['diff', hash + '^', hash]);
    } catch {
      diff = await g.raw(['show', '--format=', hash]);
    } // commit raiz (sem pai)
    return { diff };
  }),
);
ipcMain.handle('checkpoint:getEnabled', () => ({ enabled: checkpointsEnabled() }));
ipcMain.handle('checkpoint:setEnabled', (evt, { enabled }) => {
  const c = loadConfig();
  c.checkpoints = !!enabled;
  saveConfig(c);
  return { ok: true };
});

// ---------- Biblioteca de prompts (por projeto, em .carcara/prompts.json) ----------
// Prompts reutilizáveis que o usuário injeta no input do chat. Ficam versionáveis
// junto do projeto (.carcara/), então acompanham o repo e a equipe.
function promptsFile(projectPath) {
  return path.join(projectPath, '.carcara', 'prompts.json');
}
ipcMain.handle('prompts:list', (evt, { projectPath }) => {
  try {
    const f = promptsFile(projectPath);
    if (!fs.existsSync(f)) return { ok: true, items: [] };
    const items = JSON.parse(fs.readFileSync(f, 'utf8'));
    return { ok: true, items: Array.isArray(items) ? items : [] };
  } catch (e) {
    return { ok: false, error: (e && e.message) || String(e), items: [] };
  }
});
ipcMain.handle('prompts:save', (evt, { projectPath, items }) => {
  try {
    fs.mkdirSync(path.join(projectPath, '.carcara'), { recursive: true });
    fs.writeFileSync(promptsFile(projectPath), JSON.stringify(items || [], null, 2));
    return { ok: true };
  } catch (e) {
    return { ok: false, error: (e && e.message) || String(e) };
  }
});

ipcMain.handle('git:isRepo', (evt, { projectPath }) =>
  gitTry(async () => ({ isRepo: await gitFor(projectPath).checkIsRepo() })),
);

ipcMain.handle('git:status', (evt, { projectPath }) =>
  gitTry(async () => {
    const git = gitFor(projectPath);
    if (!(await git.checkIsRepo())) return { isRepo: false };
    const s = await git.status();
    // Remotes com URL (fetch): o painel mostra a qual repositório o projeto está ligado,
    // abre no navegador e permite trocar/desvincular sem re-perguntar a cada render.
    // Sem 'origin' não dá pra publicar — usado também pra pedir a URL antes do push.
    let remotes = [];
    try {
      remotes = (await git.getRemotes(true)).map((r) => ({
        name: r.name,
        url: (r.refs && (r.refs.fetch || r.refs.push)) || '',
      }));
    } catch {}
    const origin = remotes.find((r) => r.name === 'origin');
    return {
      isRepo: true,
      branch: s.current,
      tracking: s.tracking,
      ahead: s.ahead,
      behind: s.behind,
      hasRemote: !!origin,
      remotes,
      remoteUrl: (origin && origin.url) || '',
      files: s.files.map((f) => ({ path: f.path, index: f.index, working: f.working_dir })),
    };
  }),
);

ipcMain.handle('git:diff', (evt, { projectPath, file, staged, untracked }) =>
  gitTry(async () => {
    if (untracked) {
      let content = '';
      try {
        content = fs.readFileSync(path.join(projectPath, file), 'utf8');
      } catch {}
      return { diff: content, untracked: true };
    }
    const args = staged ? ['--cached', '--', file] : ['--', file];
    return { diff: await gitFor(projectPath).diff(args) };
  }),
);

ipcMain.handle('git:stage', (evt, { projectPath, files }) =>
  gitTry(async () => {
    await gitFor(projectPath).add(files);
    return {};
  }),
);

ipcMain.handle('git:unstage', (evt, { projectPath, files }) =>
  gitTry(async () => {
    await gitFor(projectPath).reset(['--', ...files]);
    return {};
  }),
);

ipcMain.handle('git:commit', (evt, { projectPath, message }) =>
  gitTry(async () => ({ result: await gitFor(projectPath).commit(message) })),
);

ipcMain.handle('git:push', (evt, { projectPath }) =>
  gitTry(async () => {
    const git = gitFor(projectPath);
    const s = await git.status();
    if (!s.tracking)
      await git.push(['-u', 'origin', s.current]); // primeiro push: cria o upstream
    else await git.push();
    return {};
  }),
);

ipcMain.handle('git:pull', (evt, { projectPath }) =>
  gitTry(async () => ({ result: await gitFor(projectPath).pull() })),
);

ipcMain.handle('git:branches', (evt, { projectPath }) =>
  gitTry(async () => {
    const b = await gitFor(projectPath).branchLocal();
    return { current: b.current, all: b.all };
  }),
);

ipcMain.handle('git:checkout', (evt, { projectPath, branch }) =>
  gitTry(async () => {
    await gitFor(projectPath).checkout(branch);
    return {};
  }),
);

ipcMain.handle('git:createBranch', (evt, { projectPath, name }) =>
  gitTry(async () => {
    await gitFor(projectPath).checkoutLocalBranch(name);
    return {};
  }),
);

ipcMain.handle('git:init', (evt, { projectPath }) =>
  gitTry(async () => {
    await gitFor(projectPath).init();
    return {};
  }),
);

ipcMain.handle('git:addRemote', (evt, { projectPath, url }) =>
  gitTry(async () => {
    const git = gitFor(projectPath);
    // Conectar ao GitHub é a ação natural num projeto novo — não exija "Inicializar Git" antes.
    // Sem isto, addRemote numa pasta sem .git falha com "fatal: not a git repository".
    if (!(await git.checkIsRepo())) await git.init();
    try {
      await git.addRemote('origin', url);
    } catch {
      await git.remote(['set-url', 'origin', url]);
    } // origin já existia → atualiza
    return {};
  }),
);

// Desvincular: remove só o remote (não toca no histórico nem nos arquivos).
ipcMain.handle('git:removeRemote', (evt, { projectPath, name }) =>
  gitTry(async () => {
    await gitFor(projectPath).removeRemote(name || 'origin');
    return {};
  }),
);

// ---------- API connector (REST) ----------
// Roda as requests no processo principal (sem CORS, como o Thunder Client faz).
// Motor: httpyac — parseia o formato .http e executa; a resposta vem pelo callback logResponse.
let httpyacReady = false;
function ensureHttpyac() {
  const httpyac = require('httpyac');
  if (!httpyacReady) {
    httpyac.cli.initFileProvider();
    httpyac.cli.initIOProvider();
    httpyacReady = true;
  }
  return httpyac;
}

// Monta um documento .http a partir da request estruturada vinda da UI.
function buildHttpText({ method = 'GET', url = '', headers = {}, body = '' }) {
  const lines = [`${(method || 'GET').toUpperCase()} ${url}`];
  for (const [k, v] of Object.entries(headers || {})) {
    if (k && String(k).trim()) lines.push(`${k}: ${v ?? ''}`);
  }
  lines.push('');
  if (body != null && String(body).length) lines.push(String(body));
  return lines.join('\n') + '\n';
}

ipcMain.handle('http:send', async (evt, { request, workingDir }) => {
  try {
    const httpyac = ensureHttpyac();
    const text = typeof request === 'string' ? request : buildHttpText(request || {});
    const fileStore = new httpyac.store.HttpFileStore();
    const httpFile = await fileStore.parse('carcara-request.http', text, {
      workingDir: workingDir || process.cwd(),
    });
    const region = httpFile.httpRegions.find((r) => r.request);
    if (!region) return { ok: false, error: 'Nenhuma request reconhecida no documento.' };

    let res = null;
    const started = Date.now();
    await httpyac.send({
      httpFile,
      httpRegion: region,
      logResponse: (r) => {
        res = r;
      },
    });
    if (!res) return { ok: false, error: 'A request não retornou resposta.' };

    const sizeBytes = res.rawBody
      ? res.rawBody.length
      : Buffer.byteLength(res.prettyPrintBody || String(res.body || ''));
    return {
      ok: true,
      status: res.statusCode,
      statusText: res.statusMessage || '',
      contentType: (res.contentType && res.contentType.mimeType) || '',
      headers: res.headers || {},
      body:
        res.prettyPrintBody != null
          ? res.prettyPrintBody
          : typeof res.body === 'string'
            ? res.body
            : JSON.stringify(res.body, null, 2),
      timeMs: Math.round((res.timings && res.timings.total) || Date.now() - started),
      sizeBytes,
      protocol: res.protocol || '',
    };
  } catch (e) {
    return { ok: false, error: (e && e.message) || String(e) };
  }
});

// Converte a request estruturada num objeto HAR (formato que o httpsnippet consome).
function buildHar({ method = 'GET', url = '', headers = {}, body = '' }) {
  let queryString = [];
  try {
    const u = new URL(url);
    queryString = [...u.searchParams.entries()].map(([name, value]) => ({ name, value }));
  } catch {}
  const headerArr = Object.entries(headers || {}).map(([name, value]) => ({
    name,
    value: String(value ?? ''),
  }));
  const har = {
    method: (method || 'GET').toUpperCase(),
    url,
    httpVersion: 'HTTP/1.1',
    cookies: [],
    headers: headerArr,
    queryString,
    headersSize: -1,
    bodySize: -1,
  };
  if (body != null && String(body).length) {
    const ct = headerArr.find((h) => h.name.toLowerCase() === 'content-type');
    har.postData = { mimeType: (ct && ct.value) || 'application/json', text: String(body) };
  }
  return har;
}

ipcMain.handle('http:toSnippet', async (evt, { request, target, client }) => {
  try {
    const { HTTPSnippet } = require('httpsnippet');
    const snippet = new HTTPSnippet(buildHar(request || {})).convert(target, client);
    if (typeof snippet !== 'string')
      return { ok: false, error: 'Conversão não suportada para esse alvo.' };
    return { ok: true, snippet };
  } catch (e) {
    return { ok: false, error: (e && e.message) || String(e) };
  }
});

// Persistência das requests como arquivos .http no projeto (git-friendly, compatível com VS Code REST Client).
function requestsDir(projectPath) {
  return path.join(projectPath, '.carcara', 'requests');
}
function safeName(name) {
  return (
    String(name || '')
      .replace(/[\\/:*?"<>|]/g, '_')
      .trim() || 'request'
  );
}

ipcMain.handle('http:listSaved', (evt, { projectPath }) => {
  try {
    const dir = requestsDir(projectPath);
    if (!fs.existsSync(dir)) return { ok: true, items: [] };
    const items = fs
      .readdirSync(dir)
      .filter((f) => f.toLowerCase().endsWith('.http'))
      .map((f) => ({ name: f.replace(/\.http$/i, '') }))
      .sort((a, b) => a.name.localeCompare(b.name));
    return { ok: true, items };
  } catch (e) {
    return { ok: false, error: (e && e.message) || String(e) };
  }
});

ipcMain.handle('http:readSaved', (evt, { projectPath, name }) => {
  try {
    const text = fs.readFileSync(
      path.join(requestsDir(projectPath), safeName(name) + '.http'),
      'utf8',
    );
    return { ok: true, text };
  } catch (e) {
    return { ok: false, error: (e && e.message) || String(e) };
  }
});

ipcMain.handle('http:saveRequest', (evt, { projectPath, name, request }) => {
  try {
    const dir = requestsDir(projectPath);
    fs.mkdirSync(dir, { recursive: true });
    const text = typeof request === 'string' ? request : buildHttpText(request || {});
    const safe = safeName(name);
    fs.writeFileSync(path.join(dir, safe + '.http'), text);
    return { ok: true, name: safe };
  } catch (e) {
    return { ok: false, error: (e && e.message) || String(e) };
  }
});

ipcMain.handle('http:deleteSaved', (evt, { projectPath, name }) => {
  try {
    fs.unlinkSync(path.join(requestsDir(projectPath), safeName(name) + '.http'));
    return { ok: true };
  } catch (e) {
    return { ok: false, error: (e && e.message) || String(e) };
  }
});

// ---------- MCP connector ----------
// Cliente MCP roda aqui (Node) via mcp-core.cjs; conexões stateful, 1 ativa por vez.

// Bloco B: ponte de requisições servidor→cliente (sampling/elicitation). O handler
// no main empurra a requisição pro renderer e espera a resposta do usuário.
const mcpPending = new Map();
let mcpReqSeq = 0;
function rejectAllPending(reason) {
  for (const [, p] of mcpPending) {
    try {
      p.reject(new Error(reason));
    } catch {}
  }
  mcpPending.clear();
}

ipcMain.handle('mcp:connect', async (evt, { config }) => {
  let oauth;
  try {
    mcpCore.mcpDisconnectAll(); // uma conexão ativa por vez
    rejectAllPending('nova conexão');
    // OAuth (Bloco D): HTTP sem Bearer e com oauth=true → login no navegador.
    if (config && config.transport === 'http' && config.oauth) {
      oauth = await mcpOauth.prepare(config.url, {
        onStatus: (phase) => mainWindow?.webContents.send('mcp:oauth', { phase }),
      });
    }
    const res = await mcpCore.mcpConnect(config, {
      onLog: (text) => mainWindow?.webContents.send('mcp:log', { text }),
      onClose: (connId) => {
        rejectAllPending('conexão encerrada');
        mainWindow?.webContents.send('mcp:closed', { connId });
      },
      onTraffic: ({ dir, message }) =>
        mainWindow?.webContents.send('mcp:traffic', { dir, message, ts: Date.now() }),
      oauth,
      roots: Array.isArray(config?.roots) ? config.roots : [],
      onServerRequest: ({ kind, params }) =>
        new Promise((resolve, reject) => {
          const reqId = String(++mcpReqSeq);
          mcpPending.set(reqId, { resolve, reject });
          mainWindow?.webContents.send('mcp:serverRequest', { reqId, kind, params });
        }),
    });
    return { ok: true, ...res };
  } catch (e) {
    return { ok: false, error: (e && e.message) || String(e) };
  } finally {
    try {
      oauth && oauth.cleanup();
    } catch {}
  }
});
// Resposta do usuário a uma requisição do servidor (sampling/elicitation).
ipcMain.handle('mcp:respondServerRequest', (e, { reqId, result, error }) => {
  const p = mcpPending.get(reqId);
  if (!p) return { ok: false };
  mcpPending.delete(reqId);
  if (error) p.reject(new Error(error));
  else p.resolve(result);
  return { ok: true };
});
ipcMain.handle('mcp:setRoots', async (e, { connId, roots }) => {
  try {
    return { ok: true, ...(await mcpCore.mcpSetRoots(connId, roots)) };
  } catch (err) {
    return { ok: false, error: err.message };
  }
});
ipcMain.handle('mcp:oauthLogout', async (e, { url }) => {
  try {
    return { ok: mcpOauth.clearTokens(url) };
  } catch (err) {
    return { ok: false, error: err.message };
  }
});

ipcMain.handle('mcp:disconnect', async (evt, { connId }) => {
  try {
    await mcpCore.mcpDisconnect(connId);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: (e && e.message) || String(e) };
  }
});

// Listas paginadas (Bloco A): esgota nextCursor pra trazer todos os itens.
ipcMain.handle('mcp:listTools', async (e, { connId }) => {
  try {
    const c = mcpCore.mcpClient(connId);
    return { ok: true, tools: await mcpCore.drainPages((p) => c.listTools(p), 'tools') };
  } catch (err) {
    return { ok: false, error: err.message };
  }
});
ipcMain.handle('mcp:listResources', async (e, { connId }) => {
  try {
    const c = mcpCore.mcpClient(connId);
    return {
      ok: true,
      resources: await mcpCore.drainPages((p) => c.listResources(p), 'resources'),
    };
  } catch (err) {
    return { ok: false, error: err.message };
  }
});
ipcMain.handle('mcp:listResourceTemplates', async (e, { connId }) => {
  try {
    return { ok: true, ...(await mcpCore.mcpListResourceTemplates(connId)) };
  } catch (err) {
    return { ok: false, error: err.message };
  }
});
ipcMain.handle('mcp:listPrompts', async (e, { connId }) => {
  try {
    const c = mcpCore.mcpClient(connId);
    return { ok: true, prompts: await mcpCore.drainPages((p) => c.listPrompts(p), 'prompts') };
  } catch (err) {
    return { ok: false, error: err.message };
  }
});
ipcMain.handle('mcp:subscribeResource', async (e, { connId, uri }) => {
  try {
    return { ok: true, ...(await mcpCore.mcpSubscribeResource(connId, uri)) };
  } catch (err) {
    return { ok: false, error: err.message };
  }
});
ipcMain.handle('mcp:unsubscribeResource', async (e, { connId, uri }) => {
  try {
    return { ok: true, ...(await mcpCore.mcpUnsubscribeResource(connId, uri)) };
  } catch (err) {
    return { ok: false, error: err.message };
  }
});
ipcMain.handle('mcp:complete', async (e, { connId, ref, argName, argValue }) => {
  try {
    return { ok: true, ...(await mcpCore.mcpComplete(connId, ref, argName, argValue)) };
  } catch (err) {
    return { ok: false, error: err.message };
  }
});

ipcMain.handle('mcp:callTool', async (e, { connId, name, args }) => {
  try {
    return {
      ok: true,
      ...(await mcpCore
        .mcpClient(connId)
        .callTool({ name, arguments: args || {} }, undefined, mcpCore.mcpReqOpts(connId))),
    };
  } catch (err) {
    return { ok: false, error: err.message };
  }
});
ipcMain.handle('mcp:readResource', async (e, { connId, uri }) => {
  try {
    return {
      ok: true,
      ...(await mcpCore.mcpClient(connId).readResource({ uri }, mcpCore.mcpReqOpts(connId))),
    };
  } catch (err) {
    return { ok: false, error: err.message };
  }
});
ipcMain.handle('mcp:ping', async (e, { connId }) => {
  try {
    return { ok: true, ...(await mcpCore.mcpPing(connId)) };
  } catch (err) {
    return { ok: false, error: err.message };
  }
});
ipcMain.handle('mcp:setLogLevel', async (e, { connId, level }) => {
  try {
    return { ok: true, ...(await mcpCore.mcpSetLogLevel(connId, level)) };
  } catch (err) {
    return { ok: false, error: err.message };
  }
});
ipcMain.handle('mcp:getPrompt', async (e, { connId, name, args }) => {
  try {
    return {
      ok: true,
      ...(await mcpCore
        .mcpClient(connId)
        .getPrompt({ name, arguments: args || {} }, mcpCore.mcpReqOpts(connId))),
    };
  } catch (err) {
    return { ok: false, error: err.message };
  }
});

// Persistência dos servidores salvos: <projeto>/.carcara/mcp-servers.json (nome -> config).
function mcpServersFile(projectPath) {
  return path.join(projectPath, '.carcara', 'mcp-servers.json');
}
function readMcpServers(projectPath) {
  try {
    return JSON.parse(fs.readFileSync(mcpServersFile(projectPath), 'utf8'));
  } catch {
    return {};
  }
}
ipcMain.handle('mcp:listServers', (e, { projectPath }) => {
  try {
    return { ok: true, servers: readMcpServers(projectPath) };
  } catch (err) {
    return { ok: false, error: err.message };
  }
});
ipcMain.handle('mcp:readServer', (e, { projectPath, name }) => {
  try {
    return { ok: true, config: readMcpServers(projectPath)[name] || null };
  } catch (err) {
    return { ok: false, error: err.message };
  }
});
ipcMain.handle('mcp:saveServer', (e, { projectPath, name, config }) => {
  try {
    const all = readMcpServers(projectPath);
    all[name] = config;
    fs.mkdirSync(path.join(projectPath, '.carcara'), { recursive: true });
    fs.writeFileSync(mcpServersFile(projectPath), JSON.stringify(all, null, 2));
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err.message };
  }
});
ipcMain.handle('mcp:deleteServer', (e, { projectPath, name }) => {
  try {
    const all = readMcpServers(projectPath);
    delete all[name];
    fs.writeFileSync(mcpServersFile(projectPath), JSON.stringify(all, null, 2));
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err.message };
  }
});

// ---------- Preview (dev server) ----------
// Cacheia se um gerenciador está instalado (bun/pnpm/yarn podem não existir).
const cmdCache = new Map();
function cmdAvailable(cmd) {
  if (cmdCache.has(cmd)) return cmdCache.get(cmd);
  let ok = false;
  try {
    const r = require('child_process').spawnSync(cmd, ['--version'], {
      shell: true,
      stdio: 'ignore',
      timeout: 5000,
    });
    ok = !r.error && r.status === 0;
  } catch {
    ok = false;
  }
  cmdCache.set(cmd, ok);
  return ok;
}

// ---------- Onboarding: scaffold de projeto novo ----------
const scaffoldCore = require('./electron/scaffold-core.cjs');
const runningScaffolds = new Map(); // projectPath -> { phase }

function readEntries(dir) {
  try {
    return fs.readdirSync(dir);
  } catch {
    return [];
  }
}

function sendScaffold(projectPath, phase, line) {
  safeSend('scaffold:progress', { projectPath, phase, line: line || '' });
}

// Move o que o create-* gerou (no tempdir) pro projeto. Arquivo do usuário que
// colide vai pra _backup/ (nunca deleta); o gerado vence.
function mergeScaffold(tempDir, projectPath, plan) {
  const backupDir = path.join(projectPath, '_backup');
  for (const name of plan.backup) {
    if (!fs.existsSync(backupDir)) fs.mkdirSync(backupDir, { recursive: true });
    fs.renameSync(path.join(projectPath, name), path.join(backupDir, name));
  }
  for (const name of plan.move) {
    fs.renameSync(path.join(tempDir, name), path.join(projectPath, name));
  }
}

// Reescreve o "name" do package.json com o nome real da pasta do projeto
// (os create-* usam o basename do tempdir). Best-effort: sem package.json ou
// JSON inválido, não faz nada (não é fatal pro scaffold).
function fixPackageName(projectPath) {
  const pkgPath = path.join(projectPath, 'package.json');
  try {
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
    const desired = scaffoldCore.sanitizePackageName(path.basename(projectPath));
    if (pkg.name !== desired) {
      pkg.name = desired;
      fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + '\n');
    }
  } catch {}
}

// Substitui a tela de demo do template por um placeholder mínimo e limpo.
// Best-effort: só sobrescreve arquivos que já existem; se o template mudou e o
// caminho não bate, a demo original permanece (não quebra o scaffold).
function writePlaceholder(projectPath, stackId) {
  const files = scaffoldCore.placeholderFiles(stackId, path.basename(projectPath));
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(projectPath, rel);
    try {
      if (fs.existsSync(abs)) fs.writeFileSync(abs, content);
    } catch {}
  }
}

// ---------- Skills do Claude Code (instalar com 1 clique) ----------
// O wizard de projeto novo oferece a skill `start` pra quem não sabe qual stack
// escolher. Decisões (comando, caminho do link) vêm do catálogo puro; aqui só a
// execução. Skill instalada = link presente em .claude/skills/<dir>.
const skillCatalog = require('./electron/skill-catalog.cjs');
const runningSkillInstalls = new Set();
const SKILL_INSTALL_TIMEOUT_MS = 3 * 60 * 1000;

// Caminho do link, na base do escopo da skill. Escopo 'project' NÃO considera a
// instalação global: o CTA fala do projeto aberto, e quem já rodou o npx global
// alguma vez veria "instalada" para sempre, em projeto nenhum.
function skillLinkPath(id, projectPath) {
  const segs = skillCatalog.linkSegmentsFor(id);
  if (!segs) return null;
  const base = skillCatalog.scopeFor(id) === 'project' ? projectPath : os.homedir();
  return base ? path.join(base, ...segs) : null;
}

// existsSync (e não lstat) de propósito: link quebrado conta como NÃO instalada,
// e o botão de instalar reaparece pra consertar.
function skillInstalled(id, projectPath) {
  const p = skillLinkPath(id, projectPath);
  return !!p && fs.existsSync(p);
}

ipcMain.handle('skill:detect', (_evt, { id, projectPath }) => ({
  installed: skillInstalled(id, projectPath),
  url: skillCatalog.find(id)?.url || null,
}));

ipcMain.handle('skill:install', async (_evt, { id, projectPath }) => {
  const entry = skillCatalog.find(id);
  if (!entry) return { error: 'unknown-skill' };
  if (skillInstalled(id, projectPath)) return { ok: true, alreadyInstalled: true };
  if (runningSkillInstalls.has(id)) return { error: 'already-running' };

  const missing = skillCatalog.requirementsFor(id).filter((c) => !cmdAvailable(c));
  if (missing.length) return { error: `missing-${missing[0]}` };

  // `--project` linka no cwd: sem pasta válida, a skill cairia na home sem ninguém pedir.
  const inProject = skillCatalog.scopeFor(id) === 'project';
  const validProject = !!projectPath && fs.existsSync(projectPath);
  if (inProject && !validProject) return { error: 'no-project' };

  const command = skillCatalog.commandFor(id);
  runningSkillInstalls.add(id);
  let log = '';
  try {
    const code = await new Promise((resolve) => {
      const proc = spawn(command[0], command.slice(1), {
        cwd: validProject ? projectPath : os.homedir(),
        shell: true,
        env: { ...process.env, CI: '1' },
      });
      // npx pode ficar pendurado (rede/prompt); sem teto o CTA gira pra sempre.
      const timer = setTimeout(() => {
        log += '\ntimeout\n';
        try {
          proc.kill();
        } catch {}
      }, SKILL_INSTALL_TIMEOUT_MS);
      const onData = (d) => {
        log += d.toString();
      };
      proc.stdout.on('data', onData);
      proc.stderr.on('data', onData);
      proc.on('exit', (c) => {
        clearTimeout(timer);
        resolve(c);
      });
      proc.on('error', (e) => {
        clearTimeout(timer);
        log += '\n' + e.message + '\n';
        resolve(1);
      });
    });
    // O exit code do npx nem sempre reflete a falha do instalador: confirma pelo link.
    if (code !== 0 || !skillInstalled(id, projectPath)) {
      return { error: 'install-failed', log: log.slice(-4000) };
    }
    return { ok: true };
  } finally {
    runningSkillInstalls.delete(id);
  }
});

ipcMain.handle('scaffold:stacks', () => scaffoldCore.listStacks());

ipcMain.handle('scaffold:probe', (_evt, { projectPath }) => {
  const entries = readEntries(projectPath);
  return {
    scaffoldable: scaffoldCore.isScaffoldable(entries),
    junk: scaffoldCore.junkPresent(entries),
  };
});

ipcMain.handle('scaffold:status', (_evt, { projectPath }) => {
  return runningScaffolds.get(projectPath) || null;
});

ipcMain.handle('scaffold:run', async (_evt, { projectPath, stackId }) => {
  if (runningScaffolds.has(projectPath)) return { error: 'already-running' };
  const command = scaffoldCore.commandFor(stackId);
  if (!command) return { error: 'unknown-stack' };

  // Re-checa na hora: a pasta pode ter deixado de ser scaffoldável por fora.
  if (!scaffoldCore.isScaffoldable(readEntries(projectPath))) {
    return { error: 'not-scaffoldable' };
  }
  if (!(cmdAvailable('node') && cmdAvailable('npm'))) {
    return { error: 'missing-node' };
  }

  const state = { phase: 'scaffolding' };
  runningScaffolds.set(projectPath, state);
  sendScaffold(projectPath, 'scaffolding');

  // tempdir SEMPRE vazio -> os create-* rodam sem prompt de "diretório não vazio".
  const tempDir = path.join(projectPath, scaffoldCore.SCAFFOLD_TEMP_DIR);
  let log = '';
  try {
    fs.rmSync(tempDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 });
    fs.mkdirSync(tempDir, { recursive: true });

    const code = await new Promise((resolve) => {
      const proc = spawn(command[0], command.slice(1), {
        cwd: tempDir,
        shell: true,
        env: { ...process.env, CI: '1' },
      });
      const onData = (d) => {
        const s = d.toString();
        log += s;
        sendScaffold(projectPath, 'scaffolding', s);
      };
      proc.stdout.on('data', onData);
      proc.stderr.on('data', onData);
      proc.on('exit', (c) => resolve(c));
      proc.on('error', (e) => {
        log += '\n' + e.message + '\n';
        resolve(1);
      });
    });
    if (code !== 0) throw new Error(`create falhou (código ${code})`);

    const generated = readEntries(tempDir);
    const plan = scaffoldCore.mergePlan(readEntries(projectPath), generated);
    mergeScaffold(tempDir, projectPath, plan);
    fs.rmSync(tempDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 });

    // Os create-* derivam o "name" do package.json do basename do tempdir
    // (carcara-scaffold-tmp). Reescreve com o nome real da pasta do projeto.
    fixPackageName(projectPath);
    // Troca a tela de demo do template por um placeholder mínimo e limpo.
    writePlaceholder(projectPath, stackId);

    runningScaffolds.delete(projectPath);
    safeSend('scaffold:done', { projectPath });
    return { ok: true };
  } catch (e) {
    try {
      fs.rmSync(tempDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 });
    } catch {}
    runningScaffolds.delete(projectPath);
    safeSend('scaffold:error', { projectPath, message: e.message, log });
    return { error: 'scaffold-failed', message: e.message };
  }
});

// Checa as ferramentas externas que o app depende (tela de preparo do 1º uso).
// SEM cache: o usuário pode ter acabado de instalar algo e clicar em "verificar de novo".
ipcMain.handle('system:checkTools', () => {
  const has = (cmd) => {
    try {
      const r = require('child_process').spawnSync(cmd, ['--version'], {
        shell: true,
        stdio: 'ignore',
        timeout: 8000,
      });
      return !r.error && r.status === 0;
    } catch {
      return false;
    }
  };
  return {
    ok: true,
    git: has('git'),
    node: has('node'),
    npm: has('npm'),
    claude: has('claude'),
    // PHP: no Windows é baixado sob demanda; no Linux/macOS é o php do sistema.
    php: has('php'),
  };
});

function pickPackageManager(p) {
  // Só usa o gerenciador do lockfile se ele estiver realmente instalado; senão, npm.
  if (fs.existsSync(path.join(p, 'pnpm-lock.yaml')) && cmdAvailable('pnpm')) return 'pnpm';
  if (fs.existsSync(path.join(p, 'yarn.lock')) && cmdAvailable('yarn')) return 'yarn';
  if (fs.existsSync(path.join(p, 'bun.lockb')) && cmdAvailable('bun')) return 'bun';
  return 'npm';
}

function detectDevCommand(projectPath) {
  let pkg;
  try {
    pkg = JSON.parse(fs.readFileSync(path.join(projectPath, 'package.json'), 'utf8'));
  } catch {
    return null;
  }
  const scripts = pkg.scripts || {};
  const script = scripts.dev ? 'dev' : scripts.start ? 'start' : scripts.serve ? 'serve' : null;
  if (!script) return null;
  return { manager: pickPackageManager(projectPath), script, pkg };
}

// --- Comando de run por projeto (automatico vs. personalizado) ---
// A parte pura (modo, normalizacao, {port}) mora em electron/run-command.cjs; aqui fica
// so o que precisa de config e de disco. Ver PLANO-COMANDO-RUN-POR-PROJETO.md.
function runConfigFor(projectPath, cfg) {
  const c = cfg || loadConfig();
  return runCommand.normalizeRun(c.projectRun?.[projectPath]);
}

// Projeto é um app Electron? Parte pura em run-command.cjs; aqui só o disco.
function electronInfoFor(projectPath, run) {
  let pkg;
  try {
    pkg = JSON.parse(fs.readFileSync(path.join(projectPath, 'package.json'), 'utf8'));
  } catch {
    return null;
  }
  if (!runCommand.isElectronPackage(pkg)) return null;
  return runCommand.electronInfo(pkg, run, pickPackageManager(projectPath));
}

// A linha que o modo Automatico resolveria AGORA, pra tela mostrar em vez de esconder.
// null quando nao ha nada detectavel (nem script no package.json, nem PHP).
function detectedCommandLabel(projectPath) {
  const cmd = detectDevCommand(projectPath);
  if (cmd) return `${cmd.manager} run ${cmd.script}`;
  if (phpRuntime.detectProjectType(projectPath) === 'php') return 'php -S';
  return null;
}

function hasNodeModules(p) {
  try {
    fs.accessSync(path.join(p, 'node_modules'));
    return true;
  } catch {
    return false;
  }
}
function needsInstall(p, pkg) {
  const deps =
    Object.keys(pkg.dependencies || {}).length + Object.keys(pkg.devDependencies || {}).length;
  return deps > 0 && !hasNodeModules(p);
}

// ---- A gente CONTROLA a porta (não adivinha): escolhe uma livre, força no dev server
// e espera ELA subir. Vínculo em memória, vale enquanto o projeto roda.
// Todas as portas fixas cadastradas (de QUALQUER projeto, rodando ou não). Um projeto
// sem porta fixa nunca deve "roubar" a porta que outro reservou pra si.
function registeredStaticPorts() {
  const ports = loadConfig().projectPorts || {};
  return Object.values(ports)
    .map(Number)
    .filter((n) => Number.isInteger(n) && n >= 1024 && n <= 65535);
}

// Escolhe uma porta livre a partir de 8080. `exceptStatic` = a porta fixa DESTE projeto
// (não deve se auto-excluir quando estamos justamente caindo no aleatório pra ele).
async function pickFreePort({ exceptStatic = 0 } = {}) {
  // Portas que ESTE Carcará já reservou (mesmo processo) + todas as fixas cadastradas.
  const used = new Set(
    [...runningServers.values()].map((e) => Number(e.chosenPort)).filter(Boolean),
  );
  for (const p of registeredStaticPorts()) used.add(p);
  if (exceptStatic) used.delete(Number(exceptStatic));
  let base = 8080;
  // O detect-port só faz bind check TCP (0.0.0.0/127.0.0.1) e não enxerga o
  // runningServers de OUTRO Carcará — e ainda erra quando o dev server escuta só
  // em ::1 (Vite/Astro). Por isso, além do detect-port, a gente faz um probe HTTP
  // real (v4+v6) pra não roubar uma porta que JÁ está servindo de outra instância.
  for (let attempt = 0; attempt < 200; attempt++) {
    while (used.has(base)) base++;
    let candidate;
    try {
      candidate = await detectPort(base);
    } catch {
      candidate = base;
    }
    if (used.has(candidate)) {
      base = candidate + 1;
      continue;
    }
    if (await probePort(candidate)) {
      // Já tem alguém vivo aqui (outro Carcará?). Marca e tenta a próxima.
      used.add(candidate);
      base = candidate + 1;
      continue;
    }
    return candidate;
  }
  return base;
}

// Encerra o processo que estiver ESCUTANDO numa porta (opção "Encerrar o que está lá"
// do modal de conflito de porta fixa). Só é chamado quando o usuário decide de propósito
// — nunca automaticamente. Windows: acha o PID via netstat e mata com taskkill; POSIX:
// lsof + kill. Resolve true/false sem lançar.
function killPortOccupant(port) {
  const { exec } = require('child_process');
  return new Promise((resolve) => {
    if (process.platform === 'win32') {
      exec('netstat -ano', { windowsHide: true }, (err, stdout) => {
        if (err || !stdout) return resolve(false);
        const portMap = parseNetstatListening(stdout);
        const owner = portMap.get(Number(port));
        if (!owner) return resolve(false);
        exec(`taskkill /F /T /PID ${owner}`, { windowsHide: true }, (e) => resolve(!e));
      });
    } else {
      exec(`lsof -ti tcp:${port} | xargs -r kill -9`, () => resolve(true));
    }
  });
}

// PIDs "raiz" vivos de um projeto: terminais Claude, shell livre, sessões da
// Carcará AI e o Preview que o app subiu. A dona de uma porta descende de um destes.
function rootPidsFor(projectPath) {
  const roots = new Set();
  const add = (pid) => {
    const n = Number(pid);
    if (n > 0) roots.add(n);
  };
  for (const t of terminals.values()) if (t.projectPath === projectPath) add(t.pty?.pid);
  for (const sh of shells.values()) if (sh.projectPath === projectPath) add(sh.pty?.pid);
  for (const [sid, entry] of chatProcs)
    if (carcaraProjects.get(sid) === projectPath) add(entry.proc?.pid);
  const srv = runningServers.get(projectPath);
  if (srv) add(srv.proc?.pid);
  return roots;
}

// Resolve a porta pra subir o preview de um projeto, respeitando a porta FIXA (se houver).
// Retorna { port } pronto pra subir, ou { conflict, port } quando a fixa está ocupada por
// processo externo e o usuário ainda não decidiu. `decision`:
//   - 'random' → ignora a fixa desta vez (sem apagar a preferência), pega uma aleatória.
//   - 'kill'   → encerra quem está na fixa e reusa; se não liberar, cai no aleatório.
async function resolveStartPort(projectPath, decision) {
  const staticPort = Number(loadConfig().projectPorts?.[projectPath]) || 0;
  if (!staticPort) return { port: await pickFreePort() };
  if (decision === 'random') return { port: await pickFreePort({ exceptStatic: staticPort }) };
  // Livre? (probe HTTP v4+v6 — vale tanto pra processo externo quanto outro Carcará.)
  if (!(await probePort(staticPort))) return { port: staticPort };
  if (decision === 'kill') {
    await killPortOccupant(staticPort);
    await new Promise((r) => setTimeout(r, 500));
    if (!(await probePort(staticPort))) return { port: staticPort };
    return { port: await pickFreePort({ exceptStatic: staticPort }) };
  }
  return { conflict: true, port: staticPort };
}

// Como forçar a porta em cada framework (detecta pelas deps do package.json).
function devPortFlags(pkg, port) {
  const d = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) };
  const has = (n) => Boolean(d[n]);
  // Sem --strictPort: se a porta estiver disputada, o Vite pula pra próxima
  // (e a gente detecta a porta real pelo log). strictPort fazia ele morrer na hora.
  if (has('vite')) return ['--port', String(port)];
  if (has('astro')) return ['--port', String(port)];
  if (has('next')) return ['--port', String(port)];
  if (has('nuxt')) return ['--port', String(port)];
  if (has('@angular/cli') || has('@angular/core')) return ['--port', String(port)];
  if (has('@vue/cli-service')) return ['--port', String(port)];
  if (has('parcel')) return ['--port', String(port)];
  // react-scripts (CRA) e desconhecidos: só via env PORT (passar --port quebraria).
  return [];
}

function sendLog(projectPath, text) {
  safeSend('preview:log', { projectPath, chunk: text });
}
function sendPhase(projectPath, text) {
  safeSend('preview:phase', { projectPath, text });
}

// Testa se há um servidor HTTP de verdade respondendo nessa porta
// (um GET real — não só conexão TCP — pra ignorar processos zumbis que resetam).
// Tenta IPv4 e IPv6 porque alguns dev servers (Astro/Vite) escutam só no ::1.
function probeOne(host, port) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (v) => {
      if (!settled) {
        settled = true;
        resolve(v);
      }
    };
    // HEAD (não GET): qualquer resposta HTTP já prova "servidor vivo", e HEAD não força
    // render de página inteira — sem isso, cada tick do probe dispara um SSR completo no
    // dev server, empilhando trabalho e mantendo o tempo de resposta alto de propósito.
    // Timeout folgado (8s): Next/SSR pesado leva 2–3s no primeiro hit; 1,5s marcava um
    // servidor vivo-porém-lento como morto e o Preview nunca abria.
    const req = http.request({ host, port, path: '/', method: 'HEAD', timeout: 8000 }, (res) => {
      res.destroy();
      finish(true);
    });
    req.on('error', () => finish(false));
    req.on('timeout', () => {
      req.destroy();
      finish(false);
    });
    req.end();
  });
}
function probePort(port) {
  return Promise.all([probeOne('127.0.0.1', port), probeOne('::1', port)]).then((rs) =>
    rs.some(Boolean),
  );
}

function runInstall(projectPath, manager) {
  return new Promise((resolve) => {
    const proc = spawn(manager, ['install'], { cwd: projectPath, shell: true, env: process.env });
    proc.stdout.on('data', (d) => sendLog(projectPath, d.toString()));
    proc.stderr.on('data', (d) => sendLog(projectPath, d.toString()));
    proc.on('exit', (code) => resolve(code));
    proc.on('error', (e) => {
      sendLog(projectPath, '\n' + e.message + '\n');
      resolve(1);
    });
  });
}

async function startPhpPreview(projectPath, decision) {
  // Resolve a porta ANTES de reservar/baixar: se a fixa está ocupada por processo
  // externo e o usuário não decidiu, devolve o conflito pro renderer (modal) sem
  // mexer no estado — o renderer reabre com a decisão.
  const resolved = await resolveStartPort(projectPath, decision);
  if (resolved.conflict) return { portConflict: true, port: resolved.port };
  const port = resolved.port;

  const entry = { proc: null, url: null, port: null, log: '' };
  runningServers.set(projectPath, entry);

  // 1) Garante o runtime PHP (baixa na 1ª vez).
  let phpExe;
  try {
    const cacheBaseDir = path.join(app.getPath('userData'), 'runtimes', 'php');
    phpExe = await phpRuntime.ensurePhpRuntime({
      cacheBaseDir,
      onPhase: (m) => sendPhase(projectPath, m),
    });
  } catch (e) {
    runningServers.delete(projectPath);
    sendLog(projectPath, '\n[erro] ' + e.message + '\n');
    return { error: e.message };
  }

  // Se o projeto foi parado/trocado durante o download, aborta sem subir (evita php órfão).
  if (runningServers.get(projectPath) !== entry) return { stopped: true };

  // 2) php -S na porta já resolvida (fixa ou livre), no docroot certo.
  entry.chosenPort = port;
  const docroot = phpRuntime.resolvePhpDocroot(projectPath);
  const args = phpRuntime.buildPhpServeArgs({ port, docroot });
  console.log(
    `[preview:php] ${path.basename(projectPath)} -> porta ${port} | php ${args.join(' ')}`,
  );
  sendPhase(projectPath, `Porta livre escolhida: ${port}`);
  sendPhase(projectPath, `Subindo: php ${args.join(' ')}`);

  const startedAt = Date.now();
  const proc = spawn(phpExe, args, { cwd: projectPath, env: { ...process.env } });
  entry.proc = proc;

  const markReady = (foundPort) => {
    if (entry.url) return;
    entry.port = foundPort;
    entry.url = `http://localhost:${foundPort}`;
    if (entry.probe) {
      clearInterval(entry.probe);
      entry.probe = null;
    }
    console.log(`[preview:php] ${path.basename(projectPath)} pronto em ${entry.url}`);
    sendPhase(projectPath, `Preview pronto em ${entry.url}`);
    safeSend('preview:ready', { projectPath, url: entry.url });
  };

  const onData = (d) => {
    const s = d.toString();
    entry.log += s;
    sendLog(projectPath, s);
  };
  proc.stdout.on('data', onData);
  proc.stderr.on('data', onData);

  // Probe determinístico: a porta que escolhemos e forçamos.
  // Guarda `probing`: não dispara probe novo enquanto o anterior está em voo, senão o
  // intervalo empilha requisições no servidor e mantém a resposta lenta de propósito.
  entry.probe = setInterval(async () => {
    if (entry.url || entry.probing) return;
    entry.probing = true;
    try {
      if (await probePort(port)) markReady(port);
    } finally {
      entry.probing = false;
    }
  }, 600);

  proc.on('exit', (code) => {
    if (entry.probe) {
      clearInterval(entry.probe);
      entry.probe = null;
    }
    if (!entry.url) {
      const elapsedMs = Date.now() - startedAt;
      if (phpRuntime.isVcRedistError({ log: entry.log, elapsedMs })) {
        sendLog(
          projectPath,
          '\n[PHP não pôde iniciar] Falta o "Visual C++ Redistributable" da Microsoft.\n' +
            'Instale o VC redist x64 e tente de novo:\n' +
            'https://aka.ms/vs/17/release/vc_redist.x64.exe\n',
        );
      } else {
        sendLog(projectPath, `\n[servidor PHP encerrou sem subir — código ${code}]\n`);
      }
    }
    runningServers.delete(projectPath);
    stopLanShare(projectPath);
    safeSend('preview:exit', { projectPath });
  });
  proc.on('error', (e) => sendLog(projectPath, '\n[erro ao iniciar php] ' + e.message + '\n'));

  return { running: true, starting: true, cmd: `php ${args.join(' ')}` };
}

// Sobe o Preview pelo comando que a PESSOA cadastrou (Configuracoes > Projetos), em vez
// do script adivinhado no package.json. Existe porque a deteccao universal quebra em todo
// projeto cujo "rodar" nao e um servidor web: o caso que motivou isto e abrir o proprio
// Carcara dentro do Carcara, onde `npm run dev` sobe o Electron e o Preview ficava
// eternamente procurando a porta.
//
// A porta continua sendo NOSSA escolha (fixa ou livre), mas nao da pra injetar --port numa
// linha arbitraria: vai no ambiente (PORT) e, pra quem precisa dela na linha, o {port} do
// comando e trocado aqui. Sem instalar dependencia: o comando pode nem ser de Node.
async function startCustomPreview(projectPath, decision, run) {
  const resolved = await resolveStartPort(projectPath, decision);
  if (resolved.conflict) return { portConflict: true, port: resolved.port };
  const port = resolved.port;

  const entry = { proc: null, url: null, port: null, log: '' };
  runningServers.set(projectPath, entry);
  entry.chosenPort = port;

  const line = runCommand.customCommandFor(run, port);
  console.log(`[preview] ${path.basename(projectPath)} -> porta ${port} | ${line}`);
  sendPhase(projectPath, `Porta escolhida: ${port}`);
  sendPhase(projectPath, `Subindo (comando do projeto): ${line}`);

  const env = { ...process.env, PORT: String(port), BROWSER: 'none', FORCE_COLOR: '1' };
  // Linha inteira pro shell (`shell: true` com string): o comando vem escrito a mao, com
  // aspas e operadores que so o shell sabe separar.
  const proc = spawn(line, { cwd: projectPath, shell: true, env });
  superviseServer({ projectPath, entry, proc, port });

  return { running: true, starting: true, cmd: line };
}

ipcMain.handle('preview:start', async (evt, { projectPath, decision }) => {
  if (runningServers.has(projectPath)) {
    const e = runningServers.get(projectPath);
    if (e.url) safeSend('preview:ready', { projectPath, url: e.url });
    return { running: true, url: e.url };
  }
  // Comando escrito pela pessoa vence qualquer deteccao, inclusive a de PHP: se ela
  // digitou o que roda ali, adivinhar por cima seria ignorar a decisao dela.
  const run = runConfigFor(projectPath);
  if (runCommand.isCustom(run)) {
    return startCustomPreview(projectPath, decision, run);
  }
  // Ramifica por tipo de projeto. Node é o fluxo de sempre (abaixo, INTOCADO).
  const projectType = phpRuntime.detectProjectType(projectPath);
  if (projectType === 'php') {
    return startPhpPreview(projectPath, decision);
  }
  const cmd = detectDevCommand(projectPath);
  if (!cmd) return { error: 'Nenhum script dev/start/serve no package.json' };

  // Resolve a porta ANTES de reservar/instalar: se a porta fixa está ocupada por
  // processo externo e o usuário não decidiu, devolve o conflito pro renderer (modal)
  // sem tocar no estado — evita instalar/reservar à toa e deixa o retry limpo.
  const resolved = await resolveStartPort(projectPath, decision);
  if (resolved.conflict) return { portConflict: true, port: resolved.port };
  const port = resolved.port;

  // Reserva a entrada já, pra não tentar abrir duas vezes enquanto instala.
  const entry = { proc: null, url: null, port: null, log: '' };
  runningServers.set(projectPath, entry);

  // 1) Primeira vez? Instala as dependências.
  if (needsInstall(projectPath, cmd.pkg)) {
    sendPhase(
      projectPath,
      `Instalando dependências com ${cmd.manager} (primeira vez, pode demorar)…`,
    );
    const code = await runInstall(projectPath, cmd.manager);
    if (code !== 0) {
      runningServers.delete(projectPath);
      return { error: `Falha ao instalar dependências (${cmd.manager} install). Veja o log.` };
    }
  }

  // 2) Força o dev server na porta já resolvida (fixa ou livre) e espera ELA subir.
  entry.chosenPort = port;
  const flags = devPortFlags(cmd.pkg, port);
  const args =
    cmd.manager === 'npm'
      ? ['run', cmd.script, ...(flags.length ? ['--', ...flags] : [])]
      : [cmd.script, ...flags];
  console.log(
    `[preview] ${path.basename(projectPath)} -> porta livre ${port} | ${cmd.manager} ${args.join(' ')}`,
  );
  sendPhase(projectPath, `Porta livre escolhida: ${port}`);
  sendPhase(projectPath, `Subindo: ${cmd.manager} ${args.join(' ')}`);

  const env = { ...process.env, PORT: String(port), BROWSER: 'none', FORCE_COLOR: '1' };
  const proc = spawn(cmd.manager, args, { cwd: projectPath, shell: true, env });
  superviseServer({ projectPath, entry, proc, port });

  return { running: true, starting: true, cmd: `${cmd.manager} ${args.join(' ')}` };
});

// Vigia um dev server que acabou de subir: acumula o log, procura a porta e avisa o
// renderer quando o site responde. Compartilhado pelo fluxo de sempre (script do
// package.json) e pelo comando personalizado do projeto - os dois sobem processos
// diferentes, mas a espera pela porta e a saida sao identicas. O caminho de PHP tem a
// propria copia (mensagem de erro de VC redist), de proposito.
function superviseServer({ projectPath, entry, proc, port }) {
  const startedAt = Date.now();
  entry.proc = proc;

  const markReady = (foundPort) => {
    if (entry.url) return;
    entry.port = foundPort;
    entry.url = `http://localhost:${foundPort}`;
    if (entry.probe) {
      clearInterval(entry.probe);
      entry.probe = null;
    }
    console.log(`[preview] ${path.basename(projectPath)} pronto em ${entry.url}`);
    sendPhase(projectPath, `Preview pronto em ${entry.url}`);
    safeSend('preview:ready', { projectPath, url: entry.url });
  };

  const onData = (d) => {
    const s = d.toString();
    entry.log += s;
    sendLog(projectPath, s);
  };
  proc.stdout.on('data', onData);
  proc.stderr.on('data', onData);

  // Caminho principal (determinístico): espera a porta que ESCOLHEMOS e forçamos subir.
  // Plano B: se o framework ignorou a flag e subiu noutra porta, usa a que ELE imprimiu.
  // Guarda `probing`: um probe por vez (o intervalo NÃO empilha requisições no dev server).
  entry.probe = setInterval(async () => {
    if (entry.url || entry.probing) return;
    entry.probing = true;
    try {
      if (await probePort(port)) {
        markReady(port);
        return;
      }
      const urls = [
        ...entry.log.matchAll(/https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1?\]):(\d+)/gi),
      ];
      if (urls.length) {
        const p = Number(urls[urls.length - 1][1]);
        if (p !== port && p >= 1024 && p <= 65535 && (await probePort(p))) {
          markReady(p);
          return;
        }
      }
      // Rede de segurança (fail-open): o dev server já anunciou "pronto" no log
      // (Next: "✓ Ready in Xs"; Vite/Next: "Local: http://…") mas o probe não passou em
      // 60s. Melhor abrir o webview na porta forçada — o servidor ESTÁ de pé (o Chrome o
      // alcança) — do que deixar o usuário preso no terminal pra sempre.
      if (Date.now() - startedAt > 60000 && /\bReady in\b|Local:\s*https?:\/\//i.test(entry.log)) {
        markReady(port);
      }
    } finally {
      entry.probing = false;
    }
  }, 600);

  proc.on('exit', (code) => {
    if (entry.probe) {
      clearInterval(entry.probe);
      entry.probe = null;
    }
    if (!entry.url) {
      console.log(`[preview] ${path.basename(projectPath)} encerrou sem subir (código ${code})`);
      sendLog(projectPath, `\n[servidor encerrou sem subir — código ${code}]\n`);
    }
    runningServers.delete(projectPath);
    stopLanShare(projectPath);
    safeSend('preview:exit', { projectPath });
  });
  proc.on('error', (e) => sendLog(projectPath, '\n[erro ao iniciar] ' + e.message + '\n'));
}

// Retorna o log já acumulado (pra reexibir quando o projeto é reaberto).
ipcMain.handle('preview:log:get', (evt, { projectPath }) => {
  const e = runningServers.get(projectPath);
  return e ? e.log : '';
});

ipcMain.handle('preview:stop', async (evt, { projectPath }) => {
  stopLanShare(projectPath);
  const e = runningServers.get(projectPath);
  if (e) {
    if (e.probe) clearInterval(e.probe);
    runningServers.delete(projectPath);
    // Espera a árvore MORRER de fato antes de resolver: assim o "reiniciar"
    // (stop→start) não relança na porta enquanto o servidor antigo ainda a segura.
    await killProc(e.proc);
  }
  return { stopped: true };
});

// ---- "Abrir no celular": repasse do preview pra rede local (electron/lan-share.cjs) ----
// Um repasse por projeto. Desliga sozinho quando o servidor do projeto para/cai e ao
// fechar o app: a rede só fica aberta enquanto o usuário está olhando pra isso.
const lanShares = new Map(); // projectPath -> { share, targetPort }
// Últimos eventos do repasse por projeto (painel de logs do card). Sobrevive a parar e
// religar o compartilhamento; some ao fechar o app.
const lanLogs = new Map(); // projectPath -> entry[]
const LAN_LOG_MAX = 300;
function pushLanLog(projectPath, entry) {
  const list = lanLogs.get(projectPath) || [];
  list.push(entry);
  if (list.length > LAN_LOG_MAX) list.splice(0, list.length - LAN_LOG_MAX);
  lanLogs.set(projectPath, list);
  safeSend('lan:log', { projectPath, entry });
}

function stopLanShare(projectPath, { notify = true } = {}) {
  const cur = lanShares.get(projectPath);
  if (!cur) return;
  lanShares.delete(projectPath);
  cur.share.close().catch(() => {});
  if (notify) safeSend('lan:stopped', { projectPath });
}

ipcMain.handle('lan:start', async (evt, { projectPath, url }) => {
  const target = lanShare.localTarget(url);
  if (!target) return { error: 'not_local' };
  const ip = lanShare.pickLanAddress();
  if (!ip) return { error: 'no_network' };
  let cur = lanShares.get(projectPath);
  if (cur && cur.targetPort !== target.port) {
    stopLanShare(projectPath, { notify: false });
    cur = null;
  }
  if (!cur) {
    try {
      cur = {
        share: await lanShare.startLanShare({
          targetPort: target.port,
          onLog: (entry) => pushLanLog(projectPath, entry),
        }),
        targetPort: target.port,
      };
    } catch (e) {
      return { error: 'listen', message: e.message };
    }
    lanShares.set(projectPath, cur);
  }
  return { url: `http://${ip}:${cur.share.port}${target.path}` };
});

ipcMain.handle('lan:stop', (evt, { projectPath }) => {
  stopLanShare(projectPath, { notify: false });
  return { ok: true };
});

ipcMain.handle('lan:status', (evt, { projectPath }) => ({ active: lanShares.has(projectPath) }));
ipcMain.handle('lan:logs', (evt, { projectPath }) => lanLogs.get(projectPath) || []);
ipcMain.handle('lan:logs:clear', (evt, { projectPath }) => {
  lanLogs.delete(projectPath);
  return { ok: true };
});

ipcMain.handle('preview:status', (evt, { projectPath }) => {
  const e = runningServers.get(projectPath);
  return e ? { running: true, url: e.url } : { running: false };
});
