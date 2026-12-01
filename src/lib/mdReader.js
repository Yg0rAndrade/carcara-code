// Preferências do leitor de Markdown (o preview de .md no editor de código): zoom
// PRÓPRIO e modo de leitura. Separado do zoom e do tamanho de texto do app de propósito:
// ler um .md grande não pode obrigar a aumentar a interface inteira (pedido de 01/12/2026).
//
// Fica no localStorage do app (preferência de quem usa, não do projeto nem do arquivo).
export const MD_SCALE_STEPS = [0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2];

// Modos: tamanho-base da letra, largura da coluna e entrelinha.
// - compact: o visual de sempre (13px, coluna de 48rem).
// - reading: letra maior e serifada, coluna de ~70 caracteres (cresce junto com o zoom).
// - wide:    ocupa a largura toda, bom pra tabelas largas.
export const MD_MODES = {
  compact: { basePx: 13, maxWidth: '48rem', lineHeight: 1.625, serif: false },
  reading: { basePx: 16, maxWidth: '70ch', lineHeight: 1.75, serif: true },
  wide: { basePx: 14, maxWidth: 'none', lineHeight: 1.65, serif: false },
};

const KEY = 'mdReader';

export function readMdPrefs(storage = globalThis.localStorage) {
  let raw = null;
  try {
    raw = JSON.parse(storage?.getItem(KEY) || 'null');
  } catch {}
  const scale = MD_SCALE_STEPS.includes(raw?.scale) ? raw.scale : 1;
  const mode = Object.hasOwn(MD_MODES, raw?.mode) ? raw.mode : 'compact';
  return { scale, mode };
}

export function saveMdPrefs(prefs, storage = globalThis.localStorage) {
  try {
    storage?.setItem(KEY, JSON.stringify({ scale: prefs.scale, mode: prefs.mode }));
  } catch {}
}

// Próximo passo do zoom ('in' | 'out' | 'reset'), preso às pontas da escala.
export function stepMdScale(cur, dir) {
  if (dir === 'reset') return 1;
  const i = Math.max(0, MD_SCALE_STEPS.indexOf(cur));
  const j = dir === 'in' ? i + 1 : i - 1;
  return MD_SCALE_STEPS[Math.min(MD_SCALE_STEPS.length - 1, Math.max(0, j))];
}

// Estilos do wrapper do Markdown e da coluna. O tamanho multiplica também o
// --text-scale do app (Configurações › Aparência), como o resto da interface.
export function mdReaderStyles({ scale, mode }) {
  const m = MD_MODES[mode] || MD_MODES.compact;
  return {
    column: { maxWidth: m.maxWidth },
    body: {
      fontSize: `calc(${m.basePx * scale}px * var(--text-scale, 1))`,
      lineHeight: m.lineHeight,
      ...(m.serif
        ? { fontFamily: "Charter, 'Iowan Old Style', Georgia, Cambria, 'Times New Roman', serif" }
        : null),
    },
  };
}
