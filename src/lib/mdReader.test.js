import { describe, it, expect } from 'vitest';
import {
  MD_SCALE_STEPS,
  readMdPrefs,
  saveMdPrefs,
  stepMdScale,
  mdReaderStyles,
} from './mdReader.js';

const memStorage = () => {
  const m = new Map();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)) };
};

describe('mdReader', () => {
  it('padrão: 100% e compacto', () => {
    expect(readMdPrefs(memStorage())).toEqual({ scale: 1, mode: 'compact' });
  });

  it('salva e lê de volta', () => {
    const s = memStorage();
    saveMdPrefs({ scale: 1.5, mode: 'reading' }, s);
    expect(readMdPrefs(s)).toEqual({ scale: 1.5, mode: 'reading' });
  });

  it('valor estranho no storage cai no padrão', () => {
    const s = memStorage();
    s.setItem('mdReader', '{"scale":3.7,"mode":"__proto__"}');
    expect(readMdPrefs(s)).toEqual({ scale: 1, mode: 'compact' });
    s.setItem('mdReader', 'lixo{');
    expect(readMdPrefs(s)).toEqual({ scale: 1, mode: 'compact' });
  });

  it('zoom anda pelos passos e trava nas pontas', () => {
    expect(stepMdScale(1, 'in')).toBe(1.1);
    expect(stepMdScale(1, 'out')).toBe(0.9);
    expect(stepMdScale(MD_SCALE_STEPS.at(-1), 'in')).toBe(MD_SCALE_STEPS.at(-1));
    expect(stepMdScale(MD_SCALE_STEPS[0], 'out')).toBe(MD_SCALE_STEPS[0]);
    expect(stepMdScale(1.75, 'reset')).toBe(1);
  });

  it('compacto a 100% mantém o visual antigo (13px, 48rem)', () => {
    const st = mdReaderStyles({ scale: 1, mode: 'compact' });
    expect(st.body.fontSize).toBe('calc(13px * var(--text-scale, 1))');
    expect(st.column.maxWidth).toBe('48rem');
    expect(st.body.fontFamily).toBeUndefined();
  });

  it('leitura: letra maior, serifada, coluna em caracteres', () => {
    const st = mdReaderStyles({ scale: 1.5, mode: 'reading' });
    expect(st.body.fontSize).toBe('calc(24px * var(--text-scale, 1))');
    expect(st.column.maxWidth).toBe('70ch');
    expect(st.body.fontFamily).toMatch(/serif/);
  });
});
