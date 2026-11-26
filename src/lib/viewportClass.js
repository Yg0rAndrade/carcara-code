// Faixa de tela de uma largura em px CSS, nos cortes do Tailwind (sm 640, lg 1024): é o
// que o site do projeto vai enxergar com o Preview nessa largura.
export function viewportClass(width) {
  if (!(width > 0)) return null;
  if (width < 640) return 'phone';
  if (width < 1024) return 'tablet';
  return 'desktop';
}
