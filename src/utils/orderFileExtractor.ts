import type { CellValue } from 'exceljs';
import {
  applyTextCase,
  OrderTextCaseMode,
  ParsedOrderItem,
  ParsedOrderResult,
} from './orderTextParser';

export type OrderAttachmentKind = 'image' | 'pdf' | 'docx' | 'spreadsheet' | 'text' | 'audio';

export interface PreparedOrderAttachment {
  id: string;
  name: string;
  kind: OrderAttachmentKind;
  mimeType: string;
  sizeBytes: number;
  dataBase64?: string;
  extractedText?: string;
  previewUrl?: string;
  audioUrl?: string;
}

export interface SmartOrderParseResponse extends ParsedOrderResult {
  warnings: string[];
  transcript?: string;
  engine: 'ai';
}

export const ORDER_UPLOAD_ACCEPT =
  'image/jpeg,image/png,image/webp,image/gif,image/heic,image/heif,application/pdf,.pdf,.docx,.xlsx,.csv,.tsv,.txt,audio/*,.ogg,.opus,.m4a,.mp3,.wav,.aac,.webm,.flac,.3gp,.amr';

export const MAX_ORDER_ATTACHMENTS = 5;
const MAX_SINGLE_FILE_BYTES = 8 * 1024 * 1024;
const MAX_IMAGE_EDGE_PX = 1280;
const FAST_PASSTHROUGH_IMAGE_BYTES = 350 * 1024;
const TARGET_MAX_IMAGE_BASE64_CHARS = 900_000; // ~675 KB decoded for fast upload & OCR

