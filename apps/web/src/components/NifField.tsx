import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { get, qs } from '../lib/api';

/** Campos do formulário que a consulta ao VIES pode preencher. */
interface NifForm {
  values: Record<string, any>;
  setValues: (fn: (v: any) => any) => void;
  bind: (k: any) => { value: string; onChange: (e: any) => void };
}

interface ViesResult {
  valid: boolean;
  country: string;
  vatNumber: string;
  name: string;
  address: string;
  postalCode: string;
  city: string;
  existingCustomer: { id: string; code: string; name: string } | null;
  existingSupplier: { id: string; code: string; name: string } | null;
}

/** NIF português: 9 dígitos com dígito de controlo módulo 11. */
export function isValidPtNif(v: string) {
  if (!/^\d{9}$/.test(v) || !/^[1235689]|^45|^7[0-29]|^99/.test(v)) return false;
  let sum = 0;
  for (let i = 0; i < 8; i++) sum += Number(v[i]) * (9 - i);
  const mod = sum % 11;
  return (mod < 2 ? 0 : 11 - mod) === Number(v[8]);
}

const cleanNif = (v: string) => (v ?? '').toUpperCase().replace(/[\s.\-]/g, '');

/**
 * Campo de NIF que vai ao VIES buscar o nome e a morada.
 * Consulta sozinho quando o NIF português fica completo e válido; o botão volta a consultar e substitui os dados.
 * Na consulta automática só preenche os campos vazios, para não apagar o que já foi escrito.
 */
export function NifField({
  form,
  kind,
  currentId,
  label = 'NIF',
  placeholder,
}: {
  form: NifForm;
  kind: 'customer' | 'supplier';
  currentId?: string;
  label?: string;
  placeholder?: string;
}) {
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<ViesResult | null>(null);
  const [err, setErr] = useState('');
  const last = useRef('');
  const country = (form.values.country || 'PT').toUpperCase();
  const nif = cleanNif(form.values.taxId);
  const ptInvalid = country === 'PT' && /^\d{9}$/.test(nif) && !isValidPtNif(nif);

  const lookup = async (force: boolean, value = nif) => {
    if (!value || busy || (!force && last.current === `${country}${value}`)) return;
    last.current = `${country}${value}`;
    setBusy(true);
    setErr('');
    setRes(null);
    try {
      const r = await get<ViesResult>(`/vies${qs({ taxId: value, country })}`);
      setRes(r);
      const put = (v: any, k: string, val: string) => (val && (force || !String(v[k] ?? '').trim()) ? { [k]: val } : {});
      form.setValues((v: any) => ({
        ...v,
        taxId: r.vatNumber,
        ...(r.country && r.country !== country ? { country: r.country } : {}),
        ...put(v, 'name', r.name),
        ...put(v, 'address', r.address),
        ...put(v, 'postalCode', r.postalCode),
        ...put(v, 'city', r.city),
      }));
    } catch (e: any) {
      setErr(e?.message ?? 'Não foi possível consultar o VIES');
    } finally {
      setBusy(false);
    }
  };

  const onChange = (e: any) => {
    form.bind('taxId').onChange(e);
    const v = cleanNif(e.target.value);
    if (country === 'PT' && isValidPtNif(v)) lookup(false, v);
  };

  const dup = kind === 'customer' ? res?.existingCustomer : res?.existingSupplier;
  const dupLink = kind === 'customer' ? `/clientes/${dup?.id}` : `/compras/fornecedores/${dup?.id}`;
  return (
    <label className="field">
      {label}
      <span style={{ display: 'flex', gap: 6 }}>
        <input
          autoFocus={!currentId}
          inputMode={country === 'PT' ? 'numeric' : 'text'}
          placeholder={placeholder}
          value={form.values.taxId ?? ''}
          onChange={onChange}
          onBlur={() => lookup(false)}
          style={{ flex: 1, minWidth: 0 }}
        />
        <button
          type="button"
          className="btn sm"
          title="Ir ao VIES buscar nome e morada"
          disabled={!nif || busy}
          onClick={(e) => {
            e.preventDefault();
            lookup(true);
          }}
        >
          {busy ? '…' : 'VIES'}
        </button>
      </span>
      {ptInvalid && <small style={{ color: 'var(--danger, #b42318)' }}>NIF inválido: o dígito de controlo não confere</small>}
      {err && <small style={{ color: 'var(--danger, #b42318)' }}>{err}</small>}
      {res && res.valid && <small style={{ color: 'var(--primary)' }}>✓ Válido no VIES{res.name ? ` · ${res.name}` : ''}</small>}
      {res && !res.valid && <small className="muted">Não consta no VIES (só aparecem as empresas registadas para operações intracomunitárias). Preencha os dados à mão.</small>}
      {dup && dup.id !== currentId && (
        <small style={{ color: 'var(--warn, #b54708)' }}>
          ⚠ Já existe:{' '}
          <Link to={dupLink}>
            {dup.code} · {dup.name}
          </Link>
        </small>
      )}
    </label>
  );
}
