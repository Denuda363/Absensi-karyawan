import type { Request, Response } from 'express';
import { GoogleGenAI } from '@google/genai';
import zlib from 'zlib';

const MAX_FILES = 5;
const MAX_SINGLE_FILE_BYTES = 8 * 1024 * 1024; // 8 MB decoded per file
const MAX_TOTAL_FILES_BYTES = 12 * 1024 * 1024; // 12 MB decoded combined
const MAX_RAW_TEXT_CHARS = 45000;
const MAX_DOCX_XML_UNCOMPRESSED_BYTES = 5 * 1024 * 1024; // Guard against zip bombs

const ALLOWED_IMAGE_MIMES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/gif',
  'image/heic',
  'image/heif',
]);

const ALLOWED_PDF_MIMES = new Set(['application/pdf']);

const ALLOWED_DOCX_MIMES = new Set([
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
]);

const ALLOWED_AUDIO_MIMES = new Set([
  'audio/ogg',
  'audio/opus',
  'audio/mp3',
  'audio/mpeg',
  'audio/wav',
  'audio/x-wav',
  'audio/wave',
  'audio/mp4',
  'audio/m4a',
  'audio/x-m4a',
  'audio/aac',
  'audio/x-aac',
  'audio/webm',
  'audio/flac',
  'audio/x-flac',
  'audio/3gpp',
  'audio/3gpp2',
  'audio/amr',
  'audio/x-amr',
]);

function normalizeAudioMime(mime: string, fileName: string): string {
  const lower = mime.toLowerCase().trim();
  const ext = fileName.toLowerCase().split('.').pop() || '';
  if (lower === 'audio/x-m4a' || lower === 'audio/m4a') return 'audio/mp4';
  if (lower === 'audio/x-wav' || lower === 'audio/wave') return 'audio/wav';
  if (lower === 'audio/x-aac') return 'audio/aac';
  if (lower === 'audio/x-flac') return 'audio/flac';
  if (lower === 'audio/x-amr') return 'audio/amr';
  if (lower === 'audio/mpeg') return 'audio/mp3';
  if (lower === 'audio/opus') return 'audio/ogg';
  if (ALLOWED_AUDIO_MIMES.has(lower)) return lower;
  if (ext === 'ogg' || ext === 'opus') return 'audio/ogg';
  if (ext === 'm4a' || ext === 'mp4') return 'audio/mp4';
  if (ext === 'mp3') return 'audio/mp3';
  if (ext === 'wav') return 'audio/wav';
  if (ext === 'webm') return 'audio/webm';
  if (ext === 'aac') return 'audio/aac';
  if (ext === 'flac') return 'audio/flac';
  if (ext === '3gp' || ext === '3gpp') return 'audio/3gpp';
  if (ext === 'amr') return 'audio/amr';
  return lower;
}

const RATE_LIMIT_WINDOW_MS = 5 * 60 * 1000;
const RATE_LIMIT_MAX_REQUESTS = 25;
const rateLimitStore = new Map<string, number[]>();

let geminiClient: GoogleGenAI | null = null;
let audioGeminiClient: GoogleGenAI | null = null;

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) return null;
  if (!geminiClient) {
    geminiClient = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
  }
  return geminiClient;
}

function getAudioGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) return null;
  if (!audioGeminiClient) {
    // Audio transcription requires v1beta
    audioGeminiClient = new GoogleGenAI({
      apiKey,
      apiVersion: 'v1beta',
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
  }
  return audioGeminiClient;
}

function checkRateLimit(clientKey: string): boolean {
  const now = Date.now();
  const timestamps = (rateLimitStore.get(clientKey) ?? []).filter(
    (ts) => now - ts < RATE_LIMIT_WINDOW_MS
  );
  if (timestamps.length >= RATE_LIMIT_MAX_REQUESTS) {
    rateLimitStore.set(clientKey, timestamps);
    return false;
  }
  timestamps.push(now);
  rateLimitStore.set(clientKey, timestamps);

  // Opportunistic cleanup so memory stays bounded
  if (rateLimitStore.size > 500) {
    for (const [k, list] of rateLimitStore.entries()) {
      const fresh = list.filter((ts) => now - ts < RATE_LIMIT_WINDOW_MS);
      if (fresh.length === 0) rateLimitStore.delete(k);
      else rateLimitStore.set(k, fresh);
    }
  }
  return true;
}

function detectImageMimeFromMagic(buffer: Buffer): string | null {
  if (buffer.length < 4) return null;
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'image/jpeg';
  }
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47
  ) {
    return 'image/png';
  }
  if (buffer.subarray(0, 4).toString('ascii') === 'GIF8') {
    return 'image/gif';
  }
  if (
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp';
  }
  if (buffer.length >= 12 && buffer.subarray(4, 8).toString('ascii') === 'ftyp') {
    const brand = buffer.subarray(8, 12).toString('ascii').toLowerCase();
    if (brand === 'heic' || brand === 'heix' || brand === 'hevc' || brand === 'hevx') {
      return 'image/heic';
    }
    if (brand === 'heif' || brand === 'mif1' || brand === 'msf1') {
      return 'image/heif';
    }
  }
  return null;
}

