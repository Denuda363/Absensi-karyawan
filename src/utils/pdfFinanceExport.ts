import { jsPDF } from 'jspdf';
import {
  CompanyProfile,
  FinanceCategory,
  FinanceTransaction,
  FinanceWorkspaceId,
} from '../types';

export interface FinancePdfCategoryRow {
  id: string;
  name: string;
  description: string;
  cash: number;
  transfer: number;
  count: number;
  total: number;
  pct: number;
}

export interface ExportFinancePdfParams {
  companyName?: string;
  companyProfile?: CompanyProfile;
  workspaceLabel: string;
  includeWorkspaceColumn?: boolean;
  getWorkspaceLabel?: (id: FinanceWorkspaceId) => string;
  periodLabel: string;
  fileSlug: string;
  filterSummary?: string;
  metrics: {
    incomeCash: number;
    incomeTransfer: number;
    totalIncome: number;
    expenseCash: number;
    expenseTransfer: number;
    totalExpense: number;
    netBalance: number;
    totalCashBalance: number;
    totalBankBalance: number;
  };
  categories: FinanceCategory[];
  incomeCategories: FinancePdfCategoryRow[];
  expenseCategories: FinancePdfCategoryRow[];
  transactions: FinanceTransaction[];
}

function formatIdr(amount: number): string {
  const isNeg = amount < 0;
  const abs = Math.round(Math.abs(amount || 0));
  const formatted = abs.toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return isNeg ? `-Rp ${formatted}` : `Rp ${formatted}`;
}

function formatSignedIdr(amount: number): string {
  if (amount > 0) return `+${formatIdr(amount)}`;
  return formatIdr(amount);
}

function formatExportTimestamp(): string {
  try {
    return new Date().toLocaleString('id-ID', {
      day: '2-digit',
      month: 'long',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return new Date().toISOString().slice(0, 16).replace('T', ' ');
  }
}

function sanitizeFilename(input: string): string {
  return input
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
}

function buildFallbackCategories(
  categories: FinanceCategory[],
  transactions: FinanceTransaction[],
  kind: 'pendapatan' | 'pengeluaran'
): FinancePdfCategoryRow[] {
  const baseTotal = transactions
    .filter((tx) => tx.type === kind)
    .reduce((sum, tx) => sum + tx.amount, 0);

  const map = new Map<
    string,
    { id: string; name: string; description: string; cash: number; transfer: number; count: number }
  >();
  for (const c of categories) {
    if (c.type !== kind) continue;
    map.set(c.id, {
      id: c.id,
      name: c.name,
      description: c.description || '',
      cash: 0,
      transfer: 0,
      count: 0,
    });
  }
  for (const tx of transactions) {
    if (tx.type !== kind) continue;
    const existing = map.get(tx.categoryId) || {
      id: tx.categoryId,
      name: tx.categoryName,
      description: '',
      cash: 0,
      transfer: 0,
      count: 0,
    };
    if (tx.method === 'cash') existing.cash += tx.amount;
    else existing.transfer += tx.amount;
    existing.count += 1;
    map.set(tx.categoryId, existing);
  }
  return Array.from(map.values())
    .map((item) => {
      const total = item.cash + item.transfer;
      return {
        ...item,
        total,
        pct: baseTotal > 0 ? Math.round((total / baseTotal) * 1000) / 10 : 0,
      };
    })
    .sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));
}

interface PdfTableColumn {
  label: string;
  width: number;
  align?: 'left' | 'right' | 'center';
}

