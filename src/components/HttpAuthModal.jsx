// Login HTTP (usuário e senha) que um site do Preview pede, como a janelinha do navegador.
// Os pedidos vêm do main (electron/http-auth.cjs) e são atendidos um por vez, na ordem.
import { useEffect, useState } from 'react';
import { Button } from './ui/button.jsx';
import { Input } from './ui/input.jsx';
import { useT } from '@/lib/i18n';

export function HttpAuthModal() {
  const [queue, setQueue] = useState([]);
  useEffect(() => {
    const drop = (id) => setQueue((q) => q.filter((r) => r.id !== id));
    const offAsk = window.api.on('http-auth:ask', (req) => setQueue((q) => [...q, req]));
    const offDismiss = window.api.on('http-auth:dismiss', ({ id }) => drop(id));
    return () => {
      offAsk();
      offDismiss();
    };
  }, []);

  const request = queue[0];
  if (!request) return null;
  const respond = (creds) => {
    window.api.httpAuthAnswer({ id: request.id, ...creds });
    setQueue((q) => q.filter((r) => r.id !== request.id));
  };
  // key: cada pedido começa com os campos vazios.
  return <HttpAuthForm key={request.id} request={request} onRespond={respond} />;
}

function HttpAuthForm({ request, onRespond }) {
  const t = useT();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/40 p-4">
      <form
        role="dialog"
        aria-modal="true"
        aria-labelledby="http-auth-title"
        data-http-auth
        className="w-full max-w-sm rounded-xl border bg-background p-5 shadow-xl"
        onKeyDown={(e) => {
          if (e.key !== 'Escape') return;
          e.stopPropagation();
          onRespond();
        }}
        onSubmit={(e) => {
          e.preventDefault();
          onRespond({ username, password });
        }}
      >
        <h2 id="http-auth-title" className="text-sm font-semibold">
          {t('httpAuth.title')}
        </h2>
        <p className="mt-1 break-words text-[13px] text-muted-foreground">
          {t(request.isProxy ? 'httpAuth.proxy_message' : 'httpAuth.message', {
            host: request.host,
          })}
        </p>
        {request.insecure && (
          <p className="mt-2 text-[13px] text-destructive-ink">{t('httpAuth.insecure')}</p>
        )}
        {request.failed && (
          <p role="alert" className="mt-2 text-[13px] text-destructive-ink">
            {t('httpAuth.failed')}
          </p>
        )}
        <label className="mt-4 block text-[13px]">
          <span className="mb-1 block">{t('httpAuth.username')}</span>
          <Input
            autoFocus
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            value={username}
            onChange={(e) => setUsername(e.target.value)}
          />
        </label>
        <label className="mt-3 block text-[13px]">
          <span className="mb-1 block">{t('httpAuth.password')}</span>
          <Input
            type="password"
            autoComplete="off"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </label>
        <div className="mt-5 flex justify-end gap-2">
          <Button type="button" variant="secondary" size="sm" onClick={() => onRespond()}>
            {t('dialog.cancel')}
          </Button>
          <Button type="submit" size="sm">
            {t('httpAuth.sign_in')}
          </Button>
        </div>
      </form>
    </div>
  );
}
