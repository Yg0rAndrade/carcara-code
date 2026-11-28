// Camada sobre o Preview enquanto a divisória chat/Preview é arrastada: o site vira foto
// durante o arraste (a WebContentsView não acompanha o DOM a cada pixel), então a camada
// tinge a área e mostra a largura que o site vai ter ao soltar, com a faixa de tela.
//
// Mede a área do SITE (`[data-preview-site]`, marcada no PreviewPanel), não o painel
// inteiro: com o DevTools aberto o site é o painel menos o DevTools. No modo aparelho
// (`data-preview-device`) a largura do site é a do aparelho e não muda com a divisória,
// então o selo não aparece (só o tingido).
import { useEffect, useRef, useState } from 'react';
import { useT } from '@/lib/i18n';
import { viewportClass } from '@/lib/viewportClass.js';

export function SplitWidthBadge() {
  const t = useT();
  const ref = useRef(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const layer = ref.current;
    const site = layer?.parentElement?.querySelector('[data-preview-site]');
    if (!site || site.hasAttribute('data-preview-device')) return undefined;
    const ro = new ResizeObserver(([entry]) => setWidth(Math.round(entry.contentRect.width)));
    ro.observe(site);
    return () => ro.disconnect();
  }, []);
  const cls = viewportClass(width);
  return (
    <div
      ref={ref}
      className="pointer-events-none absolute inset-0 z-30 grid place-items-center bg-primary/10 backdrop-blur-[1px]"
    >
      {width > 0 && (
        <div className="flex items-baseline gap-2 rounded-full border bg-card/95 px-4 py-1.5 font-mono text-[13px] text-foreground shadow-lg">
          <span className="font-semibold tabular-nums">
            {width}
            &nbsp;px
          </span>
          {cls && <span className="text-muted-foreground">{t(`app.width_${cls}`)}</span>}
        </div>
      )}
    </div>
  );
}
