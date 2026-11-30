import html2canvas from 'html2canvas-pro';
import { jsPDF } from 'jspdf';

export interface ExportWarningLetterPdfOptions {
  element: HTMLElement;
  fileName: string;
  paperWidthMm?: number;
  paperHeightMm?: number;
  paddingPx?: string;
}

const DEFAULT_WIDTH_MM = 210;
const DEFAULT_HEIGHT_MM = 297;
const PX_PER_MM = 96 / 25.4;

export async function exportWarningLetterToPdf({
  element,
  fileName,
  paperWidthMm = DEFAULT_WIDTH_MM,
  paperHeightMm = DEFAULT_HEIGHT_MM,
  paddingPx,
}: ExportWarningLetterPdfOptions): Promise<void> {
  if (typeof document !== 'undefined' && 'fonts' in document) {
    try {
      await document.fonts.ready;
    } catch {
      // ignore font readiness errors
    }
  }

  const widthMm = Math.max(100, Math.min(450, Number(paperWidthMm) || DEFAULT_WIDTH_MM));
  const heightMm = Math.max(100, Math.min(550, Number(paperHeightMm) || DEFAULT_HEIGHT_MM));
  const widthPx = Math.round(widthMm * PX_PER_MM);
  const heightPx = Math.round(heightMm * PX_PER_MM);
  const resolvedPaddingPx =
    paddingPx || (widthMm <= 165 ? '44px 48px 36px 48px' : '68px 79px 53px 79px');

  const canvas = await html2canvas(element, {
    scale: 2.5,
    useCORS: true,
    allowTaint: true,
    logging: false,
    backgroundColor: '#FFFFFF',
    windowWidth: Math.max(1280, widthPx + 160),
    onclone: (_clonedDoc, clonedEl) => {
      if (!(clonedEl instanceof HTMLElement)) return;
      clonedEl.style.width = `${widthPx}px`;
      clonedEl.style.maxWidth = `${widthPx}px`;
      clonedEl.style.minWidth = `${widthPx}px`;
      clonedEl.style.minHeight = `${heightPx}px`;
      clonedEl.style.margin = '0';
      clonedEl.style.padding = resolvedPaddingPx;
      clonedEl.style.border = 'none';
      clonedEl.style.borderRadius = '0';
      clonedEl.style.boxShadow = 'none';
      clonedEl.style.boxSizing = 'border-box';
      clonedEl.style.display = 'flex';
      clonedEl.style.flexDirection = 'column';
      clonedEl.style.backgroundColor = '#FFFFFF';
    },
  });

  const orientation = widthMm > heightMm ? 'landscape' : 'portrait';
  const pdf = new jsPDF({
    orientation,
    unit: 'mm',
    format: [widthMm, heightMm],
    compress: true,
  });

  const imgData = canvas.toDataURL('image/png');
  const renderedHeightMm = (canvas.height * widthMm) / canvas.width;

  if (renderedHeightMm <= heightMm + 1) {
    pdf.addImage(
      imgData,
      'PNG',
      0,
      0,
      widthMm,
      Math.min(heightMm, renderedHeightMm),
      undefined,
      'FAST'
    );
  } else {
    const fitRatio = heightMm / renderedHeightMm;
    const fitWidth = widthMm * fitRatio;
    const offsetX = (widthMm - fitWidth) / 2;
    pdf.addImage(
      imgData,
      'PNG',
      offsetX,
      0,
      fitWidth,
      heightMm,
      undefined,
      'FAST'
    );
  }

  pdf.save(fileName);
}
