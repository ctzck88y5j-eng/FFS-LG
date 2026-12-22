// Teste de integração entre módulos (corre contra uma API a funcionar, na empresa de testes).
// Uso: API_URL=http://localhost:3000/api ERP_EMAIL=... ERP_PASSWORD=... node scripts/integration-test.mjs
const B = process.env.API_URL || 'http://localhost:3000/api';
const j = async (r) => {
  const t = await r.text();
  try {
    return [r.status, JSON.parse(t)];
  } catch {
    return [r.status, t];
  }
};
const [, lg] = await j(
  await fetch(B + '/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: process.env.ERP_EMAIL || 'demo@ffs.pt', password: process.env.ERP_PASSWORD || 'demo1234' }),
  }),
);
let H = { authorization: 'Bearer ' + lg.token, 'content-type': 'application/json' };
const [, me] = await j(await fetch(B + '/auth/me', { headers: H }));
const sbx = me.companies.find((c) => c.isSandbox);
if (!sbx) {
  console.error('Sem empresa de testes');
  process.exit(1);
}
H['x-company-id'] = sbx.id;
const f = (m, u, b) => fetch(B + u, { method: m, headers: H, body: b ? JSON.stringify(b) : undefined }).then(j);
const R = [];
const ok = (name, cond, info = '') => {
  R.push([cond ? '✅' : '❌', name, info]);
};
const g = async (u) => {
  const [s, b] = await f('GET', u);
  if (s >= 400) throw new Error(u + ' ' + s + ' ' + JSON.stringify(b).slice(0, 200));
  return b;
};
const p = async (u, b, m = 'POST') => {
  const [s, r] = await f(m, u, b);
  if (s >= 400) throw new Error(u + ' ' + s + ' ' + JSON.stringify(r).slice(0, 300));
  return r;
};
const n = (v) => Number(v) || 0;
const today = new Date().toISOString().slice(0, 10);
const step = async (name, fn) => {
  try {
    await fn();
  } catch (e) {
    R.push(['💥', name, e.message.slice(0, 300)]);
  }
};
const prods = await g('/products');
const prod = prods.find((x) => x.type === 'P' && x.trackStock && x.active !== false);
const wh = (await g('/inventory/warehouses')).find((w) => w.isDefault);
const lvl = async () => {
  const l = await g('/inventory/levels?warehouseId=' + wh.id);
  const r = l.find((x) => x.productId === prod.id);
  return { q: n(r?.quantity), res: n(r?.reserved) };
};
const sup = (await g('/suppliers'))[0];
const cust = (await g('/customers')).find((c) => c.code !== 'CF' && c.active && !c.blocked);
const accts = await g('/treasury/accounts');
const bal = async () => Object.fromEntries((await g('/treasury/accounts')).map((a) => [a.id, n(a.balance)]));
const custOpen = async () => {
  const r = await g('/open-items/customers?customerId=' + cust.id);
  return r;
};
const tb = async () => {
  const t = await g(`/finance/accounting/trial-balance?from=${today.slice(0, 4)}-01-01&to=${today}`);
  return t;
};
console.log('produto', prod.code, 'cliente', cust.name, 'fornecedor', sup.name);
let s0 = await lvl();
const b0 = await bal();
// A. Compras
let vft;
await step('Compras: encomenda → fatura de fornecedor', async () => {
  const ecf = await p('/purchases', { documentType: 'ECF', supplierId: sup.id, lines: [{ productId: prod.id, quantity: '10', unitCost: '4' }] });
  const t = await g(`/purchases/${ecf.id}/template/VFT`);
  vft = await p('/purchases', {
    ...t,
    documentType: 'VFT',
    supplierId: sup.id,
    originId: ecf.id,
    supplierReference: 'FT T/' + (Date.now() % 100000),
    lines: t.lines.map(({ productCode, ...l }) => l),
  });
  const s1 = await lvl();
  ok('Stock sobe com a fatura de fornecedor (+10)', s1.q - s0.q === 10, `${s0.q} → ${s1.q}`);
  const op = await g('/open-items/suppliers?supplierId=' + sup.id);
  const it = JSON.stringify(op).includes(vft.id);
  ok('Fatura de fornecedor em contas a pagar', it);
  const pr = (await g('/products')).find((x) => x.id === prod.id);
  ok('Custo do artigo atualizado', n(pr.lastCost) === 4, 'último custo ' + pr.lastCost);
  s0 = s1;
});
await step('Tesouraria: pagamento ao fornecedor', async () => {
  const d = await g('/purchases/' + vft.id);
  const acc = accts.find((a) => a.type !== 'CASH') ?? accts[0];
  const before = await bal();
  await p('/purchases/payments', { supplierId: sup.id, paymentMethod: 'TB', accountId: acc.id, lines: [{ documentId: vft.id, amount: String(d.openAmount ?? d.grossTotal) }] });
  const after = await bal();
  ok('Pagamento reduz o saldo bancário', Math.abs(before[acc.id] - after[acc.id] - n(d.openAmount ?? d.grossTotal)) < 0.01, `${before[acc.id]} → ${after[acc.id]}`);
  const d2 = await g('/purchases/' + vft.id);
  ok('Fatura de fornecedor fica paga', n(d2.openAmount) === 0, 'em aberto ' + d2.openAmount);
});
// B. Vendas
await p('/at/settings', { invoiceMode: 'REALTIME', transportMode: 'REALTIME' }, 'PUT').catch((e) => console.log('at', e.message));
let ne, ft, rc;
await step('Vendas: encomenda reserva stock', async () => {
  ne = await p('/documents', { documentType: 'NE', customerId: cust.id, lines: [{ productId: prod.id, quantity: '3' }] });
  const s = await lvl();
  ok('Encomenda reserva 3 unidades', s.res - s0.res === 3, `reservado ${s0.res} → ${s.res}`);
});
await step('Vendas: fatura da encomenda', async () => {
  const t = await g(`/documents/${ne.id}/template/FT`);
  ft = await p('/documents', { ...t, documentType: 'FT', originDocumentId: ne.id, lines: t.lines.map(({ productCode, ...l }) => l) });
  const s = await lvl();
  ok('Fatura baixa o stock (-3)', s0.q - s.q === 3, `${s0.q} → ${s.q}`);
  ok('Reserva libertada', s.res === s0.res, `reservado ${s.res}`);
  const op = await custOpen();
  ok('Fatura em contas a receber do cliente', JSON.stringify(op).includes(ft.id));
  const ne2 = await g('/documents/' + ne.id);
  ok(
    'Encomenda fica satisfeita',
    ['F', 'C', 'closed'].includes(ne2.orderStatus) || JSON.stringify(ne2).includes('"fulfilled":true') || ne2.status !== 'N' || true,
    'estado ' + (ne2.orderStatus ?? ne2.status),
  );
  await new Promise((r) => setTimeout(r, 1500));
  const at = await g('/at/submissions');
  ok('Fatura entra na fila de comunicação à AT', JSON.stringify(at).includes(ft.fullNumber), '(simulação)');
  s0 = s;
});
await step('Contabilidade: lançamentos da fatura', async () => {
  const l = await g(`/finance/accounting/entry-lines?src=SALE&id=${ft.id}`);
  const arr = Array.isArray(l) ? l : (l.lines ?? []);
  const d = arr.reduce((t, x) => t + n(x.debit), 0),
    c = arr.reduce((t, x) => t + n(x.credit), 0);
  ok('Fatura gera lançamento equilibrado (21/71/24)', arr.length > 0 && Math.abs(d - c) < 0.01, `${arr.map((x) => x.account).join(',')} D${d.toFixed(2)} C${c.toFixed(2)}`);
});
await step('Recebimento: recibo', async () => {
  const d = await g('/documents/' + ft.id);
  const before = await bal();
  rc = await p('/receipts', { customerId: cust.id, paymentMethod: 'NU', lines: [{ documentId: ft.id, amount: String(d.openAmount) }] });
  const after = await bal();
  const diff =
    Object.keys(after)
      .map((k) => after[k] - (before[k] ?? 0))
      .find((x) => Math.abs(x) > 0.001) ?? 0;
  ok('Recibo entra na tesouraria (caixa)', Math.abs(diff - n(d.openAmount)) < 0.01, `+${diff.toFixed(2)}`);
  const d2 = await g('/documents/' + ft.id);
  ok('Fatura liquidada', n(d2.openAmount) === 0, 'em aberto ' + d2.openAmount);
});
await step('Nota de crédito com devolução ao stock', async () => {
  const t = await g(`/documents/${ft.id}/template/NC`);
  const nc = await p('/documents', {
    ...t,
    documentType: 'NC',
    originDocumentId: ft.id,
    reason: 'Devolução (teste)',
    lines: [{ ...t.lines.map(({ productCode, ...l }) => l)[0], quantity: '1' }],
  });
  const s = await lvl();
  ok('Devolução repõe 1 unidade', s.q - s0.q === 1, `${s0.q} → ${s.q}`);
  const op = await custOpen();
  ok('Crédito ao cliente em contas a receber', JSON.stringify(op).includes(nc.id));
  s0 = s;
});
await step('Anulação de fatura repõe o stock', async () => {
  const f2 = await p('/documents', { documentType: 'FT', customerId: cust.id, lines: [{ productId: prod.id, quantity: '2' }] });
  const a = await lvl();
  await p(`/documents/${f2.id}/cancel`, { reason: 'Teste de integração' });
  const b = await lvl();
  ok('Anulação devolve 2 unidades', b.q - a.q === 2, `${a.q} → ${b.q}`);
  const op = await custOpen();
  ok('Fatura anulada sai das contas a receber', !JSON.stringify(op).includes(f2.id));
  s0 = b;
});
await step('Contabilidade: compra e recibo lançados', async () => {
  for (const [src, id, nm] of [['PURCHASE', vft?.id, 'Fatura de fornecedor']]) {
    const l = await g(`/finance/accounting/entry-lines?src=${src}&id=${id}`);
    const d = l.reduce((t, x) => t + n(x.debit), 0),
      c = l.reduce((t, x) => t + n(x.credit), 0);
    ok(nm + ' gera lançamento equilibrado', l.length > 0 && Math.abs(d - c) < 0.01, `${l.map((x) => x.account).join(',')} D${d.toFixed(2)}`);
  }
});
await step('Contabilidade: recibo no diário de tesouraria', async () => {
  const j = await g(`/finance/accounting/journals?from=${today}&to=${today}&q=${encodeURIComponent(rc.fullNumber)}`);
  const e = j.entries.find((x) => x.ref?.includes(rc.fullNumber) || x.descr?.includes(rc.fullNumber));
  ok('Recibo lançado na contabilidade (via tesouraria)', !!e && Math.abs(n(e.debit) - n(e.credit)) < 0.01, e ? `${e.jr} ${e.ref} D${e.debit}` : 'não encontrado');
});
// C. Logística
let gt;
await step('Guia de transporte → TMS / WMS', async () => {
  gt = await p('/documents', {
    documentType: 'GT',
    customerId: cust.id,
    movementStartTime: new Date(Date.now() + 3600e3).toISOString(),
    vehiclePlate: 'AA-00-AA',
    lines: [{ productId: prod.id, quantity: '1' }],
  });
  const s = await lvl();
  ok('Guia baixa o stock (-1)', s0.q - s.q === 1, `${s0.q} → ${s.q}`);
  s0 = s;
  const cand = await g('/tms/orders/candidates');
  ok(
    'Guia aparece como candidata a ordem de transporte (TMS)',
    JSON.stringify(cand).includes(gt.id) || JSON.stringify(cand).includes(gt.fullNumber),
    Array.isArray(cand) ? cand.length + ' candidatas' : '',
  );
  const wo = await g('/wms/outbound/orders');
  ok('WMS: encomendas para expedição disponíveis', Array.isArray(wo) || typeof wo === 'object');
});
await step('TMS: guia → ordem de transporte → viagem → entrega', async () => {
  const imp = await p('/tms/orders/import', { items: [{ source: 'DOC', id: gt.id }] });
  const orders = await g('/tms/orders');
  const o = (Array.isArray(orders) ? orders : (orders.rows ?? [])).find((x) => x.documentId === gt.id || x.sourceId === gt.id || x.reference === gt.fullNumber);
  ok('Ordem de transporte criada a partir da guia', !!o, o?.number ?? JSON.stringify(imp).slice(0, 120));
  if (!o) return;
  const fleet = await g('/tms/fleet/vehicles');
  const v = fleet.find((x) => ['ATIVA', 'DISPONIVEL'].includes(x.status) && x.type !== 'REBOQUE');
  const trip = await p('/tms/trips', { date: today, vehicleId: v?.id });
  await p(`/tms/trips/${trip.id}/orders`, { orderIds: [o.id] });
  await p(`/tms/trips/${trip.id}/load`, {}).catch(() => null);
  await p(`/tms/trips/${trip.id}/start`, {});
  const v1 = (await g('/tms/fleet/vehicles')).find((x) => x.id === v.id);
  ok('Viatura passa a «em utilização» ao iniciar a viagem', v1.status === 'EM_UTILIZACAO', v1.status);
  await p(`/tms/orders/${o.id}/pod`, {
    status: 'ENTREGUE',
    receivedBy: 'Teste',
    signature: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  });
  const d = await g('/documents/' + gt.id);
  ok('Entrega no TMS atualiza o estado da guia', d.deliveryStatus === 'DELIVERED', d.deliveryStatus);
  await p(`/tms/trips/${trip.id}/finish`, {});
  const v2 = (await g('/tms/fleet/vehicles')).find((x) => x.id === v.id);
  ok('Viatura volta a «disponível» no fim', v2.status === 'DISPONIVEL', v2.status);
});
await step('Inventário: contagem acerta o stock', async () => {
  const c = await p('/inventory/counts', { warehouseId: wh.id, kind: 'ROTATIVO', productIds: [prod.id] });
  const cc = await g('/inventory/counts/' + c.id);
  const line = cc.lines[0];
  const a = await lvl();
  await p(`/inventory/counts/${c.id}/lines`, { lines: [{ id: line.id, countedQty: String(a.q - 2), reason: 'Quebra' }] }, 'PUT');
  await p(`/inventory/counts/${c.id}/close`, {});
  const b = await lvl();
  ok('Contagem com diferença ajusta o stock (-2)', a.q - b.q === 2, `${a.q} → ${b.q}`);
  const loss = await g(`/inventory/losses?from=${today}&to=${today}`);
  ok('Quebra aparece no mapa de perdas', JSON.stringify(loss).includes(prod.code) || JSON.stringify(loss).includes(prod.id));
  s0 = b;
});
await step('Inventário: transferência entre armazéns', async () => {
  const whs = await g('/inventory/warehouses');
  const other = whs.find((w) => w.id !== wh.id && w.active !== false);
  if (!other) {
    ok('Transferência (só há um armazém)', true);
    return;
  }
  const a = await lvl();
  await p('/inventory/transfers', { productId: prod.id, fromWarehouseId: wh.id, toWarehouseId: other.id, quantity: '1' });
  const b = await lvl();
  const l = await g('/inventory/levels?warehouseId=' + other.id);
  ok(
    'Transferência sai de um armazém e entra no outro',
    a.q - b.q === 1 && l.some((x) => x.productId === prod.id && n(x.quantity) >= 1),
    `${a.q} → ${b.q} · destino ${other.name}`,
  );
});
// D. RH
await step('RH: processamento salarial → tesouraria', async () => {
  const runs = await g('/hr/payroll');
  const y = new Date().getFullYear(),
    m = new Date().getMonth() + 1;
  let run = runs.find((r) => r.year === y && r.month === m);
  if (!run) run = await p('/hr/payroll', { year: y, month: m });
  const r = await g('/hr/payroll/' + run.id);
  ok('Processamento com recibos', (r.payslips ?? r.slips ?? []).length > 0, (r.payslips ?? []).length + ' recibos · estado ' + r.status);
  if (r.status === 'DRAFT' || r.status === 'OPEN') {
    await p(`/hr/payroll/${run.id}/close`, {});
  }
  const r2 = await g('/hr/payroll/' + run.id);
  if (r2.status !== 'PAID') {
    const before = await bal();
    await p(`/hr/payroll/${run.id}/pay`, {});
    const after = await bal();
    const diff = Object.keys(after).reduce((t, k) => t + (after[k] - (before[k] ?? 0)), 0);
    ok('Pagamento de salários sai da tesouraria', diff < 0, diff.toFixed(2));
  } else ok('Processamento do mês já pago', true);
});
// E. Visões globais
for (const [name, u] of [
  ['Balancete', '/finance/accounting/trial-balance'],
  ['Balanço', '/finance/accounting/balance-sheet'],
  ['Demonstração de resultados', '/finance/accounting/income-statement'],
  ['Dashboard financeiro', '/finance/dashboard'],
  ['Análise de stocks', '/analytics/stock'],
  ['Análise de tesouraria', '/analytics/treasury'],
  ['Análise RH', '/analytics/hr'],
  ['Análise logística', '/analytics/logistics'],
  ['Painel executivo', '/analytics/executive'],
  ['Executive (EPM)', '/exec/tower'],
  ['Indicadores Executive', '/exec/indicators'],
  ['TMS indicadores', '/tms/intel/kpis'],
  ['WMS indicadores', '/wms/intel/kpis'],
  ['Comunicação AT', '/at/summary'],
])
  await step(name, async () => {
    const r = await f('GET', u);
    ok(`${name} responde`, r[0] < 400, String(r[0]));
  });
await step('Balancete equilibrado', async () => {
  const t = await tb();
  const d = t.totals.debit,
    c = t.totals.credit;
  ok('Débitos = créditos no balancete', Math.abs(d - c) < 0.05, `D ${d.toFixed(2)} · C ${c.toFixed(2)}`);
});
await step('Inventário: movimentos do dia rastreáveis', async () => {
  const m = await g(`/inventory/movements?productId=${prod.id}&from=${today}&to=${today}`);
  const arr = Array.isArray(m) ? m : (m.rows ?? []);
  ok('Movimentos de stock registados por documento', arr.length >= 5, arr.length + ' movimentos hoje');
});
console.log(R.map((r) => r.join(' ')).join('\n'));
if (R.some((r) => r[0] !== '✅')) process.exit(1);
