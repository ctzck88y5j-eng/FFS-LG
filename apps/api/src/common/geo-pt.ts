/**
 * Coordenadas aproximadas das principais localidades portuguesas, para ordenar entregas
 * quando não há serviço de mapas (Google). Sem a localidade na tabela usa-se o centro da
 * região do código postal (1.º dígito). É uma aproximação: a rota real depende das estradas.
 */
const CITIES: Record<string, [number, number]> = {
  lisboa: [38.722, -9.139],
  porto: [41.15, -8.611],
  braga: [41.545, -8.426],
  coimbra: [40.203, -8.41],
  faro: [37.019, -7.93],
  setubal: [38.524, -8.893],
  aveiro: [40.64, -8.653],
  leiria: [39.744, -8.807],
  evora: [38.571, -7.909],
  viseu: [40.657, -7.913],
  cascais: [38.697, -9.421],
  estoril: [38.705, -9.398],
  guimaraes: [41.444, -8.296],
  almada: [38.679, -9.157],
  'costa da caparica': [38.645, -9.236],
  sintra: [38.8, -9.378],
  oeiras: [38.691, -9.311],
  amadora: [38.754, -9.23],
  loures: [38.831, -9.168],
  odivelas: [38.793, -9.183],
  seixal: [38.64, -9.102],
  barreiro: [38.663, -9.072],
  montijo: [38.706, -8.974],
  alcochete: [38.755, -8.961],
  palmela: [38.569, -8.901],
  sesimbra: [38.444, -9.101],
  mafra: [38.937, -9.328],
  ericeira: [38.963, -9.415],
  'vila franca de xira': [38.955, -8.99],
  santarem: [39.236, -8.687],
  azambuja: [39.07, -8.868],
  cartaxo: [39.16, -8.789],
  'torres vedras': [39.091, -9.259],
  'caldas da rainha': [39.403, -9.136],
  obidos: [39.36, -9.157],
  peniche: [39.356, -9.381],
  nazare: [39.602, -9.071],
  alcobaca: [39.552, -8.977],
  tomar: [39.601, -8.41],
  abrantes: [39.463, -8.197],
  'torres novas': [39.481, -8.54],
  entroncamento: [39.465, -8.468],
  fatima: [39.617, -8.652],
  pombal: [39.916, -8.628],
  'figueira da foz': [40.15, -8.861],
  'castelo branco': [39.823, -7.491],
  covilha: [40.281, -7.504],
  guarda: [40.537, -7.267],
  portalegre: [39.293, -7.431],
  elvas: [38.881, -7.163],
  beja: [38.015, -7.863],
  sines: [37.956, -8.87],
  lagos: [37.102, -8.673],
  portimao: [37.138, -8.537],
  albufeira: [37.089, -8.25],
  loule: [37.137, -8.02],
  tavira: [37.127, -7.649],
  olhao: [37.026, -7.841],
  'vila real de santo antonio': [37.194, -7.416],
  'vila real': [41.3, -7.744],
  braganca: [41.806, -6.757],
  chaves: [41.74, -7.468],
  'viana do castelo': [41.693, -8.832],
  barcelos: [41.538, -8.616],
  'vila nova de famalicao': [41.408, -8.52],
  famalicao: [41.408, -8.52],
  'povoa de varzim': [41.383, -8.763],
  'vila do conde': [41.353, -8.743],
  matosinhos: [41.185, -8.69],
  maia: [41.236, -8.62],
  'vila nova de gaia': [41.124, -8.612],
  gaia: [41.124, -8.612],
  gondomar: [41.145, -8.532],
  valongo: [41.189, -8.498],
  espinho: [41.007, -8.641],
  'santa maria da feira': [40.926, -8.541],
  ovar: [40.86, -8.625],
  penafiel: [41.208, -8.284],
  amarante: [41.271, -8.082],
  paredes: [41.205, -8.331],
  lamego: [41.097, -7.81],
  ilhavo: [40.601, -8.667],
  agueda: [40.574, -8.448],
  funchal: [32.65, -16.908],
  'ponta delgada': [37.741, -25.668],
  'angra do heroismo': [38.655, -27.218],
};
/** Centro aproximado da região de cada 1.º dígito do código postal */
const REGIONS: Record<string, [number, number]> = {
  '1': [38.73, -9.15],
  '2': [39.0, -8.9],
  '3': [40.4, -8.3],
  '4': [41.35, -8.45],
  '5': [41.3, -7.5],
  '6': [40.0, -7.5],
  '7': [38.3, -7.9],
  '8': [37.1, -8.2],
};