function hasValidMagicBytes(buffer: Buffer, mimeType: string): boolean {
  if (buffer.length < 4) return false;
  if (mimeType === 'image/jpeg' || mimeType === 'image/jpg') {
    return buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  }
  if (mimeType === 'image/png') {
    return (
      buffer[0] === 0x89 &&
      buffer[1] === 0x50 &&
      buffer[2] === 0x4e &&
      buffer[3] === 0x47
    );
  }
  if (mimeType === 'image/gif') {
    return buffer.subarray(0, 4).toString('ascii') === 'GIF8';
  }
  if (mimeType === 'image/webp') {
    return (
      buffer.length >= 12 &&
      buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buffer.subarray(8, 12).toString('ascii') === 'WEBP'
    );
  }
  if (mimeType === 'image/heic' || mimeType === 'image/heif') {
    return buffer.length >= 12 && buffer.subarray(4, 8).toString('ascii') === 'ftyp';
  }
  if (mimeType === 'application/pdf') {
    return buffer.subarray(0, 5).toString('ascii') === '%PDF-';
  }
  if (ALLOWED_DOCX_MIMES.has(mimeType)) {
    return buffer[0] === 0x50 && buffer[1] === 0x4b; // PK zip header
  }
  if (mimeType === 'audio/ogg') {
    return buffer.subarray(0, 4).toString('ascii') === 'OggS';
  }
  if (mimeType === 'audio/wav') {
    return (
      buffer.length >= 12 &&
      buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buffer.subarray(8, 12).toString('ascii') === 'WAVE'
    );
  }
  if (mimeType === 'audio/mp3') {
    return (
      buffer.subarray(0, 3).toString('ascii') === 'ID3' ||
      (buffer[0] === 0xff && (buffer[1] & 0xe0) === 0xe0)
    );
  }
  if (mimeType === 'audio/aac') {
    return (
      (buffer[0] === 0xff && (buffer[1] & 0xf0) === 0xf0) ||
      (buffer.length >= 12 && buffer.subarray(4, 8).toString('ascii') === 'ftyp')
    );
  }
  if (mimeType === 'audio/mp4' || mimeType === 'audio/3gpp' || mimeType === 'audio/3gpp2') {
    return buffer.length >= 12 && buffer.subarray(4, 8).toString('ascii') === 'ftyp';
  }
  if (mimeType === 'audio/webm') {
    return (
      buffer[0] === 0x1a &&
      buffer[1] === 0x45 &&
      buffer[2] === 0xdf &&
      buffer[3] === 0xa3
    );
  }
  if (mimeType === 'audio/flac') {
    return buffer.subarray(0, 4).toString('ascii') === 'fLaC';
  }
  if (mimeType === 'audio/amr') {
    return buffer.subarray(0, 5).toString('ascii') === '#!AMR';
  }
  return false;
}

function estimateBase64DecodedBytes(cleanedBase64: string): number {
  const len = cleanedBase64.length;
  if (len === 0) return 0;
  let padding = 0;
  if (cleanedBase64.endsWith('==')) padding = 2;
  else if (cleanedBase64.endsWith('=')) padding = 1;
  return Math.max(0, Math.floor((len * 3) / 4) - padding);
}

function decodeBase64MagicPrefix(cleanedBase64: string, maxBytes = 64): Buffer {
  const prefixChars = Math.min(cleanedBase64.length, Math.ceil(maxBytes / 3) * 4);
  return Buffer.from(cleanedBase64.slice(0, prefixChars), 'base64');
}

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`TIMEOUT:${label}`));
    }, ms);
    promise.then(
      (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

async function transcribeVoiceNote(
  audioAi: GoogleGenAI,
  base64Data: string,
  mimeType: string
): Promise<string> {
  let lastErr: unknown = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const interaction = await withTimeout(
        audioAi.interactions.create({
          model: 'gemini-3.5-transcribe',
          input: [
            {
              type: 'audio',
              mime_type: mimeType,
              data: base64Data,
            },
            {
              type: 'text',
              text: 'Transkripsikan akurat bahasa Indonesia: pertahankan nama produk/obat, dosis (500mg, 30ml, 3cc, 70%), qty, satuan, tanggal, konsumen, dan nama petugas.',
            },
          ],
          store: false,
        }),
        25000,
        'transcribe'
      );
      return interaction.output_text?.trim() || '';
    } catch (err) {
      lastErr = err;
      const msg = err instanceof Error ? err.message : String(err);
      const isTransient = /\b(429|500|502|503|504|overloaded|temporarily)\b/i.test(msg);
      if (attempt === 0 && isTransient) {
        await new Promise((resolve) => setTimeout(resolve, 350));
        continue;
      }
      break;
    }
  }
  throw lastErr instanceof Error
    ? lastErr
    : new Error('Gagal mentranskripsikan rekaman suara.');
}

function decodeXmlEntities(text: string): string {
  return text
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_m, dec) => {
      const code = Number(dec);
      return Number.isFinite(code) && code > 0 && code < 0x110000
        ? String.fromCodePoint(code)
        : '';
    })
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 && code < 0x110000
        ? String.fromCodePoint(code)
        : '';
    });
}

