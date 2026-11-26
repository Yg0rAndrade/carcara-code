import { describe, it, expect } from 'vitest';
import { routeTerminalLink } from './terminalLink.js';

describe('routeTerminalLink', () => {
  it('http(s) vira aba no preview', () => {
    expect(routeTerminalLink('https://joiamisticalaroye.com.br/blog/sonhar-com-rato/')).toBe('tab');
    expect(routeTerminalLink('http://localhost:4321/')).toBe('tab');
    expect(routeTerminalLink('  HTTPS://exemplo.com  ')).toBe('tab');
  });

  it('mailto sai pro sistema', () => {
    expect(routeTerminalLink('mailto:alguem@exemplo.com')).toBe('external');
  });

  it('esquemas do SO e lixo são ignorados', () => {
    for (const u of [
      'file:///C:/Windows/System32/calc.exe',
      'javascript:alert(1)',
      'ms-msdt:/id',
      'data:text/html,oi',
      'https://',
      '',
      null,
      undefined,
    ]) {
      expect(routeTerminalLink(u)).toBe('deny');
    }
  });
});

describe('activateTerminalLink', () => {
  it('http vira aba, mailto vai pro SO, file é ignorado', async () => {
    const { activateTerminalLink } = await import('./terminalLink.js');
    const tabs = [];
    const ext = [];
    const h = { openTab: (u) => tabs.push(u), openExternal: (u) => ext.push(u) };
    expect(activateTerminalLink(' http://localhost:5173/ ', h)).toBe('tab');
    expect(activateTerminalLink('mailto:a@b.c', h)).toBe('external');
    expect(activateTerminalLink('file:///C:/x', h)).toBe('deny');
    expect(tabs).toEqual(['http://localhost:5173/']);
    expect(ext).toEqual(['mailto:a@b.c']);
  });
});
