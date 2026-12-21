import { useRef } from 'react';
import { get } from '../lib/api';

interface Form {
  values: Record<string, any>;
  setValues: (fn: (v: any) => any) => void;
}

/**
 * Código postal que preenche a localidade (tabela dos CTT no servidor).
 * Só escreve a localidade se estiver vazia ou se tiver sido preenchida por aqui, para não apagar o que o utilizador escreveu.
 */
export function PostalCodeField({ form, label = 'Código postal', cpKey = 'postalCode', cityKey = 'city' }: { form: Form; label?: string; cpKey?: string; cityKey?: string }) {
  const auto = useRef('');
  const pt = !form.values.country || String(form.values.country).toUpperCase() === 'PT';

  const onChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    let v = e.target.value;
    const digits = v.replace(/\D/g, '');
    // 7 dígitos sem hífen → formata como 0000-000
    if (pt && /^\d{7}$/.test(v.trim())) v = `${digits.slice(0, 4)}-${digits.slice(4)}`;
    form.setValues((x: any) => ({ ...x, [cpKey]: v }));
    if (!pt || digits.length !== 7 || !/^\d{4}-?\d{3}$/.test(v.trim())) return;
    try {
      const r = await get<{ postalCode: string; city: string }>(`/postal-codes/${encodeURIComponent(v.trim())}`);
      if (!r.city) return;
      form.setValues((x: any) => {
        const cur = String(x[cityKey] ?? '').trim();
        if (cur && cur !== auto.current) return x;
        auto.current = r.city;
        return { ...x, [cityKey]: r.city };
      });
    } catch {
      /* sem ligação: a localidade escreve-se à mão */
    }
  };

  return (
    <label className="field">
      {label}
      <input inputMode={pt ? 'numeric' : 'text'} placeholder={pt ? '0000-000' : undefined} maxLength={pt ? 8 : 20} value={form.values[cpKey] ?? ''} onChange={onChange} />
    </label>
  );
}
