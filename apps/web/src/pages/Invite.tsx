import { useEffect, useState } from 'react';
import { get, post } from '../lib/api';
import { useAuth } from '../lib/auth';
import { Field, useAction } from '../components/ui';

/** Página pública do convite: criar a conta (ou confirmar a palavra-passe) e entrar na empresa */
export function InviteAccept({ token }: { token: string }) {
  const { enterWithToken } = useAuth();
  const { run, busy } = useAction();
  const [info, setInfo] = useState<any>(null);
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [password2, setPassword2] = useState('');
  useEffect(() => {
    get(`/auth/invite/${encodeURIComponent(token)}`)
      .then((r) => {
        setInfo(r);
        setName(r.name ?? '');
      })
      .catch(() => setInfo({ valid: false }));
  }, [token]);
  const done = () => window.history.replaceState(null, '', '/');
  return (
    <div className="login">
      <form
        className="card"
        onSubmit={(e) => {
          e.preventDefault();
          if (!info.existingUser && password !== password2) return alert('As palavras-passe não coincidem');
          run(async () => {
            const r = await post(`/auth/invite/${encodeURIComponent(token)}`, { name: info.existingUser ? undefined : name, password });
            done();
            await enterWithToken(r.token, r.companyId);
            window.location.replace('/');
          });
        }}
      >
        <div className="login-brand">
          <img src="/logo.svg?v=3" alt="" />
          <div>
            <div className="login-name">
              To <span className="brand-accent">Mate</span>
            </div>
            <div className="muted small">Convite</div>
          </div>
        </div>
        {!info ? (
          <p className="muted">A verificar o convite…</p>
        ) : !info.valid ? (
          <>
            <h2>Convite inválido</h2>
            <p className="muted">O convite expirou, foi anulado ou já foi usado. Peça ao administrador da empresa um convite novo.</p>
            <a
              className="btn"
              href="/"
              onClick={() => {
                done();
              }}
            >
              Ir para a entrada
            </a>
          </>
        ) : (
          <div className="grid" style={{ gap: 12 }}>
            <h2 style={{ margin: 0 }}>Bem-vindo(a) a {info.companyName}</h2>
            <p className="muted small" style={{ margin: 0 }}>
              {info.existingUser
                ? 'Já tem conta no programa: confirme a sua palavra-passe para juntar esta empresa às suas.'
                : 'Crie a sua conta para aceder. A palavra-passe é só sua: ninguém mais a conhece.'}{' '}
              O convite é válido até {new Date(info.expiresAt).toLocaleDateString('pt-PT')}.
            </p>
            <Field label="Email">
              <input value={info.email} disabled />
            </Field>
            {!info.existingUser && (
              <Field label="O seu nome">
                <input required minLength={2} value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" />
              </Field>
            )}
            <Field label={info.existingUser ? 'A sua palavra-passe' : 'Palavra-passe (mín. 8 carateres)'}>
              <input
                type="password"
                required
                minLength={8}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete={info.existingUser ? 'current-password' : 'new-password'}
              />
            </Field>
            {!info.existingUser && (
              <Field label="Repetir a palavra-passe">
                <input type="password" required minLength={8} value={password2} onChange={(e) => setPassword2(e.target.value)} autoComplete="new-password" />
              </Field>
            )}
            <button className="btn primary" disabled={busy} style={{ justifyContent: 'center' }}>
              {info.existingUser ? 'Aceitar e entrar' : 'Criar conta e entrar'}
            </button>
          </div>
        )}
      </form>
    </div>
  );
}

/** Ligação do convite: copiar ou enviar por email */
export function InviteLink({ path, email, company }: { path: string; email: string; company?: string }) {
  const url = `${window.location.origin}${path}`;
  const [copied, setCopied] = useState(false);
  const subject = `Convite para o programa de gestão${company ? ` — ${company}` : ''}`;
  const body = `Olá,\n\nFoi convidado(a) para aceder${company ? ` à empresa ${company}` : ''} no programa de gestão.\nAbra esta ligação para criar a sua conta (válida durante 7 dias):\n\n${url}\n`;
  return (
    <div className="alert info">
      <p style={{ marginTop: 0 }}>
        Envie esta ligação a <b>{email}</b>. É pessoal e válida durante 7 dias; deixa de funcionar depois de usada.
      </p>
      <input readOnly value={url} onFocus={(e) => e.currentTarget.select()} style={{ width: '100%' }} />
      <div className="row mt" style={{ gap: 8 }}>
        <button
          type="button"
          className="btn primary"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(url);
              setCopied(true);
            } catch {
              alert(url);
            }
          }}
        >
          {copied ? '✓ Copiada' : 'Copiar ligação'}
        </button>
        <a className="btn" href={`mailto:${email}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`}>
          ✉ Enviar por email
        </a>
      </div>
    </div>
  );
}
