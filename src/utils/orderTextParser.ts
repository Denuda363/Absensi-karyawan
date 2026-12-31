export interface ParsedOrderItem {
  name: string;
  qty: string;
}

export interface ParsedOrderResult {
  items: ParsedOrderItem[];
  detectedMeta: {
    date?: string; // YYYY-MM-DD
    consumer?: string;
    leader?: string;
    dispen?: string;
    packaging?: string;
    qc?: string;
    delivery?: string;
    notes?: string;
  };
  cleanedSummary: string;
  stats?: {
    leadingQtyCount: number;
    trailingQtyCount: number;
    mergedCount: number;
  };
}

export type OrderTextCaseMode = 'original' | 'upper' | 'title';

// Units commonly used in clinic / pharmacy / retail / warehouse order lists (Indonesian & English)
const UNIT_WORDS = [
  'box',
  'bx',
  'boks',
  'dus',
  'dos',
  'krt',
  'karton',
  'carton',
  'strip',
  'str',
  'stp',
  'tab',
  'tablet',
  'kap',
  'kapsul',
  'kaplet',
  'btl',
  'botol',
  'bottle',
  'fls',
  'flakon',
  'pcs',
  'pc',
  'buah',
  'bh',
  'biji',
  'bj',
  'pack',
  'pak',
  'pck',
  'pkt',
  'paket',
  'sct',
  'sachet',
  'sac',
  'bks',
  'bungkus',
  'lsn',
  'lusin',
  'kodi',
  'rim',
  'roll',
  'rol',
  'lbr',
  'lembar',
  'tub',
  'tube',
  'pot',
  'jar',
  'amp',
  'ampul',
  'vial',
  'vl',
  'set',
  'kit',
  'zak',
  'sak',
  'karung',
  'klg',
  'kaleng',
  'btg',
  'batang',
  'psg',
  'pasang',
  'unit',
  'unt',
  'kg',
  'kilo',
  'ons',
  'ltr',
  'liter',
  'gln',
  'galon',
  'jrg',
  'jerigen',
  'tray',
  'bal',
  'ball',
  'ikat',
  'ikt',
  'slop',
  'renceng',
  'rcg',
  'suppo',
  'pen',
  'syring',
  'syringe',
  'syr',
  'puff',
  'can',
  'tin',
  'pouch',
  'pch',
  'sachets',
  'botols',
  'boxes',
  'strips',
  'tubes',
  'vials',
  'ampuls',
  'packs',
  'rolls',
  'lusins',
  'krtn',
  'plabot',
  'kolf',
  'plb',
  'drop',
  'blister',
  'sheet',
  'bt',
  'pk',
];

const UNIT_PATTERN = UNIT_WORDS.join('|');
const UNIT_ONLY_RE = new RegExp(`^(?:${UNIT_PATTERN})$`, 'i');
const UNIT_WORD_START_RE = new RegExp(`^(?:${UNIT_PATTERN})\\b`, 'i');

// Strength/dosage units that are almost always PART of the product name (not order quantity)
const STRENGTH_UNITS_RE = /^(mg|mcg|ug|iu|ui|%|ml|cc|gr|grm|gram|g|mm|cm|m|inch|inci|ply)$/i;

// Common Indonesian number words used in casual WhatsApp orders
const INDONESIAN_NUMBER_WORDS: Record<string, string> = {
  se: '1',
  satu: '1',
  dua: '2',
  tiga: '3',
  empat: '4',
  lima: '5',
  enam: '6',
  tujuh: '7',
  delapan: '8',
  sembilan: '9',
  sepuluh: '10',
  sebelas: '11',
  setengah: '0.5',
  selusin: '1 lusin',
  sekodi: '1 kodi',
  sebox: '1 box',
  sebuah: '1 buah',
  sebungkus: '1 bungkus',
  sebotol: '1 botol',
  sepack: '1 pack',
  sepaket: '1 paket',
  sestrip: '1 strip',
  sedus: '1 dus',
  seliter: '1 liter',
  sekilo: '1 kg',
};

const ID_NUM_WORD_PATTERN = Object.keys(INDONESIAN_NUMBER_WORDS)
  .filter((w) => w !== 'se')
  .join('|');

const ID_NUM_WORD_BEFORE_UNIT_RE = new RegExp(
  `\\b(${ID_NUM_WORD_PATTERN})\\b(?=\\s+(?:${UNIT_PATTERN})\\b)`,
  'gi'
);
const ID_COMPOUND_NUM_RE =
  /\b(selusin|sekodi|sebox|sebuah|sebungkus|sebotol|sepack|sepaket|sestrip|sedus|seliter|sekilo)\b/gi;

const MONTH_NAME_MAP: Record<string, number> = {
  jan: 1,
  januari: 1,
  january: 1,
  feb: 2,
  februari: 2,
  february: 2,
  mar: 3,
  maret: 3,
  march: 3,
  apr: 4,
  april: 4,
  mei: 5,
  may: 5,
  jun: 6,
  juni: 6,
  june: 6,
  jul: 7,
  juli: 7,
  july: 7,
  agu: 8,
  agt: 8,
  agustus: 8,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  okt: 10,
  oktober: 10,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  des: 12,
  desember: 12,
  dec: 12,
  december: 12,
};

