// Leitor de .md (o preview renderizado do editor de código), com zoom e tema PRÓPRIOS
// numa barrinha no topo. O zoom só mexe no Markdown (a interface do app continua do
// tamanho que estava) e o tema deixa ler no escuro com o app no claro, e vice-versa.
// Ctrl+roda do mouse em cima do texto também zooma.
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { Moon, Sun, ZoomIn, ZoomOut } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useT } from '@/lib/i18n';
import { useTheme } from '@/lib/theme.jsx';
import {
  readMdPrefs,
  saveMdPrefs,
  stepMdScale,
  mdFamily,
  toggleMdTheme,
  mdFontSize,
} from '@/lib/mdReader';

const Markdown = lazy(() => import('./Markdown.jsx'));

function ToolButton({ className, ...p }) {
  return (
    <button
      type="button"
      className={cn(
        'flex h-7 min-w-7 items-center justify-center rounded-md px-1.5 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:pointer-events-none disabled:opacity-40',
        className,
      )}
      {...p}
    />
  );
}

export default function MdReader({ text }) {
  const t = useT();
  const { isDark } = useTheme();
  const [prefs, setPrefs] = useState(readMdPrefs);
  const scrollRef = useRef(null);

  const update = useCallback((fn) => {
    setPrefs((cur) => {
      const next = fn(cur);
      saveMdPrefs(next);
      return next;
    });
  }, []);
  const zoom = useCallback(
    (dir) => update((cur) => ({ ...cur, scale: stepMdScale(cur.scale, dir) })),
    [update],
  );

  // Ctrl+roda: listener nativo NÃO passivo (o onWheel do React é passivo e não consegue
  // impedir o Chromium de zoomar a janela inteira).
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const onWheel = (e) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      e.preventDefault();
      if (e.deltaY) zoom(e.deltaY < 0 ? 'in' : 'out');
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [zoom]);

  // `.light`/`.dark` no wrapper reescrevem os tokens de cor pra subárvore inteira (mesmo
  // esquema do terminal com tema próprio, ver DESAFIOS "Dois temas independentes").
  const family = mdFamily(prefs.theme, isDark);
  const pct = Math.round(prefs.scale * 100);

  return (
    <div className={cn(family, 'absolute inset-0 flex flex-col bg-background text-foreground')}>
      <div className="flex shrink-0 items-center justify-end gap-0.5 border-b border-border px-2 py-1">
        <ToolButton
          title={family === 'dark' ? t('code.md_theme_light') : t('code.md_theme_dark')}
          onClick={() => update((cur) => ({ ...cur, theme: toggleMdTheme(cur.theme, isDark) }))}
        >
          {family === 'dark' ? <Sun className="size-3.5" /> : <Moon className="size-3.5" />}
        </ToolButton>
        <span className="mx-1.5 h-4 w-px bg-border" />
        <ToolButton
          title={t('code.md_zoom_out')}
          disabled={prefs.scale === stepMdScale(prefs.scale, 'out')}
          onClick={() => zoom('out')}
        >
          <ZoomOut className="size-3.5" />
        </ToolButton>
        <ToolButton
          title={t('code.md_zoom_reset')}
          className="w-12 text-xs tabular-nums"
          onClick={() => zoom('reset')}
        >
          {pct}%
        </ToolButton>
        <ToolButton
          title={t('code.md_zoom_in')}
          disabled={prefs.scale === stepMdScale(prefs.scale, 'in')}
          onClick={() => zoom('in')}
        >
          <ZoomIn className="size-3.5" />
        </ToolButton>
      </div>
      <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto px-8 py-6">
        <Suspense
          fallback={
            <div className="text-sm text-muted-foreground">{t('code.loading_preview')}</div>
          }
        >
          <Markdown text={text} style={{ fontSize: mdFontSize(prefs.scale) }} />
        </Suspense>
      </div>
    </div>
  );
}
