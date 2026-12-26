import { useEffect, useState } from 'react';
import { go, useApp, useT } from '../../app/hooks';
import { runtime } from '../../app/runtime';
import type { Me } from '../../core/types';
import { Chips, homeRoute } from '../parts';

export function SignIn() {
  const t = useT();
  const app = useApp();
  const [people, setPeople] = useState<Me[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (runtime.authMode !== 'demo') return;
    let on = true;
    const load = () =>
      runtime.auth.people?.().then(
        (p) => on && (setPeople(p), setError(null)),
        () => on && setError('signin.needsSignal'),
      );
    void load();
    window.addEventListener('online', load);
    return () => {
      on = false;
      window.removeEventListener('online', load);
    };
  }, []);

  const signIn = async (userId?: string) => {
    setBusy(true);
    setError(null);
    try {
      await runtime.signIn(userId);
      const me = runtime.getState().me;
      if (me) go(homeRoute(me.role)); // always start on the person's own first screen
    } catch {
      setError(navigator.onLine ? 'signin.failed' : 'signin.needsSignal');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="app">
      {(app.sample || runtime.authMode === 'demo') && <div className="sample" data-testid="sample-banner">{t('sample.banner')}</div>}
      <main className="signin">
        <div>
          <div className="mark-big">
            Phoenix<span>Command</span>
          </div>
        </div>
        <div className="rule" />
        <p style={{ fontSize: 22 }}>{t('signin.tagline')}</p>
        <Chips
          seg
          options={[
            { value: 'en', label: 'English' },
            { value: 'es', label: 'Español' },
          ]}
          value={app.lang}
          onChange={(v) => runtime.setLang(v)}
          testid="lang"
        />
        {error && <p className="note warn" role="alert">{t(error)}</p>}
        {runtime.authMode === 'msal' ? (
          runtime.msalConfigured ? (
            <button className="btn primary huge" disabled={busy} onClick={() => void signIn()} data-testid="signin-microsoft">
              {t('signin.microsoft')}
            </button>
          ) : (
            <p className="note warn">{t('signin.notConfigured')}</p>
          )
        ) : (
          <div className="stack">
            <h2 className="h2">{t('signin.pick')}</h2>
            {(people ?? []).map((p) => (
              <button key={p.id} className="btn person" disabled={busy} onClick={() => void signIn(p.id)} data-testid={`person-${p.id}`}>
                {p.displayName}
                <small>{t(`role.${p.role}`)}</small>
              </button>
            ))}
          </div>
        )}
      </main>
    </div>
  );
}
