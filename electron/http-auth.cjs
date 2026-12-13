'use strict';

// Login HTTP (Basic/Digest, o "window" de usuário e senha do navegador) nos sites do
// Preview. Sem tratar o evento 'login' o Electron cancela o pedido e a página mostra o 401
// cru ("Missing username and password"). Aqui o pedido vira uma pergunta pro renderer
// (src/components/HttpAuthModal.jsx), que responde pelo id.
//
// A senha só passa por aqui: não vai pra log nem pra disco. Quem a lembra até o app fechar
// é o próprio Chromium, na sessão do projeto (igual ao navegador).

//  - send(channel, payload): manda pro renderer da janela
//  - focusApp(): tira o foco do site e põe na janela do app (onde está o modal)
function makeHttpAuth({ send, focusApp = () => {} }) {
  let seq = 0;
  const pending = new Map(); // id -> { contents, key, callbacks }
  // Por SESSÃO (uma por projeto, é onde o Chromium lembra a senha): o localhost:8081 de um
  // projeto não se mistura com o de outro, e a senha velha lembrada também conta como recusada.
  const memory = new WeakMap(); // session -> { tried: Set de chaves, origins: Set }
  const memoryOf = (contents) => {
    let m = memory.get(contents.session);
    if (!m) memory.set(contents.session, (m = { tried: new Set(), origins: new Set() }));
    return m;
  };

  function finish(id, creds) {
    const req = pending.get(id);
    if (!req) return false;
    pending.delete(id);
    for (const cb of req.callbacks) {
      try {
        if (creds) cb(creds.username, creds.password);
        else cb(); // sem credenciais: cancela e o site mostra a própria página de 401
      } catch {}
    }
    return true;
  }

  function onLogin(contents, event, details, info, callback) {
    event.preventDefault();
    const key = [info.isProxy, info.scheme, info.host, info.port, info.realm].join('|');
    // Vários recursos da mesma página pedindo o mesmo login: uma pergunta só.
    for (const req of pending.values()) {
      if (req.contents === contents && req.key === key) {
        req.callbacks.push(callback);
        return;
      }
    }
    let url = null;
    try {
      url = new URL(details.url);
    } catch {}
    const mem = memoryOf(contents);
    if (url && !info.isProxy) mem.origins.add(url.origin);
    const id = ++seq;
    pending.set(id, { contents, key, callbacks: [callback] });
    send('http-auth:ask', {
      id,
      host: info.isProxy || !url ? `${info.host}:${info.port}` : url.host,
      isProxy: !!info.isProxy,
      // Pediu de novo depois de uma resposta = o servidor recusou a senha.
      failed: mem.tried.has(key),
      insecure:
        !!url &&
        url.protocol === 'http:' &&
        !/^(localhost|.+\.localhost|127\.[\d.]+|\[::1\])$/.test(url.hostname),
    });
    focusApp();
  }

  function answer({ id, username, password } = {}) {
    const req = pending.get(id);
    if (!req) return;
    if (typeof username !== 'string') {
      memoryOf(req.contents).tried.delete(req.key);
      finish(id, null);
      return;
    }
    memoryOf(req.contents).tried.add(req.key);
    finish(id, { username, password: String(password ?? '') });
  }

  // A aba fechou ou foi pra outro endereço: a pergunta perdeu o sentido.
  function dropFor(contents) {
    for (const [id, req] of [...pending]) {
      if (req.contents !== contents) continue;
      finish(id, null);
      send('http-auth:dismiss', { id });
    }
  }

  // Trocar a senha: esquece os logins deste projeto e recarrega, o que faz o site perguntar.
  // (O Chromium só sabe esquecer a sessão inteira, não um site.)
  async function reset(contents) {
    memoryOf(contents).tried.clear();
    await contents.session.clearAuthCache();
    if (!contents.isDestroyed()) contents.reload();
  }

  function attach(contents) {
    // Diz ao renderer se o site aberto usa login HTTP (mostra o botão de trocar a senha).
    let shown = false;
    contents.on('did-navigate', (_e, url) => {
      let uses = false;
      try {
        uses = memoryOf(contents).origins.has(new URL(url).origin);
      } catch {}
      if (uses === shown) return;
      shown = uses;
      send('http-auth:site', { webContentsId: contents.id, uses });
    });
    contents.on('login', (event, details, info, callback) =>
      onLogin(contents, event, details, info, callback),
    );
    contents.on('did-start-navigation', (d) => {
      if (d && d.isMainFrame && !d.isSameDocument) dropFor(contents);
    });
    contents.once('destroyed', () => dropFor(contents));
  }

  return { attach, answer, reset };
}

module.exports = { makeHttpAuth };