function createAttachmentId(): string {
  return `att_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

function detectAttachmentKind(file: File): OrderAttachmentKind | null {
  const name = file.name.toLowerCase();
  const mime = (file.type || '').toLowerCase();

  if (
    mime.startsWith('image/') ||
    /\.(jpe?g|png|webp|gif|heic|heif)$/i.test(name)
  ) {
    return 'image';
  }
  if (mime === 'application/pdf' || name.endsWith('.pdf')) {
    return 'pdf';
  }
  if (
    mime === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ||
    name.endsWith('.docx')
  ) {
    return 'docx';
  }
  if (
    mime === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' ||
    name.endsWith('.xlsx')
  ) {
    return 'spreadsheet';
  }
  if (
    mime === 'text/plain' ||
    mime === 'text/csv' ||
    mime === 'text/tab-separated-values' ||
    /\.(csv|tsv|txt)$/i.test(name)
  ) {
    return 'text';
  }
  if (
    mime.startsWith('audio/') ||
    /\.(ogg|opus|m4a|mp3|wav|aac|webm|flac|3gp|3gpp|amr)$/i.test(name)
  ) {
    return 'audio';
  }
  return null;
}

function formatExcelCellValue(value: CellValue): string {
  if (value === null || value === undefined) return '';
  if (value instanceof Date) {
    const d = String(value.getDate()).padStart(2, '0');
    const m = String(value.getMonth() + 1).padStart(2, '0');
    const y = String(value.getFullYear());
    return `${y}-${m}-${d}`;
  }
  if (typeof value === 'object') {
    if ('text' in value && typeof value.text === 'string') return value.text.trim();
    if ('richText' in value && Array.isArray(value.richText)) {
      return value.richText.map((part) => part.text).join('').trim();
    }
    if ('result' in value && value.result !== undefined && value.result !== null) {
      return String(value.result).trim();
    }
    return '';
  }
  return String(value).trim();
}

async function extractSpreadsheetText(file: File): Promise<string> {
  const [buffer, excelModule] = await Promise.all([
    file.arrayBuffer(),
    import('exceljs'),
  ]);
  const ExcelJS = excelModule.default;
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer);

  const lines: string[] = [];
  workbook.eachSheet((sheet) => {
    const sheetRows: string[] = [];
    sheet.eachRow((row) => {
      const values = row.values;
      if (!Array.isArray(values)) return;
      const cells = values
        .slice(1)
        .map((cell) => formatExcelCellValue(cell as CellValue))
        .filter((cell) => cell.length > 0);
      if (cells.length > 0) {
        sheetRows.push(cells.join(' | '));
      }
    });
    if (sheetRows.length > 0) {
      if (workbook.worksheets.length > 1) {
        lines.push(`[Sheet: ${sheet.name}]`);
      }
      lines.push(...sheetRows);
    }
  });

  return lines.join('\n').trim();
}

async function compressImageForOcr(
  file: File
): Promise<{ dataBase64: string; mimeType: string; previewUrl: string; sizeBytes: number }> {
  const mimeLower = (file.type || '').toLowerCase();
  const isHeic =
    mimeLower.includes('heic') ||
    mimeLower.includes('heif') ||
    /\.(heic|heif)$/i.test(file.name);
  if (isHeic) {
    const buf = await file.arrayBuffer();
    return {
      dataBase64: arrayBufferToBase64(buf),
      mimeType: mimeLower || 'image/heic',
      previewUrl: '',
      sizeBytes: buf.byteLength,
    };
  }

  let bitmap: ImageBitmap | null = null;
  let fallbackImg: HTMLImageElement | null = null;
  let rawObjectUrl: string | null = null;

  try {
    let natWidth = 0;
    let natHeight = 0;

    if (typeof createImageBitmap === 'function') {
      try {
        bitmap = await createImageBitmap(file);
        natWidth = bitmap.width;
        natHeight = bitmap.height;
      } catch {
        bitmap = null;
      }
    }

    if (!bitmap) {
      rawObjectUrl = URL.createObjectURL(file);
      fallbackImg = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('Gambar tidak dapat dibaca.'));
        el.src = rawObjectUrl!;
      });
      natWidth = fallbackImg.naturalWidth;
      natHeight = fallbackImg.naturalHeight;
    }

    const maxEdge = Math.max(natWidth, natHeight);
    const isDirectMime =
      mimeLower === 'image/jpeg' || mimeLower === 'image/png' || mimeLower === 'image/webp';

    // Instant zero-reencode pass-through for small, crisp images
    if (isDirectMime && maxEdge <= MAX_IMAGE_EDGE_PX && file.size <= FAST_PASSTHROUGH_IMAGE_BYTES) {
      const buf = await file.arrayBuffer();
      const previewUrl = rawObjectUrl ?? URL.createObjectURL(file);
      rawObjectUrl = null; // transferred ownership to previewUrl
      return {
        dataBase64: arrayBufferToBase64(buf),
        mimeType: mimeLower,
        previewUrl,
        sizeBytes: buf.byteLength,
      };
    }

    const attempts: Array<{ edge: number; quality: number }> = [
      { edge: MAX_IMAGE_EDGE_PX, quality: 0.72 },
      { edge: 1080, quality: 0.62 },
      { edge: 900, quality: 0.5 },
    ];

    const source: CanvasImageSource = bitmap ?? fallbackImg!;
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) throw new Error('Gagal menyiapkan gambar untuk dibaca.');

    let chosenBase64 = '';
    for (const attempt of attempts) {
      const scale = maxEdge > attempt.edge ? attempt.edge / maxEdge : 1;
      const width = Math.max(1, Math.round(natWidth * scale));
      const height = Math.max(1, Math.round(natHeight * scale));
      canvas.width = width;
      canvas.height = height;

      // White background keeps transparent PNGs high-contrast for OCR
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, width, height);
      ctx.drawImage(source, 0, 0, width, height);

      const dataUrl = canvas.toDataURL('image/jpeg', attempt.quality);
      chosenBase64 = dataUrl.split(',')[1] || '';
      if (chosenBase64.length <= TARGET_MAX_IMAGE_BASE64_CHARS) {
        break;
      }
    }

    // Use a lightweight blob URL for thumbnail preview instead of storing duplicate base64
    const previewUrl = rawObjectUrl ?? URL.createObjectURL(file);
    rawObjectUrl = null; // transferred ownership to previewUrl
    const estimatedBytes = Math.round((chosenBase64.length * 3) / 4);

    return {
      dataBase64: chosenBase64,
      mimeType: 'image/jpeg',
      previewUrl,
      sizeBytes: estimatedBytes,
    };
  } finally {
    bitmap?.close();
    if (rawObjectUrl) URL.revokeObjectURL(rawObjectUrl);
  }
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export async function prepareOrderAttachment(file: File): Promise<PreparedOrderAttachment> {
  const kind = detectAttachmentKind(file);
  if (!kind) {
    throw new Error(
      `Format "${file.name}" belum didukung. Gunakan foto (JPG/PNG/WEBP/HEIC), PDF, DOCX, XLSX, CSV, TXT, atau voice note (MP3/M4A/OGG/OPUS/WAV/WEBM).`
    );
  }

  if (file.size === 0) {
    throw new Error(`File "${file.name}" kosong.`);
  }

  // Allow slightly larger raw photos before compression (up to 15MB)
  const rawLimit = kind === 'image' ? 15 * 1024 * 1024 : MAX_SINGLE_FILE_BYTES;
  if (file.size > rawLimit) {
    throw new Error(
      `Ukuran file "${file.name}" terlalu besar (maks. ${kind === 'image' ? '15 MB' : '8 MB'}).`
    );
  }

  if (kind === 'image') {
    const compressed = await compressImageForOcr(file);
    if (compressed.sizeBytes > MAX_SINGLE_FILE_BYTES) {
      throw new Error(`Ukuran gambar "${file.name}" setelah kompresi masih melebihi 8 MB.`);
    }
    return {
      id: createAttachmentId(),
      name: file.name,
      kind,
      mimeType: compressed.mimeType,
      sizeBytes: compressed.sizeBytes,
      dataBase64: compressed.dataBase64,
      previewUrl: compressed.previewUrl,
    };
  }

  if (kind === 'pdf') {
    const buf = await file.arrayBuffer();
    return {
      id: createAttachmentId(),
      name: file.name,
      kind,
      mimeType: 'application/pdf',
      sizeBytes: buf.byteLength,
      dataBase64: arrayBufferToBase64(buf),
    };
  }

  if (kind === 'docx') {
    const buf = await file.arrayBuffer();
    return {
      id: createAttachmentId(),
      name: file.name,
      kind,
      mimeType:
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      sizeBytes: buf.byteLength,
      dataBase64: arrayBufferToBase64(buf),
    };
  }

  if (kind === 'spreadsheet') {
    const extracted = await extractSpreadsheetText(file);
    if (!extracted) {
      throw new Error(`File Excel "${file.name}" tidak berisi data yang dapat dibaca.`);
    }
    return {
      id: createAttachmentId(),
      name: file.name,
      kind,
      mimeType:
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      sizeBytes: file.size,
      extractedText: extracted,
    };
  }

  if (kind === 'audio') {
    const buf = await file.arrayBuffer();
    const ext = file.name.toLowerCase().split('.').pop() || '';
    const fallbackMime =
      ext === 'ogg' || ext === 'opus'
        ? 'audio/ogg'
        : ext === 'm4a' || ext === 'mp4'
          ? 'audio/mp4'
          : ext === 'mp3'
            ? 'audio/mp3'
            : ext === 'wav'
              ? 'audio/wav'
              : ext === 'webm'
                ? 'audio/webm'
                : ext === 'aac'
                  ? 'audio/aac'
                  : ext === 'flac'
                    ? 'audio/flac'
                    : ext === '3gp' || ext === '3gpp'
                      ? 'audio/3gpp'
                      : ext === 'amr'
                        ? 'audio/amr'
                        : 'audio/ogg';
    const mimeType = file.type && file.type.startsWith('audio/') ? file.type : fallbackMime;
    return {
      id: createAttachmentId(),
      name: file.name,
      kind,
      mimeType,
      sizeBytes: buf.byteLength,
      dataBase64: arrayBufferToBase64(buf),
      audioUrl: URL.createObjectURL(file),
    };
  }

  // Plain text / CSV / TSV
  const text = (await file.text()).trim();
  if (!text) {
    throw new Error(`File teks "${file.name}" kosong.`);
  }
  return {
    id: createAttachmentId(),
    name: file.name,
    kind,
    mimeType: file.type || 'text/plain',
    sizeBytes: file.size,
    extractedText: text,
  };
}

const MAX_CLIENT_CACHE_ENTRIES = 15;
const smartParseCache = new Map<string, SmartOrderParseResponse>();

function buildSmartParseCacheKey(
  rawText: string,
  attachments: PreparedOrderAttachment[]
): string {
  const parts: string[] = [String(rawText.length), rawText.trim()];
  for (const att of attachments) {
    const b64 = att.dataBase64 || '';
    const txt = att.extractedText || '';
    // Fingerprint using length + head/mid/tail slices so hashing stays O(1) even on large files
    const b64Fp = b64
      ? `${b64.length}:${b64.slice(0, 96)}:${b64.slice(Math.floor(b64.length / 2), Math.floor(b64.length / 2) + 48)}:${b64.slice(-96)}`
      : '';
    const txtFp = txt ? `${txt.length}:${txt.slice(0, 128)}:${txt.slice(-128)}` : '';
    parts.push(`${att.name}|${att.mimeType}|${att.sizeBytes}|${b64Fp}|${txtFp}`);
  }
  return parts.join('||');
}

function mergeParsedDuplicateItems(
  items: ParsedOrderItem[]
): { items: ParsedOrderItem[]; mergedCount: number } {
  const map = new Map<string, ParsedOrderItem>();
  let mergedCount = 0;

  for (const item of items) {
    const key = item.name.toLowerCase().replace(/\s+/g, ' ');
    const existing = map.get(key);
    if (!existing) {
      map.set(key, { ...item });
      continue;
    }
    mergedCount += 1;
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

function formatCachedSmartResponse(
  base: SmartOrderParseResponse,
  caseMode: OrderTextCaseMode,
  mergeDuplicates: boolean
): SmartOrderParseResponse {
  let items = base.items.map((it) => ({
    name: applyTextCase(it.name, caseMode),
    qty: it.qty,
  }));
  let mergedCount = 0;
  if (mergeDuplicates && items.length > 1) {
    const merged = mergeParsedDuplicateItems(items);
    items = merged.items;
    mergedCount = merged.mergedCount;
  }
  const summaryParts = [`${items.length} produk (instan)`];
  if (mergedCount > 0) summaryParts.push(`${mergedCount} duplikat digabung`);
  return {
    ...base,
    items,
    cleanedSummary: summaryParts.join(' · '),
  };
}

export async function requestSmartOrderParse(payload: {
  rawText: string;
  attachments: PreparedOrderAttachment[];
  caseMode: OrderTextCaseMode;
  mergeDuplicates: boolean;
  signal?: AbortSignal;
}): Promise<SmartOrderParseResponse> {
  const cacheKey = buildSmartParseCacheKey(payload.rawText, payload.attachments);
  const cached = smartParseCache.get(cacheKey);
  if (cached) {
    // Refresh LRU order
    smartParseCache.delete(cacheKey);
    smartParseCache.set(cacheKey, cached);
    return formatCachedSmartResponse(cached, payload.caseMode, payload.mergeDuplicates);
  }

  const controller = new AbortController();
  const onExternalAbort = () => controller.abort();
  if (payload.signal) {
    if (payload.signal.aborted) {
      throw new DOMException('Request dibatalkan.', 'AbortError');
    }
    payload.signal.addEventListener('abort', onExternalAbort, { once: true });
  }
  const timeoutId = window.setTimeout(() => controller.abort(), 45000);

  let response: Response;
  try {
    response = await fetch('/api/orders/smart-parse', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        rawText: payload.rawText,
        caseMode: 'original',
        mergeDuplicates: false,
        files: payload.attachments.map((att) => ({
          name: att.name,
          mimeType: att.mimeType,
          ...(att.dataBase64 ? { dataBase64: att.dataBase64 } : {}),
          ...(att.extractedText ? { extractedText: att.extractedText } : {}),
        })),
      }),
      signal: controller.signal,
    });
  } catch (err) {
    if (payload.signal?.aborted) {
      throw err;
    }
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new Error(
        'Waktu analisa habis (terlalu lama). Coba perkecil ukuran file atau gunakan tombol Cepat (Lokal).'
      );
    }
    throw new Error(
      'Tidak dapat terhubung ke server. Periksa koneksi lalu coba lagi.'
    );
  } finally {
    window.clearTimeout(timeoutId);
    payload.signal?.removeEventListener('abort', onExternalAbort);
  }

  const rawBody = await response.text();
  let data: Record<string, unknown> | null = null;
  if (rawBody.trim()) {
    try {
      const parsed: unknown = JSON.parse(rawBody);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        data = parsed as Record<string, unknown>;
      }
    } catch {
      data = null;
    }
  }

  if (!data) {
    if (response.status === 413) {
      throw new Error(
        'Ukuran file terlalu besar untuk dikirim ke server. Coba kurangi jumlah atau ukuran file.'
      );
    }
    if (response.status === 404) {
      throw new Error(
        'Layanan analisa AI belum aktif di server saat ini. Refresh halaman atau gunakan tombol Cepat (Lokal).'
      );
    }
    if (response.status === 502 || response.status === 503 || response.status === 504) {
      throw new Error(
        `Server sedang sibuk atau waktu proses habis (${response.status}). Silakan coba lagi atau gunakan tombol Cepat (Lokal).`
      );
    }
    throw new Error(
      `Respons server tidak valid (HTTP ${response.status || '-'}). Coba refresh halaman atau gunakan tombol Cepat (Lokal).`
    );
  }

  if (!response.ok) {
    const errMsg =
      typeof data.error === 'string' && data.error.trim()
        ? data.error.trim()
        : `Gagal menganalisa orderan dengan AI (HTTP ${response.status}).`;
    throw new Error(errMsg);
  }

  const items = Array.isArray(data.items)
    ? data.items
        .map((it) => {
          const obj = (it ?? {}) as { name?: unknown; qty?: unknown };
          return {
            name: typeof obj.name === 'string' ? obj.name.trim() : '',
            qty: typeof obj.qty === 'string' ? obj.qty.trim() : '',
          };
        })
        .filter((it) => it.name.length > 0)
    : [];

  const metaObj = (data.detectedMeta ?? {}) as Record<string, unknown>;
  const warnings = Array.isArray(data.warnings)
    ? data.warnings.filter((w): w is string => typeof w === 'string' && w.trim().length > 0)
    : [];

  const rawResult: SmartOrderParseResponse = {
    items,
    detectedMeta: {
      date: typeof metaObj.date === 'string' ? metaObj.date : undefined,
      consumer: typeof metaObj.consumer === 'string' ? metaObj.consumer : undefined,
      leader: typeof metaObj.leader === 'string' ? metaObj.leader : undefined,
      dispen: typeof metaObj.dispen === 'string' ? metaObj.dispen : undefined,
      packaging: typeof metaObj.packaging === 'string' ? metaObj.packaging : undefined,
      qc: typeof metaObj.qc === 'string' ? metaObj.qc : undefined,
      delivery: typeof metaObj.delivery === 'string' ? metaObj.delivery : undefined,
      notes: typeof metaObj.notes === 'string' ? metaObj.notes : undefined,
    },
    cleanedSummary:
      typeof data.cleanedSummary === 'string' && data.cleanedSummary.trim()
        ? data.cleanedSummary.trim()
        : `${items.length} produk diekstrak cerdas`,
    warnings,
    ...(typeof data.transcript === 'string' && data.transcript.trim()
      ? { transcript: data.transcript.trim() }
      : {}),
    engine: 'ai',
  };

  // Store strictly in browser memory (never server/DB) so repeated clicks/format switches are instant
  if (smartParseCache.size >= MAX_CLIENT_CACHE_ENTRIES) {
    const oldestKey = smartParseCache.keys().next().value;
    if (oldestKey !== undefined) smartParseCache.delete(oldestKey);
  }
  smartParseCache.set(cacheKey, rawResult);

  if (payload.caseMode === 'original' && !payload.mergeDuplicates) {
    return rawResult;
  }
  const formatted = formatCachedSmartResponse(
    rawResult,
    payload.caseMode,
    payload.mergeDuplicates
  );
  return {
    ...formatted,
    cleanedSummary: rawResult.cleanedSummary,
  };
}