const NOISE_LINE_RE =
  /^(assalamu\s*'?\s*alaikum(?:\s+wr\.?\s*wb\.?)?|wa\s*'?\s*alaikum(?:\s+salam)?|selamat\s+(pagi|siang|sore|malam)(?:\s+kak|\s+bu|\s+pak|\s+admin)?|permisi(?:\s+kak|\s+admin)?|halo|hallo|hai|hi|(?:mohon|tolong|minta\s+tolong)\s+(?:siapkan|kirim(?:kan)?|dibantu|bantu|di\s*proses|proses)(?:\s+(?:order(?:an)?|pesanan|barang|list)(?:\s+(?:ini|berikut|ya|dong|kak|min))?)?|terima\s+kasih(?:\s+banyak)?|makasih(?:\s+banyak)?|thanks|thank\s+you|ditunggu(?:\s+ya|\s+konfirmasinya)?|segera\s+ya|order(?:an)?|pesanan|list\s*(?:order(?:an)?|pesanan|barang|produk)?|daftar\s*(?:order(?:an)?|pesanan|barang|produk)?|detail\s*(?:order(?:an)?|pesanan)?|item\s*(?:order)?|produk|barang|no\.?\s*\|?\s*(?:nama\s+)?(?:produk|barang|item)(?:\s*\|?\s*(?:qty|jumlah|jml|satuan))?|qty\s*\|?\s*(?:nama\s+)?(?:produk|barang|item)|no\.?\s+(?:nama\s+)?(?:produk|barang|item)\s+(?:qty|jumlah|jml))\s*[:\-!.,?]*$/i;

// Matches pure quantity expressions like "2 box", "x5", "5x", "10", "(3 pcs)", "qty 4"
const PURE_QTY_RE = new RegExp(
  `^(?:(?:qty|jml|jumlah)\\s*[:=]?\\s*)?(?:\\(\\s*|\\[\\s*)?(?:(?:x|×)\\s*\\d+(?:[.,]\\d+)?(?:\\s*(?:${UNIT_PATTERN}))?|\\d+(?:[.,]\\d+)?\\s*(?:x|×)?(?:\\s*(?:${UNIT_PATTERN}))?)(?:\\s*\\)|\\s*\\])?$`,
  'i'
);

const QTY_UNIT_CORE_RE = new RegExp(
  `^(\\d+(?:[.,]\\d+)?)\\s*(${UNIT_PATTERN})$`,
  'i'
);

const X_UNIT_QTY_RE = new RegExp(
  `^(?:(?:x|×)\\s*(\\d+(?:[.,]\\d+)?)|(\\d+(?:[.,]\\d+)?)\\s*(?:x|×))\\s*(${UNIT_PATTERN})$`,
  'i'
);

const COMMA_QTY_GUARD_RE = new RegExp(
  `,\\s*(?=(?:\\d+(?:[.,]\\d+)?\\s*(?:${UNIT_PATTERN}|x|×)|(?:x|×)\\s*\\d+(?:[.,]\\d+)?|\\b(?:qty|jml|jumlah)\\s*[:=]?\\s*\\d+)\\s*(?:$|[,;|•]))`,
  'gi'
);
const UNIT_BOUNDARY_RE = new RegExp(
  `(\\b\\d+(?:[.,]\\d+)?\\s*(?:${UNIT_PATTERN})\\b)\\s+(?=[A-Za-z]{2,})`,
  'gi'
);
const LEADING_GLUED_RE = new RegExp(
  `([A-Za-z0-9%)]+)\\s+(?=\\d+(?:[.,]\\d+)?\\s*(?:${UNIT_PATTERN})\\b\\s+[A-Za-z]{2,})`,
  'gi'
);
const X_BOUNDARY_RE = /(\b(?:x|×)\s*\d+(?:[.,]\d+)?\b)\s+(?=[A-Za-z]{2,})/gi;
const REVERSE_X_BOUNDARY_RE = /(\b\d+(?:[.,]\d+)?\s*(?:x|×)\b)\s+(?=[A-Za-z]{2,})/gi;
const PAREN_BOUNDARY_RE =
  /(\(\s*\d+(?:[.,]\d+)?(?:\s*[A-Za-z]+)?\s*\)|\[\s*\d+(?:[.,]\d+)?(?:\s*[A-Za-z]+)?\s*\])\s+(?=[A-Za-z]{2,})/g;
const STARTS_WITH_QTY_UNIT_RE = new RegExp(
  `^(?:(?:x|×)\\s*\\d+(?:[.,]\\d+)?\\s*(?:${UNIT_PATTERN})?\\b|\\d+(?:[.,]\\d+)?\\s*(?:x|×)\\s*(?:${UNIT_PATTERN})?\\b|\\d+(?:[.,]\\d+)?\\s*(?:${UNIT_PATTERN})\\b|\\(\\s*\\d+(?:[.,]\\d+)?(?:\\s*[A-Za-z]+)?\\s*\\)|\\[\\s*\\d+(?:[.,]\\d+)?(?:\\s*[A-Za-z]+)?\\s*\\]|(?:qty|jml|jumlah)\\s*[:=]?\\s*\\d+)`,
  'i'
);

