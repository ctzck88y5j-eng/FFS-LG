import { useEffect, useState } from 'react';
import { get } from '../lib/api';
import { useAuth } from '../lib/auth';
import { Field, useAction, useForm } from '../components/ui';

export function Login() {
  const { login, register } = useAuth();
  const [setup, setSetup] = useState(false);
  const { run, busy } = useAction();
  const f = useForm({ email: '', password: '', name: '', companyName: '', companyTaxId: '' });
  useEffect(() => {
    get('/auth/setup')
      .then((r) => setSetup(r.needsSetup))
      .catch(() => {});
  }, []);

  return (
    <div className="login">
      <form
        className="card"
        onSubmit={(e) => {
          e.preventDefault();
          run(() => (setup ? register(f.values) : login(f.values.email, f.values.password)));
        }}
      >
        <div className="login-brand">
          <img src="/logo.svg?v=3" alt="" />
          <div>
            <div className="login-name">
              To <span className="brand-accent">Mate</span>
            </div>
            <div className="muted small">All in One</div>
          </div>
        </div>
        <h2>{setup ? 'Configuração inicial' : 'Entrar'}</h2>
        {setup && <p className="muted small">Crie o primeiro administrador e a empresa. Pode adicionar outras empresas e utilizadores depois.</p>}
        <div className="grid" style={{ gap: 12 }}>
          {setup && (
            <>
              <Field label="O seu nome">
                <input required {...f.bind('name')} />
              </Field>
              <Field label="Nome da empresa">
                <input required {...f.bind('companyName')} />
              </Field>
              <Field label="NIF da empresa">
                <input required inputMode="numeric" maxLength={9} {...f.bind('companyTaxId')} />
              </Field>
            </>
          )}
          <Field label="Email">
            <input type="email" required autoComplete="username" {...f.bind('email')} />
          </Field>
          <Field label="Palavra-passe">
            <input type="password" required minLength={setup ? 8 : 1} autoComplete={setup ? 'new-password' : 'current-password'} {...f.bind('password')} />
          </Field>
          <button className="btn primary" disabled={busy} style={{ justifyContent: 'center' }}>
            {setup ? 'Criar e entrar' : 'Entrar'}
          </button>
        </div>
      </form>
    </div>
  );
}