const norm = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

export function approxCoord(city: string, postalCode: string): [number, number] | null {
  const c = norm(city ?? '');
  if (c && CITIES[c]) return CITIES[c];
  if (c) {
    // "Lisboa - Parque das Nações", "Matosinhos (Senhora da Hora)"…
    const hit = Object.keys(CITIES)
      .filter((k) => c.includes(k))
      .sort((a, b) => b.length - a.length)[0];
    if (hit) return CITIES[hit];
  }
  const m = /(\d)\d{3}/.exec(postalCode ?? '');
  if (m) {
    if (m[1] === '9') return Number(m[0]) < 9500 ? CITIES.funchal : CITIES['ponta delgada'];
    return REGIONS[m[1]] ?? null;
  }
  return null;
}

/** Distância em km (em linha reta) */
export function km(a: [number, number], b: [number, number]) {
  const R = 6371;
  const r = (x: number) => (x * Math.PI) / 180;
  const dLat = r(b[0] - a[0]);
  const dLon = r(b[1] - a[1]);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(r(a[0])) * Math.cos(r(b[0])) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/**
 * Ordena as moradas pela rota mais curta (aproximada): vizinho mais próximo a partir da origem
 * e depois melhorias 2-opt. As moradas sem localização conhecida ficam no fim.
 */
export function orderByDistance<T extends { city: string; postalCode: string }>(places: T[], origin: { city: string; postalCode: string }, roundTrip = true): T[] {
  const withC = places.map((p) => ({ p, c: approxCoord(p.city, p.postalCode) }));
  const known = withC.filter((x) => x.c) as { p: T; c: [number, number] }[];
  const unknown = withC.filter((x) => !x.c).map((x) => x.p);
  if (!known.length) return places;
  const o = approxCoord(origin.city, origin.postalCode) ?? known[0].c;
  // vizinho mais próximo
  const left = [...known];
  const route: typeof known = [];
  let at = o;
  while (left.length) {
    let bi = 0;
    for (let i = 1; i < left.length; i++) if (km(at, left[i].c) < km(at, left[bi].c)) bi = i;
    const [n] = left.splice(bi, 1);
    route.push(n);
    at = n.c;
  }
  // 2-opt
  const pts = () => [o, ...route.map((x) => x.c), ...(roundTrip ? [o] : [])];
  const len = (ps: [number, number][]) => ps.slice(1).reduce((s, p, i) => s + km(ps[i], p), 0);
  let improved = true;
  let guard = 0;
  while (improved && guard++ < 50) {
    improved = false;
    for (let i = 0; i < route.length - 1; i++)
      for (let k = i + 1; k < route.length; k++) {
        const before = len(pts());
        const seg = route.slice(i, k + 1).reverse();
        route.splice(i, k - i + 1, ...seg);
        if (len(pts()) + 1e-9 < before) improved = true;
        else route.splice(i, k - i + 1, ...seg.reverse());
      }
  }
  return [...route.map((x) => x.p), ...unknown];
}

/** Separa "Rua X, 1, 1000-001 Lisboa" em código postal e localidade */
export function splitAddress(full: string) {
  const m = /(\d{4}-\d{3}|\d{4})\s*([^,]*)$/.exec(full ?? '');
  return { postalCode: m?.[1] ?? '', city: (m?.[2] ?? '').trim() };
}