const LEADING_QTY_WORD_RE = new RegExp(
  `^(?:qty|jml|jumlah)\\s*[:=]?\\s*(\\d+(?:[.,]\\d+)?(?:\\s*(?:${UNIT_PATTERN}))?)\\s*[-–—:=]?\\s+(.+)$`,
  'i'
);
const LEADING_X_UNIT_RE = new RegExp(
  `^(?:(?:x|×)\\s*(\\d+(?:[.,]\\d+)?)|(\\d+(?:[.,]\\d+)?)\\s*(?:x|×))\\s+(${UNIT_PATTERN})\\s+(.+)$`,
  'i'
);
const LEADING_UNIT_RE = new RegExp(
  `^(\\d+(?:[.,]\\d+)?\\s*(?:${UNIT_PATTERN}))\\s*(?:[-–—:=]\\s*)?(.+)$`,
  'i'
);
const TRAILING_X_UNIT_RE = new RegExp(
  `^(.*?)\\s+(?:(?:x|×)\\s*(\\d+(?:[.,]\\d+)?)|(\\d+(?:[.,]\\d+)?)\\s*(?:x|×))\\s*(${UNIT_PATTERN})$`,
  'i'
);
const TRAILING_UNIT_RE = new RegExp(
  `^(.*?)\\s*[-–—]?\\s*(\\d+(?:[.,]\\d+)?\\s*(?:${UNIT_PATTERN}))$`,
  'i'
);

const META_KEY_PATTERN =
  '(tanggal|tgl|date|konsumen|customer|pemesan|klinik|apotek|toko|nama\\s+konsumen|nama\\s+pemesan|leader|dispen|dispensing|packaging|packing|qc|delivery|kurir|driver|catatan|note|notes|ket|keterangan)';
const META_KEY_START_RE = new RegExp(`^\\s*${META_KEY_PATTERN}\\s*[:=]`, 'i');
const META_PAIR_RE = new RegExp(
  `\\b${META_KEY_PATTERN}\\s*(?:[:=]\\s*|(?<=tanggal|tgl|date)\\s+)(.+?)(?=\\s+(?:[|;]\\s*)?${META_KEY_PATTERN}\\s*(?:[:=]|\\s+\\d{1,2}[\\/.-]\\d{1,2}[\\/.-]\\d{2,4})|$)`,
  'gi'
);

function normalizeSpaces(s: string): string {
  return s.replace(/\u00a0/g, ' ').replace(/[ \t]+/g, ' ').trim();
}

function stripWaPrefixAndEmojis(line: string): string {
  const out = line
    // Remove WhatsApp timestamp prefix like "[31/12, 14:20] Nama: " or "31/12/26 14.20 - Nama: "
    .replace(
      /^\[\d{1,2}[\/.-]\d{1,2}(?:[\/.-]\d{2,4})?,?\s*\d{1,2}[:.]\d{2}(?:[:.]\d{2})?\]\s*[^:]{1,40}:\s*/i,
      ''
    )
    .replace(/^\d{1,2}[\/.-]\d{1,2}(?:[\/.-]\d{2,4})?,?\s*\d{1,2}[:.]\d{2}\s*[-–]\s*[^:]{1,40}:\s*/i, '')
    // Remove common bullet/checkbox emojis & decorative symbols
    .replace(/[✅☑️✔️✓✔▪▫▸▹►▻●○◆◇★☆🔹🔸🔺🔻📌📍📝📋📦🛒💊💉🩺🏷️👉➡️🔥❗‼️❓🙏😊🙂]/g, ' ');
  return out.replace(/\u00a0/g, ' ').replace(/ +/g, ' ').trim();
}

function normalizeIndonesianNumberWords(line: string): string {
  // Replace compound words like "sebox" -> "1 box", "selusin" -> "1 lusin"
  let out = line.replace(
    ID_NUM_WORD_BEFORE_UNIT_RE,
    (m) => INDONESIAN_NUMBER_WORDS[m.toLowerCase()] ?? m
  );
  out = out.replace(
    ID_COMPOUND_NUM_RE,
    (m) => INDONESIAN_NUMBER_WORDS[m.toLowerCase()] ?? m
  );
  return out;
}

