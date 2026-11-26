// Logos das CLIs de IA, renderizados como <img> a partir dos SVGs em src/assets/cli/.
// Preserva as cores originais de cada marca. OpenCode e Drael têm duas versões
// (clara/escura) e trocam conforme o tema.
import { useTheme } from '@/lib/theme.jsx';
import { cn } from '@/lib/utils';
import claudeCodeUrl from '@/assets/cli/claudecode-color.svg';
import codexUrl from '@/assets/cli/codex-color.svg';
import antigravityUrl from '@/assets/cli/antigravity-color.svg';
import opencodeDarkUrl from '@/assets/cli/opencode-logo-dark.svg';
import opencodeLightUrl from '@/assets/cli/opencode-logo-light.svg';
import draelDarkUrl from '@/assets/cli/drael-logo-dark.svg';
import draelLightUrl from '@/assets/cli/drael-logo-light.svg';
import carcaraLightUrl from '@/assets/logo-light.svg';
import carcaraDarkUrl from '@/assets/logo-dark.svg';

function LogoImg({ src, className }) {
  return <img src={src} alt="" draggable={false} className={cn('object-contain', className)} />;
}

export function ClaudeCodeIcon({ className }) {
  return <LogoImg src={claudeCodeUrl} className={className} />;
}
export function CodexIcon({ className }) {
  return <LogoImg src={codexUrl} className={className} />;
}
export function AntigravityIcon({ className }) {
  return <LogoImg src={antigravityUrl} className={className} />;
}

// OpenCode e Drael são monocromáticos: versão clara no tema escuro e vice-versa.
export function OpenCodeIcon({ className }) {
  const { isDark } = useTheme();
  return <LogoImg src={isDark ? opencodeDarkUrl : opencodeLightUrl} className={className} />;
}

export function DraelIcon({ className }) {
  const { isDark } = useTheme();
  return <LogoImg src={isDark ? draelDarkUrl : draelLightUrl} className={className} />;
}

// Carcará Code AI: a própria marca do carcará (theme-aware, como no empty-state).
export function CarcaraIcon({ className }) {
  const { isDark } = useTheme();
  return <LogoImg src={isDark ? carcaraDarkUrl : carcaraLightUrl} className={className} />;
}
