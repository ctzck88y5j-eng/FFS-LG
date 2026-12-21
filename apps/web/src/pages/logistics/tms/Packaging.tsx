import { DataTable, PageHead } from '../../../components/ui';
import { fmtInt, Kpi, KpiGrid } from '../../../components/charts';
import { dd, useTms } from './common';

/** Saldo de paletes e embalagens retornáveis por cliente */
export function PackagingBalance() {
  const { data = [] } = useTms<any[]>('/tms/orders/packaging');
  const sum = (k: string) => data.reduce((s, r) => s + (Number(r[k]) || 0), 0);
  const out = sum('palletsOut');
  const back = sum('palletsBack');
  return (
    <>
      <PageHead title="🪵 Embalagens e paletes" sub="Paletes e embalagens entregues aos clientes e quantas já voltaram (registadas no ePOD)" />
      <KpiGrid>
        <Kpi label="Paletes entregues" value={out} fmt={fmtInt} />
        <Kpi label="Paletes recolhidas" value={back} fmt={fmtInt} />
        <Kpi label="Paletes por recolher" value={out - back} fmt={fmtInt} />
        <Kpi label="Embalagens por recolher" value={sum('packagesOut') - sum('packagesBack')} fmt={fmtInt} />
      </KpiGrid>
      <DataTable
        rows={data}
        exportTitle="Embalagens e paletes"
        empty="Sem paletes nem embalagens entregues"
        columns={[
          { h: 'Cliente', r: (r: any) => r.name },
          { h: 'Paletes entregues', r: (r: any) => r.palletsOut, num: true },
          { h: 'Paletes recolhidas', r: (r: any) => r.palletsBack, num: true },
          { h: 'Saldo paletes', r: (r: any) => <b className={r.palletsOut - r.palletsBack > 0 ? 'neg' : ''}>{r.palletsOut - r.palletsBack}</b>, num: true },
          { h: 'Embalagens entregues', r: (r: any) => r.packagesOut, num: true },
          { h: 'Embalagens recolhidas', r: (r: any) => r.packagesBack, num: true },
          { h: 'Última entrega', r: (r: any) => dd(r.last) },
        ]}
      />
    </>
  );
}
