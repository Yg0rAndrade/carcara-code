import { describe, it, expect, vi } from 'vitest';
import { EventEmitter } from 'node:events';
import { makeHttpAuth } from './http-auth.cjs';

const INFO = { isProxy: false, scheme: 'basic', host: 'x.com', port: 443, realm: 'r' };

function page(session) {
  return Object.assign(new EventEmitter(), {
    id: 7,
    session,
    isDestroyed: () => false,
    reload: vi.fn(),
  });
}

function setup() {
  const send = vi.fn();
  const auth = makeHttpAuth({ send });
  const session = { clearAuthCache: vi.fn(async () => {}) };
  const wc = page(session);
  auth.attach(wc);
  const login = (url = 'https://x.com/', info = INFO) => {
    const event = { preventDefault: vi.fn() };
    const cb = vi.fn();
    wc.emit('login', event, { url }, info, cb);
    return { event, cb };
  };
  const asks = () => send.mock.calls.filter((c) => c[0] === 'http-auth:ask').map((c) => c[1]);
  return { send, auth, session, wc, login, asks };
}

describe('makeHttpAuth', () => {
  it('pergunta ao renderer e devolve usuário e senha ao site', () => {
    const { auth, login, asks } = setup();
    const { event, cb } = login();
    expect(event.preventDefault).toHaveBeenCalled();
    expect(asks()[0]).toMatchObject({ host: 'x.com', failed: false, insecure: false });
    auth.answer({ id: asks()[0].id, username: 'u', password: 'p' });
    expect(cb).toHaveBeenCalledExactlyOnceWith('u', 'p');
  });

  it('cancelar responde sem credenciais', () => {
    const { auth, login, asks } = setup();
    const { cb } = login();
    auth.answer({ id: asks()[0].id });
    expect(cb).toHaveBeenCalledExactlyOnceWith();
    login();
    expect(asks()[1].failed).toBe(false);
  });

  it('senha recusada: pergunta de novo avisando', () => {
    const { auth, login, asks } = setup();
    login();
    auth.answer({ id: asks()[0].id, username: 'u', password: 'errada' });
    login();
    expect(asks()[1].failed).toBe(true);
  });

  it('senha lembrada que parou de valer avisa até em outra aba, mas não em outro projeto', () => {
    const { auth, session, login, asks } = setup();
    login();
    auth.answer({ id: asks()[0].id, username: 'u', password: 'velha' });
    const sameProject = page(session);
    const otherProject = page({});
    for (const wc of [sameProject, otherProject]) {
      auth.attach(wc);
      wc.emit('login', { preventDefault() {} }, { url: 'https://x.com/' }, INFO, vi.fn());
    }
    expect(asks().map((a) => a.failed)).toEqual([false, true, false]);
  });

  it('trocar a senha esquece a atual, recarrega e pergunta sem acusar erro', async () => {
    const { auth, session, wc, login, asks } = setup();
    login();
    auth.answer({ id: asks()[0].id, username: 'u', password: 'p' });
    await auth.reset(wc);
    expect(session.clearAuthCache).toHaveBeenCalled();
    expect(wc.reload).toHaveBeenCalled();
    login();
    expect(asks()[1].failed).toBe(false);
  });

  it('avisa o renderer quando o site aberto usa login', () => {
    const { send, wc, login } = setup();
    const states = () => send.mock.calls.filter((c) => c[0] === 'http-auth:site').map((c) => c[1]);
    wc.emit('did-navigate', {}, 'https://outro.com/');
    expect(states()).toEqual([]);
    login();
    wc.emit('did-navigate', {}, 'https://x.com/a');
    wc.emit('did-navigate', {}, 'https://outro.com/');
    expect(states()).toEqual([
      { webContentsId: 7, uses: true },
      { webContentsId: 7, uses: false },
    ]);
  });

  it('pedidos iguais ao mesmo tempo viram uma pergunta só', () => {
    const { auth, login, asks } = setup();
    const a = login();
    const b = login('https://x.com/app.js');
    expect(asks()).toHaveLength(1);
    auth.answer({ id: asks()[0].id, username: 'u', password: 'p' });
    expect(a.cb).toHaveBeenCalledWith('u', 'p');
    expect(b.cb).toHaveBeenCalledWith('u', 'p');
  });

  it('navegar ou fechar a aba cancela e fecha o modal', () => {
    for (const leave of [
      (wc) => wc.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false }),
      (wc) => wc.emit('destroyed'),
    ]) {
      const { send, wc, login, asks } = setup();
      const { cb } = login();
      leave(wc);
      expect(cb).toHaveBeenCalledExactlyOnceWith();
      expect(send).toHaveBeenCalledWith('http-auth:dismiss', { id: asks()[0].id });
    }
  });

  it('avisa quando a senha iria sem criptografia (menos em localhost)', () => {
    const { login, asks } = setup();
    login('http://x.com/', { ...INFO, port: 80 });
    login('http://localhost:3000/', { ...INFO, host: 'localhost', port: 3000 });
    expect(asks().map((a) => a.insecure)).toEqual([true, false]);
  });
});