function parseFlexibleDate(raw: string): string | undefined {
  const cleaned = raw.trim().replace(/[.,]+$/, '');
  if (!cleaned) return undefined;

  // YYYY-MM-DD or YYYY/MM/DD
  let m = cleaned.match(/^(\d{4})[\/.-](\d{1,2})[\/.-](\d{1,2})$/);
  if (m) {
    const y = Number(m[1]);
    const mo = Number(m[2]);
    const d = Number(m[3]);
    if (mo >= 1 && mo <= 12 && d >= 1 && d <= 31) {
      return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
  }

  // DD.MM.YY or DD/MM/YYYY or DD-MM-YY
  m = cleaned.match(/^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{2,4})$/);
  if (m) {
    const d = Number(m[1]);
    const mo = Number(m[2]);
    let y = Number(m[3]);
    if (y < 100) y += 2000;
    if (mo >= 1 && mo <= 12 && d >= 1 && d <= 31) {
      return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
  }

  // 31 Des 2026 or 31 Desember 26
  m = cleaned.match(/^(\d{1,2})\s+([a-zA-Z]+)\s+(\d{2,4})$/);
  if (m) {
    const d = Number(m[1]);
    const mo = MONTH_NAME_MAP[m[2].toLowerCase()];
    let y = Number(m[3]);
    if (y < 100) y += 2000;
    if (mo && d >= 1 && d <= 31) {
      return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
  }

  return undefined;
}

export function formatOrderDateShort(isoDate: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return isoDate;
  const [y, m, d] = isoDate.split('-');
  return `${d}.${m}.${y.slice(-2)}`;
}

const ID_WEEKDAYS = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
const ID_MONTHS = [
  'Januari',
  'Februari',
  'Maret',
  'April',
  'Mei',
  'Juni',
  'Juli',
  'Agustus',
  'September',
  'Oktober',
  'November',
  'Desember',
];

export function formatOrderDateProfessional(isoDate: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return isoDate || '-';
  const [yStr, mStr, dStr] = isoDate.split('-');
  const y = Number(yStr);
  const m = Number(mStr);
  const d = Number(dStr);
  const dt = new Date(y, m - 1, d);
  if (
    Number.isNaN(dt.getTime()) ||
    dt.getFullYear() !== y ||
    dt.getMonth() !== m - 1 ||
    dt.getDate() !== d
  ) {
    return formatOrderDateShort(isoDate);
  }
  const dayName = ID_WEEKDAYS[dt.getDay()];
  const monthName = ID_MONTHS[m - 1];
  return `${dayName}, ${d} ${monthName} ${y}`;
}

export function applyTextCase(text: string, mode: OrderTextCaseMode): string {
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

function normalizeQtyFormat(rawQty: string): string {
  let q = normalizeSpaces(rawQty)
    .replace(/^(?:qty|jml|jumlah)\s*[:=]?\s*/i, '')
    .replace(/^[\(\[]+|[\)\]]+$/g, '')
    .trim();
  if (!q) return '';

  // "x5 botol" or "5x botol" -> "5 botol"
  const xUnit = q.match(X_UNIT_QTY_RE);
  if (xUnit) {
    const num = (xUnit[1] || xUnit[2]).replace(',', '.');
    return `${num} ${xUnit[3].toLowerCase()}`;
  }

  // "x5" or "5x" -> "5x"
  const xOnly = q.match(/^(?:(?:x|×)\s*(\d+(?:[.,]\d+)?)|(\d+(?:[.,]\d+)?)\s*(?:x|×))$/i);
  if (xOnly) {
    const num = (xOnly[1] || xOnly[2]).replace(',', '.');
    return `${num}x`;
  }

  // "2box" or "2 box" -> "2 box"
  const numUnit = q.match(QTY_UNIT_CORE_RE);
  if (numUnit) {
    return `${numUnit[1].replace(',', '.')} ${numUnit[2].toLowerCase()}`;
  }

  return q;
}

function isPureQtyToken(s: string): boolean {
  const clean = normalizeSpaces(s);
  if (!clean) return false;
  if (!PURE_QTY_RE.test(clean)) return false;
  const alpha = clean.replace(/[^A-Za-z]/g, '').replace(/^(?:qty|jml|jumlah)/i, '').replace(/x/gi, '');
  if (alpha && STRENGTH_UNITS_RE.test(alpha)) return false;
  return true;
}

function isTabularHeaderRow(cells: string[]): boolean {
  const lower = cells.map((c) => c.toLowerCase().trim()).filter(Boolean);
  if (lower.length < 2) return false;
  const headerKeywords = /^(no\.?|nomor|#|nama(\s+produk|\s+barang|\s+item)?|produk|barang|item|qty|jumlah|jml|kuantitas|satuan|unit|ket\.?|keterangan)$/;
  return lower.every((c) => headerKeywords.test(c));
}

function tryParseStructuredRow(line: string): ParsedOrderItem | null {
  // Handle Excel/CSV tab-separated or pipe-separated rows cleanly before general splitting
  const delimiter = line.includes('\t') ? '\t' : line.includes('|') ? '|' : null;
  if (!delimiter) return null;

  const cells = line
    .split(delimiter)
    .map((c) => normalizeSpaces(c))
    .filter((c) => c.length > 0);
  if (cells.length < 2) return null;
  if (isTabularHeaderRow(cells)) return { name: '', qty: '' };

  // Drop leading row index like "1" or "1."
  let startIdx = 0;
  if (/^\d{1,3}[.)]?$/.test(cells[0]) && cells.length >= 2) {
    startIdx = 1;
  }
  const meaningful = cells.slice(startIdx);
  if (meaningful.length === 0) return null;
  if (meaningful.length === 1) {
    return extractInlineQty(meaningful[0]).item;
  }

  // Case: [QTY, PRODUCT] or [QTY, UNIT, PRODUCT]
  if (isPureQtyToken(meaningful[0]) && !isPureQtyToken(meaningful[1])) {
    const qtyVal = normalizeQtyFormat(meaningful[0]);
    const rest = meaningful.slice(1).join(' ');
    return { name: rest, qty: qtyVal };
  }
  if (
    /^\d+(?:[.,]\d+)?$/.test(meaningful[0]) &&
    UNIT_ONLY_RE.test(meaningful[1]) &&
    meaningful.length >= 3
  ) {
    return {
      name: meaningful.slice(2).join(' '),
      qty: normalizeQtyFormat(`${meaningful[0]} ${meaningful[1]}`),
    };
  }

  // Case: [PRODUCT, QTY] or [PRODUCT, QTY, UNIT]
  if (meaningful.length === 2 && isPureQtyToken(meaningful[1])) {
    return {
      name: meaningful[0],
      qty: normalizeQtyFormat(meaningful[1]),
    };
  }
  if (
    meaningful.length === 3 &&
    /^\d+(?:[.,]\d+)?$/.test(meaningful[1]) &&
    UNIT_ONLY_RE.test(meaningful[2])
  ) {
    return {
      name: meaningful[0],
      qty: normalizeQtyFormat(`${meaningful[1]} ${meaningful[2]}`),
    };
  }

  // Fallback: e.g. [PRODUCT, UNIT, QTY]
  if (
    meaningful.length === 3 &&
    UNIT_ONLY_RE.test(meaningful[1]) &&
    /^\d+(?:[.,]\d+)?$/.test(meaningful[2])
  ) {
    return {
      name: meaningful[0],
      qty: normalizeQtyFormat(`${meaningful[2]} ${meaningful[1]}`),
    };
  }

  return null;
}

function splitMergedChunk(chunk: string): string[] {
  let text = normalizeSpaces(chunk);
  if (!text) return [];

  // Strip casual Indonesian lead-in phrases on the same line
  text = text.replace(
    /^(?:tolong|mohon|minta\s+tolong)?\s*(?:siapkan|kirim(?:kan)?|order|pesan|ambilkan|butuh)\s*(?:kan)?\s*[:\-]?\s+(?=(?:\d|[A-Za-z]))/i,
    ''
  );

  // Protect "product, 2 box" (ONLY when followed by end-of-line or another separator, NOT "3x NextProduct" / "2 fls NextProduct")
  text = text.replace(COMMA_QTY_GUARD_RE, ' ');

  // 1. Insert line breaks before embedded numbering like " 2. ", " 3) "
  text = text.replace(/\s+(?=\d{1,3}[.)]\s+[A-Za-z0-9])/g, '\n');

  // 2. Insert breaks on explicit bullet/pipe/semicolon/tab separators
  text = text
    .replace(/\t+/g, '\n')
    .replace(/\s*[;•●▪▫▸►]\s*/g, '\n')
    // Split on "|" only when NOT just separating a single product and its qty
    .replace(/\s*\|\s*/g, (m, offset, full) => {
      const before = full.slice(0, offset).trim();
      const after = full.slice(offset + m.length).trim();
      if (isPureQtyToken(before) || isPureQtyToken(after)) return ' ';
      return '\n';
    })
    // Split on " - " / " – " / " — "
    .replace(/\s+[-–—]\s+(?=[A-Za-z0-9])/g, (match, offset, full) => {
      const before = full.slice(0, offset).trim();
      const after = full.slice(offset + match.length).trim();
      // Keep "Item - 2 box" OR "2 box - Item" intact
      if (isPureQtyToken(after) || isPureQtyToken(before)) return ' ';
      if (/\b(?:no|kode|ref)\s*$/i.test(before)) return match;
      return '\n';
    });

  // 3. Split on commas that are NOT decimal numbers like "1,5"
  text = text.replace(/,(?!\d)/g, '\n');

  // 4. Split on " + " / " & " / Indonesian conjunctions " dan ", " sama ", " serta "
  //    when separating distinct products (each side >= 3 chars)
  text = text.replace(/\s+(?:\+|&|dan|sama|serta)\s+(?=(?:\d+\s*(?:[A-Za-z]+)|[A-Za-z]{3,}))/gi, (m, offset, full) => {
    const before = full.slice(0, offset).trim();
    const after = full.slice(offset + m.length).trim();
    // Avoid splitting vitamin combos like "B1 dan B6" or "C + Zinc"
    if (/^[A-Z]?\d{1,2}$/i.test(before.split(/\s+/).pop() || '') && /^[A-Z]?\d{1,2}\b/i.test(after)) {
      return m;
    }
    return '\n';
  });

  const firstPass = text
    .split(/\n+/)
    .map((s) =>
      normalizeSpaces(s)
        .replace(/^\d{1,3}\s*[.)]\s+/, '')
        .replace(/^[-–—*+•●▪▫]\s+/, '')
    )
    .filter(Boolean);
  const finalParts: string[] = [];

  for (const part of firstPass) {
    // Decide whether this glued chunk uses LEADING qty ("2 box A 3 strip B")
    // or TRAILING qty ("A 2 box B 3 strip")
    const startsWithQtyUnit = STARTS_WITH_QTY_UNIT_RE.test(part);

    let afterUnitSplit = part;
    if (startsWithQtyUnit) {
      // Split right BEFORE each subsequent "<qty> <unit> <Product>"
      afterUnitSplit = part.replace(LEADING_GLUED_RE, (m, prevToken, offset, str) => {
        // Don't split if previous token is a stray separator or qty prefix
        if (/^(?:qty|jml|jumlah|isi|per|@|x|×)$/i.test(prevToken)) return m;
        const rest = str.slice(offset + m.length);
        if (/^\d+(?:[.,]\d+)?\s*(?:isi|per|@)\b/i.test(rest)) return m;
        return `${prevToken}\n`;
      });
    } else {
      afterUnitSplit = part.replace(UNIT_BOUNDARY_RE, (m, g1, offset, str) => {
        const rest = str.slice(offset + m.length);
        if (/^(?:isi|per|@|dari|untuk|yg|yang|no|exp|ed|batch|warna|ukuran|size|rasa|varian|dan)\b/i.test(rest)) {
          return m;
        }
        return `${g1}\n`;
      });
    }

    afterUnitSplit = afterUnitSplit
      .replace(X_BOUNDARY_RE, (m, g1, offset, str) => {
        const rest = str.slice(offset + m.length);
        if (UNIT_WORD_START_RE.test(rest)) return m;
        // If string STARTS with "x2 Paracetamol", keep x2 attached to Paracetamol
        if (offset === 0) return m;
        return `${g1}\n`;
      })
      .replace(REVERSE_X_BOUNDARY_RE, (m, g1, offset, str) => {
        const rest = str.slice(offset + m.length);
        if (UNIT_WORD_START_RE.test(rest)) return m;
        if (offset === 0) return m;
        return `${g1}\n`;
      })
      .replace(PAREN_BOUNDARY_RE, (m, g1, offset) => {
        if (offset === 0) return m;
        return `${g1}\n`;
      });

    const subLines = afterUnitSplit.split(/\n+/).map(normalizeSpaces).filter(Boolean);
    for (const sub of subLines) {
      // Remove orphan list numbering prefix like "1. " or "2) " (DO NOT strip "2 box "!)
      const cleaned = sub
        .replace(/^\d{1,3}\s*[.)]\s+/, '')
        .replace(/^[-–—*+•●▪▫]\s+/, '')
        .replace(/^[,;:|/]+|[,;:|/]+$/g, '')
        .trim();
      if (cleaned) finalParts.push(cleaned);
    }
  }

  return finalParts;
}