function xmlToReadableText(xml: string): string {
  const withStructure = xml
    .replace(/<\/w:tc>/gi, ' | ')
    .replace(/<\/w:tr>/gi, '\n')
    .replace(/<\/w:p>/gi, '\n')
    .replace(/<w:br\b[^>]*\/?>/gi, '\n')
    .replace(/<w:tab\b[^>]*\/?>/gi, '\t')
    .replace(/<[^>]+>/g, '');
  return decodeXmlEntities(withStructure)
    .split('\n')
    .map((line) => line.replace(/[ \t]+/g, ' ').replace(/\|\s*$/g, '').trim())
    .filter(Boolean)
    .join('\n');
}

/**
 * Extracts text from word/document.xml inside a .docx ZIP buffer using Node's built-in zlib.
 * Uses Central Directory headers safely and enforces strict uncompressed size limits.
 */
function extractDocxText(buffer: Buffer): string {
  // Find End of Central Directory (EOCD) signature: 0x06054b50
  let eocdOffset = -1;
  const searchStart = Math.max(0, buffer.length - 65558);
  for (let i = buffer.length - 22; i >= searchStart; i--) {
    if (buffer.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) {
    throw new Error('Struktur dokumen DOCX tidak valid.');
  }

  const cdOffset = buffer.readUInt32LE(eocdOffset + 16);
  const totalEntries = buffer.readUInt16LE(eocdOffset + 10);
  if (cdOffset >= buffer.length || totalEntries > 5000) {
    throw new Error('Dokumen DOCX terlalu besar atau tidak valid.');
  }

  const extractedParts: string[] = [];
  let ptr = cdOffset;
  for (let i = 0; i < totalEntries && ptr + 46 <= buffer.length; i++) {
    if (buffer.readUInt32LE(ptr) !== 0x02014b50) break;

    const compressionMethod = buffer.readUInt16LE(ptr + 10);
    const compressedSize = buffer.readUInt32LE(ptr + 20);
    const uncompressedSize = buffer.readUInt32LE(ptr + 24);
    const fileNameLen = buffer.readUInt16LE(ptr + 28);
    const extraLen = buffer.readUInt16LE(ptr + 30);
    const commentLen = buffer.readUInt16LE(ptr + 32);
    const localHeaderOffset = buffer.readUInt32LE(ptr + 42);

    const fileName = buffer
      .subarray(ptr + 46, ptr + 46 + fileNameLen)
      .toString('utf8');
    ptr += 46 + fileNameLen + extraLen + commentLen;

    if (
      fileName !== 'word/document.xml' &&
      !/^word\/header\d+\.xml$/i.test(fileName) &&
      !/^word\/footer\d+\.xml$/i.test(fileName)
    ) {
      continue;
    }
    if (uncompressedSize > MAX_DOCX_XML_UNCOMPRESSED_BYTES) {
      throw new Error('Isi dokumen DOCX melebihi batas ukuran aman.');
    }
    if (localHeaderOffset + 30 > buffer.length) continue;
    if (buffer.readUInt32LE(localHeaderOffset) !== 0x04034b50) continue;

    const lhNameLen = buffer.readUInt16LE(localHeaderOffset + 26);
    const lhExtraLen = buffer.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + lhNameLen + lhExtraLen;
    const dataEnd = dataStart + compressedSize;
    if (dataEnd > buffer.length) continue;

    const compressedData = buffer.subarray(dataStart, dataEnd);
    let rawXmlBuf: Buffer;
    if (compressionMethod === 0) {
      rawXmlBuf = compressedData;
    } else if (compressionMethod === 8) {
      rawXmlBuf = zlib.inflateRawSync(compressedData, {
        maxOutputLength: MAX_DOCX_XML_UNCOMPRESSED_BYTES,
      });
    } else {
      continue;
    }
    const text = xmlToReadableText(rawXmlBuf.toString('utf8'));
    if (text) extractedParts.push(text);
  }

  return extractedParts.join('\n').slice(0, MAX_RAW_TEXT_CHARS);
}

type OrderTextCaseMode = 'original' | 'upper' | 'title';

function normalizeSpaces(s: string): string {
  return s.replace(/\u00a0/g, ' ').replace(/[ \t]+/g, ' ').trim();
}

function applyTextCase(text: string, mode: OrderTextCaseMode): string {
  const clean = normalizeSpaces(text);
  if (mode === 'upper') return clean.toUpperCase();
  if (mode === 'title') {
    return clean.replace(/\S+/g, (word) => {
      if (/^\d+(?:\.\d+)?(?:mg|mcg|ml|cc|gr|g|kg|iu|%)?$/i.test(word)) return word;
      if (/^[A-Z0-9]{2,4}$/.test(word)) return word;
      return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
    });
  }
  return clean;
}

function mergeDuplicateItems<
  T extends { name: string; qty: string; needsCheck?: boolean; checkReason?: string }
>(items: T[]): { items: T[]; mergedCount: number } {
  const map = new Map<string, T>();
  let mergedCount = 0;

  for (const item of items) {
    const key = item.name.toLowerCase().replace(/\s+/g, ' ');
    const existing = map.get(key);
    if (!existing) {
      map.set(key, { ...item });
      continue;
    }
    mergedCount += 1;
    if (item.needsCheck) {
      existing.needsCheck = true;
      if (item.checkReason && !existing.checkReason) {
        existing.checkReason = item.checkReason;
      } else if (
        item.checkReason &&
        existing.checkReason &&
        !existing.checkReason.includes(item.checkReason)
      ) {
        existing.checkReason = `${existing.checkReason}; ${item.checkReason}`;
      }
    }
    if (!existing.qty) {
      existing.qty = item.qty;
    } else if (item.qty) {
      const m1 = existing.qty.match(/^(\d+(?:[.,]\d+)?)\s*(.*)$/);
      const m2 = item.qty.match(/^(\d+(?:[.,]\d+)?)\s*(.*)$/);
      if (m1 && m2 && m1[2].trim().toLowerCase() === m2[2].trim().toLowerCase()) {
        const sum =
          parseFloat(m1[1].replace(',', '.')) + parseFloat(m2[1].replace(',', '.'));
        const sumStr = Number.isInteger(sum)
          ? String(sum)
          : sum.toFixed(1).replace(/\.0$/, '');
        const unitSuffix = m1[2].trim();
        existing.qty = unitSuffix
          ? unitSuffix.toLowerCase() === 'x'
            ? `${sumStr}x`
            : `${sumStr} ${unitSuffix}`
          : sumStr;
      } else {
        existing.qty = `${existing.qty} + ${item.qty}`;
      }
    }
  }

  return { items: Array.from(map.values()), mergedCount };
}

interface IncomingFilePayload {
  name?: unknown;
  mimeType?: unknown;
  dataBase64?: unknown;
  extractedText?: unknown;
}

type VisionMode = 'fast' | 'accurate';
type ExtractScope = 'full' | 'items_only';

const DOCUMENT_TYPE_LABELS = new Set([
  'foto-tabel',
  'tulisan-tangan',
  'chat-wa',
  'nota-faktur',
  'pdf',
  'suara',
  'teks',
  'campuran',
]);

const ORDER_EXTRACTION_SCHEMA = {
  type: 'object',
  properties: {
    documentType: {
      type: 'string',
      enum: [
        'foto-tabel',
        'tulisan-tangan',
        'chat-wa',
        'nota-faktur',
        'pdf',
        'suara',
        'teks',
        'campuran',
      ],
      description: 'Jenis sumber orderan yang paling sesuai',
    },
    date: { type: 'string', description: 'YYYY-MM-DD atau ""' },
    consumer: { type: 'string', description: 'Nama konsumen/klinik/apotek/toko tujuan atau ""' },
    leader: { type: 'string' },
    dispen: { type: 'string' },
    packaging: { type: 'string' },
    qc: { type: 'string' },
    delivery: { type: 'string' },
    notes: { type: 'string', description: 'Catatan pengiriman/pembayaran/revisi singkat atau ""' },
    items: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'Nama produk bersih tanpa no urut/qty, pertahankan dosis/ukuran' },
          qty: { type: 'string', description: 'Jumlah+satuan ringkas (cth "2 box", "3x") atau "" jika tidak tertulis' },
          needsCheck: { type: 'boolean', description: 'true jika nama/dosis/qty buram, terpotong, atau meragukan' },
          checkReason: { type: 'string', description: 'Alasan singkat (maks 6 kata) bila needsCheck=true, selain itu ""' },
        },
        required: ['name', 'qty', 'needsCheck', 'checkReason'],
      },
    },
    warnings: { type: 'array', items: { type: 'string' } },
  },
  required: [
    'documentType',
    'date',
    'consumer',
    'leader',
    'dispen',
    'packaging',
    'qc',
    'delivery',
    'notes',
    'items',
    'warnings',
  ],
};

