// Visualização/edição de código — extraído do PreviewPanel pra ser carregado sob
// demanda (React.lazy). Concentra TODO o peso do CodeMirror (16 linguagens),
// dos modos legados e do react-zoom-pan-pinch: nada disso entra no bundle inicial;
// só carrega quando o usuário abre a aba "Código".
import {
  createContext,
  lazy,
  Suspense,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  Save,
  Copy,
  X,
  Search,
  ChevronRight,
  ChevronDown,
  Scissors,
  ClipboardPaste,
  Link2,
  Pencil,
  Trash2,
  ExternalLink,
  ZoomIn,
  ZoomOut,
  Maximize2,
  Eye,
  EyeOff,
  Plus,
  KeyRound,
  Code2,
  FilePlus,
  FolderPlus,
  FolderTree,
  Sheet,
  Music,
  Loader2,
  RotateCw,
  GripVertical,
  ListX,
} from 'lucide-react';
import { fileIconUrl, folderIconUrl } from '@/lib/fileIcons';
import { useTextScale, scaledPx } from '@/lib/textScale';
import { TransformWrapper, TransformComponent } from 'react-zoom-pan-pinch';
import CodeMirror from '@uiw/react-codemirror';
import { vscodeLight, vscodeDark } from '@uiw/codemirror-theme-vscode';
import { keymap, EditorView } from '@codemirror/view';
import { StreamLanguage } from '@codemirror/language';
import { javascript } from '@codemirror/lang-javascript';
import { html } from '@codemirror/lang-html';
import { css } from '@codemirror/lang-css';
import { json } from '@codemirror/lang-json';
import { markdown } from '@codemirror/lang-markdown';
import { python } from '@codemirror/lang-python';
import { sql } from '@codemirror/lang-sql';
import { yaml } from '@codemirror/lang-yaml';
import { rust } from '@codemirror/lang-rust';
import { php } from '@codemirror/lang-php';
import { cpp } from '@codemirror/lang-cpp';
import { java } from '@codemirror/lang-java';
import { go } from '@codemirror/lang-go';
import { xml } from '@codemirror/lang-xml';
import { vue } from '@codemirror/lang-vue';
import { shell } from '@codemirror/legacy-modes/mode/shell';
import { toml } from '@codemirror/legacy-modes/mode/toml';
import { dockerFile } from '@codemirror/legacy-modes/mode/dockerfile';
import { properties } from '@codemirror/legacy-modes/mode/properties';
import { ruby } from '@codemirror/legacy-modes/mode/ruby';
import { lua } from '@codemirror/legacy-modes/mode/lua';
import { Button } from './ui/button.jsx';
import { ResizeBar } from './ui/resize-bar.jsx';
import { EmptyState } from './ui/empty-state.jsx';
import { useTheme } from '@/lib/theme.jsx';
import { cn } from '@/lib/utils';
import { useT } from '@/lib/i18n';
import { isHtml } from '@/lib/htmlPreview';
import { toast } from '@/lib/toast';
import { MOVE_MIME } from '@/lib/dragPaths.js';
import { normalizeRect, rectsIntersect } from '@/lib/marquee.js';

// Leitor de markdown renderizado (zoom próprio + modos de leitura), sob demanda.
const MdReader = lazy(() => import('./MdReader.jsx'));
// Visualizador read-only de planilhas (.xlsx/.xlsm), sob demanda.
const XlsxViewer = lazy(() => import('./XlsxViewer.jsx'));
// Visualizador read-only de HTML (webview), sob demanda.
const HtmlViewer = lazy(() => import('./HtmlViewer.jsx'));

// Campos de conteúdo de uma aba de arquivo, todos vazios.
const TAB_BLANK = {
  content: '',
  image: null,
  pdf: null,
  xlsx: null,
  video: null,
  audio: null,
  csv: false,
  csvLarge: false,
  csvMeta: null,
  notice: null,
};

function isMarkdown(name) {
  const e = String(name || '')
    .toLowerCase()
    .split('.')
    .pop();
  return ['md', 'markdown', 'mdx'].includes(e);
}

function isCsv(name) {
  const e = String(name || '')
    .toLowerCase()
    .split('.')
    .pop();
  return ['csv', 'tsv'].includes(e);
}

// Visual do editor: fonte maior, mais espaçada.
// Só fonte/espaçamento; as cores e o fundo vêm do tema (vscodeLight/vscodeDark).
const editorTheme = EditorView.theme({
  '&': { fontSize: 'calc(13.5px * var(--text-scale, 1))', height: '100%' },
  '.cm-scroller': {
    fontFamily: 'ui-monospace, "Cascadia Code", "JetBrains Mono", Consolas, monospace',
    lineHeight: '1.7',
  },
});

// Realce de sintaxe por tipo de arquivo. Cobre os formatos comuns; o que não tiver
// modo dedicado cai num modo "legado" (StreamLanguage) que ainda colore o básico.
function langFor(name) {
  const lower = name.toLowerCase();
  const e = lower.includes('.') ? lower.slice(lower.lastIndexOf('.') + 1) : lower;
  if (['js', 'jsx', 'mjs', 'cjs'].includes(e)) return [javascript({ jsx: true })];
  if (['ts', 'tsx', 'mts', 'cts'].includes(e)) return [javascript({ jsx: true, typescript: true })];
  if (e === 'vue') return [vue()];
  if (['html', 'htm', 'svelte', 'astro', 'xhtml'].includes(e)) return [html()];
  if (['css', 'scss', 'less', 'sass'].includes(e)) return [css()];
  if (['json', 'jsonc', 'json5'].includes(e)) return [json()];
  if (['md', 'markdown', 'mdx'].includes(e)) return [markdown()];
  if (e === 'py') return [python()];
  if (['sql', 'pgsql', 'mysql', 'ddl'].includes(e)) return [sql()];
  if (['yml', 'yaml'].includes(e)) return [yaml()];
  if (['xml', 'svg', 'xsl', 'plist', 'xaml'].includes(e)) return [xml()];
  if (e === 'rs') return [rust()];
  if (e === 'php') return [php()];
  if (['c', 'h', 'cpp', 'cc', 'cxx', 'hpp', 'hh', 'ino'].includes(e)) return [cpp()];
  if (e === 'java') return [java()];
  if (e === 'go') return [go()];
  if (['rb', 'gemfile', 'rake'].includes(e)) return [StreamLanguage.define(ruby)];
  if (e === 'lua') return [StreamLanguage.define(lua)];
  if (['sh', 'bash', 'zsh', 'fish', 'cmd', 'bat', 'ps1'].includes(e))
    return [StreamLanguage.define(shell)];
  if (e === 'toml') return [StreamLanguage.define(toml)];
  if (['ini', 'cfg', 'conf', 'env', 'properties'].includes(e))
    return [StreamLanguage.define(properties)];
  if (lower === 'dockerfile' || e === 'dockerfile') return [StreamLanguage.define(dockerFile)];
  return [];
}

// ---------- Visualizacao/edicao de codigo ----------
const FileTreeCtx = createContext(null);

// Medidas da árvore a partir da letra: linha, ícone, seta e recuo crescem juntos, senão
// uma letra maior fica espremida numa linha de 22px.
function treeMetrics(fontSize) {
  return {
    fontSize,
    rowPx: Math.round(fontSize * 1.72), // 14px -> 24px, a altura de linha do VS Code
    iconPx: Math.round(fontSize + 2),
    chevronPx: Math.round(fontSize),
    indentPx: Math.round(fontSize * 0.9),
  };
}

// Diálogo de confirmação no estilo do app (substitui o window.confirm do sistema).
function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel = 'OK',
  cancelLabel = 'Cancelar',
  danger,
  onConfirm,
  onCancel,
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e) => {
      if (e.key === 'Escape') onCancel();
      else if (e.key === 'Enter') onConfirm();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onConfirm, onCancel]);
  if (!open) return null;
  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/40 backdrop-blur-[1px]"
      onMouseDown={onCancel}
    >
      <div
        className="w-[400px] max-w-[90vw] rounded-xl border bg-background p-5 shadow-2xl"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <h2 className="text-[15px] font-semibold text-foreground">{title}</h2>
        {message && (
          <p className="mt-2 text-[13px] leading-relaxed text-muted-foreground">{message}</p>
        )}
        <div className="mt-5 flex justify-end gap-2">
          <Button variant="secondary" size="sm" onClick={onCancel}>
            {cancelLabel}
          </Button>
          <Button variant={danger ? 'destructive' : 'default'} size="sm" onClick={onConfirm}>
            {confirmLabel}
          </Button>
        </div>
      </div>
    </div>
  );
}

// Diálogo de texto no estilo do app (pede um nome). Usado pelo "Novo arquivo/pasta".
function PromptDialog({ open, title, placeholder, confirmLabel, onConfirm, onCancel }) {
  const t = useT();
  const [val, setVal] = useState('');
  useEffect(() => {
    if (open) setVal('');
  }, [open]);
  if (!open) return null;
  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/40 backdrop-blur-[1px]"
      onMouseDown={onCancel}
    >
      <div
        className="w-[400px] max-w-[90vw] rounded-xl border bg-background p-5 shadow-2xl"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <h2 className="text-[15px] font-semibold text-foreground">{title}</h2>
        <input
          autoFocus
          value={val}
          onChange={(e) => setVal(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              onConfirm(val);
            } else if (e.key === 'Escape') onCancel();
          }}
          placeholder={placeholder}
          spellCheck={false}
          className="mt-4 h-9 w-full rounded-md border bg-background px-3 text-[13px] outline-none focus:ring-1 focus:ring-ring"
        />
        <div className="mt-5 flex justify-end gap-2">
          <Button variant="secondary" size="sm" onClick={onCancel}>
            {t('create.cancel')}
          </Button>
          <Button variant="default" size="sm" onClick={() => onConfirm(val)}>
            {confirmLabel ?? t('create.button')}
          </Button>
        </div>
      </div>
    </div>
  );
}

function parentDir(p) {
  const i = Math.max(p.lastIndexOf('/'), p.lastIndexOf('\\'));
  return i > 0 ? p.slice(0, i) : p;
}

// Normaliza pra comparar caminhos no arrastar-soltar: barras unificadas, sem barra
// final, minúsculas (Windows é case-insensitive). Só pra comparação, não pra I/O.
function normPath(p) {
  return String(p || '')
    .replace(/[\\/]+$/, '')
    .replace(/\\/g, '/')
    .toLowerCase();
}

