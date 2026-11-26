import { describe, it, expect } from 'vitest';
import { viewportClass } from './viewportClass.js';

describe('viewportClass', () => {
  it('corta nos breakpoints sm/lg do Tailwind', () => {
    expect(viewportClass(375)).toBe('phone');
    expect(viewportClass(639)).toBe('phone');
    expect(viewportClass(640)).toBe('tablet');
    expect(viewportClass(1023)).toBe('tablet');
    expect(viewportClass(1024)).toBe('desktop');
  });
  it('largura inválida não tem faixa', () => {
    expect(viewportClass(0)).toBe(null);
    expect(viewportClass(NaN)).toBe(null);
  });
});