function buildSystemInstruction(extractScope: ExtractScope): string {
  const scopeRule =
    extractScope === 'items_only'
      ? '5. FOKUS PRODUK SAJA: kosongkan ("") seluruh field header (date, consumer, leader, dispen, packaging, qc, delivery) meskipun terlihat di gambar. Isi "notes" hanya bila ada catatan khusus produk.'
      : `5. Header Orderan (kosongkan "" jika tidak tertulis):
   - date: format YYYY-MM-DD dengan prioritas tanggal Indonesia DD/MM/YY (31.12.26 -> 2026-12-31, 31 Des 2026 -> 2026-12-31).
   - consumer: nama konsumen/klinik/apotek/RS/dokter/toko pemesan (label Kepada/Konsumen/Customer/Tujuan). Jangan ambil kop surat apotek pengirim bila ada nama pemesan terpisah.
   - Petugas (kenali singkatan/sinonim): leader (LD/Koordinator), dispen (Dispensing/Apoteker/TTK), packaging (Pack/Packing), qc (Cek/Quality), delivery (Kurir/Antar/Driver).
   - notes: catatan penting orderan (urgent, jam kirim, COD, sudah transfer, revisi, alamat singkat).`;

  return `Anda adalah AI pembaca orderan konsumen (foto tulisan tangan, foto layar Excel/tabel miring, screenshot chat WA, nota/faktur, PDF, dan teks bebas Indonesia) untuk mengisi template Orderan Konsumen.
Ekstrak akurat ke JSON sesuai skema.

Aturan wajib:
1. Pisahkan QTY di awal/tengah/akhir/kolom tabel terpisah ke "qty":
   - "2 box Paracetamol 500mg" -> name: "Paracetamol 500mg", qty: "2 box"
   - "3x Amox" -> name: "Amox", qty: "3x"
   - "tiga strip Ibuprofen 400mg" -> name: "Ibuprofen 400mg", qty: "3 strip"
   - "x5 botol Vit C" -> name: "Vit C", qty: "5 botol"
   - "Betadine 30ml 2 fls" -> name: "Betadine 30ml", qty: "2 fls"
   - "Kasa Steril (4 pack)" -> name: "Kasa Steril", qty: "4 pack"
   - Jika qty tidak tertulis, isi "" (jangan mengarang "1").
2. PERTAHANKAN dosis, kekuatan, volume, ukuran, konsentrasi, & isi (500mg, 1000mg, 30ml, 3cc, 70%, 3 ply, isi 100, uk L) di dalam "name".
3. Abaikan nomor urut, salam, timestamp WA, harga satuan, subtotal, total, ongkir, no rekening, dan judul kolom tabel.
4. Coretan/revisi: jika item dicoret/dibatalkan jangan dimasukkan; jika direvisi ("ganti 5 jadi 3"), pakai hasil akhir dan catat singkat di "warnings".
${scopeRule}
6. Foto miring/terbalik/berbayang/banyak halaman: baca seluruh lampiran secara berurutan tanpa melewati baris. Jangan mengarang produk.
7. Kejujuran OCR: set "needsCheck": true dan isi "checkReason" singkat jika tulisan tangan, angka dosis, atau qty kurang jelas/terpotong/meragukan. Catat masalah gambar umum di "warnings".
8. Isi "documentType" sesuai jenis lampiran utama.`;
}