export function CodeView({ active, openRequest, visible = true }) {
  const { isDark } = useTheme();
  const t = useT();
  // Abas de arquivos abertos. Cada aba carrega o próprio estado (conteúdo, imagem,
  // notice de erro e dirty) pra que alternar entre abas preserve edições não salvas.
  const [tabs, setTabs] = useState([]); // [{ path, name, content, image, notice, dirty }]
  const [activePath, setActivePath] = useState(null);
  const activePathRef = useRef(null);
  activePathRef.current = activePath;
  const activeTab = tabs.find((t) => t.path === activePath) || null;
  const tabsRef = useRef(tabs);
  tabsRef.current = tabs;
  const saveRef = useRef(() => {});
  // .env abertos como texto cru (CodeMirror) em vez do editor mascarado. Por path.
  const [rawEnv, setRawEnv] = useState(() => new Set());
  const envRaw = activeTab && rawEnv.has(activeTab.path);
  const toggleEnvRaw = () =>
    setRawEnv((s) => {
      const n = new Set(s);
      n.has(activeTab.path) ? n.delete(activeTab.path) : n.add(activeTab.path);
      return n;
    });
  // .md abertos no editor cru (CodeMirror) em vez do preview renderizado. Por path:
  // markdown abre renderizado por padrão; este set marca os que estão em modo edição.
  const [mdEdit, setMdEdit] = useState(() => new Set());
  const mdPreview = activeTab && isMarkdown(activeTab.name) && !mdEdit.has(activeTab.path);
  const toggleMdEdit = () =>
    setMdEdit((s) => {
      const n = new Set(s);
      n.has(activeTab.path) ? n.delete(activeTab.path) : n.add(activeTab.path);
      return n;
    });

  // .html abertos em modo PREVIEW (renderizado). Padrão é código; este set marca
  // quem está em visualização. Por path, pra preservar ao alternar abas.
  const [htmlPreview, setHtmlPreview] = useState(() => new Set());
  const htmlShown = activeTab && isHtml(activeTab.name) && htmlPreview.has(activeTab.path);
  // Entrar em preview salva a aba se estiver suja (o webview lê do disco); sair só volta.
  const toggleHtmlPreview = async () => {
    if (!activeTab) return;
    const path = activeTab.path;
    if (htmlPreview.has(path)) {
      setHtmlPreview((s) => {
        const n = new Set(s);
        n.delete(path);
        return n;
      });
      return;
    }
    if (activeTab.dirty && !activeTab.notice) {
      const res = await window.api.writeFile(path, activeTab.content);
      if (res.error) return; // falhou ao salvar: não entra em preview
      setTabs((cur) => cur.map((x) => (x.path === path ? { ...x, dirty: false } : x)));
    }
    setHtmlPreview((s) => {
      const n = new Set(s);
      n.add(path);
      return n;
    });
  };

  // CSV/TSV mostrados como GRADE (planilha read-only) em vez de texto. Por path. CSVs
  // pequenos abrem como texto editável e este set marca quem virou grade; CSVs grandes
  // (csvLarge) já abrem na grade e ficam presos nela (texto seria pesado pra editar).
  const [csvGrid, setCsvGrid] = useState(() => new Set());
  const csvShown =
    !!activeTab && (activeTab.csvLarge || (!!activeTab.csv && csvGrid.has(activeTab.path)));
  // Alterna texto <-> grade num CSV pequeno. Ao entrar na grade, salva edições
  // pendentes (a grade lê do disco) e busca a meta da planilha no main; o main re-parsea
  // só se o mtime mudou (cache), então rebuscar é barato. As linhas seguem vindo
  // paginadas via getXlsxRows.
  const toggleCsvGrid = async () => {
    if (!activeTab || activeTab.csvLarge) return;
    const path = activeTab.path;
    if (csvGrid.has(path)) {
      setCsvGrid((s) => {
        const n = new Set(s);
        n.delete(path);
        return n;
      });
      return;
    }
    if (activeTab.dirty && !activeTab.notice) {
      const w = await window.api.writeFile(path, activeTab.content);
      if (w.error) {
        toast.error(w.error);
        return;
      } // falhou ao salvar: não entra na grade
      setTabs((cur) => cur.map((x) => (x.path === path ? { ...x, dirty: false } : x)));
    }
    const r = await window.api.openCsvGrid(path);
    if (r.error) {
      toast.error(r.error);
      return;
    }
    setTabs((cur) => cur.map((x) => (x.path === path ? { ...x, csvMeta: r.xlsx } : x)));
    setCsvGrid((s) => {
      const n = new Set(s);
      n.add(path);
      return n;
    });
  };

  // Menu de contexto da árvore
  const [menu, setMenu] = useState(null); // { x, y, item }
  const [tabMenu, setTabMenu] = useState(null); // { x, y, tab } (botão direito numa aba aberta)
  const [clip, setClip] = useState(null); // { path, name, isDir, mode: 'cut' | 'copy' }
  const [delItems, setDelItems] = useState(null); // array de itens aguardando confirmação de exclusão
  const [creating, setCreating] = useState(null); // { destDir, isDir } aguardando o nome do novo item
  const [renaming, setRenaming] = useState(null); // path em edição de nome
  // Item selecionado na árvore (arquivo OU pasta). Serve de alvo pro F2 (renomear),
  // separado da aba ativa pra que pastas também possam ser selecionadas/renomeadas.
  const [selected, setSelected] = useState(null); // { path, name, isDir } — "lead" da seleção
  const selectedRef = useRef(null);
  selectedRef.current = selected;
  // Seleção múltipla na árvore (Ctrl/Cmd+clique alterna, Shift+clique seleciona faixa).
  // Map path -> { path, name, isDir } pra ter nome/tipo de cada item na exclusão em lote.
  const [selItems, setSelItems] = useState(() => new Map());
  const selItemsRef = useRef(selItems);
  selItemsRef.current = selItems;
  // Âncora da seleção por faixa (Shift+clique seleciona da âncora até o item clicado).
  const [anchorPath, setAnchorPath] = useState(null);
  // "Localizar na árvore": conjunto de pastas-ancestrais a forçar abertas até revelar o
  // arquivo (cada TreeNode que se vê aqui se auto-abre; carga sob demanda cascateia).
  const [revealPaths, setRevealPaths] = useState(null);
  const revealTargetRef = useRef(null);
  const anchorRef = useRef(null);
  anchorRef.current = anchorPath;

  // Seleção por arrastar (marquee) em área vazia da árvore: retângulo em coords de
  // viewport enquanto arrasta; null quando não está arrastando. marqueeStart guarda o
  // ponto inicial só em ref (não precisa re-render até passar do threshold).
  const [marquee, setMarquee] = useState(null); // { x0, y0, x1, y1 }
  const marqueeStart = useRef(null);

  // Calcula a faixa de itens visíveis entre dois paths, na ordem em que aparecem na
  // árvore (lê o DOM, então respeita pastas abertas/fechadas — só conta o que está visível).
  const computeRange = (anchor, target) => {
    const rows = Array.from(document.querySelectorAll('[data-tree-row]'));
    const ia = rows.findIndex((r) => r.getAttribute('data-path') === anchor);
    const ib = rows.findIndex((r) => r.getAttribute('data-path') === target);
    if (ia === -1 || ib === -1) return null;
    const [lo, hi] = ia < ib ? [ia, ib] : [ib, ia];
    const m = new Map();
    for (let i = lo; i <= hi; i++) {
      const r = rows[i];
      const p = r.getAttribute('data-path');
      m.set(p, {
        path: p,
        name: r.getAttribute('data-name'),
        isDir: r.getAttribute('data-dir') === '1',
      });
    }
    return m;
  };

  // Clique num nó da árvore com os modificadores (Shift = faixa, Ctrl/Cmd = alternar).
  const onNodeClick = (e, item) => {
    if (e.shiftKey && anchorRef.current) {
      const m = computeRange(anchorRef.current, item.path);
      if (m && m.size) {
        setSelItems(m);
        setSelected({ path: item.path, name: item.name, isDir: item.isDir });
        return;
      }
    }
    if (e.ctrlKey || e.metaKey) {
      setSelItems((prev) => {
        const n = new Map(prev);
        if (n.has(item.path)) n.delete(item.path);
        else n.set(item.path, { path: item.path, name: item.name, isDir: item.isDir });
        return n;
      });
      setSelected({ path: item.path, name: item.name, isDir: item.isDir });
      setAnchorPath(item.path);
      return;
    }
    // Clique simples: seleção única.
    setSelItems(new Map([[item.path, { path: item.path, name: item.name, isDir: item.isDir }]]));
    setSelected({ path: item.path, name: item.name, isDir: item.isDir });
    setAnchorPath(item.path);
  };

  // Botão direito: se o item não estiver na seleção atual, vira seleção única; se já
  // estiver (parte de uma seleção múltipla), mantém a seleção pra agir sobre todos.
  const onContextNode = (item) => {
    if (!selItemsRef.current.has(item.path)) {
      setSelItems(new Map([[item.path, { path: item.path, name: item.name, isDir: item.isDir }]]));
      setAnchorPath(item.path);
    }
    setSelected({ path: item.path, name: item.name, isDir: item.isDir });
  };

  // Início do marquee: só em área vazia (fora de qualquer [data-tree-row], pra não
  // roubar o dragstart nativo do DnD de mover) e só com o botão esquerdo. O gesto só
  // vira seleção de fato depois que onMouseMoveWindow passar do threshold de 4px.
  const onTreeMouseDown = (e) => {
    if (query.trim()) return; // no modo busca a árvore vira lista de resultados, sem marquee
    if (e.button !== 0) return;
    if (e.target.closest('[data-tree-row]')) return;
    marqueeStart.current = { x: e.clientX, y: e.clientY };
  };

  // Listeners em window (não no container) porque o mouse pode sair da área visível
  // da árvore durante o arraste; só fazem algo enquanto marqueeStart.current existir.
  // Lê o DOM ao vivo (como computeRange) em vez de depender de estado React da lista.
  useEffect(() => {
    const onMove = (e) => {
      const start = marqueeStart.current;
      if (!start) return;
      if (Math.abs(e.clientX - start.x) < 4 && Math.abs(e.clientY - start.y) < 4) return;
      const rect = normalizeRect(start.x, start.y, e.clientX, e.clientY);
      setMarquee({ x0: start.x, y0: start.y, x1: e.clientX, y1: e.clientY });
      const next = new Map();
      document.querySelectorAll('[data-tree-row]').forEach((el) => {
        const b = el.getBoundingClientRect();
        if (rectsIntersect(rect, { left: b.left, top: b.top, right: b.right, bottom: b.bottom })) {
          next.set(el.dataset.path, {
            path: el.dataset.path,
            name: el.dataset.name,
            isDir: el.dataset.dir === '1',
          });
        }
      });
      setSelItems(next);
    };
    const onUp = () => {
      marqueeStart.current = null;
      setMarquee(null);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, []);

  const [refresh, setRefresh] = useState(0);
  const bump = () => setRefresh((n) => n + 1);
  // Relê do disco/servidor as abas abertas que NÃO têm edição pendente: o Claude (ou
  // qualquer coisa rodando fora do app) pode ter reescrito o arquivo. Aba suja é
  // preservada — o trabalho da pessoa nunca é sobrescrito por um refresh.
  const reloadOpenTabs = useCallback(() => {
    for (const tb of tabsRef.current) {
      if (tb.dirty || tb.image || tb.notice) continue;
      window.api.readFile(tb.path).then((r) => {
        if (r && !r.error && typeof r.content === 'string') {
          setTabs((cur) =>
            cur.map((x) =>
              x.path === tb.path && !x.dirty && x.content !== r.content
                ? { ...x, content: r.content }
                : x,
            ),
          );
        }
      });
    }
  }, []);
  // Recarregar manual (botão do topo da árvore). É o ÚNICO caminho no projeto remoto:
  // o `fs:watch` não observa nada por SFTP, então lá nada se atualiza sozinho.
  const reloadTree = useCallback(() => {
    bump();
    reloadOpenTabs();
  }, [reloadOpenTabs]);
  // Observa o projeto ativo no disco: quando algo muda lá fora (ex.: o Claude cria
  // um arquivo), o main avisa por 'fs:changed' e a árvore se recarrega sozinha.
  useEffect(() => {
    if (!active) return;
    window.api.watchDir(active.path);
    const off = window.api.on('fs:changed', () => {
      bump(); // recarrega a árvore
      // O watcher só existe em projeto local, então aqui as abas são sempre locais.
      if (!active.remote) reloadOpenTabs();
    });
    return () => {
      off?.();
    };
  }, [active, reloadOpenTabs]);
  // Busca de arquivos no topo da árvore. Com texto, mostra uma lista achatada de
  // resultados (varredura recursiva no main); vazia, mostra a árvore normal.
  const [query, setQuery] = useState('');
  const [results, setResults] = useState([]);
  useEffect(() => {
    const q = query.trim();
    if (!active || active.remote || !q) {
      setResults([]);
      return;
    }
    let alive = true;
    const t = setTimeout(() => {
      window.api.searchFiles(active.path, q).then((r) => {
        if (alive) setResults(r || []);
      });
    }, 120);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [query, active, refresh]);

  // ── Escopo por projeto ──────────────────────────────────────────────────────
  // O CodeView fica MONTADO o tempo todo (não remonta ao trocar de projeto, pra não
  // perder as abas ao alternar Código ↔ Preview). Sem isto, o estado do editor (abas,
  // busca, seleção da árvore) seria compartilhado por TODOS os projetos e vazaria de um
  // pro outro. Guardamos um snapshot por projeto e trocamos quando `active.path` muda —
  // aqui no corpo do render (padrão do React pra derivar estado de uma prop), pra nunca
  // chegar a pintar o estado do projeto errado.
  const stashRef = useRef(new Map()); // projectPath -> snapshot do editor
  const [projectPath, setProjectPath] = useState(active?.path ?? null);
  if ((active?.path ?? null) !== projectPath) {
    if (projectPath != null) {
      stashRef.current.set(projectPath, {
        tabs,
        activePath,
        rawEnv,
        mdEdit,
        htmlPreview,
        csvGrid,
        query,
        selected,
        selItems,
        anchorPath,
      });
    }
    const snap = active?.path != null ? stashRef.current.get(active.path) : null;
    setProjectPath(active?.path ?? null);
    setTabs(snap?.tabs ?? []);
    setActivePath(snap?.activePath ?? null);
    setRawEnv(snap?.rawEnv ?? new Set());
    setMdEdit(snap?.mdEdit ?? new Set());
    setHtmlPreview(snap?.htmlPreview ?? new Set());
    setCsvGrid(snap?.csvGrid ?? new Set());
    setQuery(snap?.query ?? '');
    setSelected(snap?.selected ?? null);
    setSelItems(snap?.selItems ?? new Map());
    setAnchorPath(snap?.anchorPath ?? null);
  }

  const [treeDragOver, setTreeDragOver] = useState(false);
  // Arrastar-soltar INTERNO (mover dentro da árvore). dragItemsRef guarda os itens
  // sendo arrastados (1 ou vários, da seleção); dragActive liga o realce de alvo.
  const dragItemsRef = useRef(null);
  const [dragActive, setDragActive] = useState(false);
  const [treeWidth, setTreeWidth] = useState(
    () => Number(localStorage.getItem('codeTreeWidth')) || 256,
  );
  const [treeResizing, setTreeResizing] = useState(false);
  const codeRowRef = useRef(null);
  // Lado da árvore (esquerda/direita): arrastada pela alça de seis pontinhos do
  // cabeçalho, o mesmo gesto que troca o chat e o rail de lado (startLayoutDrag, App.jsx).
  const [treeSide, setTreeSide] = useState(() =>
    localStorage.getItem('codeTreeSide') === 'right' ? 'right' : 'left',
  );
  const treeRight = treeSide === 'right';
  const [treeMoveZone, setTreeMoveZone] = useState(null); // null | 'left' | 'right'
  const startTreeMove = (e) => {
    e.preventDefault();
    e.stopPropagation();
    const rect = codeRowRef.current.getBoundingClientRect();
    const zoneAt = (x) => (x < rect.left + rect.width / 2 ? 'left' : 'right');
    let zone = zoneAt(e.clientX);
    setTreeMoveZone(zone);
    document.body.style.cursor = 'grabbing';
    const onMove = (ev) => {
      const z = zoneAt(ev.clientX);
      if (z !== zone) {
        zone = z;
        setTreeMoveZone(z);
      }
    };
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      document.body.style.cursor = '';
      localStorage.setItem('codeTreeSide', zone);
      setTreeSide(zone);
      setTreeMoveZone(null);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };
  // Letra da árvore: 14px na escala do "Tamanho do texto" (Configurações > Aparência).
  const textScale = useTextScale();
  const treePrefs = useMemo(() => treeMetrics(scaledPx(14, textScale)), [textScale]);

  const startTreeResize = (e) => {
    e.preventDefault();
    const rect = codeRowRef.current.getBoundingClientRect();
    setTreeResizing(true);
    document.body.style.cursor = 'col-resize';
    const onMove = (ev) => {
      // Árvore à direita: a largura conta a partir da borda direita.
      const raw = treeRight ? rect.right - ev.clientX : ev.clientX - rect.left;
      const w = Math.max(160, Math.min(raw, rect.width - 280));
      setTreeWidth(w);
    };
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      document.body.style.cursor = '';
      setTreeResizing(false);
      setTreeWidth((w) => {
        localStorage.setItem('codeTreeWidth', String(Math.round(w)));
        return w;
      });
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  // Copia arquivos soltos (de fora) para dentro de uma pasta do projeto.
  const importFiles = async (fileList, destDir) => {
    const files = Array.from(fileList || []);
    for (const f of files) {
      const p = window.api.getDroppedPath(f);
      if (p) await window.api.pasteItem(p, destDir, false);
    }
    bump();
  };

  // Move itens (arrastar-soltar interno) para uma pasta de destino, reaproveitando o
  // mesmo backend do "recortar/colar" (fs:paste com move=true). Pula no-ops: soltar na
  // própria pasta, soltar nele mesmo, ou jogar uma pasta dentro de si mesma.
  const moveItems = async (items, destDir) => {
    let changed = false;
    for (const it of items || []) {
      if (normPath(it.path) === normPath(destDir)) continue;
      if (normPath(parentDir(it.path)) === normPath(destDir)) continue;
      if (normPath(destDir).startsWith(normPath(it.path) + '/')) continue;
      const r = await window.api.pasteItem(it.path, destDir, true);
      if (!r.error) changed = true;
    }
    if (changed) {
      setSelItems(new Map());
      setSelected(null);
      setAnchorPath(null);
      bump();
    }
  };

  // Há pelo menos um item arrastado que PODE cair nessa pasta? (controla o realce do alvo.)
  const canDropItems = (destDir) => {
    const items = dragItemsRef.current;
    if (!items?.length) return false;
    return items.some(
      (it) =>
        normPath(it.path) !== normPath(destDir) &&
        normPath(parentDir(it.path)) !== normPath(destDir) &&
        !normPath(destDir).startsWith(normPath(it.path) + '/'),
    );
  };

  // Início do arrasto de um nó: se o nó faz parte de uma seleção múltipla, arrasta
  // todos os selecionados; senão, arrasta só ele (e vira a seleção atual).
  const onTreeDragStart = (e, item) => {
    const sel = selItemsRef.current;
    let items;
    if (sel.has(item.path) && sel.size > 1) {
      items = Array.from(sel.values());
    } else {
      const one = { path: item.path, name: item.name, isDir: item.isDir };
      items = [one];
      setSelItems(new Map([[item.path, one]]));
      setSelected(one);
      setAnchorPath(item.path);
    }
    dragItemsRef.current = items;
    setDragActive(true);
    try {
      // 'copyMove' (não só 'move'): mover pra pasta usa dropEffect='move' e
      // soltar no terminal usa 'copy' (ChatPanel). Se a fonte só permitisse
      // 'move', o Chromium anula o drop 'copy' (vira 'none') e o evento 'drop'
      // nunca dispara — a borda de realce aparece, mas nada cola.
      e.dataTransfer.effectAllowed = 'copyMove';
      e.dataTransfer.setData(MOVE_MIME, items.map((i) => i.path).join('\n'));
    } catch {}
  };

  const onTreeDragEnd = () => {
    dragItemsRef.current = null;
    setDragActive(false);
    // O realce do painel (treeDragOver) só era limpo pelo onDrop do container; mas quando
    // se solta em cima de uma linha, o onDrop dela faz stopPropagation e o do container
    // nunca roda, deixando a moldura grudada. O dragend fecha QUALQUER arrasto interno
    // (soltar no mesmo lugar, em outra linha, cancelar), então limpamos aqui de vez.
    setTreeDragOver(false);
  };

  // Soltou sobre uma pasta (alvo interno): move o que estava sendo arrastado e limpa.
  const dropMove = async (destDir) => {
    const items = dragItemsRef.current || [];
    await moveItems(items, destDir);
    dragItemsRef.current = null;
    setDragActive(false);
  };

  const openMenu = (e, item, extra) => {
    e.preventDefault();
    e.stopPropagation();
    const x = Math.min(e.clientX, window.innerWidth - 220);
    const y = Math.min(e.clientY, window.innerHeight - 300);
    setMenu({ x, y, item, ...(extra || {}) });
  };

  // "Localizar na árvore": sai da busca, abre as pastas-ancestrais até o arquivo e o
  // seleciona. Não mexe no que já está aberto — só garante o caminho até o alvo.
  const revealInTree = (it) => {
    const target = it.path;
    const root = active?.path || '';
    const ancestors = new Set();
    let p = parentDir(target);
    while (p && p !== root && p.length > root.length && p.startsWith(root)) {
      ancestors.add(p);
      p = parentDir(p);
    }
    setQuery(''); // sai do modo busca → a árvore aparece
    const one = { path: target, name: it.name, isDir: false };
    setSelItems(new Map([[target, one]]));
    setSelected(one);
    setAnchorPath(target);
    revealTargetRef.current = target;
    setRevealPaths(ancestors);
  };

  // Depois de acionar o "Localizar": as pastas abrem em cascata (carga sob demanda),
  // então esperamos a linha do alvo surgir no DOM pra rolar até ela; aí limpamos o
  // revealPaths (cada nó já fixou o próprio open=true, não fecham sozinhos).
  useEffect(() => {
    if (!revealPaths || !revealTargetRef.current) return;
    let tries = 0;
    let raf = 0;
    const tick = () => {
      const target = revealTargetRef.current;
      if (!target) return;
      let el = null;
      for (const r of document.querySelectorAll('[data-tree-row]')) {
        if (r.dataset.path === target) {
          el = r;
          break;
        }
      }
      if (el) {
        el.scrollIntoView({ block: 'center' });
        revealTargetRef.current = null;
        setRevealPaths(null);
        return;
      }
      if (tries++ < 60) raf = requestAnimationFrame(tick);
      else {
        revealTargetRef.current = null;
        setRevealPaths(null);
      }
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [revealPaths]);

  const actions = {
    refresh: () => reloadTree(),
    reveal: (it) => window.api.revealItem(it.path),
    revealInTree,
    copyPath: (it) => window.api.copyText(it.path),
    cut: (it) => setClip({ path: it.path, name: it.name, isDir: it.isDir, mode: 'cut' }),
    copy: (it) => setClip({ path: it.path, name: it.name, isDir: it.isDir, mode: 'copy' }),
    paste: async (it) => {
      if (!clip) return;
      const destDir = it.isDir ? it.path : parentDir(it.path);
      const r = await window.api.pasteItem(clip.path, destDir, clip.mode === 'cut');
      if (!r.error) {
        if (clip.mode === 'cut') setClip(null);
        bump();
      }
    },
    rename: (it) => setRenaming(it.path),
    // Novo arquivo/pasta: cria dentro da pasta clicada (ou na pasta do arquivo clicado).
    newFile: (it) =>
      setCreating({ destDir: it.isDir ? it.path : parentDir(it.path), isDir: false }),
    newFolder: (it) =>
      setCreating({ destDir: it.isDir ? it.path : parentDir(it.path), isDir: true }),
    del: (it) => {
      // Se o item clicado faz parte de uma seleção múltipla, apaga todos os selecionados.
      const sel = selItemsRef.current;
      const targets = sel.has(it.path) && sel.size > 1 ? Array.from(sel.values()) : [it];
      setDelItems(targets);
    },
  };

  // Remove as abas que casam com `pred`. Se a aba ativa for removida, ativa a
  // vizinha (a que ficou na mesma posição, senão a anterior).
  const removeTabs = (pred) => {
    setTabs((cur) => {
      const idx = cur.findIndex(pred);
      const next = cur.filter((t) => !pred(t));
      if (idx >= 0 && pred(cur[idx]) && cur[idx].path === activePathRef.current) {
        const fallback = next[idx] || next[idx - 1] || null;
        setActivePath(fallback ? fallback.path : null);
      } else if (activePathRef.current && !next.some((t) => t.path === activePathRef.current)) {
        const fallback = next[idx] || next[idx - 1] || next[0] || null;
        setActivePath(fallback ? fallback.path : null);
      }
      return next;
    });
  };

  const closeFile = (e, path) => {
    e.stopPropagation();
    removeTabs((t) => t.path === path);
  };

  // Limpa a lista de abas. Aba com edição não salva fica aberta: nada se perde sem querer.
  const closeAllFiles = () => removeTabs((t) => !t.dirty);

  // Traduz a resposta do readFile nos campos da aba.
  const readPatch = (r) => {
    if (r.image) return { image: r.image };
    if (r.pdf) return { pdf: r.pdf };
    if (r.video) return { video: r.video };
    if (r.audio) return { audio: r.audio };
    if (r.unsupportedMedia) return { notice: t('code.media_unsupported') };
    // CSV grande: já vem como grade (read-only). Pequeno: texto editável + flag pra
    // mostrar o botão "Ver como planilha".
    if (r.csvLarge) return { csvLarge: true, csvMeta: r.xlsx };
    if (r.csv) return { csv: true, content: r.content };
    if (r.xlsx) return { xlsx: r.xlsx };
    if (r.binary) return { notice: t('code.binary_notice') };
    if (r.error) return { notice: t('code.error_notice') + ' ' + r.error };
    return { content: r.content };
  };

  // "Atualizar" da aba: relê o arquivo do disco. Cobre o que o reloadOpenTabs automático
  // pula (imagem, PDF, mídia). `rev` remonta os visualizadores cuja URL não muda; aba com
  // edição não salva nunca é sobrescrita.
  const reloadTab = async (path) => {
    const tb = tabsRef.current.find((x) => x.path === path);
    if (!tb || tb.dirty) return;
    const r = await window.api.readFile(path);
    setTabs((cur) =>
      cur.map((x) =>
        x.path === path && !x.dirty
          ? { ...x, ...TAB_BLANK, ...readPatch(r), rev: (x.rev || 0) + 1 }
          : x,
      ),
    );
  };

  const openTabMenu = (e, tab) => {
    e.preventDefault();
    e.stopPropagation();
    const x = Math.min(e.clientX, window.innerWidth - 220);
    const y = Math.min(e.clientY, window.innerHeight - 200);
    setTabMenu({ x, y, tab });
  };

  const performDelete = async (items) => {
    setDelItems(null);
    for (const it of items) {
      const r = await window.api.trashItem(it.path);
      if (!r.error) {
        // Fecha a aba do item e, se for pasta, qualquer aba aberta dentro dela.
        removeTabs(
          (t) =>
            t.path === it.path ||
            t.path.startsWith(it.path + '/') ||
            t.path.startsWith(it.path + '\\'),
        );
      }
    }
    setSelItems(new Map());
    setSelected(null);
    setAnchorPath(null);
    bump();
  };

  const performCreate = async (name) => {
    const c = creating;
    setCreating(null);
    if (!c) return;
    const clean = (name || '').trim();
    if (!clean) return;
    const r = await window.api.createItem(c.destDir, clean, c.isDir);
    if (r.error) return;
    bump();
    // Abre o arquivo recém-criado pra já cair na edição; pasta só recarrega a árvore.
    if (!c.isDir) openFile({ path: r.path, name: clean });
  };

  const commitRename = async (it, newName) => {
    setRenaming(null);
    const name = (newName || '').trim();
    if (!name || name === it.name) return;
    const r = await window.api.renameItem(it.path, name);
    if (r.error) return;
    setTabs((cur) => cur.map((t) => (t.path === it.path ? { ...t, path: r.path, name } : t)));
    if (activePathRef.current === it.path) setActivePath(r.path);
    if (selectedRef.current?.path === it.path)
      setSelected({ path: r.path, name, isDir: !!it.isDir });
    if (selItemsRef.current.has(it.path)) {
      setSelItems((prev) => {
        const n = new Map(prev);
        n.delete(it.path);
        n.set(r.path, { path: r.path, name, isDir: !!it.isDir });
        return n;
      });
    }
    bump();
  };

  const openFile = async (item) => {
    setSelected({ path: item.path, name: item.name, isDir: false });
    setSelItems(new Map([[item.path, { path: item.path, name: item.name, isDir: false }]]));
    setAnchorPath(item.path);
    // Já aberto? só ativa a aba existente.
    if (tabs.some((t) => t.path === item.path)) {
      setActivePath(item.path);
      return;
    }
    // Abre a guia NA HORA com estado de carregando (o readFile pode ter latência, ex.:
    // SFTP remoto); o conteúdo entra quando chega, com o spinner no meio até lá.
    setTabs((cur) => [
      ...cur,
      { ...TAB_BLANK, path: item.path, name: item.name, dirty: false, loading: true },
    ]);
    setActivePath(item.path);
    const r = await window.api.readFile(item.path);
    const patch = { loading: false, ...readPatch(r) };
    // Só aplica se a aba ainda existir (o usuário pode ter fechado durante o carregamento).
    setTabs((cur) => cur.map((tb) => (tb.path === item.path ? { ...tb, ...patch } : tb)));
  };

  // Pedido externo de abrir arquivo (paleta de comandos). Usa ref pra chamar o
  // openFile atual sem re-disparar o efeito, e o `seq` evita reabrir à toa.
  const openFileRef = useRef(openFile);
  openFileRef.current = openFile;
  const lastOpenSeq = useRef(0);
  useEffect(() => {
    if (!openRequest || openRequest.seq === lastOpenSeq.current) return;
    lastOpenSeq.current = openRequest.seq;
    openFileRef.current({ path: openRequest.path, name: openRequest.name });
  }, [openRequest]);

  // Autosave: preferência ligada nas Configurações (aba "Códigos"). Mora no localStorage;
  // o SettingsModal avisa por evento 'ygc:autosave' pra ligar/desligar na hora.
  const [autoSave, setAutoSave] = useState(() => localStorage.getItem('codeAutoSave') === '1');
  useEffect(() => {
    const onChange = (e) => setAutoSave(!!e.detail);
    window.addEventListener('ygc:autosave', onChange);
    return () => window.removeEventListener('ygc:autosave', onChange);
  }, []);

  // Quebra de linha: preferência ligada nas Configurações (aba "Códigos"). Mesmo esquema
  // do autosave — mora no localStorage e o SettingsModal avisa por 'ygc:wordwrap'.
  const [wordWrap, setWordWrap] = useState(() => localStorage.getItem('codeWordWrap') === '1');
  useEffect(() => {
    const onChange = (e) => setWordWrap(!!e.detail);
    window.addEventListener('ygc:wordwrap', onChange);
    return () => window.removeEventListener('ygc:wordwrap', onChange);
  }, []);
  // Com autosave ligado, salva os arquivos sujos pouco depois da última digitação (debounce).
  useEffect(() => {
    if (!autoSave || active?.remote) return;
    const dirty = tabs.filter((t) => t.dirty && !t.notice);
    if (!dirty.length) return;
    const id = setTimeout(async () => {
      for (const t of dirty) {
        const res = await window.api.writeFile(t.path, t.content);
        if (!res.error)
          setTabs((cur) => cur.map((x) => (x.path === t.path ? { ...x, dirty: false } : x)));
      }
    }, 800);
    return () => clearTimeout(id);
  }, [tabs, autoSave]);

  const save = useCallback(async () => {
    const t = tabs.find((x) => x.path === activePath);
    if (!t || t.notice) return;
    const res = await window.api.writeFile(t.path, t.content);
    if (!res.error)
      setTabs((cur) => cur.map((x) => (x.path === t.path ? { ...x, dirty: false } : x)));
  }, [tabs, activePath]);
  saveRef.current = save;

  const saveKeymap = keymap.of([
    {
      key: 'Mod-s',
      preventDefault: true,
      run: () => {
        saveRef.current();
        return true;
      },
    },
  ]);

  // Atalhos na árvore: Ctrl+C / Ctrl+X / Ctrl+V e Delete sobre o arquivo selecionado.
  // Ignora quando o foco está num campo de texto ou no editor de código (lá esses
  // atalhos copiam/colam o TEXTO, não o arquivo).
  useEffect(() => {
    const onKey = async (e) => {
      if (!active || !visible) return;
      const el = document.activeElement;
      const tag = el?.tagName;
      if (
        el?.closest?.('.cm-editor') ||
        tag === 'INPUT' ||
        tag === 'TEXTAREA' ||
        el?.isContentEditable
      )
        return;

      // F2 renomeia o item selecionado na árvore (arquivo ou pasta), igual no VS Code.
      if (e.key === 'F2') {
        const sel = selectedRef.current;
        if (!sel) return;
        e.preventDefault();
        setRenaming(sel.path);
        return;
      }

      const mod = e.ctrlKey || e.metaKey;
      const at = tabs.find((t) => t.path === activePathRef.current);
      const it = at ? { path: at.path, name: at.name, isDir: false } : null;
      const k = e.key.toLowerCase();

      if (mod && (k === 'c' || k === 'x')) {
        // Se há TEXTO selecionado na página (ex.: preview de markdown/HTML
        // renderizado, grade de CSV), o Ctrl+C/Ctrl+X é do texto — deixa a cópia
        // nativa agir. Sequestrar aqui (preventDefault + setClip) matava o copiar
        // e ainda desmarcava a seleção pelo re-render. Só "copiamos o arquivo"
        // quando NÃO há seleção de texto (o alvo é a árvore/aba, não conteúdo).
        if (window.getSelection?.().toString()) return;
        if (!it) return;
        e.preventDefault();
        setClip({
          path: it.path,
          name: it.name,
          isDir: !!it.isDir,
          mode: k === 'x' ? 'cut' : 'copy',
        });
      } else if (mod && k === 'v') {
        if (!clip) return;
        e.preventDefault();
        const destDir = it ? (it.isDir ? it.path : parentDir(it.path)) : active.path;
        const r = await window.api.pasteItem(clip.path, destDir, clip.mode === 'cut');
        if (!r.error) {
          if (clip.mode === 'cut') setClip(null);
          bump();
        }
      } else if (e.key === 'Delete') {
        // Prioriza a seleção da árvore (pode ter vários itens); senão, a aba ativa.
        const sel = selItemsRef.current;
        const targets = sel.size > 0 ? Array.from(sel.values()) : it ? [it] : [];
        if (!targets.length) return;
        e.preventDefault();
        setDelItems(targets);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [active, tabs, clip, visible]);

  return (
    <div
      ref={codeRowRef}
      className={cn('absolute inset-0 flex bg-background', treeRight && 'flex-row-reverse')}
    >
      <div
        style={{ width: treeWidth }}
        className={cn(
          'flex shrink-0 flex-col transition-colors',
          treeRight ? 'border-l' : 'border-r',
          treeDragOver && 'bg-primary/5 ring-2 ring-inset ring-primary/40',
        )}
        onDragOver={(e) => {
          if (!active) return;
          const isFiles = e.dataTransfer.types.includes('Files');
          if (isFiles || dragActive) {
            e.preventDefault();
            e.dataTransfer.dropEffect = isFiles ? 'copy' : 'move';
            setTreeDragOver(true);
          }
        }}
        onDragLeave={(e) => {
          if (e.currentTarget === e.target) setTreeDragOver(false);
        }}
        onDrop={(e) => {
          if (!active) return;
          if (e.dataTransfer.files?.length) {
            e.preventDefault();
            setTreeDragOver(false);
            importFiles(e.dataTransfer.files, active.path);
            return;
          }
          if (dragActive) {
            e.preventDefault();
            setTreeDragOver(false);
            dropMove(active.path);
          }
        }}
      >
        {active ? (
          <>
            {/* Cabeçalho da árvore. Existe SEMPRE — inclusive no remoto (a busca é
                escondida lá), pra alça de mover ter onde morar. Local: busca. Remoto: o
                diretório do outro lado. Recarregar fica no menu do botão direito.
                h-11 = mesma altura da barra de sessões (ChatPanel) e da faixa de abas de
                arquivos abaixo: as três ficam lado a lado e as linhas precisam casar. */}
            <div className="flex h-11 shrink-0 items-center gap-1 border-b px-1.5">
              <span
                onMouseDown={startTreeMove}
                title={t('tree.move_tooltip')}
                className="grid size-7 shrink-0 cursor-grab place-items-center rounded text-muted-foreground transition-colors hover:bg-muted hover:text-foreground active:cursor-grabbing [&_svg]:size-[15px]"
              >
                <GripVertical />
              </span>
              {active?.remote ? (
                <span
                  title={active.path}
                  className="min-w-0 flex-1 truncate px-1 font-mono text-[11.5px] text-muted-foreground"
                >
                  {active.path.replace(/^ssh:\/\/[^/]+/, '') || '/'}
                </span>
              ) : (
                <div className="relative min-w-0 flex-1">
                  <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
                  <input
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Escape') setQuery('');
                    }}
                    placeholder={t('tree.search_placeholder')}
                    spellCheck={false}
                    style={{ fontSize: treePrefs.fontSize }}
                    className="h-8 w-full rounded-md border bg-background pl-7 pr-7 outline-none placeholder:text-muted-foreground focus:ring-1 focus:ring-ring"
                  />
                  {query && (
                    <button
                      type="button"
                      onClick={() => setQuery('')}
                      title={t('tree.search_clear')}
                      className="absolute right-1.5 top-1/2 grid h-5 w-5 -translate-y-1/2 place-items-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              )}
            </div>
            <div
              className="min-h-0 flex-1 overflow-auto py-1.5"
              onMouseDown={onTreeMouseDown}
              onContextMenu={(e) => {
                // Clique direito na área em branco: menu da raiz do projeto (só Colar).
                openMenu(e, { path: active.path, name: active.name, isDir: true, root: true });
              }}
            >
              {query.trim() ? (
                results.length ? (
                  results.map((r) => {
                    const dir = r.rel
                      .slice(0, r.rel.length - r.name.length)
                      .replace(/[\\/]+$/, '')
                      .replace(/\\/g, '/');
                    const isSel = (selected?.path ?? activePath) === r.path;
                    return (
                      <button
                        key={r.path}
                        type="button"
                        onClick={() => openFile({ path: r.path, name: r.name })}
                        // Arrastável igual às linhas da árvore: reaproveita o mesmo
                        // onTreeDragStart (escreve MOVE_MIME) pra soltar o caminho no
                        // terminal do chat. Sem isto, resultados de busca não arrastavam.
                        draggable
                        onDragStart={(e) =>
                          onTreeDragStart(e, { path: r.path, name: r.name, isDir: false })
                        }
                        onDragEnd={onTreeDragEnd}
                        onContextMenu={(e) => {
                          e.preventDefault();
                          // Menu completo (igual ao da árvore) — aditivo. `fromSearch`
                          // acrescenta o "Localizar na árvore" no topo, específico da busca.
                          openMenu(
                            e,
                            { path: r.path, name: r.name, isDir: false },
                            { fromSearch: true },
                          );
                        }}
                        title={r.rel}
                        style={{ fontSize: treePrefs.fontSize, minHeight: treePrefs.rowPx }}
                        className={cn(
                          'flex w-full items-center gap-1.5 px-2 text-left hover:bg-muted',
                          isSel && 'bg-accent',
                        )}
                      >
                        <img
                          src={fileIconUrl(r.name)}
                          alt=""
                          draggable={false}
                          className="shrink-0"
                          style={{ width: treePrefs.iconPx, height: treePrefs.iconPx }}
                        />
                        <span className="shrink-0 truncate">{r.name}</span>
                        {dir && (
                          <span className="ml-auto truncate pl-2 text-[0.85em] text-muted-foreground">
                            {dir}
                          </span>
                        )}
                      </button>
                    );
                  })
                ) : (
                  <div className="px-3 py-1 text-xs text-muted-foreground">
                    {t('tree.no_results')}
                  </div>
                )
              ) : (
                <FileTreeCtx.Provider
                  value={{
                    selectedSet: selItems,
                    revealPaths,
                    activePath,
                    onSelect: openFile,
                    onNodeClick,
                    onContextNode,
                    openMenu,
                    renaming,
                    commitRename,
                    cancelRename: () => setRenaming(null),
                    cutPath: clip?.mode === 'cut' ? clip.path : null,
                    refresh,
                    onDropFiles: importFiles,
                    dragActive,
                    onTreeDragStart,
                    onTreeDragEnd,
                    canDropItems,
                    onDropMove: dropMove,
                    clearTreeDragOver: () => setTreeDragOver(false),
                    prefs: treePrefs,
                  }}
                >
                  <Tree dirPath={active.path} depth={0} />
                </FileTreeCtx.Provider>
              )}
            </div>
            {marquee &&
              (() => {
                const r = normalizeRect(marquee.x0, marquee.y0, marquee.x1, marquee.y1);
                return (
                  <div
                    className="pointer-events-none fixed z-50 border border-primary bg-primary/10"
                    style={{
                      left: r.left,
                      top: r.top,
                      width: r.right - r.left,
                      height: r.bottom - r.top,
                    }}
                  />
                );
              })()}
          </>
        ) : (
          <div className="px-3 py-1.5 text-sm text-muted-foreground">{t('tree.empty')}</div>
        )}
      </div>
      <ResizeBar onMouseDown={startTreeResize} />
      <FileMenu
        menu={menu}
        clip={clip}
        actions={actions}
        selItems={selItems}
        onClose={() => setMenu(null)}
      />
      <TabMenu
        menu={tabMenu}
        onReload={(tab) => reloadTab(tab.path)}
        onReveal={revealInTree}
        onCloseTab={(tab) => removeTabs((x) => x.path === tab.path)}
        onCloseAll={closeAllFiles}
        onClose={() => setTabMenu(null)}
      />
      <div
        className={cn(
          'flex min-w-0 flex-1 flex-col',
          treeRight
            ? 'shadow-[inset_-7px_0_14px_-12px_rgba(0,0,0,0.22)]'
            : 'shadow-[inset_7px_0_14px_-12px_rgba(0,0,0,0.22)]',
        )}
      >
        <div className="flex h-11 shrink-0 items-center border-b bg-card">
          {tabs.length ? (
            <>
              <div className="flex h-full min-w-0 flex-1 items-center gap-1 overflow-x-auto px-1.5">
                {tabs.map((tab) => {
                  const isActive = tab.path === activePath;
                  return (
                    <div
                      key={tab.path}
                      onClick={() => {
                        setActivePath(tab.path);
                        setSelected({ path: tab.path, name: tab.name, isDir: false });
                      }}
                      onMouseDown={(e) => {
                        if (e.button === 1) closeFile(e, tab.path);
                      }}
                      onContextMenu={(e) => openTabMenu(e, tab)}
                      title={tab.path}
                      className={cn(
                        'group flex h-7 shrink-0 cursor-pointer items-center gap-1.5 rounded px-2.5 text-[13px] transition-colors',
                        isActive
                          ? 'bg-muted text-foreground'
                          : 'text-muted-foreground hover:bg-muted/60',
                      )}
                    >
                      <img
                        src={fileIconUrl(tab.name)}
                        alt=""
                        draggable={false}
                        className="h-3.5 w-3.5 shrink-0"
                      />
                      <span className="max-w-[160px] truncate">{tab.name}</span>
                      <button
                        type="button"
                        onClick={(e) => closeFile(e, tab.path)}
                        title={t('code.tabs_close')}
                        className="grid size-4 place-items-center rounded text-muted-foreground hover:bg-foreground/10 hover:text-foreground [&_svg]:size-3"
                      >
                        {tab.dirty ? (
                          <>
                            <span className="size-1.5 rounded-full bg-current group-hover:hidden" />
                            <X className="hidden group-hover:block" />
                          </>
                        ) : (
                          <X className="opacity-0 transition-opacity group-hover:opacity-100" />
                        )}
                      </button>
                    </div>
                  );
                })}
              </div>
              {tabs.length > 1 && (
                <button
                  type="button"
                  onClick={closeAllFiles}
                  title={t('code.tabs_close_all_tip')}
                  aria-label={t('code.tabs_close_all')}
                  className="grid size-7 shrink-0 place-items-center rounded text-muted-foreground transition-colors hover:bg-muted hover:text-foreground [&_svg]:size-3.5"
                >
                  <ListX />
                </button>
              )}
              {activeTab &&
                !activeTab.notice &&
                !activeTab.image &&
                !activeTab.pdf &&
                !activeTab.xlsx &&
                isEnvFile(activeTab.name) && (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-7 shrink-0 gap-1.5 text-muted-foreground"
                    onClick={toggleEnvRaw}
                    title={envRaw ? t('code.env_raw_hide_tip') : t('code.env_raw_show_tip')}
                  >
                    {envRaw ? (
                      <>
                        <KeyRound className="size-3.5" />
                        {t('code.env_raw_hide_btn')}
                      </>
                    ) : (
                      <>
                        <Eye className="size-3.5" />
                        {t('code.env_raw_show_btn')}
                      </>
                    )}
                  </Button>
                )}
              {activeTab &&
                !activeTab.notice &&
                !activeTab.image &&
                !activeTab.pdf &&
                !activeTab.xlsx &&
                isMarkdown(activeTab.name) && (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-7 shrink-0 gap-1.5 text-muted-foreground"
                    onClick={toggleMdEdit}
                    title={mdPreview ? t('code.md_toggle_edit') : t('code.md_toggle_preview')}
                  >
                    {mdPreview ? (
                      <>
                        <Code2 className="size-3.5" />
                        {t('code.md_button_edit')}
                      </>
                    ) : (
                      <>
                        <Eye className="size-3.5" />
                        {t('code.md_button_preview')}
                      </>
                    )}
                  </Button>
                )}
              {activeTab &&
                !activeTab.notice &&
                !activeTab.image &&
                !activeTab.pdf &&
                !activeTab.xlsx &&
                isHtml(activeTab.name) && (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-7 shrink-0 gap-1.5 text-muted-foreground"
                    onClick={toggleHtmlPreview}
                    title={htmlShown ? t('code.html_toggle_edit') : t('code.html_toggle_preview')}
                  >
                    {htmlShown ? (
                      <>
                        <Code2 className="size-3.5" />
                        {t('code.html_button_edit')}
                      </>
                    ) : (
                      <>
                        <Eye className="size-3.5" />
                        {t('code.html_button_preview')}
                      </>
                    )}
                  </Button>
                )}
              {activeTab &&
                !activeTab.notice &&
                !activeTab.image &&
                !activeTab.pdf &&
                !activeTab.xlsx &&
                isCsv(activeTab.name) &&
                (activeTab.csvLarge ? (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-7 shrink-0 gap-1.5 text-muted-foreground"
                    disabled
                    title={t('code.csv_large_tip')}
                  >
                    <Sheet className="size-3.5" />
                    {t('code.csv_button_grid')}
                  </Button>
                ) : (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-7 shrink-0 gap-1.5 text-muted-foreground"
                    onClick={toggleCsvGrid}
                    title={csvShown ? t('code.csv_toggle_text') : t('code.csv_toggle_grid')}
                  >
                    {csvShown ? (
                      <>
                        <Code2 className="size-3.5" />
                        {t('code.csv_button_text')}
                      </>
                    ) : (
                      <>
                        <Sheet className="size-3.5" />
                        {t('code.csv_button_grid')}
                      </>
                    )}
                  </Button>
                ))}
              {activeTab &&
                !activeTab.notice &&
                !activeTab.image &&
                !activeTab.pdf &&
                !activeTab.xlsx &&
                !activeTab.video &&
                !activeTab.audio &&
                !csvShown && (
                  <Button
                    variant="secondary"
                    size="sm"
                    className="mr-2 h-7 shrink-0"
                    onClick={save}
                    disabled={!activeTab.dirty}
                    title={t('code.save_tooltip')}
                  >
                    <Save className="mr-1" />
                    {t('code.save_button')}
                  </Button>
                )}
            </>
          ) : (
            <span className="px-3 text-xs text-muted-foreground">{t('code.tabs_select_file')}</span>
          )}
        </div>
        <div className="relative min-h-0 flex-1 overflow-hidden">
          {activeTab?.loading ? (
            <div className="flex h-full items-center justify-center">
              <Loader2 className="size-6 animate-spin text-muted-foreground" />
            </div>
          ) : activeTab?.image ? (
            <ImageViewer src={activeTab.image} name={activeTab.name} />
          ) : activeTab?.pdf ? (
            <PdfViewer key={activeTab.rev || 0} src={activeTab.pdf} name={activeTab.name} />
          ) : activeTab?.video ? (
            <VideoViewer key={activeTab.rev || 0} src={activeTab.video} name={activeTab.name} />
          ) : activeTab?.audio ? (
            <AudioViewer key={activeTab.rev || 0} src={activeTab.audio} name={activeTab.name} />
          ) : activeTab?.xlsx ? (
            <Suspense
              fallback={
                <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
                  {t('code.loading_spreadsheet')}
                </div>
              }
            >
              <XlsxViewer data={activeTab.xlsx} name={activeTab.name} />
            </Suspense>
          ) : csvShown ? (
            <Suspense
              fallback={
                <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
                  {t('code.loading_spreadsheet')}
                </div>
              }
            >
              <XlsxViewer data={activeTab.csvMeta} name={activeTab.name} />
            </Suspense>
          ) : activeTab?.notice ? (
            <div className="flex h-full items-center justify-center text-muted-foreground">
              {activeTab.notice}
            </div>
          ) : htmlShown ? (
            <Suspense
              fallback={
                <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
                  {t('code.loading_preview')}
                </div>
              }
            >
              <HtmlViewer path={activeTab.path} />
            </Suspense>
          ) : mdPreview ? (
            <Suspense
              fallback={
                <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
                  {t('code.loading_preview')}
                </div>
              }
            >
              <MdReader text={activeTab.content} />
            </Suspense>
          ) : activeTab && isEnvFile(activeTab.name) && !envRaw ? (
            <EnvEditor
              value={activeTab.content}
              onChange={(v) =>
                setTabs((cur) =>
                  cur.map((x) =>
                    x.path === activePathRef.current ? { ...x, content: v, dirty: true } : x,
                  ),
                )
              }
            />
          ) : activeTab ? (
            <CodeMirror
              key={activeTab.path}
              value={activeTab.content}
              theme={isDark ? vscodeDark : vscodeLight}
              height="100%"
              style={{ height: '100%' }}
              extensions={[
                saveKeymap,
                editorTheme,
                ...(wordWrap ? [EditorView.lineWrapping] : []),
                ...langFor(activeTab.name),
              ]}
              onChange={(v) =>
                setTabs((cur) =>
                  cur.map((x) =>
                    x.path === activePathRef.current ? { ...x, content: v, dirty: true } : x,
                  ),
                )
              }
            />
          ) : (
            <EmptyState>{t('code.empty')}</EmptyState>
          )}
        </div>
      </div>
      {treeResizing && <div className="fixed inset-0 z-50 cursor-col-resize" />}
      {treeMoveZone && (
        // Arrastando a árvore: realça onde ela vai cair (metade esquerda ou direita).
        <div className="fixed inset-0 z-50 cursor-grabbing">
          {(() => {
            const r = codeRowRef.current?.getBoundingClientRect();
            if (!r) return null;
            return (
              <div
                className="pointer-events-none absolute border-2 border-primary bg-primary/15 transition-all duration-75"
                style={{
                  top: r.top,
                  height: r.height,
                  width: treeWidth,
                  left: treeMoveZone === 'left' ? r.left : r.right - treeWidth,
                }}
              />
            );
          })()}
        </div>
      )}
      <ConfirmDialog
        open={!!delItems?.length}
        title={t('delete.confirm_title')}
        message={
          delItems?.length
            ? delItems.length === 1
              ? t('delete.confirm_message_single', { name: delItems[0].name })
              : t('delete.confirm_message_multiple', { count: delItems.length })
            : ''
        }
        confirmLabel={t('delete.confirm_button')}
        cancelLabel={t('delete.confirm_cancel')}
        danger
        onConfirm={() => performDelete(delItems)}
        onCancel={() => setDelItems(null)}
      />
      <PromptDialog
        open={!!creating}
        title={creating?.isDir ? t('create.folder_title') : t('create.file_title')}
        placeholder={
          creating?.isDir ? t('create.folder_placeholder') : t('create.file_placeholder')
        }
        confirmLabel={t('create.button')}
        onConfirm={performCreate}
        onCancel={() => setCreating(null)}
      />
    </div>
  );
}

// Arquivos de ambiente (.env, .env.local, .env.production, foo.env): abrem no editor
// mascarado em vez do CodeMirror, pra não vazar segredo em screenshot/print.
function isEnvFile(name) {
  const n = (name || '').toLowerCase();
  return n === '.env' || n.startsWith('.env.') || n.endsWith('.env');
}

// Cada linha vira uma chave/valor editável OU uma linha "crua" (comentário, em branco)
// preservada como está. Normaliza quebras pra \n; preserva o espaçamento ao redor do "=".
function parseEnv(text) {
  return (text || '').split(/\r?\n/).map((line) => {
    const m = line.match(/^(\s*)([A-Za-z_][A-Za-z0-9_.]*)(\s*=\s*)(.*)$/);
    if (m && !line.trimStart().startsWith('#')) {
      return { type: 'kv', indent: m[1], key: m[2], sep: m[3], value: m[4] };
    }
    return { type: 'raw', text: line };
  });
}
function serializeEnv(rows) {
  return rows
    .map((r) => (r.type === 'kv' ? r.indent + r.key + r.sep + r.value : r.text))
    .join('\n');
}

// Normaliza uma chave pro formato aceito pelo .env (o mesmo que o parseEnv reconhece:
// começa com letra/_ e segue com letra/dígito/_/.). Sem isto, colar algo com espaço no
// campo da chave (ex.: "Token value") gerava "Token value=", que o parser trata como
// linha crua e SOME do editor mascarado. Espaço/símbolo vira "_"; dígito/ponto no início
// ganha "_" na frente. Vazio fica vazio (o usuário ainda está digitando).
function sanitizeEnvKey(k) {
  const cleaned = String(k).replace(/[^A-Za-z0-9_.]/g, '_');
  return /^[0-9.]/.test(cleaned) ? '_' + cleaned : cleaned;
}

// Editor de .env com valores mascarados por padrão (•••). Revela por linha (olho) ou
// tudo de uma vez; edita chave/valor, adiciona e remove variáveis. Escreve de volta no
// `content` da aba — o botão Salvar (Ctrl+S) do CodeView segue funcionando igual.
function EnvEditor({ value, onChange }) {
  const t = useT();
  const rows = parseEnv(value);
  const [revealed, setRevealed] = useState(() => new Set());
  const [revealAll, setRevealAll] = useState(false);

  const commit = (next) => onChange(serializeEnv(next));
  // Valor: tira quebras de linha (o input é de uma linha só, mas um paste multi-linha
  // viraria linhas extras no arquivo e parte do valor sumiria do editor).
  const setVal = (idx, v) =>
    commit(rows.map((r, i) => (i === idx ? { ...r, value: v.replace(/[\r\n]+/g, ' ') } : r)));
  // Chave: normaliza pro formato válido do .env, senão a linha vira crua e some.
  const setKey = (idx, k) =>
    commit(rows.map((r, i) => (i === idx ? { ...r, key: sanitizeEnvKey(k) } : r)));
  const removeRow = (idx) => commit(rows.filter((_, i) => i !== idx));
  const addRow = () => {
    const next = [...rows];
    if (next.length && next[next.length - 1].text !== '') next.push({ type: 'raw', text: '' });
    next.push({ type: 'kv', indent: '', key: 'NOVA_VARIAVEL', sep: '=', value: '' });
    commit(next);
  };
  const toggle = (idx) =>
    setRevealed((cur) => {
      const n = new Set(cur);
      n.has(idx) ? n.delete(idx) : n.add(idx);
      return n;
    });

  const kvCount = rows.filter((r) => r.type === 'kv').length;

  return (
    <div className="absolute inset-0 flex flex-col bg-background">
      <div className="flex h-9 shrink-0 items-center gap-2 border-b bg-card px-3 text-xs text-muted-foreground">
        <KeyRound className="size-3.5" />
        <span>{t('env.editor_title')}</span>
        <div className="flex-1" />
        <button
          type="button"
          onClick={() => setRevealAll((v) => !v)}
          className="flex h-7 items-center gap-1.5 rounded px-2 transition-colors hover:bg-muted [&_svg]:size-3.5"
        >
          {revealAll ? <EyeOff /> : <Eye />}
          {revealAll ? t('env.hide_all') : t('env.reveal_all')}
        </button>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto p-3">
        {kvCount === 0 ? (
          <p className="px-1 py-6 text-center text-[13px] text-muted-foreground">
            {t('env.empty')}
          </p>
        ) : (
          <div className="flex flex-col gap-1.5">
            {rows.map((r, i) =>
              // Comentários e linhas em branco ficam OCULTOS no modo mascarado (mas são
              // preservados no arquivo ao salvar). Pra vê-los, use "Ver como texto".
              r.type !== 'kv' ? null : (
                <div key={i} className="group flex items-center gap-2">
                  <input
                    value={r.key}
                    onChange={(e) => setKey(i, e.target.value)}
                    spellCheck={false}
                    className="w-[34%] shrink-0 rounded-md border bg-card px-2.5 py-1.5 font-mono text-[12.5px] text-foreground outline-none focus:border-primary"
                  />
                  <span className="text-muted-foreground">=</span>
                  <div className="relative flex-1">
                    <input
                      value={r.value}
                      onChange={(e) => setVal(i, e.target.value)}
                      type={revealAll || revealed.has(i) ? 'text' : 'password'}
                      spellCheck={false}
                      autoComplete="off"
                      className="w-full rounded-md border bg-card py-1.5 pl-2.5 pr-9 font-mono text-[12.5px] text-foreground outline-none focus:border-primary"
                    />
                    <button
                      type="button"
                      onClick={() => toggle(i)}
                      title={
                        revealAll || revealed.has(i) ? t('env.toggle_hide') : t('env.toggle_reveal')
                      }
                      className="absolute right-1.5 top-1/2 flex size-6 -translate-y-1/2 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-muted hover:text-foreground [&_svg]:size-3.5"
                    >
                      {revealAll || revealed.has(i) ? <EyeOff /> : <Eye />}
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => removeRow(i)}
                    title={t('env.variable_remove')}
                    className="flex size-7 shrink-0 items-center justify-center rounded text-muted-foreground opacity-0 transition-opacity hover:bg-destructive/10 hover:text-destructive-ink group-hover:opacity-100 [&_svg]:size-3.5"
                  >
                    <Trash2 />
                  </button>
                </div>
              ),
            )}
          </div>
        )}

        <button
          type="button"
          onClick={addRow}
          className="mt-3 flex h-8 items-center gap-1.5 rounded-md border border-dashed px-2.5 text-[13px] text-muted-foreground transition-colors hover:border-primary hover:text-foreground [&_svg]:size-3.5"
        >
          <Plus />
          {t('env.variable_add')}
        </button>
      </div>
    </div>
  );
}

// Visualizador de imagem (SVG/PNG/GIF/JPG/WEBP) com zoom e arraste.
function ImageViewer({ src, name }) {
  const t = useT();
  return (
    <div className="absolute inset-0 flex flex-col">
      <TransformWrapper minScale={0.1} maxScale={20} centerOnInit doubleClick={{ mode: 'reset' }}>
        {({ zoomIn, zoomOut, resetTransform }) => (
          <>
            <div className="flex h-8 shrink-0 items-center gap-1 border-b bg-card px-2 text-xs text-muted-foreground">
              <Button
                variant="ghost"
                size="icon"
                className="h-6 w-6"
                onClick={() => zoomOut()}
                title={t('image.zoom_out')}
              >
                <ZoomOut />
              </Button>
              <Button
                variant="ghost"
                size="icon"
                className="h-6 w-6"
                onClick={() => zoomIn()}
                title={t('image.zoom_in')}
              >
                <ZoomIn />
              </Button>
              <Button
                variant="ghost"
                size="icon"
                className="h-6 w-6"
                onClick={() => resetTransform()}
                title={t('image.fit')}
              >
                <Maximize2 />
              </Button>
              <span className="ml-1 truncate">{t('image.help')}</span>
            </div>
            <div className="ygc-checker relative min-h-0 flex-1">
              <TransformComponent
                wrapperStyle={{ width: '100%', height: '100%' }}
                contentStyle={{ width: '100%', height: '100%' }}
              >
                <div className="flex h-full w-full items-center justify-center p-4">
                  <img
                    src={src}
                    alt={name}
                    draggable={false}
                    className="max-h-full max-w-full object-contain"
                  />
                </div>
              </TransformComponent>
            </div>
          </>
        )}
      </TransformWrapper>
    </div>
  );
}

// Visualizador de PDF: usa o leitor nativo embutido no Chromium (zoom, busca,
// paginação, impressão) apontando um <iframe> pra data URL. Zero dependências.
function PdfViewer({ src, name }) {
  return (
    <iframe src={src} title={name} className="absolute inset-0 h-full w-full border-0 bg-card" />
  );
}

// Visualizador de vídeo: player nativo do Chromium (timeline/seek, volume, velocidade,
// tela cheia, picture-in-picture). A fonte é uma URL ygc-media:// com streaming + Range.
function VideoViewer({ src, name }) {
  const [failed, setFailed] = useState(false);
  if (failed) return <MediaFallback name={name} />;
  return (
    <div className="absolute inset-0 flex flex-col bg-card">
      <div className="flex h-8 shrink-0 items-center gap-1 border-b px-2 text-xs text-muted-foreground">
        <span className="truncate">{name}</span>
      </div>
      <div className="relative min-h-0 flex-1 bg-black">
        <video
          src={src}
          controls
          onError={() => setFailed(true)}
          className="absolute inset-0 h-full w-full object-contain"
        />
      </div>
    </div>
  );
}

// Visualizador de áudio: card central com nome + ícone e o player nativo do Chromium.
function AudioViewer({ src, name }) {
  const [failed, setFailed] = useState(false);
  if (failed) return <MediaFallback name={name} />;
  return (
    <div className="absolute inset-0 flex flex-col bg-card">
      <div className="flex h-8 shrink-0 items-center gap-1 border-b px-2 text-xs text-muted-foreground">
        <span className="truncate">{name}</span>
      </div>
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-4 p-6">
        <div className="flex flex-col items-center gap-2 text-muted-foreground">
          <Music className="size-12 opacity-70" />
          <span className="max-w-xs truncate text-sm">{name}</span>
        </div>
        <audio src={src} controls onError={() => setFailed(true)} className="w-full max-w-md" />
      </div>
    </div>
  );
}

// Card de fallback: codec não decodificável (onError) ou arquivo de mídia sem suporte.
function MediaFallback({ name }) {
  const t = useT();
  return (
    <div className="flex h-full flex-col items-center justify-center gap-2 p-6 text-center text-muted-foreground">
      <Music className="size-10 opacity-60" />
      <span className="text-sm">{t('code.media_unsupported')}</span>
      <span className="max-w-xs truncate text-xs opacity-70">{name}</span>
    </div>
  );
}

// `dim`: a pasta-mãe é ignorada pelo git, então tudo aqui dentro também fica em cinza.
function Tree({ dirPath, depth, dim = false }) {
  const { refresh, prefs } = useContext(FileTreeCtx);
  const [items, setItems] = useState(null);
  useEffect(() => {
    let alive = true;
    window.api.listDir(dirPath).then((r) => {
      if (alive) setItems(r);
    });
    return () => {
      alive = false;
    };
  }, [dirPath, refresh]);
  // Enquanto o listDir está em voo (notadamente no remoto/SFTP, que tem latência),
  // mostra um spinner no lugar da pasta vazia.
  if (!items)
    return (
      <div className="flex items-center py-1" style={{ paddingLeft: depth * prefs.indentPx + 8 }}>
        <Loader2 className="size-3.5 animate-spin text-muted-foreground" />
      </div>
    );
  return items.map((it) => <TreeNode key={it.path} item={it} depth={depth} dim={dim} />);
}

function TreeNode({ item, depth, dim }) {
  const t = useT();
  const ctx = useContext(FileTreeCtx);
  const { prefs } = ctx;
  // Ignorado pelo git (ou dentro de pasta ignorada): cinza, como no Explorer do VS Code.
  const ignored = dim || !!item.ignored;
  const pad = depth * prefs.indentPx + 8;
  const chev = { width: prefs.chevronPx, height: prefs.chevronPx };
  const [open, setOpen] = useState(false);
  const [over, setOver] = useState(false);
  // "Localizar na árvore": se esta pasta está no caminho até o alvo, abre-se. Fica
  // com open=true fixo (o usuário pode fechar depois normalmente).
  useEffect(() => {
    if (item.isDir && ctx.revealPaths?.has(item.path)) setOpen(true);
  }, [ctx.revealPaths, item.isDir, item.path]);
  const isSel =
    ctx.selectedSet?.has(item.path) ||
    (ctx.selectedSet?.size === 0 && ctx.activePath === item.path);
  const isRenaming = ctx.renaming === item.path;
  const isCut = ctx.cutPath === item.path;
  return (
    <div>
      <div
        data-tree-row=""
        data-path={item.path}
        data-name={item.name}
        data-dir={item.isDir ? '1' : ''}
        draggable={!isRenaming}
        onDragStart={(e) => ctx.onTreeDragStart(e, item)}
        onDragEnd={ctx.onTreeDragEnd}
        onDragOver={(e) => {
          const dest = item.isDir ? item.path : parentDir(item.path);
          const isFiles = e.dataTransfer.types.includes('Files');
          const internal = ctx.dragActive && ctx.canDropItems(dest);
          if (!isFiles && !internal) return;
          e.preventDefault();
          e.stopPropagation();
          e.dataTransfer.dropEffect = isFiles ? 'copy' : 'move';
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          const dest = item.isDir ? item.path : parentDir(item.path);
          // stopPropagation impede o onDrop do container de rodar, então limpamos aqui
          // o realce do painel (senão a moldura fica grudada — vale pro drop de arquivos
          // de fora, que não dispara o dragend interno).
          if (e.dataTransfer.files?.length) {
            e.preventDefault();
            e.stopPropagation();
            setOver(false);
            ctx.clearTreeDragOver?.();
            ctx.onDropFiles?.(e.dataTransfer.files, dest);
            return;
          }
          if (ctx.dragActive) {
            e.preventDefault();
            e.stopPropagation();
            setOver(false);
            ctx.clearTreeDragOver?.();
            ctx.onDropMove?.(dest);
          }
        }}
        className={cn(
          'flex cursor-pointer select-none items-center gap-1.5 pr-2 hover:bg-muted',
          isSel && 'bg-accent',
          ignored && !isSel && 'text-muted-foreground',
          isCut && 'opacity-50',
          over && 'bg-primary/10 ring-1 ring-inset ring-primary/50',
        )}
        style={{ paddingLeft: pad, minHeight: prefs.rowPx, fontSize: prefs.fontSize }}
        onClick={(e) => {
          ctx.onNodeClick(e, item);
          if (e.shiftKey || e.ctrlKey || e.metaKey) return; // seleção múltipla: não abre/expande
          // Link (atalho/junction): não dá pra expandir/abrir aqui — abre no Explorador.
          if (item.isLink) {
            window.api.revealItem(item.path);
            return;
          }
          item.isDir ? setOpen((o) => !o) : ctx.onSelect(item);
        }}
        onContextMenu={(e) => {
          ctx.onContextNode(item);
          ctx.openMenu(e, item);
        }}
        title={item.isLink ? t('tree.link_title', { name: item.name }) : item.name}
      >
        {item.isLink ? (
          <Link2 className="shrink-0 text-primary-ink" style={chev} />
        ) : item.isDir ? (
          open ? (
            <ChevronDown className="shrink-0 text-muted-foreground" style={chev} />
          ) : (
            <ChevronRight className="shrink-0 text-muted-foreground" style={chev} />
          )
        ) : (
          <span className="shrink-0" style={{ width: prefs.chevronPx }} />
        )}
        <span className={cn('relative shrink-0', ignored && 'opacity-60')}>
          <img
            src={item.isDir ? folderIconUrl(item.name, open) : fileIconUrl(item.name)}
            alt=""
            draggable={false}
            style={{ width: prefs.iconPx, height: prefs.iconPx }}
          />
          {item.isLink && (
            // Selo de "atalho" no canto, estilo Windows, pra deixar claro que é um link.
            <span className="absolute -bottom-0.5 -right-0.5 grid size-2.5 place-items-center rounded-full bg-primary text-[6px] text-primary-foreground ring-1 ring-background">
              <Link2 className="size-[7px]" />
            </span>
          )}
        </span>
        {isRenaming ? (
          <input
            autoFocus
            defaultValue={item.name}
            onClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => {
              if (e.key === 'Enter') ctx.commitRename(item, e.target.value);
              else if (e.key === 'Escape') ctx.cancelRename();
            }}
            onBlur={(e) => ctx.commitRename(item, e.target.value)}
            className="min-w-0 flex-1 rounded border bg-background px-1 outline-none focus:ring-1 focus:ring-ring"
          />
        ) : (
          <span className="truncate">{item.name}</span>
        )}
      </div>
      {item.isDir && open && (
        // Guia de indentação: linha fina alinhada com a seta desta pasta, descendo por
        // todos os filhos. Mostra de relance quem está dentro de quem.
        <div className="relative">
          <Tree dirPath={item.path} depth={depth + 1} dim={ignored} />
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-0 w-px bg-border"
            style={{ left: pad + Math.floor(prefs.chevronPx / 2) }}
          />
        </div>
      )}
    </div>
  );
}

// ---------- Menu de contexto (botão direito) ----------
function MenuItem({ icon: Icon, label, onClick, danger, disabled }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={cn(
        'flex w-full items-center gap-2 px-3 py-1.5 text-left text-[13px] hover:bg-muted disabled:pointer-events-none disabled:opacity-40',
        danger && 'text-destructive-ink',
      )}
    >
      <Icon className="h-3.5 w-3.5 shrink-0" />
      <span className="truncate">{label}</span>
    </button>
  );
}

// Fecha um menu flutuante ao clicar fora, apertar Esc ou redimensionar a janela.
function useMenuDismiss(open, onClose) {
  const ref = useRef(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e) => {
      if (ref.current && !ref.current.contains(e.target)) onClose();
    };
    const onKey = (e) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    window.addEventListener('resize', onClose);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', onClose);
    };
  }, [open, onClose]);
  return ref;
}

// Botão direito numa aba de arquivo aberta.
function TabMenu({ menu, onReload, onReveal, onCloseTab, onCloseAll, onClose }) {
  const t = useT();
  const ref = useMenuDismiss(!!menu, onClose);
  if (!menu) return null;
  const { x, y, tab } = menu;
  const run = (fn) => () => {
    onClose();
    fn(tab);
  };
  return (
    <div
      ref={ref}
      className="fixed z-50 min-w-[200px] overflow-hidden rounded-md border bg-background py-1 shadow-md"
      style={{ left: x, top: y }}
    >
      <MenuItem
        icon={RotateCw}
        label={t('tree.refresh')}
        onClick={run(onReload)}
        disabled={tab.dirty}
      />
      <MenuItem icon={FolderTree} label={t('contextMenu.revealInTree')} onClick={run(onReveal)} />
      <div className="my-1 border-t" />
      <MenuItem icon={X} label={t('code.tabs_close')} onClick={run(onCloseTab)} />
      <MenuItem icon={ListX} label={t('code.tabs_close_all')} onClick={run(onCloseAll)} />
    </div>
  );
}

function FileMenu({ menu, clip, actions, selItems, onClose }) {
  const t = useT();
  const ref = useMenuDismiss(!!menu, onClose);
  if (!menu) return null;
  const { x, y, item, fromSearch } = menu;
  const run = (fn) => () => {
    onClose();
    fn(item);
  };
  // Quantos itens o "Delete" vai apagar (a seleção inteira se o item clicado fizer parte dela).
  const delCount = selItems?.has(item.path) && selItems.size > 1 ? selItems.size : 1;
  return (
    <div
      ref={ref}
      className="fixed z-50 min-w-[200px] overflow-hidden rounded-md border bg-background py-1 shadow-md"
      style={{ left: x, top: y }}
    >
      {/* Recarrega a árvore e as abas abertas (no remoto, relê pelo SFTP). */}
      <MenuItem icon={RotateCw} label={t('tree.refresh')} onClick={run(actions.refresh)} />
      <div className="my-1 border-t" />
      {fromSearch && (
        // Só nos resultados da busca: leva o arquivo pra sua posição na árvore.
        <>
          <MenuItem
            icon={FolderTree}
            label={t('contextMenu.revealInTree')}
            onClick={run(actions.revealInTree)}
          />
          <div className="my-1 border-t" />
        </>
      )}
      {item.root ? (
        // Área em branco: criar na raiz do projeto, ou colar.
        <>
          <MenuItem
            icon={FilePlus}
            label={t('contextMenu.newFile')}
            onClick={run(actions.newFile)}
          />
          <MenuItem
            icon={FolderPlus}
            label={t('contextMenu.newFolder')}
            onClick={run(actions.newFolder)}
          />
          <div className="my-1 border-t" />
          <MenuItem
            icon={ExternalLink}
            label={t('contextMenu.reveal')}
            onClick={run(actions.reveal)}
          />
          <div className="my-1 border-t" />
          <MenuItem
            icon={ClipboardPaste}
            label={t('contextMenu.paste')}
            disabled={!clip}
            onClick={run(actions.paste)}
          />
        </>
      ) : (
        <>
          <MenuItem
            icon={FilePlus}
            label={t('contextMenu.newFile')}
            onClick={run(actions.newFile)}
          />
          <MenuItem
            icon={FolderPlus}
            label={t('contextMenu.newFolder')}
            onClick={run(actions.newFolder)}
          />
          <div className="my-1 border-t" />
          <MenuItem
            icon={ExternalLink}
            label={t('contextMenu.reveal')}
            onClick={run(actions.reveal)}
          />
          <div className="my-1 border-t" />
          <MenuItem icon={Scissors} label={t('contextMenu.cut')} onClick={run(actions.cut)} />
          <MenuItem icon={Copy} label={t('contextMenu.copy')} onClick={run(actions.copy)} />
          {clip && (
            <MenuItem
              icon={ClipboardPaste}
              label={t('contextMenu.paste')}
              onClick={run(actions.paste)}
            />
          )}
          <MenuItem
            icon={Link2}
            label={t('contextMenu.copyPath')}
            onClick={run(actions.copyPath)}
          />
          <div className="my-1 border-t" />
          <MenuItem icon={Pencil} label={t('contextMenu.rename')} onClick={run(actions.rename)} />
          <MenuItem
            icon={Trash2}
            label={t(delCount === 1 ? 'contextMenu.delete_single' : 'contextMenu.delete_multiple', {
              count: delCount,
            })}
            danger
            onClick={run(actions.del)}
          />
        </>
      )}
    </div>
  );
}
