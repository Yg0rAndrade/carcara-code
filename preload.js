const { contextBridge, ipcRenderer, webUtils, webFrame } = require('electron');

contextBridge.exposeInMainWorld('api', {
  // Sistema operacional ('win32' | 'linux' | 'darwin'). Usado pra mostrar
  // dependências específicas de plataforma (ex.: PHP só aparece fora do Windows).
  platform: process.platform,

  getConfig: () => ipcRenderer.invoke('config:get'),

  // Barra de título própria: recuo do semáforo (Mac) e cores dos botões nativos.
  titleBarInfo: () => ipcRenderer.invoke('window:titlebar'),
  setTitleBarColors: (colors) => ipcRenderer.invoke('window:titlebar-colors', colors),

  // Versão do app, pra mostrar no rail e na tela Sobre.
  getAppVersion: () => ipcRenderer.invoke('app:getVersion'),

  // Auto-atualização: checa/baixa/instala. O status chega por on('update:status', …).
  updateCheck: () => ipcRenderer.invoke('update:check'),
  updateDownload: () => ipcRenderer.invoke('update:download'),
  updateInstall: () => ipcRenderer.invoke('update:install'),

  // Detecta as ferramentas externas (git/node/npm/claude) pra tela de preparo do 1º uso
  checkTools: () => ipcRenderer.invoke('system:checkTools'),

  // Flag "já preparei meu PC" — persistida no config.json (aparece só uma vez)
  isSetupDone: () => ipcRenderer.invoke('setup:isDone'),
  markSetupDone: () => ipcRenderer.invoke('setup:markDone'),

  // Zoom da JANELA do app (Ctrl +/-/0 e o controle nas Configurações). Mexe só no
  // host (rail, chat, abas…); o webview do preview tem zoom próprio (tratado no main
  // quando o foco está nele). Passos de 10%, entre 50% e 200%. Devolve o fator
  // aplicado (1 = 100%) pra a UI mostrar a porcentagem.
  zoom: (dir) => {
    const cur = webFrame.getZoomFactor();
    const next = dir === 'reset' ? 1 : dir === 'in' ? cur + 0.1 : cur - 0.1;
    const clamped = Math.max(0.5, Math.min(2, Math.round(next * 10) / 10));
    webFrame.setZoomFactor(clamped);
    return clamped;
  },
  setZoom: (factor) => {
    const clamped = Math.max(0.5, Math.min(2, Number(factor) || 1));
    webFrame.setZoomFactor(clamped);
    return clamped;
  },
  getZoom: () => webFrame.getZoomFactor(),

  // CLI de IA por projeto (qual ferramenta sobe nas sessões daquele projeto)
  getAi: (projectPath) => ipcRenderer.invoke('ai:get', { projectPath }),
  setAi: (projectPath, ais, custom) => ipcRenderer.invoke('ai:set', { projectPath, ais, custom }),
  // Porta fixa por projeto (opcional).
  getPort: (projectPath) => ipcRenderer.invoke('port:get', { projectPath }),
  setPort: (projectPath, port) => ipcRenderer.invoke('port:set', { projectPath, port }),
  getRun: (projectPath) => ipcRenderer.invoke('run:get', { projectPath }),
  setRun: (projectPath, run) => ipcRenderer.invoke('run:set', { projectPath, ...run }),
  // Portas em LISTEN que pertencem ao projeto (terminais/preview e filhos). Sob demanda.
  listPorts: (projectPath) => ipcRenderer.invoke('ports:list', { projectPath }),
  killPort: (port) => ipcRenderer.invoke('ports:kill', { port }),

  // Catálogo (receitas MOSTRADAS) e detecção das CLIs de IA. O app não instala nada:
  // o console abaixo é um shell comum e quem roda o comando é o usuário. O evento
  // 'aiConsole:data' chega pelo on(...) genérico abaixo.
  aiCatalog: () => ipcRenderer.invoke('ai:catalog'),
  aiDetected: () => ipcRenderer.invoke('ai:detected'),
  aiStatus: (force) => ipcRenderer.invoke('ai:status', { force }),
  // Caminho do binário da CLI, pro painel "Desinstalar" (null se não achar).
  whichBin: (key) => ipcRenderer.invoke('ai:whichBin', { key }),
  aiConsoleEnsure: (cols, rows) => ipcRenderer.invoke('aiConsole:ensure', { cols, rows }),
  aiConsoleInput: (data) => ipcRenderer.send('aiConsole:input', { data }),
  aiConsoleResize: (cols, rows) => ipcRenderer.send('aiConsole:resize', { cols, rows }),
  getLayout: () => ipcRenderer.invoke('layout:get'),
  setLayout: (layout) => ipcRenderer.invoke('layout:set', layout),
  getProjectLayout: (projectPath) => ipcRenderer.invoke('layout:getProject', { projectPath }),
  setProjectLayout: (projectPath, claudeSide) =>
    ipcRenderer.invoke('layout:setProject', { projectPath, claudeSide }),
  addProjects: () => ipcRenderer.invoke('projects:add'),
  removeProject: (projectPath) => ipcRenderer.invoke('projects:remove', { projectPath }),
  reorderProjects: (paths) => ipcRenderer.invoke('projects:reorder', { paths }),
  listProjects: () => ipcRenderer.invoke('projects:list'),
  setRail: (rail) => ipcRenderer.invoke('rail:set', { rail }),
  renameProject: (projectPath, name) =>
    ipcRenderer.invoke('projects:rename', { projectPath, name }),
  setProjectColor: (projectPath, color) =>
    ipcRenderer.invoke('projects:setColor', { projectPath, color }),
  setProjectIcon: (projectPath, dataUrl) =>
    ipcRenderer.invoke('projects:setIcon', { projectPath, dataUrl }),
  resetProjectCustom: (projectPath) => ipcRenderer.invoke('projects:resetCustom', { projectPath }),

  // Sessões do Claude Code (várias por projeto)
  sessionsList: (projectPath) => ipcRenderer.invoke('sessions:list', { projectPath }),
  sessionsCreate: (projectPath, name) =>
    ipcRenderer.invoke('sessions:create', { projectPath, name }),
  sessionsRename: (projectPath, sessionId, name) =>
    ipcRenderer.invoke('sessions:rename', { projectPath, sessionId, name }),
  sessionsClose: (projectPath, sessionId) =>
    ipcRenderer.invoke('sessions:close', { projectPath, sessionId }),
  sessionRefreshTitle: (projectPath, sessionId) =>
    ipcRenderer.invoke('session:refreshTitle', { projectPath, sessionId }),
  sessionSetCli: (projectPath, sessionId, cli) =>
    ipcRenderer.invoke('session:setCli', { projectPath, sessionId, cli }),

  // Painel de Tasks: assina a sessão da aba ativa; o snapshot chega pelo push
  // 'todos:snapshot' via on(...). Uma assinatura por vez (o painel é um só).
  todosSubscribe: (projectPath, sessionId) =>
    ipcRenderer.invoke('todos:subscribe', { projectPath, sessionId }),
  todosUnsubscribe: () => ipcRenderer.invoke('todos:unsubscribe'),

  // Terminal (Claude Code real) — por sessão
  termEnsure: (sessionId, projectPath, cols, rows, theme) =>
    ipcRenderer.invoke('term:ensure', { sessionId, projectPath, cols, rows, theme }),
  termInput: (sessionId, data) => ipcRenderer.send('term:input', { sessionId, data }),
  termResize: (sessionId, cols, rows) => ipcRenderer.send('term:resize', { sessionId, cols, rows }),

  // Casa o tema do Claude Code (settings.json) com o tema do terminal
  applyClaudeTheme: (theme) => ipcRenderer.invoke('claude:applyTheme', { theme }),

  // Atividade do Claude: avisa o main qual projeto está em foco (pra não notificar/badgear
  // o que você já está olhando) e lê/grava o toggle de notificações. Os eventos
  // 'activity:state' e 'activity:focus' chegam pelo `on(...)` genérico abaixo.
  setActiveProject: (projectPath) => ipcRenderer.send('activity:setActive', { projectPath }),
  getNotify: () => ipcRenderer.invoke('notify:get'),
  setNotify: (enabled) => ipcRenderer.invoke('notify:set', { enabled }),

  // Antigravity sem pedir permissão (--dangerously-skip-permissions). Preferência
  // global, lida a cada nova aba que sobe o `agy`.
  getAgyYolo: () => ipcRenderer.invoke('agyYolo:get'),
  setAgyYolo: (enabled) => ipcRenderer.invoke('agyYolo:set', { enabled }),
  getLang: () => ipcRenderer.invoke('lang:get'),
  setLang: (lang) => ipcRenderer.invoke('lang:set', { lang }),

  // Modo do painel de chat: 'cli' (terminal real, padrão) ou 'chat' (UI assistant-ui)
  getChatMode: () => ipcRenderer.invoke('chatMode:get'),
  setChatMode: (mode) => ipcRenderer.invoke('chatMode:set', { mode }),
  // Plugins locais (electron/plugins/): visuais de chat alternativos pras abas do Claude.
  listPlugins: () => ipcRenderer.invoke('plugins:list'),
  pluginChatView: (id, projectPath, tabId) =>
    ipcRenderer.invoke('plugins:chatView', { id, projectPath, tabId }),
  pluginTheme: (tokens) => ipcRenderer.send('plugins:theme', tokens),

  // Ponte de chat headless (assistant-ui ↔ `claude -p` stream-json). Os eventos chegam
  // pelo push 'chat:event' via on(...). Additivo — não substitui o terminal (term:*).
  chatStart: (sessionId, projectPath, cli) =>
    ipcRenderer.invoke('chat:start', { sessionId, projectPath, cli }),
  chatSend: (sessionId, projectPath, text, cli, images) =>
    ipcRenderer.invoke('chat:send', { sessionId, projectPath, text, cli, images }),
  chatAbort: (sessionId) => ipcRenderer.send('chat:abort', { sessionId }),
  chatClose: (sessionId) => ipcRenderer.invoke('chat:close', { sessionId }),

  // Carcará (agente headless nativo). Eventos chegam pelo push 'carcara:event' via
  // on(...) genérico abaixo.
  carcaraEnsure: (sessionId, projectPath) =>
    ipcRenderer.invoke('carcara:ensure', { sessionId, projectPath }),
  carcaraSend: (sessionId, text, images) =>
    ipcRenderer.invoke('carcara:send', { sessionId, text, images }),
  carcaraAbort: (sessionId) => ipcRenderer.send('carcara:abort', { sessionId }),
  carcaraApprove: (sessionId, permissionId, ok) =>
    ipcRenderer.invoke('carcara:approve', { sessionId, permissionId, ok }),
  carcaraDispose: (sessionId) => ipcRenderer.send('carcara:dispose', { sessionId }),

  // Seletor de shell do terminal (Configurações › Terminal). Lista os instalados e persiste
  // a escolha; vale para novas sessões.
  listShells: () => ipcRenderer.invoke('shell:list'),
  setShell: (id) => ipcRenderer.invoke('shell:setPref', { id }),
  rescanShells: () => ipcRenderer.invoke('shell:rescan'),
  // Terminais livres (shell comum) — N por projeto, keyed por termId
  shellEnsure: (termId, projectPath, cols, rows) =>
    ipcRenderer.invoke('shell:ensure', { termId, projectPath, cols, rows }),
  shellInput: (termId, data) => ipcRenderer.send('shell:input', { termId, data }),
  shellResize: (termId, cols, rows) => ipcRenderer.send('shell:resize', { termId, cols, rows }),
  shellClose: (termId) => ipcRenderer.invoke('shell:close', { termId }),

  // Projetos remotos (SSH)
  addRemote: (profile, secret) => ipcRenderer.invoke('remotes:add', { profile, secret }),
  getRemote: (projectPath) => ipcRenderer.invoke('remotes:get', { projectPath }),
  updateRemoteAuth: (projectPath, authType, keyPath, secret) =>
    ipcRenderer.invoke('remotes:updateAuth', { projectPath, authType, keyPath, secret }),
  testRemote: (profile, secret) => ipcRenderer.invoke('remote:test', { profile, secret }),
  sshConfigHosts: () => ipcRenderer.invoke('ssh:configHosts'),
  reconnectRemote: (projectPath) => ipcRenderer.invoke('remote:reconnect', { projectPath }),
  // Preview remoto: portas em escuta na VPS e o túnel (ssh -L) que as traz pro webview.
  remotePorts: (projectPath) => ipcRenderer.invoke('remote:ports', { projectPath }),
  openRemoteTunnel: (projectPath, port) =>
    ipcRenderer.invoke('remote:tunnel:open', { projectPath, port }),
  closeRemoteTunnel: (projectPath, port) =>
    ipcRenderer.invoke('remote:tunnel:close', { projectPath, port }),
  remoteTunnels: (projectPath) => ipcRenderer.invoke('remote:tunnel:list', { projectPath }),

  // Git (source control)
  gitIsRepo: (projectPath) => ipcRenderer.invoke('git:isRepo', { projectPath }),
  gitStatus: (projectPath) => ipcRenderer.invoke('git:status', { projectPath }),
  gitDiff: (projectPath, file, staged, untracked) =>
    ipcRenderer.invoke('git:diff', { projectPath, file, staged, untracked }),
  gitStage: (projectPath, files) => ipcRenderer.invoke('git:stage', { projectPath, files }),
  gitUnstage: (projectPath, files) => ipcRenderer.invoke('git:unstage', { projectPath, files }),
  gitCommit: (projectPath, message) => ipcRenderer.invoke('git:commit', { projectPath, message }),
  gitPush: (projectPath) => ipcRenderer.invoke('git:push', { projectPath }),
  gitPull: (projectPath) => ipcRenderer.invoke('git:pull', { projectPath }),
  gitBranches: (projectPath) => ipcRenderer.invoke('git:branches', { projectPath }),
  gitCheckout: (projectPath, branch) => ipcRenderer.invoke('git:checkout', { projectPath, branch }),
  gitCreateBranch: (projectPath, name) =>
    ipcRenderer.invoke('git:createBranch', { projectPath, name }),
  gitInit: (projectPath) => ipcRenderer.invoke('git:init', { projectPath }),
  gitAddRemote: (projectPath, url) => ipcRenderer.invoke('git:addRemote', { projectPath, url }),
  gitRemoveRemote: (projectPath, name) =>
    ipcRenderer.invoke('git:removeRemote', { projectPath, name }),

  // API connector (REST)
  httpSend: (request, workingDir) => ipcRenderer.invoke('http:send', { request, workingDir }),
  httpToSnippet: (request, target, client) =>
    ipcRenderer.invoke('http:toSnippet', { request, target, client }),
  httpListSaved: (projectPath) => ipcRenderer.invoke('http:listSaved', { projectPath }),
  httpReadSaved: (projectPath, name) => ipcRenderer.invoke('http:readSaved', { projectPath, name }),
  httpSaveRequest: (projectPath, name, request) =>
    ipcRenderer.invoke('http:saveRequest', { projectPath, name, request }),
  httpDeleteSaved: (projectPath, name) =>
    ipcRenderer.invoke('http:deleteSaved', { projectPath, name }),

  // MCP connector
  mcpConnect: (config) => ipcRenderer.invoke('mcp:connect', { config }),
  mcpDisconnect: (connId) => ipcRenderer.invoke('mcp:disconnect', { connId }),
  mcpListTools: (connId) => ipcRenderer.invoke('mcp:listTools', { connId }),
  mcpListResources: (connId) => ipcRenderer.invoke('mcp:listResources', { connId }),
  mcpListResourceTemplates: (connId) => ipcRenderer.invoke('mcp:listResourceTemplates', { connId }),
  mcpListPrompts: (connId) => ipcRenderer.invoke('mcp:listPrompts', { connId }),
  mcpSubscribeResource: (connId, uri) =>
    ipcRenderer.invoke('mcp:subscribeResource', { connId, uri }),
  mcpUnsubscribeResource: (connId, uri) =>
    ipcRenderer.invoke('mcp:unsubscribeResource', { connId, uri }),
  mcpComplete: (connId, ref, argName, argValue) =>
    ipcRenderer.invoke('mcp:complete', { connId, ref, argName, argValue }),
  mcpCallTool: (connId, name, args) => ipcRenderer.invoke('mcp:callTool', { connId, name, args }),
  mcpReadResource: (connId, uri) => ipcRenderer.invoke('mcp:readResource', { connId, uri }),
  mcpGetPrompt: (connId, name, args) => ipcRenderer.invoke('mcp:getPrompt', { connId, name, args }),
  mcpPing: (connId) => ipcRenderer.invoke('mcp:ping', { connId }),
  mcpSetLogLevel: (connId, level) => ipcRenderer.invoke('mcp:setLogLevel', { connId, level }),
  mcpListServers: (projectPath) => ipcRenderer.invoke('mcp:listServers', { projectPath }),
  mcpReadServer: (projectPath, name) => ipcRenderer.invoke('mcp:readServer', { projectPath, name }),
  mcpSaveServer: (projectPath, name, config) =>
    ipcRenderer.invoke('mcp:saveServer', { projectPath, name, config }),
  mcpDeleteServer: (projectPath, name) =>
    ipcRenderer.invoke('mcp:deleteServer', { projectPath, name }),
  mcpOauthLogout: (url) => ipcRenderer.invoke('mcp:oauthLogout', { url }),
  mcpSetRoots: (connId, roots) => ipcRenderer.invoke('mcp:setRoots', { connId, roots }),
  mcpRespondServerRequest: (reqId, result, error) =>
    ipcRenderer.invoke('mcp:respondServerRequest', { reqId, result, error }),

  // Biblioteca de prompts salvos (por projeto, em .carcara/prompts.json)
  promptsList: (projectPath) => ipcRenderer.invoke('prompts:list', { projectPath }),
  promptsSave: (projectPath, items) => ipcRenderer.invoke('prompts:save', { projectPath, items }),

  // Checkpoints (voltar no tempo) — shadow git separado do repo do usuário
  checkpointList: (projectPath) => ipcRenderer.invoke('checkpoint:list', { projectPath }),
  checkpointCreate: (projectPath, label) =>
    ipcRenderer.invoke('checkpoint:create', { projectPath, label }),
  checkpointRestore: (projectPath, hash) =>
    ipcRenderer.invoke('checkpoint:restore', { projectPath, hash }),
  checkpointDiff: (projectPath, hash) =>
    ipcRenderer.invoke('checkpoint:diff', { projectPath, hash }),
  checkpointGetEnabled: () => ipcRenderer.invoke('checkpoint:getEnabled'),
  checkpointSetEnabled: (enabled) => ipcRenderer.invoke('checkpoint:setEnabled', { enabled }),

  // Preview
  startPreview: (projectPath, decision) =>
    ipcRenderer.invoke('preview:start', { projectPath, decision }),
  stopPreview: (projectPath) => ipcRenderer.invoke('preview:stop', { projectPath }),
  previewStatus: (projectPath) => ipcRenderer.invoke('preview:status', { projectPath }),
  lanStart: (projectPath, url) => ipcRenderer.invoke('lan:start', { projectPath, url }),
  lanStop: (projectPath) => ipcRenderer.invoke('lan:stop', { projectPath }),
  lanStatus: (projectPath) => ipcRenderer.invoke('lan:status', { projectPath }),
  lanLogs: (projectPath) => ipcRenderer.invoke('lan:logs', { projectPath }),
  lanLogsClear: (projectPath) => ipcRenderer.invoke('lan:logs:clear', { projectPath }),
  previewGetLog: (projectPath) => ipcRenderer.invoke('preview:log:get', { projectPath }),

  // Onboarding (scaffold de projeto novo)
  scaffoldStacks: () => ipcRenderer.invoke('scaffold:stacks'),
  scaffoldProbe: (projectPath) => ipcRenderer.invoke('scaffold:probe', { projectPath }),
  scaffoldStatus: (projectPath) => ipcRenderer.invoke('scaffold:status', { projectPath }),
  scaffoldRun: (projectPath, stackId) =>
    ipcRenderer.invoke('scaffold:run', { projectPath, stackId }),

  // Código
  listDir: (dirPath) => ipcRenderer.invoke('fs:dir', { dirPath }),
  watchDir: (dirPath) => ipcRenderer.invoke('fs:watch', { dirPath }),
  searchFiles: (root, query) => ipcRenderer.invoke('fs:search', { root, query }),
  readFile: (filePath) => ipcRenderer.invoke('fs:read', { filePath }),
  writeFile: (filePath, content) => ipcRenderer.invoke('fs:write', { filePath, content }),
  getXlsxRows: (filePath, sheet, start, count) =>
    ipcRenderer.invoke('xlsx:rows', { filePath, sheet, start, count }),
  // Meta da grade de um CSV (sob demanda, quando alterna de texto pra planilha).
  openCsvGrid: (filePath) => ipcRenderer.invoke('csv:grid', { filePath }),

  // Menu de contexto da árvore de arquivos
  revealItem: (targetPath) => ipcRenderer.invoke('fs:reveal', { targetPath }),
  trashItem: (targetPath) => ipcRenderer.invoke('fs:trash', { targetPath }),
  renameItem: (targetPath, newName) => ipcRenderer.invoke('fs:rename', { targetPath, newName }),
  pasteItem: (srcPath, destDir, move) => ipcRenderer.invoke('fs:paste', { srcPath, destDir, move }),
  createItem: (destDir, name, isDir) => ipcRenderer.invoke('fs:create', { destDir, name, isDir }),
  copyText: (text) => ipcRenderer.invoke('clip:write', { text }),
  copyImage: (dataURL) => ipcRenderer.invoke('clip:writeImage', { dataURL }),
  readText: () => ipcRenderer.invoke('clip:read'),
  capturePreview: (webContentsId, rect, opts) =>
    ipcRenderer.invoke('preview:capture', { webContentsId, rect, ...(opts || {}) }),

  // Liga/desliga o modo celular/tablet no preview: APIs de toque + media queries
  // (hover: none)/(pointer: coarse). Ver main.js.
  previewEmulateTouch: (webContentsId, enabled) =>
    ipcRenderer.invoke('preview:touchEmu', { webContentsId, enabled }),
  openExternal: (url) => ipcRenderer.invoke('shell:openExternal', { url }),

  // Skills do Claude Code instaláveis com 1 clique (catálogo em skill-catalog.cjs).
  skillDetect: (id, projectPath) => ipcRenderer.invoke('skill:detect', { id, projectPath }),
  skillInstall: (id, projectPath) => ipcRenderer.invoke('skill:install', { id, projectPath }),

  // Drag and drop de arquivos
  getDroppedPath: (file) => {
    try {
      return webUtils.getPathForFile(file);
    } catch {
      return '';
    }
  },
  startDrag: (filePath) => ipcRenderer.send('drag:start', filePath),
  // Traz a janela pra frente (arrasto de arquivo externo pro app/ícone).
  focusWindow: () => ipcRenderer.send('window:focus'),
  // Abas do Preview como WebContentsView (motor 'view'): o main é dono das views e o
  // renderer fala com elas por id. O embrulho com cara de <webview> é
  // src/lib/previewHandle.js; o registro, electron/preview-views.cjs.
  previewView: {
    create: (opts) => ipcRenderer.sendSync('preview-view:create', opts),
    destroy: (id) => ipcRenderer.send('preview-view:destroy', { id }),
    setBounds: (id, rect) => ipcRenderer.send('preview-view:bounds', { id, rect }),
    setVisible: (id, visible) => ipcRenderer.send('preview-view:visible', { id, visible }),
    setRadius: (id, radius) => ipcRenderer.send('preview-view:radius', { id, radius }),
    call: (id, method, args) => ipcRenderer.invoke('preview-view:call', { id, method, args }),
    exec: (id, code) => ipcRenderer.invoke('preview-view:exec', { id, code }),
    count: () => ipcRenderer.invoke('preview-view:count'),
    inspect: () => ipcRenderer.invoke('preview-view:inspect'),
    // Fator de zoom da janela do app: px CSS do renderer → DIP da janela (bounds da view).
    zoomFactor: () => webFrame.getZoomFactor(),
  },
  // Login HTTP de um site do Preview: { id, username, password }, ou só { id } = cancelar.
  httpAuthAnswer: (reply) => ipcRenderer.send('http-auth:answer', reply),
  // Esquece a senha lembrada e recarrega o site, que pergunta de novo.
  httpAuthReset: (webContentsId) => ipcRenderer.send('http-auth:reset', { webContentsId }),
  dockDevTools: (previewId, devtoolsId) =>
    ipcRenderer.send('devtools:dock', { previewId, devtoolsId }),
  undockDevTools: (previewId) => ipcRenderer.send('devtools:undock', { previewId }),

  // Registra um listener e devolve uma função pra removê-lo. Sem isso, painéis que
  // montam/desmontam (MCP, etc.) empilhavam listeners a cada abertura — vazamento que
  // dispara o aviso de maxListeners e deixa setState rodando em componentes mortos.
  // Retorno ignorável: chamadas antigas (sem cleanup) seguem funcionando igual.
  on: (channel, cb) => {
    const handler = (_e, data) => cb(data);
    ipcRenderer.on(channel, handler);
    return () => ipcRenderer.removeListener(channel, handler);
  },
});
