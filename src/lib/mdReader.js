// Preferências do leitor de Markdown (o preview de .md no editor de código): zoom
// PRÓPRIO e tema próprio. Separados do zoom, do tamanho de texto e do tema do app de
// propósito: ler um .md grande não pode obrigar a aumentar a interface inteira, e dá pra
// ler no escuro com o app no claro (pedidos de 01/12/2026).
//
// Layout único: a tipografia "compacta" de sempre, ocupando a largura toda.
// Fica no localStorage do app (preferência de quem usa, não do projeto nem do arquivo).
export const MD_SCALE_STEPS = [0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2];
export const MD_THEMES = ['auto', 'light', 'dark'];
const BASE_PX = 13;
const KEY = 'mdReader';

export function readMdPrefs(storage = globalThis.localStorage) {
  let raw = null;
  try {
    raw = JSON.parse(storage?.getItem(KEY) || 'null');
  } catch {}
  const scale = MD_SCALE_STEPS.includes(raw?.scale) ? raw.scale : 1;
  const theme = MD_THEMES.includes(raw?.theme) ? raw.theme : 'auto';
  return { scale, theme };
}

export function saveMdPrefs(prefs, storage = globalThis.localStorage) {
  try {
    storage?.setItem(KEY, JSON.stringify({ scale: prefs.scale, theme: prefs.theme }));
  } catch {}
}

// Próximo passo do zoom ('in' | 'out' | 'reset'), preso às pontas da escala.
export function stepMdScale(cur, dir) {
  if (dir === 'reset') return 1;
  const i = Math.max(0, MD_SCALE_STEPS.indexOf(cur));
  const j = dir === 'in' ? i + 1 : i - 1;
  return MD_SCALE_STEPS[Math.min(MD_SCALE_STEPS.length - 1, Math.max(0, j))];
}

// Família de cores efetiva do leitor: 'auto' segue o app.
export function mdFamily(theme, appIsDark) {
  if (theme === 'light' || theme === 'dark') return theme;
  return appIsDark ? 'dark' : 'light';
}

// O botão inverte a família que está NA TELA. Se o resultado for igual ao do app, volta
// pro 'auto' (assim o leitor torna a acompanhar quando o app trocar de tema).
export function toggleMdTheme(theme, appIsDark) {
  const next = mdFamily(theme, appIsDark) === 'dark' ? 'light' : 'dark';
  return next === (appIsDark ? 'dark' : 'light') ? 'auto' : next;
}

// Tamanho da letra: multiplica também o --text-scale do app (Configurações › Aparência).
export function mdFontSize(scale) {
  return `calc(${BASE_PX * scale}px * var(--text-scale, 1))`;
}
