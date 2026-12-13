import { describe, it, expect } from 'vitest';
import {
  MD_SCALE_STEPS,
  readMdPrefs,
  saveMdPrefs,
  stepMdScale,
  mdFamily,
  toggleMdTheme,
  mdFontSize,
} from './mdReader.js';

const memStorage = () => {
  const m = new Map();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)) };
};

describe('mdReader', () => {
  it('padrão: 100% e tema do app', () => {
    expect(readMdPrefs(memStorage())).toEqual({ scale: 1, theme: 'auto' });
  });

  it('salva e lê de volta', () => {
    const s = memStorage();
    saveMdPrefs({ scale: 1.5, theme: 'dark' }, s);
    expect(readMdPrefs(s)).toEqual({ scale: 1.5, theme: 'dark' });
  });

  it('valor estranho no storage cai no padrão', () => {
    const s = memStorage();
    s.setItem('mdReader', '{"scale":3.7,"theme":"roxo"}');
    expect(readMdPrefs(s)).toEqual({ scale: 1, theme: 'auto' });
    s.setItem('mdReader', 'lixo{');
    expect(readMdPrefs(s)).toEqual({ scale: 1, theme: 'auto' });
  });

  it('zoom anda pelos passos e trava nas pontas', () => {
    expect(stepMdScale(1, 'in')).toBe(1.1);
    expect(stepMdScale(1, 'out')).toBe(0.9);
    expect(stepMdScale(MD_SCALE_STEPS.at(-1), 'in')).toBe(MD_SCALE_STEPS.at(-1));
    expect(stepMdScale(MD_SCALE_STEPS[0], 'out')).toBe(MD_SCALE_STEPS[0]);
    expect(stepMdScale(1.75, 'reset')).toBe(1);
  });

  it('100% mantém a letra de sempre (13px)', () => {
    expect(mdFontSize(1)).toBe('calc(13px * var(--text-scale, 1))');
    expect(mdFontSize(1.5)).toBe('calc(19.5px * var(--text-scale, 1))');
  });

  it('tema: auto segue o app; o botão inverte o que está na tela', () => {
    expect(mdFamily('auto', false)).toBe('light');
    expect(mdFamily('auto', true)).toBe('dark');
    expect(mdFamily('dark', false)).toBe('dark');
    // app claro: escurece só o leitor; apertar de novo volta a seguir o app
    expect(toggleMdTheme('auto', false)).toBe('dark');
    expect(toggleMdTheme('dark', false)).toBe('auto');
    // app escuro: clareia só o leitor
    expect(toggleMdTheme('auto', true)).toBe('light');
    expect(toggleMdTheme('light', true)).toBe('auto');
  });
});