interface QtyExtractionResult {
  item: ParsedOrderItem;
  position: 'leading' | 'trailing' | 'none';
}

function extractInlineQty(rawLine: string): QtyExtractionResult {
  const text = normalizeSpaces(rawLine)
    .replace(/^\d{1,3}\s*[.)]\s+/, '')
    .replace(/^[-–—*+•]\s+/, '')
    .trim();

  if (!text) return { item: { name: '', qty: '' }, position: 'none' };

  // === LEADING QTY PATTERNS (Qty di awal) ===

  // L1: "[2 box] Paracetamol 500mg" or "(3 pcs) Vitamin C" or "(5) Masker"
  let m = text.match(/^(?:\(\s*(\d+(?:[.,]\d+)?(?:\s*[A-Za-z]{1,12})?)\s*\)|\[\s*(\d+(?:[.,]\d+)?(?:\s*[A-Za-z]{1,12})?)\s*\])\s+(.+)$/);
  if (m && m[3].trim().length >= 2) {
    const rawQ = m[1] || m[2];
    const unitPart = (rawQ.match(/[A-Za-z]+/)?.[0] || '').trim();
    if (!unitPart || !STRENGTH_UNITS_RE.test(unitPart)) {
      return {
        item: { name: m[3].trim(), qty: normalizeQtyFormat(rawQ) },
        position: 'leading',
      };
    }
  }

  // L2: "qty 2 box Paracetamol" / "jumlah: 5 pcs Masker" / "jml 3 Betadine"
  m = text.match(LEADING_QTY_WORD_RE);
  if (m && m[2].trim().length >= 2) {
    return {
      item: { name: m[2].trim(), qty: normalizeQtyFormat(m[1]) },
      position: 'leading',
    };
  }

  // L3: "x5 botol Vitamin C" / "5x box Paracetamol"
  m = text.match(LEADING_X_UNIT_RE);
  if (m && m[4].trim().length >= 2) {
    const qtyNum = m[1] || m[2];
    return {
      item: { name: m[4].trim(), qty: normalizeQtyFormat(`${qtyNum} ${m[3]}`) },
      position: 'leading',
    };
  }

  // L4: "2 box Paracetamol 500mg" / "3 strip - Amoxicillin 500mg"
  m = text.match(LEADING_UNIT_RE);
  if (m && m[2].trim().length >= 2) {
    return {
      item: { name: m[2].trim(), qty: normalizeQtyFormat(m[1]) },
      position: 'leading',
    };
  }

  // L5: "3x Paracetamol 500mg" / "x3 Paracetamol 500mg"
  m = text.match(/^(?:(\d+(?:[.,]\d+)?)\s*(?:x|×)|(?:x|×)\s*(\d+(?:[.,]\d+)?))\s+(.+)$/i);
  if (m && m[3].trim().length >= 2) {
    const num = m[1] || m[2];
    return {
      item: { name: m[3].trim(), qty: normalizeQtyFormat(`${num}x`) },
      position: 'leading',
    };
  }

  // L6: "2 - Masker Medis" or "5 Masker Medis 3 ply" (bare leading qty — guard against product starting with number like "3M Tegaderm" or "2nd skin")
  m = text.match(/^(\d{1,4})\s*[-–—]\s+([A-Za-z].+)$/);
  if (m && m[2].trim().length >= 2) {
    return {
      item: { name: m[2].trim(), qty: m[1] },
      position: 'leading',
    };
  }
  m = text.match(/^(\d{1,4})\s+([A-Za-z]{2,}.*)$/);
  if (m && !/^(?:ml|mg|mcg|cc|gr|g|kg|ltr|l|cm|mm|m|ply|in|inch)\b/i.test(m[2])) {
    return {
      item: { name: m[2].trim(), qty: m[1] },
      position: 'leading',
    };
  }

  // === TRAILING QTY PATTERNS (Qty di akhir) ===

  // T1: trailing "qty 5 box" / "= 2 box" / ": 3 pcs"
  m = text.match(
    /^(.*?)\s*(?:[=:]|\b(?:qty|jml|jumlah)\s*[:=]?)\s*(\d+(?:[.,]\d+)?(?:\s*[A-Za-z]{1,12})?)$/i
  );
  if (m && m[1].trim().length >= 2) {
    const unitPart = (m[2].match(/[A-Za-z]+/)?.[0] || '').trim();
    if (!unitPart || !STRENGTH_UNITS_RE.test(unitPart)) {
      return {
        item: { name: m[1].trim().replace(/[-:,]+$/, '').trim(), qty: normalizeQtyFormat(m[2]) },
        position: 'trailing',
      };
    }
  }

  // T2: trailing "(2 box)" / "[3 pcs]" / "(4)"
  m = text.match(
    /^(.*?)\s*(?:\(\s*(\d+(?:[.,]\d+)?(?:\s*[A-Za-z]{1,12})?)\s*\)|\[\s*(\d+(?:[.,]\d+)?(?:\s*[A-Za-z]{1,12})?)\s*\])$/
  );
  if (m && m[1].trim().length >= 2) {
    const rawQ = m[2] || m[3];
    const unitPart = (rawQ.match(/[A-Za-z]+/)?.[0] || '').trim();
    if (!unitPart || !STRENGTH_UNITS_RE.test(unitPart)) {
      return {
        item: { name: m[1].trim(), qty: normalizeQtyFormat(rawQ) },
        position: 'trailing',
      };
    }
  }

  // T3: trailing "x5 botol" / "5x box"
  m = text.match(TRAILING_X_UNIT_RE);
  if (m && m[1].trim().length >= 2) {
    const qtyNum = m[2] || m[3];
    return {
      item: {
        name: m[1].trim().replace(/[-:,]+$/, '').trim(),
        qty: normalizeQtyFormat(`${qtyNum} ${m[4]}`),
      },
      position: 'trailing',
    };
  }

  // T4: trailing "2 box" / "10 strip" / "1 botol"
  m = text.match(TRAILING_UNIT_RE);
  if (m && m[1].trim().length >= 2) {
    return {
      item: {
        name: m[1].trim().replace(/[-:,]+$/, '').trim(),
        qty: normalizeQtyFormat(m[2]),
      },
      position: 'trailing',
    };
  }

  // T5: trailing "x2" / "x 5" / "2x"
  m = text.match(/^(.*?)\s+(?:x|×)\s*(\d+(?:[.,]\d+)?)$/i);
  if (m && m[1].trim().length >= 2) {
    return {
      item: { name: m[1].trim().replace(/[-:,]+$/, '').trim(), qty: normalizeQtyFormat(`${m[2]}x`) },
      position: 'trailing',
    };
  }
  m = text.match(/^(.*?)\s+(\d+(?:[.,]\d+)?)\s*(?:x|×)$/i);
  if (m && m[1].trim().length >= 2) {
    return {
      item: { name: m[1].trim().replace(/[-:,]+$/, '').trim(), qty: normalizeQtyFormat(`${m[2]}x`) },
      position: 'trailing',
    };
  }

  // T6: trailing bare integer qty when line has letters and number isn't a known drug code/dosage
  m = text.match(/^(.*[A-Za-z%]+)\s*[-–—]?\s*(\d{1,4})$/);
  if (m) {
    const base = m[1].trim().replace(/[-:,]+$/, '').trim();
    const num = m[2];
    const lastWord = base.split(/\s+/).pop() || '';
    if (
      !/^(vit|vitamin|b|d|no|kode|tipe|type|grade|size|ukuran|level|seri|series|vol|tab|box|set|kel|paket)$/i.test(
        lastWord
      )
    ) {
      return { item: { name: base, qty: num }, position: 'trailing' };
    }
  }

  return { item: { name: text, qty: '' }, position: 'none' };
}

