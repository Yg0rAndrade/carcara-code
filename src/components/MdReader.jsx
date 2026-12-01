// Leitor de .md (o preview renderizado do editor de código), com zoom PRÓPRIO e modos de
// leitura numa barrinha no canto. O zoom só mexe no Markdown: a interface do app continua
// do tamanho que estava. Ctrl+roda do mouse em cima do texto também zooma.
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { AArrowDown, AArrowUp, BookOpen, Columns2, Rows3 } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useT } from '@/lib/i18n';
import { readMdPrefs, saveMdPrefs, stepMdScale, mdReaderStyles } from '@/lib/mdReader';

const Markdown = lazy(() => import('./Markdown.jsx'));

const MODES = [
  { id: 'compact', icon: Rows3, label: 'code.md_mode_compact' },
  { id: 'reading', icon: BookOpen, label: 'code.md_mode_reading' },
  { id: 'wide', icon: Columns2, label: 'code.md_mode_wide' },
];

function ToolButton({ active, className, ...p }) {
  return (
    <button
      type="button"
      className={cn(
        'flex h-7 min-w-7 items-center justify-center rounded-md px-1.5 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:pointer-events-none disabled:opacity-40',
        active && 'bg-accent text-foreground',
        className,
      )}
      {...p}
    />
  );
}

export default function MdReader({ text }) {
  const t = useT();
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

  const styles = mdReaderStyles(prefs);
  const pct = Math.round(prefs.scale * 100);

  return (
    <div className="absolute inset-0 flex flex-col">
      <div className="flex shrink-0 items-center justify-end gap-0.5 border-b border-border px-2 py-1">
        {MODES.map((m) => (
          <ToolButton
            key={m.id}
            active={prefs.mode === m.id}
            aria-pressed={prefs.mode === m.id}
            title={t(m.label)}
            onClick={() => update((cur) => ({ ...cur, mode: m.id }))}
          >
            <m.icon className="size-3.5" />
          </ToolButton>
        ))}
        <span className="mx-1.5 h-4 w-px bg-border" />
        <ToolButton
          title={t('code.md_zoom_out')}
          disabled={prefs.scale === stepMdScale(prefs.scale, 'out')}
          onClick={() => zoom('out')}
        >
          <AArrowDown className="size-4" />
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
          <AArrowUp className="size-4" />
        </ToolButton>
      </div>
      <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto px-8 py-6">
        <div className="mx-auto" style={styles.column}>
          <Suspense
            fallback={
              <div className="text-sm text-muted-foreground">{t('code.loading_preview')}</div>
            }
          >
            <Markdown text={text} style={styles.body} />
          </Suspense>
        </div>
      </div>
    </div>
  );
}