export async function exportFinanceToPdf(params: ExportFinancePdfParams): Promise<void> {
  const {
    companyName = 'Perusahaan',
    companyProfile,
    workspaceLabel,
    includeWorkspaceColumn = false,
    getWorkspaceLabel,
    periodLabel,
    fileSlug,
    filterSummary,
    metrics,
    categories,
    transactions,
  } = params;

  const incomeCategories =
    params.incomeCategories.length > 0
      ? params.incomeCategories
      : buildFallbackCategories(categories, transactions, 'pendapatan');
  const expenseCategories =
    params.expenseCategories.length > 0
      ? params.expenseCategories
      : buildFallbackCategories(categories, transactions, 'pengeluaran');

  // Landscape A4: 297 x 210 mm
  const doc = new jsPDF({
    orientation: 'landscape',
    unit: 'mm',
    format: 'a4',
    compress: true,
  });

  const pageWidth = doc.internal.pageSize.getWidth(); // 297
  const pageHeight = doc.internal.pageSize.getHeight(); // 210
  const marginX = 12;
  const marginTop = 12;
  const marginBottom = 14;
  const contentWidth = pageWidth - marginX * 2; // 273 mm

  let cursorY = marginTop;

  const drawContinuationHeader = () => {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(30, 41, 59);
    doc.text(`${companyName.toUpperCase()} — Laporan Keuangan (${workspaceLabel})`, marginX, 9.5);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(100, 116, 139);
    doc.text(`Periode: ${periodLabel}`, pageWidth - marginX, 9.5, { align: 'right' });
    doc.setDrawColor(226, 232, 240);
    doc.setLineWidth(0.3);
    doc.line(marginX, 11.5, pageWidth - marginX, 11.5);
    cursorY = 16;
  };

  const ensureSpace = (neededHeight: number, onNewPage?: () => void) => {
    if (cursorY + neededHeight > pageHeight - marginBottom) {
      doc.addPage();
      drawContinuationHeader();
      onNewPage?.();
    }
  };

  // =========================================================================
  // 1. HEADER BANNER
  // =========================================================================
  doc.setFillColor(15, 23, 42); // slate-900
  doc.rect(marginX, cursorY, contentWidth, 22, 'F');

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14);
  doc.text('LAPORAN KEUANGAN PERUSAHAAN', marginX + 5, cursorY + 8);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(226, 232, 240);
  const subtitleParts = [companyName, companyProfile?.address?.trim()].filter(Boolean);
  doc.text(subtitleParts.join(' · ').slice(0, 115), marginX + 5, cursorY + 13.5);

  const contactParts = [
    companyProfile?.phone ? `Telp: ${companyProfile.phone}` : '',
    companyProfile?.email ? `Email: ${companyProfile.email}` : '',
  ].filter(Boolean);
  if (contactParts.length > 0) {
    doc.setFontSize(7.5);
    doc.setTextColor(148, 163, 184);
    doc.text(contactParts.join('  |  '), marginX + 5, cursorY + 18.2);
  }

  // Right metadata block inside header
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.text(periodLabel, pageWidth - marginX - 5, cursorY + 8, { align: 'right' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(203, 213, 225);
  doc.text(`Buku: ${workspaceLabel}`, pageWidth - marginX - 5, cursorY + 13.2, { align: 'right' });
  doc.setFontSize(7.2);
  doc.setTextColor(148, 163, 184);
  doc.text(`Diekspor: ${formatExportTimestamp()}`, pageWidth - marginX - 5, cursorY + 18.2, {
    align: 'right',
  });

  cursorY += 26;

  if (filterSummary) {
    doc.setFillColor(239, 246, 255);
    doc.setDrawColor(191, 219, 254);
    doc.setLineWidth(0.25);
    const wrappedFilter = doc.splitTextToSize(`Filter aktif: ${filterSummary}`, contentWidth - 8);
    const filterBoxH = Math.max(6.5, wrappedFilter.length * 3.8 + 3);
    doc.rect(marginX, cursorY, contentWidth, filterBoxH, 'FD');
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.8);
    doc.setTextColor(30, 64, 175);
    doc.text(wrappedFilter, marginX + 4, cursorY + 4.3);
    cursorY += filterBoxH + 3.5;
  }

  // =========================================================================
  // 2. KPI SUMMARY STRIP (4 cards)
  // =========================================================================
  const cardGap = 3.5;
  const cardWidth = (contentWidth - cardGap * 3) / 4;
  const cardHeight = 19;

  const kpiCards = [
    {
      label: 'TOTAL PENDAPATAN (PERIODE)',
      value: formatIdr(metrics.totalIncome),
      sub: `Cash ${formatIdr(metrics.incomeCash)}  ·  Transfer ${formatIdr(metrics.incomeTransfer)}`,
      bg: [236, 253, 245] as [number, number, number],
      border: [167, 243, 208] as [number, number, number],
      labelColor: [6, 95, 70] as [number, number, number],
      valueColor: [4, 120, 87] as [number, number, number],
    },
    {
      label: 'TOTAL PENGELUARAN (PERIODE)',
      value: formatIdr(metrics.totalExpense),
      sub: `Cash ${formatIdr(metrics.expenseCash)}  ·  Transfer ${formatIdr(metrics.expenseTransfer)}`,
      bg: [254, 242, 242] as [number, number, number],
      border: [254, 202, 202] as [number, number, number],
      labelColor: [153, 27, 27] as [number, number, number],
      valueColor: [185, 28, 28] as [number, number, number],
    },
    {
      label: 'ARUS KAS BERSIH (PERIODE)',
      value: formatSignedIdr(metrics.netBalance),
      sub: `${transactions.length} transaksi pada rincian laporan`,
      bg: [248, 250, 252] as [number, number, number],
      border: [203, 213, 225] as [number, number, number],
      labelColor: [51, 65, 85] as [number, number, number],
      valueColor:
        metrics.netBalance >= 0
          ? ([4, 120, 87] as [number, number, number])
          : ([185, 28, 28] as [number, number, number]),
    },
    {
      label: 'TOTAL SALDO KAS & REKENING',
      value: formatIdr(metrics.totalCashBalance + metrics.totalBankBalance),
      sub: `Kas ${formatIdr(metrics.totalCashBalance)}  ·  Bank ${formatIdr(metrics.totalBankBalance)}`,
      bg: [239, 246, 255] as [number, number, number],
      border: [191, 219, 254] as [number, number, number],
      labelColor: [30, 64, 175] as [number, number, number],
      valueColor: [29, 78, 216] as [number, number, number],
    },
  ];

  kpiCards.forEach((card, idx) => {
    const x = marginX + idx * (cardWidth + cardGap);
    doc.setFillColor(...card.bg);
    doc.setDrawColor(...card.border);
    doc.setLineWidth(0.3);
    doc.rect(x, cursorY, cardWidth, cardHeight, 'FD');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.6);
    doc.setTextColor(...card.labelColor);
    doc.text(card.label, x + 3.2, cursorY + 4.8);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.setTextColor(...card.valueColor);
    doc.text(card.value, x + 3.2, cursorY + 11.4);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.5);
    doc.setTextColor(71, 85, 105);
    const subLines = doc.splitTextToSize(card.sub, cardWidth - 6);
    doc.text(subLines[0] || '', x + 3.2, cursorY + 16);
  });

  cursorY += cardHeight + 6;

  // =========================================================================
  // HELPER: DRAW TABLE
  // =========================================================================
  const drawSectionTitle = (
    title: string,
    accent: [number, number, number],
    rightText?: string
  ) => {
    ensureSpace(14);
    doc.setFillColor(...accent);
    doc.rect(marginX, cursorY, 2.2, 5.5, 'F');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.setTextColor(15, 23, 42);
    doc.text(title, marginX + 4, cursorY + 4.1);

    if (rightText) {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.2);
      doc.setTextColor(...accent);
      doc.text(rightText, pageWidth - marginX, cursorY + 4.1, { align: 'right' });
    }
    cursorY += 7.2;
  };

  const drawTableHeader = (
    columns: PdfTableColumn[],
    headerBg: [number, number, number]
  ) => {
    const h = 7;
    doc.setFillColor(...headerBg);
    doc.setDrawColor(203, 213, 225);
    doc.setLineWidth(0.2);
    doc.rect(marginX, cursorY, contentWidth, h, 'FD');

    let x = marginX;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.2);
    doc.setTextColor(255, 255, 255);
    for (const col of columns) {
      const tx =
        col.align === 'right'
          ? x + col.width - 2
          : col.align === 'center'
            ? x + col.width / 2
            : x + 2;
      doc.text(col.label, tx, cursorY + 4.6, { align: col.align || 'left' });
      x += col.width;
    }
    cursorY += h;
  };

  const renderCategoryTable = (
    title: string,
    rows: FinancePdfCategoryRow[],
    accent: [number, number, number],
    headerBg: [number, number, number],
    subtotalBg: [number, number, number],
    totalAmount: number,
    totalCash: number,
    totalTransfer: number
  ) => {
    // Sum widths = 273 mm
    const columns: PdfTableColumn[] = [
      { label: 'No', width: 9, align: 'center' },
      { label: 'Kategori', width: 52, align: 'left' },
      { label: 'Keterangan Kategori', width: 82, align: 'left' },
      { label: 'Cash', width: 31, align: 'right' },
      { label: 'Transfer', width: 31, align: 'right' },
      { label: 'Entri', width: 14, align: 'center' },
      { label: 'Total Nominal', width: 36, align: 'right' },
      { label: '%', width: 18, align: 'right' },
    ];

    drawSectionTitle(title, accent, `Subtotal: ${formatIdr(totalAmount)}`);
    drawTableHeader(columns, headerBg);

    if (rows.length === 0) {
      doc.setFillColor(255, 255, 255);
      doc.setDrawColor(226, 232, 240);
      doc.rect(marginX, cursorY, contentWidth, 7.5, 'FD');
      doc.setFont('helvetica', 'italic');
      doc.setFontSize(7.5);
      doc.setTextColor(100, 116, 139);
      doc.text('Belum ada kategori tercatat.', marginX + contentWidth / 2, cursorY + 4.8, {
        align: 'center',
      });
      cursorY += 10.5;
      return;
    }

    const lineHeight = 3.5;
    let totalCount = 0;

    rows.forEach((cat, idx) => {
      totalCount += cat.count;
      const descText = cat.description?.trim() ? cat.description.trim() : '-';
      doc.setFontSize(7.2);
      const nameLines = doc.splitTextToSize(cat.name || '-', columns[1].width - 4);
      const descLines = doc.splitTextToSize(descText, columns[2].width - 4);
      const maxLines = Math.max(1, nameLines.length, descLines.length);
      const rowH = Math.max(6.2, maxLines * lineHeight + 2.6);

      ensureSpace(rowH, () => {
        drawTableHeader(columns, headerBg);
      });

      if (idx % 2 === 1) {
        doc.setFillColor(248, 250, 252);
      } else {
        doc.setFillColor(255, 255, 255);
      }
      doc.setDrawColor(226, 232, 240);
      doc.setLineWidth(0.15);
      doc.rect(marginX, cursorY, contentWidth, rowH, 'FD');

      let x = marginX;
      const topY = cursorY + 4.1;

      // No
      doc.setFont('helvetica', 'normal');
      doc.setTextColor(100, 116, 139);
      doc.text(String(idx + 1), x + columns[0].width / 2, topY, { align: 'center' });
      x += columns[0].width;

      // Kategori
      doc.setFont('helvetica', 'bold');
      doc.setTextColor(15, 23, 42);
      doc.text(nameLines, x + 2, topY);
      x += columns[1].width;

      // Keterangan Kategori
      doc.setFont('helvetica', cat.description?.trim() ? 'normal' : 'italic');
      doc.setTextColor(
        cat.description?.trim() ? 51 : 148,
        cat.description?.trim() ? 65 : 163,
        cat.description?.trim() ? 85 : 184
      );
      doc.text(descLines, x + 2, topY);
      x += columns[2].width;

      // Cash
      doc.setFont('helvetica', 'normal');
      doc.setTextColor(51, 65, 85);
      doc.text(formatIdr(cat.cash), x + columns[3].width - 2, topY, { align: 'right' });
      x += columns[3].width;

      // Transfer
      doc.text(formatIdr(cat.transfer), x + columns[4].width - 2, topY, { align: 'right' });
      x += columns[4].width;

      // Entri
      doc.text(String(cat.count), x + columns[5].width / 2, topY, { align: 'center' });
      x += columns[5].width;

      // Total Nominal
      doc.setFont('helvetica', 'bold');
      doc.setTextColor(...accent);
      doc.text(formatIdr(cat.total), x + columns[6].width - 2, topY, { align: 'right' });
      x += columns[6].width;

      // %
      doc.setFont('helvetica', 'normal');
      doc.setTextColor(71, 85, 105);
      doc.text(`${cat.pct.toFixed(1)}%`, x + columns[7].width - 2, topY, { align: 'right' });

      cursorY += rowH;
    });

    // Subtotal row
    ensureSpace(7.5);
    doc.setFillColor(...subtotalBg);
    doc.setDrawColor(203, 213, 225);
    doc.setLineWidth(0.25);
    doc.rect(marginX, cursorY, contentWidth, 6.8, 'FD');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.4);
    doc.setTextColor(15, 23, 42);
    const labelEndX = marginX + columns[0].width + columns[1].width + columns[2].width;
    doc.text('SUBTOTAL', labelEndX - 2, cursorY + 4.5, { align: 'right' });

    let sx = labelEndX;
    doc.text(formatIdr(totalCash), sx + columns[3].width - 2, cursorY + 4.5, { align: 'right' });
    sx += columns[3].width;
    doc.text(formatIdr(totalTransfer), sx + columns[4].width - 2, cursorY + 4.5, { align: 'right' });
    sx += columns[4].width;
    doc.text(String(totalCount), sx + columns[5].width / 2, cursorY + 4.5, { align: 'center' });
    sx += columns[5].width;
    doc.setTextColor(...accent);
    doc.text(formatIdr(totalAmount), sx + columns[6].width - 2, cursorY + 4.5, { align: 'right' });
    sx += columns[6].width;
    doc.setTextColor(15, 23, 42);
    doc.text(totalAmount > 0 ? '100.0%' : '0.0%', sx + columns[7].width - 2, cursorY + 4.5, {
      align: 'right',
    });

    cursorY += 12;
  };

  // =========================================================================
  // 3. KATEGORI PENDAPATAN & PENGELUARAN (DENGAN KETERANGAN)
  // =========================================================================
  const incSumCash = incomeCategories.reduce((s, c) => s + c.cash, 0);
  const incSumTransfer = incomeCategories.reduce((s, c) => s + c.transfer, 0);
  const incSumTotal = incomeCategories.reduce((s, c) => s + c.total, 0);

  renderCategoryTable(
    'A. Rekap Kategori Pendapatan',
    incomeCategories,
    [4, 120, 87], // emerald-700
    [6, 95, 70], // emerald-800
    [236, 253, 245], // emerald-50
    incSumTotal,
    incSumCash,
    incSumTransfer
  );

  const expSumCash = expenseCategories.reduce((s, c) => s + c.cash, 0);
  const expSumTransfer = expenseCategories.reduce((s, c) => s + c.transfer, 0);
  const expSumTotal = expenseCategories.reduce((s, c) => s + c.total, 0);

  renderCategoryTable(
    'B. Rekap Kategori Pengeluaran',
    expenseCategories,
    [185, 28, 28], // red-700
    [153, 27, 27], // red-800
    [254, 242, 242], // red-50
    expSumTotal,
    expSumCash,
    expSumTransfer
  );

  // =========================================================================
  // 4. RINCIAN TRANSAKSI
  // =========================================================================
  const sortedTxs = [...transactions].sort((a, b) => {
    if (a.type !== b.type) return a.type === 'pendapatan' ? -1 : 1;
    const dateCmp = b.date.localeCompare(a.date);
    if (dateCmp !== 0) return dateCmp;
    return a.categoryName.localeCompare(b.categoryName);
  });

  // Sum widths = 273 mm
  const txColumns: PdfTableColumn[] = includeWorkspaceColumn
    ? [
        { label: 'No', width: 9, align: 'center' },
        { label: 'Tanggal', width: 20, align: 'center' },
        { label: 'Buku', width: 20, align: 'left' },
        { label: 'Jenis / Metode', width: 26, align: 'left' },
        { label: 'Kategori', width: 37, align: 'left' },
        { label: 'Uraian / Keterangan', width: 73, align: 'left' },
        { label: 'Pihak / Akun / No. Bukti', width: 54, align: 'left' },
        { label: 'Nominal', width: 34, align: 'right' },
      ]
    : [
        { label: 'No', width: 9, align: 'center' },
        { label: 'Tanggal', width: 21, align: 'center' },
        { label: 'Jenis / Metode', width: 27, align: 'left' },
        { label: 'Kategori', width: 41, align: 'left' },
        { label: 'Uraian / Keterangan', width: 82, align: 'left' },
        { label: 'Pihak / Akun / No. Bukti', width: 59, align: 'left' },
        { label: 'Nominal', width: 34, align: 'right' },
      ];

  const txHeaderBg: [number, number, number] = [30, 41, 59]; // slate-800
  drawSectionTitle(
    `C. Rincian Transaksi Keuangan (${sortedTxs.length} entri)`,
    [30, 64, 175],
    `Arus Kas Bersih: ${formatSignedIdr(
      sortedTxs.reduce((s, t) => s + (t.type === 'pendapatan' ? t.amount : -t.amount), 0)
    )}`
  );
  drawTableHeader(txColumns, txHeaderBg);

  if (sortedTxs.length === 0) {
    doc.setFillColor(255, 255, 255);
    doc.setDrawColor(226, 232, 240);
    doc.rect(marginX, cursorY, contentWidth, 8, 'FD');
    doc.setFont('helvetica', 'italic');
    doc.setFontSize(7.5);
    doc.setTextColor(100, 116, 139);
    doc.text('Belum ada transaksi keuangan pada filter ini.', marginX + contentWidth / 2, cursorY + 5, {
      align: 'center',
    });
    cursorY += 10;
  } else {
    const lineH = 3.4;
    sortedTxs.forEach((tx, idx) => {
      const isIncome = tx.type === 'pendapatan';
      const typeMethodText = `${isIncome ? 'Masuk' : 'Keluar'} · ${
        tx.method === 'cash' ? 'Cash' : 'Transfer'
      }`;
      const uraianParts = [tx.title?.trim(), tx.notes?.trim() ? `Catatan: ${tx.notes.trim()}` : '']
        .filter(Boolean)
        .join('\n');
      const detailParts = [
        tx.counterparty?.trim(),
        tx.bankAccount?.trim(),
        tx.referenceNo?.trim() ? `Ref: ${tx.referenceNo.trim()}` : '',
      ]
        .filter(Boolean)
        .join(' · ');

      const colOffset = includeWorkspaceColumn ? 1 : 0;
      doc.setFontSize(6.9);
      const catLines = doc.splitTextToSize(tx.categoryName || '-', txColumns[3 + colOffset].width - 3.5);
      const uraianLines = doc.splitTextToSize(uraianParts || '-', txColumns[4 + colOffset].width - 3.5);
      const detailLines = doc.splitTextToSize(detailParts || '-', txColumns[5 + colOffset].width - 3.5);
      const maxLines = Math.max(1, catLines.length, uraianLines.length, detailLines.length);
      const rowH = Math.max(6.2, maxLines * lineH + 2.4);

      ensureSpace(rowH, () => {
        drawTableHeader(txColumns, txHeaderBg);
      });

      if (idx % 2 === 1) {
        doc.setFillColor(248, 250, 252);
      } else {
        doc.setFillColor(255, 255, 255);
      }
      doc.setDrawColor(226, 232, 240);
      doc.setLineWidth(0.15);
      doc.rect(marginX, cursorY, contentWidth, rowH, 'FD');

      let x = marginX;
      const topY = cursorY + 3.9;
      let ci = 0;

      // No
      doc.setFont('helvetica', 'normal');
      doc.setTextColor(100, 116, 139);
      doc.text(String(idx + 1), x + txColumns[ci].width / 2, topY, { align: 'center' });
      x += txColumns[ci++].width;

      // Tanggal
      doc.setTextColor(51, 65, 85);
      doc.text(tx.date || '-', x + txColumns[ci].width / 2, topY, { align: 'center' });
      x += txColumns[ci++].width;

      // Buku (optional)
      if (includeWorkspaceColumn) {
        const wsName = getWorkspaceLabel
          ? getWorkspaceLabel(tx.workspaceId || 'akun_1')
          : tx.workspaceId || 'Akun 1';
        const wsLines = doc.splitTextToSize(wsName, txColumns[ci].width - 3);
        doc.setTextColor(71, 85, 105);
        doc.text(wsLines[0] || wsName, x + 1.8, topY);
        x += txColumns[ci++].width;
      }

      // Jenis / Metode
      doc.setFont('helvetica', 'bold');
      doc.setTextColor(isIncome ? 4 : 185, isIncome ? 120 : 28, isIncome ? 87 : 28);
      doc.text(typeMethodText, x + 1.8, topY);
      x += txColumns[ci++].width;

      // Kategori
      doc.setFont('helvetica', 'normal');
      doc.setTextColor(15, 23, 42);
      doc.text(catLines, x + 1.8, topY);
      x += txColumns[ci++].width;

      // Uraian / Keterangan
      doc.setTextColor(15, 23, 42);
      doc.text(uraianLines, x + 1.8, topY);
      x += txColumns[ci++].width;

      // Pihak / Akun / No. Bukti
      doc.setTextColor(71, 85, 105);
      doc.text(detailLines, x + 1.8, topY);
      x += txColumns[ci++].width;

      // Nominal
      doc.setFont('helvetica', 'bold');
      doc.setTextColor(isIncome ? 4 : 185, isIncome ? 120 : 28, isIncome ? 87 : 28);
      doc.text(`${isIncome ? '+' : '-'}${formatIdr(tx.amount)}`, x + txColumns[ci].width - 2, topY, {
        align: 'right',
      });

      cursorY += rowH;
    });

    // Totals row for transaction table
    const txIncTotal = sortedTxs
      .filter((t) => t.type === 'pendapatan')
      .reduce((s, t) => s + t.amount, 0);
    const txExpTotal = sortedTxs
      .filter((t) => t.type === 'pengeluaran')
      .reduce((s, t) => s + t.amount, 0);
    const txNetTotal = txIncTotal - txExpTotal;

    ensureSpace(8.5);
    doc.setFillColor(241, 245, 249);
    doc.setDrawColor(148, 163, 184);
    doc.setLineWidth(0.25);
    doc.rect(marginX, cursorY, contentWidth, 7.2, 'FD');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.3);
    doc.setTextColor(15, 23, 42);
    doc.text(
      `Total Masuk: ${formatIdr(txIncTotal)}   |   Total Keluar: ${formatIdr(txExpTotal)}`,
      marginX + 3,
      cursorY + 4.7
    );
    doc.setTextColor(txNetTotal >= 0 ? 4 : 185, txNetTotal >= 0 ? 120 : 28, txNetTotal >= 0 ? 87 : 28);
    doc.text(`Selisih Bersih: ${formatSignedIdr(txNetTotal)}`, pageWidth - marginX - 2, cursorY + 4.7, {
      align: 'right',
    });
  }

  // =========================================================================
  // 5. PAGE FOOTERS
  // =========================================================================
  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);
    doc.setDrawColor(226, 232, 240);
    doc.setLineWidth(0.25);
    doc.line(marginX, pageHeight - 9.5, pageWidth - marginX, pageHeight - 9.5);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.2);
    doc.setTextColor(100, 116, 139);
    doc.text(
      `${companyName} · Laporan Keuangan (${workspaceLabel}) · Periode ${periodLabel}`,
      marginX,
      pageHeight - 5.5
    );
    doc.text(`Halaman ${p} dari ${totalPages}`, pageWidth - marginX, pageHeight - 5.5, {
      align: 'right',
    });
  }

  const filename = `Laporan-Keuangan-${sanitizeFilename(fileSlug || periodLabel)}.pdf`;
  doc.save(filename);
}