export function parseMessyOrderInput(
  rawText: string,
  options?: {
    caseMode?: OrderTextCaseMode;
    mergeDuplicates?: boolean;
  }
): ParsedOrderResult {
  const caseMode = options?.caseMode ?? 'original';
  const mergeDuplicates = options?.mergeDuplicates ?? false;

  const detectedMeta: ParsedOrderResult['detectedMeta'] = {};
  const structuredItems: ParsedOrderItem[] = [];
  const productLines: string[] = [];

  const normalizedRaw = String(rawText || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const rawLines = normalizedRaw.split('\n');

  for (const originalLine of rawLines) {
    const stripped = stripWaPrefixAndEmojis(originalLine);
    if (!stripped) continue;

    // Detect one or multiple inline metadata headers on the same line
    let matchedAnyMeta = false;
    if (
      META_KEY_START_RE.test(stripped) ||
      /^(tanggal|tgl|date)\s+\d{1,2}[\/.-]\d{1,2}[\/.-]\d{2,4}\b/i.test(stripped) ||
      /^(tanggal|tgl|date)\s+\d{4}[\/.-]\d{1,2}[\/.-]\d{1,2}\b/i.test(stripped)
    ) {
      META_PAIR_RE.lastIndex = 0;
      const pairs = Array.from(stripped.matchAll(META_PAIR_RE));
      for (const pair of pairs) {
        const key = pair[1].toLowerCase().replace(/\s+/g, ' ');
        const val = normalizeSpaces(pair[2]).replace(/[|;,]+$/, '').trim();
        if (key === 'tanggal' || key === 'tgl' || key === 'date') {
          const iso = parseFlexibleDate(val);
          if (iso) {
            detectedMeta.date = iso;
            matchedAnyMeta = true;
          }
        } else if (
          key === 'konsumen' ||
          key === 'customer' ||
          key === 'pemesan' ||
          key === 'klinik' ||
          key === 'apotek' ||
          key === 'toko' ||
          key === 'nama konsumen' ||
          key === 'nama pemesan'
        ) {
          if (val) {
            detectedMeta.consumer = val;
            matchedAnyMeta = true;
          }
        } else if (key === 'leader') {
          if (val) {
            detectedMeta.leader = val;
            matchedAnyMeta = true;
          }
        } else if (key === 'dispen' || key === 'dispensing') {
          if (val) {
            detectedMeta.dispen = val;
            matchedAnyMeta = true;
          }
        } else if (key === 'packaging' || key === 'packing') {
          if (val) {
            detectedMeta.packaging = val;
            matchedAnyMeta = true;
          }
        } else if (key === 'qc') {
          if (val) {
            detectedMeta.qc = val;
            matchedAnyMeta = true;
          }
        } else if (key === 'delivery' || key === 'kurir' || key === 'driver') {
          if (val) {
            detectedMeta.delivery = val;
            matchedAnyMeta = true;
          }
        } else if (key === 'catatan' || key === 'note' || key === 'notes' || key === 'ket' || key === 'keterangan') {
          if (val) {
            detectedMeta.notes = detectedMeta.notes ? `${detectedMeta.notes}; ${val}` : val;
            matchedAnyMeta = true;
          }
        }
      }
      if (matchedAnyMeta) continue;
    }

    // Skip greeting / noise header lines & pure dividers
    if (NOISE_LINE_RE.test(stripped)) continue;
    if (/^[\-=*_~.]{3,}$/.test(stripped)) continue;

    // Normalize Indonesian number words ("dua box" -> "2 box")
    const wordNormalized = normalizeIndonesianNumberWords(stripped);

    // Check if the line is a clean Excel/CSV/pipe row first
    const structured = tryParseStructuredRow(wordNormalized);
    if (structured) {
      if (structured.name) structuredItems.push(structured);
      continue;
    }

    // Split messy/concatenated chunks
    const splitItems = splitMergedChunk(wordNormalized);
    for (const part of splitItems) {
      if (NOISE_LINE_RE.test(part)) continue;
      if (/^[\-=*_~.]{2,}$/.test(part)) continue;
      productLines.push(part);
    }
  }

  let leadingQtyCount = 0;
  let trailingQtyCount = 0;

  // Combine structured rows + smart-parsed lines, also merging any orphan qty-only token back to previous item
  const rawParsed: ParsedOrderItem[] = [];
  for (const sItem of structuredItems) {
    rawParsed.push({
      name: sItem.name,
      qty: normalizeQtyFormat(sItem.qty),
    });
  }
  for (const line of productLines) {
    if (isPureQtyToken(line) && rawParsed.length > 0 && !rawParsed[rawParsed.length - 1].qty) {
      rawParsed[rawParsed.length - 1].qty = normalizeQtyFormat(line);
      trailingQtyCount += 1;
      continue;
    }
    const extracted = extractInlineQty(line);
    if (extracted.position === 'leading') leadingQtyCount += 1;
    if (extracted.position === 'trailing') trailingQtyCount += 1;
    rawParsed.push(extracted.item);
  }

  let parsedItems: ParsedOrderItem[] = rawParsed
    .map((item) => ({
      name: applyTextCase(
        item.name.replace(/\s+(?:ya|yg|yaa|dong|kak|min|nih|aja|saja)\.?$/i, '').trim(),
        caseMode
      ),
      qty: normalizeSpaces(item.qty),
    }))
    .filter((item) => item.name.length > 0 && /[A-Za-z0-9]/.test(item.name));

  let mergedCount = 0;
  if (mergeDuplicates && parsedItems.length > 1) {
    const map = new Map<string, ParsedOrderItem>();
    for (const item of parsedItems) {
      const key = item.name.toLowerCase().replace(/\s+/g, ' ');
      const existing = map.get(key);
      if (!existing) {
        map.set(key, { ...item });
      } else {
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
    }
    parsedItems = Array.from(map.values());
  }

  const metaDetectedCount = Object.keys(detectedMeta).length;
  const parts: string[] = [`${parsedItems.length} produk dirapihkan`];
  if (metaDetectedCount > 0) parts.push(`${metaDetectedCount} info header terdeteksi`);
  if (leadingQtyCount > 0 && trailingQtyCount > 0) {
    parts.push('qty awal & akhir diseragamkan');
  } else if (leadingQtyCount > 0) {
    parts.push(`${leadingQtyCount} qty awal dipindah ke kolom QTY`);
  }
  if (mergedCount > 0) parts.push(`${mergedCount} duplikat digabung`);

  return {
    items: parsedItems,
    detectedMeta,
    cleanedSummary: parts.join(' · '),
    stats: {
      leadingQtyCount,
      trailingQtyCount,
      mergedCount,
    },
  };
}

export function formatItemsToCleanText(items: ParsedOrderItem[]): string {
  return items
    .map((item, idx) =>
      item.qty ? `${idx + 1}. ${item.name} (${item.qty})` : `${idx + 1}. ${item.name}`
    )
    .join('\n');
}