export async function smartParseOrderRequestHandler(
  req: Request,
  res: Response
): Promise<void> {
  const clientIp =
    (typeof req.headers['x-forwarded-for'] === 'string'
      ? req.headers['x-forwarded-for'].split(',')[0].trim()
      : '') ||
    req.socket?.remoteAddress ||
    'unknown';

  if (!checkRateLimit(clientIp)) {
    res.status(429).json({
      error: 'Terlalu banyak permintaan analisa dalam waktu singkat. Coba lagi beberapa saat.',
    });
    return;
  }

  const ai = getGeminiClient();
  if (!ai) {
    res.status(503).json({
      error: 'Layanan analisa pintar belum tersedia karena GEMINI_API_KEY belum terkonfigurasi di server.',
    });
    return;
  }

  const body = (req.body ?? {}) as {
    rawText?: unknown;
    caseMode?: unknown;
    mergeDuplicates?: unknown;
    visionMode?: unknown;
    extractScope?: unknown;
    files?: unknown;
  };

  const rawText =
    typeof body.rawText === 'string' ? body.rawText.slice(0, MAX_RAW_TEXT_CHARS).trim() : '';
  const caseMode: OrderTextCaseMode =
    body.caseMode === 'upper' || body.caseMode === 'title' ? body.caseMode : 'original';
  const mergeDuplicates = Boolean(body.mergeDuplicates);
  const visionMode: VisionMode = body.visionMode === 'accurate' ? 'accurate' : 'fast';
  const extractScope: ExtractScope =
    body.extractScope === 'items_only' ? 'items_only' : 'full';
  const incomingFiles = Array.isArray(body.files)
    ? (body.files as IncomingFilePayload[])
    : [];

  if (incomingFiles.length > MAX_FILES) {
    res.status(400).json({
      error: `Maksimal ${MAX_FILES} file per analisa.`,
    });
    return;
  }

  if (!rawText && incomingFiles.length === 0) {
    res.status(400).json({
      error: 'Masukkan teks orderan atau unggah minimal 1 file foto/PDF/dokumen/voice note.',
    });
    return;
  }

  type ContentBlock =
    | { type: 'text'; text: string }
    | { type: 'image'; mime_type: string; data: string }
    | { type: 'document'; mime_type: string; data: string };

  const contentBlocks: ContentBlock[] = [];
  const docTexts: string[] = [];
  const voiceTranscripts: string[] = [];
  let totalDecodedBytes = 0;
  let processedFileCount = 0;

  const pendingAudioJobs: Array<{
    fileName: string;
    cleanedB64: string;
    audioMime: string;
  }> = [];

  try {
    for (const file of incomingFiles) {
      const fileName =
        typeof file?.name === 'string' ? file.name.slice(0, 120).trim() : 'lampiran';
      const mimeRaw =
        typeof file?.mimeType === 'string' ? file.mimeType.toLowerCase().trim() : '';
      const normalizedMime = mimeRaw === 'image/jpg' ? 'image/jpeg' : mimeRaw;

      // Client-extracted text documents (.xlsx, .xls, .csv, .tsv, .txt)
      if (typeof file?.extractedText === 'string' && file.extractedText.trim().length > 0) {
        docTexts.push(`--- ${fileName} ---\n${file.extractedText.slice(0, 25000)}`);
        processedFileCount += 1;
        continue;
      }

      if (typeof file?.dataBase64 !== 'string' || !file.dataBase64.trim()) {
        res.status(400).json({
          error: `File "${fileName}" kosong atau formatnya tidak valid.`,
        });
        return;
      }

      const cleanedB64 = file.dataBase64.replace(/^data:[^;]+;base64,/, '').replace(/\s+/g, '');
      const decodedBytes = estimateBase64DecodedBytes(cleanedB64);
      if (decodedBytes === 0 || decodedBytes > MAX_SINGLE_FILE_BYTES) {
        res.status(400).json({
          error: `Ukuran file "${fileName}" melebihi batas 8 MB.`,
        });
        return;
      }

      totalDecodedBytes += decodedBytes;
      if (totalDecodedBytes > MAX_TOTAL_FILES_BYTES) {
        res.status(400).json({
          error: 'Total ukuran seluruh file melebihi batas 12 MB.',
        });
        return;
      }

      if (ALLOWED_IMAGE_MIMES.has(normalizedMime)) {
        const magicPrefix = decodeBase64MagicPrefix(cleanedB64, 32);
        const detectedMime = detectImageMimeFromMagic(magicPrefix);
        if (!detectedMime && !hasValidMagicBytes(magicPrefix, normalizedMime)) {
          res.status(400).json({
            error: `Format gambar "${fileName}" tidak dikenali atau rusak.`,
          });
          return;
        }
        const resolvedMime =
          detectedMime && ALLOWED_IMAGE_MIMES.has(detectedMime)
            ? detectedMime
            : normalizedMime === 'image/jpg'
              ? 'image/jpeg'
              : normalizedMime;
        contentBlocks.push({
          type: 'image',
          mime_type: resolvedMime,
          data: cleanedB64,
        });
        processedFileCount += 1;
      } else if (ALLOWED_PDF_MIMES.has(normalizedMime)) {
        const magicPrefix = decodeBase64MagicPrefix(cleanedB64, 32);
        if (!hasValidMagicBytes(magicPrefix, normalizedMime)) {
          res.status(400).json({
            error: `File PDF "${fileName}" tidak valid atau rusak.`,
          });
          return;
        }
        contentBlocks.push({
          type: 'document',
          mime_type: 'application/pdf',
          data: cleanedB64,
        });
        processedFileCount += 1;
      } else if (
        ALLOWED_DOCX_MIMES.has(normalizedMime) ||
        fileName.toLowerCase().endsWith('.docx')
      ) {
        const buffer = Buffer.from(cleanedB64, 'base64');
        if (!hasValidMagicBytes(buffer, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document')) {
          res.status(400).json({
            error: `File Word "${fileName}" tidak valid. Gunakan format .docx.`,
          });
          return;
        }
        const extracted = extractDocxText(buffer);
        if (!extracted.trim()) {
          res.status(400).json({
            error: `Tidak ditemukan teks yang dapat dibaca pada dokumen "${fileName}".`,
          });
          return;
        }
        docTexts.push(`--- ${fileName} ---\n${extracted}`);
        processedFileCount += 1;
      } else if (
        ALLOWED_AUDIO_MIMES.has(normalizedMime) ||
        /\.(ogg|opus|m4a|mp3|wav|aac|webm|flac|3gp|3gpp|amr)$/i.test(fileName)
      ) {
        const audioMime = normalizeAudioMime(normalizedMime, fileName);
        const magicPrefix = decodeBase64MagicPrefix(cleanedB64, 32);
        if (!hasValidMagicBytes(magicPrefix, audioMime)) {
          res.status(400).json({
            error: `Format voice note "${fileName}" tidak dikenali atau rusak. Gunakan OGG, OPUS, M4A, MP3, WAV, AAC, atau WEBM.`,
          });
          return;
        }
        pendingAudioJobs.push({ fileName, cleanedB64, audioMime });
      } else {
        res.status(400).json({
          error: `Tipe file "${fileName}" belum didukung. Gunakan foto (JPG/PNG/WEBP), PDF, DOCX, XLSX, CSV, TXT, atau voice note (MP3/M4A/OGG/OPUS/WAV/WEBM).`,
        });
        return;
      }
    }

    // Transcribe all voice notes in parallel to minimize latency
    if (pendingAudioJobs.length > 0) {
      const audioAi = getAudioGeminiClient();
      if (!audioAi) {
        res.status(503).json({
          error: 'Layanan transkrip suara belum tersedia karena GEMINI_API_KEY belum terkonfigurasi.',
        });
        return;
      }
      try {
        const transcripts = await Promise.all(
          pendingAudioJobs.map((job) =>
            transcribeVoiceNote(audioAi, job.cleanedB64, job.audioMime).then((text) => ({
              fileName: job.fileName,
              text,
            }))
          )
        );
        for (const t of transcripts) {
          if (!t.text) {
            res.status(422).json({
              error: `Suara pada "${t.fileName}" tidak dapat terbaca atau terlalu hening. Coba unggah rekaman yang lebih jelas.`,
            });
            return;
          }
          voiceTranscripts.push(t.text);
          docTexts.push(`--- VOICE: ${t.fileName} ---\n${t.text}`);
          processedFileCount += 1;
        }
      } catch (audioErr) {
        const msg = audioErr instanceof Error ? audioErr.message : '';
        const isKeyErr = /API_KEY_INVALID|PERMISSION_DENIED|401|403/i.test(msg);
        const isQuotaErr = /RESOURCE_EXHAUSTED|429/i.test(msg);
        res.status(isQuotaErr ? 429 : isKeyErr ? 403 : 502).json({
          error: isKeyErr
            ? 'API key Gemini tidak valid atau tidak memiliki izin transkrip suara.'
            : isQuotaErr
              ? 'Kuota transkrip suara sementara penuh. Silakan coba lagi sebentar.'
              : 'Gagal mentranskripsikan voice note. Coba unggah rekaman yang lebih pendek/jelas.',
        });
        return;
      }
    }
  } catch (fileErr) {
    const msg =
      fileErr instanceof Error
        ? fileErr.message
        : 'Gagal membaca salah satu file yang diunggah.';
    res.status(400).json({ error: msg });
    return;
  }

  const promptParts: string[] = [];
  if (rawText) promptParts.push(`Teks tambahan:\n${rawText}`);
  if (docTexts.length > 0) promptParts.push(docTexts.join('\n\n'));
  if (contentBlocks.length > 0 && promptParts.length === 0) {
    promptParts.push(
      extractScope === 'items_only'
        ? 'Baca semua gambar/lampiran dan ekstrak daftar produk beserta qty saja.'
        : 'Baca semua gambar/lampiran dan ekstrak informasi header orderan beserta seluruh daftar produk dan qty.'
    );
  }

  contentBlocks.push({
    type: 'text',
    text: promptParts.join('\n\n'),
  });

  const hasBinaryMedia = contentBlocks.some((b) => b.type !== 'text');
  const systemInstruction = buildSystemInstruction(extractScope);

  // Route fast vs accurate using benchmarked latency:
  // gemini-3.5-flash-lite handles minimal/low/medium/high in ~1–5s; gemini-helium is fallback only.
  const modelAttempts: Array<{
    model: string;
    thinking: 'minimal' | 'low' | 'medium' | 'high';
    timeoutMs: number;
  }> =
    visionMode === 'accurate'
      ? [
          { model: 'gemini-3.5-flash-lite', thinking: 'high', timeoutMs: 36000 },
          { model: 'gemini-3.5-flash-lite', thinking: 'medium', timeoutMs: 28000 },
        ]
      : [
          {
            model: 'gemini-3.5-flash-lite',
            thinking: hasBinaryMedia ? 'low' : 'minimal',
            timeoutMs: hasBinaryMedia ? 26000 : 14000,
          },
          { model: 'gemini-3.5-flash-lite', thinking: 'medium', timeoutMs: 26000 },
        ];

  let interaction: Awaited<ReturnType<typeof ai.interactions.create>> | null = null;
  let lastError: unknown = null;

  for (let i = 0; i < modelAttempts.length; i++) {
    const attempt = modelAttempts[i];
    try {
      interaction = await withTimeout(
        ai.interactions.create({
          model: attempt.model,
          system_instruction: systemInstruction,
          input: contentBlocks as unknown as Parameters<typeof ai.interactions.create>[0]['input'],
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: ORDER_EXTRACTION_SCHEMA,
          },
          generation_config: {
            thinking_level: attempt.thinking,
          },
          store: false,
        }),
        attempt.timeoutMs,
        attempt.model
      );
      break;
    } catch (err) {
      lastError = err;
      const errMsg = err instanceof Error ? err.message : String(err);
      const isAuthErr = /API_KEY_INVALID|PERMISSION_DENIED|401|403/i.test(errMsg);
      if (isAuthErr) break;
      const isTransient = /\b(429|503|504|overloaded)\b/i.test(errMsg);
      if (i === 0 && isTransient) {
        await new Promise((resolve) => setTimeout(resolve, 200));
      }
    }
  }

  if (!interaction) {
    const errMsg = lastError instanceof Error ? lastError.message : 'Kesalahan tidak diketahui';
    const isKeyErr = /API_KEY_INVALID|PERMISSION_DENIED|401|403/i.test(errMsg);
    const isQuotaErr = /RESOURCE_EXHAUSTED|429/i.test(errMsg);
    res.status(isQuotaErr ? 429 : isKeyErr ? 403 : 502).json({
      error: isKeyErr
        ? 'API key Gemini tidak valid atau tidak memiliki izin. Periksa pengaturan Secrets.'
        : isQuotaErr
          ? 'Kuota analisa AI sementara penuh. Coba lagi sebentar atau gunakan Rapihkan Cepat (Lokal).'
          : 'Gagal menganalisa orderan dengan AI. Silakan coba lagi atau gunakan Rapihkan Cepat (Lokal).',
    });
    return;
  }

  const rawOutputText = interaction.output_text?.trim() || '';
  const outputText = rawOutputText
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  if (!outputText) {
    res.status(502).json({
      error: 'AI tidak mengembalikan hasil terstruktur. Coba perjelas foto/teks orderan Anda.',
    });
    return;
  }

  let parsedPayload: {
    documentType?: unknown;
    date?: unknown;
    consumer?: unknown;
    leader?: unknown;
    dispen?: unknown;
    packaging?: unknown;
    qc?: unknown;
    delivery?: unknown;
    notes?: unknown;
    items?: unknown;
    warnings?: unknown;
  };

  try {
    parsedPayload = JSON.parse(outputText) as typeof parsedPayload;
  } catch {
    res.status(502).json({
      error: 'Format hasil analisa AI tidak dapat dibaca. Silakan coba ulang.',
    });
    return;
  }

  type NormalizedAiItem = {
    name: string;
    qty: string;
    needsCheck?: boolean;
    checkReason?: string;
  };

  const rawItems = Array.isArray(parsedPayload.items) ? parsedPayload.items : [];
  let normalizedItems: NormalizedAiItem[] = rawItems
    .map((entry): NormalizedAiItem => {
      const obj = (entry ?? {}) as {
        name?: unknown;
        qty?: unknown;
        needsCheck?: unknown;
        checkReason?: unknown;
      };
      const rawName = typeof obj.name === 'string' ? normalizeSpaces(obj.name) : '';
      const rawQty = typeof obj.qty === 'string' ? normalizeSpaces(obj.qty) : '';
      const needsCheck = obj.needsCheck === true;
      const checkReason =
        needsCheck && typeof obj.checkReason === 'string'
          ? normalizeSpaces(obj.checkReason).slice(0, 80)
          : '';
      return {
        name: applyTextCase(rawName, caseMode),
        qty: rawQty,
        ...(needsCheck ? { needsCheck: true } : {}),
        ...(checkReason ? { checkReason } : {}),
      };
    })
    .filter((it) => it.name.length > 0);

  let mergedCount = 0;
  if (mergeDuplicates && normalizedItems.length > 1) {
    const merged = mergeDuplicateItems(normalizedItems);
    normalizedItems = merged.items;
    mergedCount = merged.mergedCount;
  }

  const safeDate =
    extractScope === 'full' &&
    typeof parsedPayload.date === 'string' &&
    /^\d{4}-\d{2}-\d{2}$/.test(parsedPayload.date.trim())
      ? parsedPayload.date.trim()
      : undefined;
  const pickStr = (v: unknown): string | undefined => {
    if (typeof v !== 'string') return undefined;
    const clean = normalizeSpaces(v);
    return clean.length > 0 ? clean : undefined;
  };

  const detectedMeta =
    extractScope === 'items_only'
      ? {
          ...(pickStr(parsedPayload.notes) ? { notes: pickStr(parsedPayload.notes) } : {}),
        }
      : {
          ...(safeDate ? { date: safeDate } : {}),
          ...(pickStr(parsedPayload.consumer) ? { consumer: pickStr(parsedPayload.consumer) } : {}),
          ...(pickStr(parsedPayload.leader) ? { leader: pickStr(parsedPayload.leader) } : {}),
          ...(pickStr(parsedPayload.dispen) ? { dispen: pickStr(parsedPayload.dispen) } : {}),
          ...(pickStr(parsedPayload.packaging) ? { packaging: pickStr(parsedPayload.packaging) } : {}),
          ...(pickStr(parsedPayload.qc) ? { qc: pickStr(parsedPayload.qc) } : {}),
          ...(pickStr(parsedPayload.delivery) ? { delivery: pickStr(parsedPayload.delivery) } : {}),
          ...(pickStr(parsedPayload.notes) ? { notes: pickStr(parsedPayload.notes) } : {}),
        };

  const warnings = Array.isArray(parsedPayload.warnings)
    ? parsedPayload.warnings
        .filter((w): w is string => typeof w === 'string' && w.trim().length > 0)
        .slice(0, 6)
        .map((w) => w.trim())
    : [];

  const documentType =
    typeof parsedPayload.documentType === 'string' &&
    DOCUMENT_TYPE_LABELS.has(parsedPayload.documentType.trim())
      ? parsedPayload.documentType.trim()
      : undefined;

  const uncertainCount = normalizedItems.filter((it) => it.needsCheck).length;
  const metaCount = Object.keys(detectedMeta).length;
  const summaryParts: string[] = [
    `${normalizedItems.length} produk dibaca AI${visionMode === 'accurate' ? ' (Akurasi Tinggi)' : ''}`,
  ];
  if (processedFileCount > 0) summaryParts.push(`${processedFileCount} file`);
  if (metaCount > 0) summaryParts.push(`${metaCount} info header`);
  if (uncertainCount > 0) summaryParts.push(`${uncertainCount} perlu dicek`);
  if (mergedCount > 0) summaryParts.push(`${mergedCount} duplikat digabung`);

  res.status(200).json({
    items: normalizedItems,
    detectedMeta,
    warnings,
    ...(documentType ? { documentType } : {}),
    visionMode,
    extractScope,
    ...(voiceTranscripts.length > 0 ? { transcript: voiceTranscripts.join('\n\n') } : {}),
    cleanedSummary: summaryParts.join(' · '),
    engine: 'ai',
  });
}
