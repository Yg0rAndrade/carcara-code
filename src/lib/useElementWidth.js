import { useEffect, useState } from 'react';

// Largura (px) do elemento achado por `selector`, atualizada por ResizeObserver. 0 até
// o elemento existir. Serve pra componente de biblioteca que não expõe o nó do DOM
// (ex.: o PanelGroup do react-resizable-panels, achado pelo data-panel-group-id).
export function useElementWidth(selector) {
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = document.querySelector(selector);
    if (!el) return undefined;
    const ro = new ResizeObserver(([entry]) => setWidth(Math.round(entry.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, [selector]);
  return width;
}
