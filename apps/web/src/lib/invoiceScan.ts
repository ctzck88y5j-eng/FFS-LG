/**
 * Lê no browser o código QR da AT de uma fatura (fotografia ou PDF) e prepara o ficheiro para o servidor.
 * As bibliotecas de PDF e de QR só são carregadas quando se usa esta função.
 */

export interface ScannedFile {
  qr: string | null;
  mediaType: string;
  /** conteúdo em base64 (imagens reduzidas a JPEG de ~2000 px) */
  data: string;
  pages: number;
}

const MAX_PDF = 18 * 1024 * 1024;

function toBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).replace(/^data:[^,]*,/, ''));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}

async function findQr(source: CanvasImageSource, width: number, height: number): Promise<string | null> {
  const { default: jsQR } = await import('jsqr');
  // O QR é pequeno na folha: tenta várias resoluções (a maior primeiro, limitada para não esgotar a memória)
  for (const target of [2400, 1600, 3200, 1100]) {
    const scale = Math.min(1, target / Math.max(width, height));
    const w = Math.round(width * scale);
    const h = Math.round(height * scale);
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    if (!ctx) continue;
    ctx.drawImage(source, 0, 0, w, h);
    const img = ctx.getImageData(0, 0, w, h);
    const code = jsQR(img.data, w, h, { inversionAttempts: 'attemptBoth' });
    if (code?.data && /\bA:\d+\*B:/.test(code.data)) return code.data;
    if (scale === 1 && target > Math.max(width, height)) break; // já se tentou o tamanho original
  }
  return null;
}

function loadImage(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Não foi possível abrir a imagem.'));
    };
    img.src = url;
  });
}

async function scanImage(file: File, readQr = true): Promise<ScannedFile> {
  const img = await loadImage(file);
  const qr = readQr ? await findQr(img, img.naturalWidth, img.naturalHeight) : null;
  // Envia uma cópia mais leve (JPEG, lado maior ≤ 2000 px): chega para ler o texto
  const scale = Math.min(1, 2000 / Math.max(img.naturalWidth, img.naturalHeight));
  const c = document.createElement('canvas');
  c.width = Math.round(img.naturalWidth * scale);
  c.height = Math.round(img.naturalHeight * scale);
  c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
  URL.revokeObjectURL(img.src);
  const blob: Blob = await new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('Falha ao preparar a imagem'))), 'image/jpeg', 0.85));
  return { qr, mediaType: 'image/jpeg', data: await toBase64(blob), pages: 1 };
}

async function scanPdf(file: File): Promise<ScannedFile> {
  if (file.size > MAX_PDF) throw new Error('O PDF é demasiado grande (máximo 18 MB).');
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const worker = await import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url');
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
  const bytes = new Uint8Array(await file.arrayBuffer());
  const doc = await pdfjs.getDocument({ data: bytes.slice() }).promise;
  let qr: string | null = null;
  // O QR costuma estar na primeira ou na última página
  const order = [...new Set([1, doc.numPages, 2].filter((n) => n >= 1 && n <= doc.numPages))];
  for (const n of order) {
    const page = await doc.getPage(n);
    const viewport = page.getViewport({ scale: 3 });
    const c = document.createElement('canvas');
    c.width = Math.round(viewport.width);
    c.height = Math.round(viewport.height);
    await page.render({ canvasContext: c.getContext('2d')!, viewport }).promise;
    qr = await findQr(c, c.width, c.height);
    if (qr) break;
  }
  const pages = doc.numPages;
  await doc.destroy();
  return { qr, mediaType: 'application/pdf', data: await toBase64(file), pages };
}

export async function scanInvoiceFile(file: File): Promise<ScannedFile> {
  if (file.type === 'application/pdf' || /\.pdf$/i.test(file.name)) return scanPdf(file);
  if (file.type.startsWith('image/') || /\.(jpe?g|png|webp|heic|heif)$/i.test(file.name)) return scanImage(file);
  throw new Error('Escolha uma fotografia ou um PDF.');
}

/** Só prepara o ficheiro para anexar (sem leitura): PDF tal como está, fotografias reduzidas a JPEG. */
export async function prepareAttachment(file: File): Promise<{ name: string; mimeType: string; data: string }> {
  if (file.type === 'application/pdf' || /\.pdf$/i.test(file.name)) {
    if (file.size > MAX_PDF) throw new Error('O PDF é demasiado grande (máximo 18 MB).');
    return { name: file.name, mimeType: 'application/pdf', data: await toBase64(file) };
  }
  if (file.type.startsWith('image/') || /\.(jpe?g|png|webp|heic|heif)$/i.test(file.name)) {
    const f = await scanImage(file, false);
    return { name: file.name.replace(/\.[^.]+$/, '') + '.jpg', mimeType: f.mediaType, data: f.data };
  }
  throw new Error('Anexe um PDF ou uma fotografia (JPG, PNG).');
}
