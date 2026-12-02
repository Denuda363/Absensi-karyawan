import html2canvas from 'html2canvas-pro';
import {
  AttendanceRecord,
  Employee,
  getActiveWeekDates,
  getEmployeeScheduledShiftsForWeekday,
  HARI_WEEKDAYS,
  isEmployeeOffOnShiftDay,
  ShiftConfig,
} from '../types';
import {
  buildDailyScheduleBlocks,
  buildSickEmployeeMapByDate,
  groupEmployeesByPosition,
} from './shiftScheduleLayout';

export interface ExportShiftScheduleJpgParams {
  companyName: string;
  companySubtitle?: string;
  shifts: ShiftConfig[];
  employees: Employee[];
  days?: ReadonlyArray<{ index: number; label: string }>;
  attendanceRecords?: AttendanceRecord[];
  format?: 'cetak' | 'karyawan';
}

export interface GeneratedScheduleJpg {
  jpgBlob: Blob;
  pngBlob: Blob | null;
  file: File;
  previewUrl: string;
  fileName: string;
  width: number;
  height: number;
  daySummaryLabel: string;
}

function formatDateBadge(dateStr?: string): string {
  if (!dateStr) return '';
  const parts = dateStr.split('-').map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return dateStr;
  const dateObj = new Date(parts[0], parts[1] - 1, parts[2]);
  return dateObj.toLocaleDateString('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

function createEl<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  styles?: Partial<CSSStyleDeclaration>,
  text?: string
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (styles) {
    Object.assign(el.style, styles);
  }
  if (text !== undefined) {
    el.textContent = text;
  }
  return el;
}

function canvasToBlob(
  canvas: HTMLCanvasElement,
  mimeType: string,
  quality?: number
): Promise<Blob | null> {
  return new Promise((resolve) => {
    if (typeof canvas.toBlob === 'function') {
      canvas.toBlob((blob) => resolve(blob), mimeType, quality);
    } else {
      resolve(null);
    }
  });
}

function dataUrlToBlob(dataUrl: string): Blob {
  const [header, data] = dataUrl.split(',');
  const mimeMatch = header.match(/data:([^;]+);/);
  const mimeType = mimeMatch ? mimeMatch[1] : 'image/jpeg';
  const binary = atob(data || '');
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mimeType });
}

export function formatWhatsAppShareUrl(phoneInput: string): string {
  const rawDigits = phoneInput.replace(/[^\d]/g, '');
  let normalized = rawDigits;
  if (normalized.startsWith('0')) {
    normalized = `62${normalized.slice(1)}`;
  }
  if (normalized.length >= 8) {
    return `https://wa.me/${normalized}`;
  }
  return 'https://wa.me/';
}

export function canNativeShareScheduleFile(file: File): boolean {
  if (typeof navigator === 'undefined' || typeof navigator.share !== 'function') {
    return false;
  }
  if (typeof navigator.canShare === 'function') {
    try {
      return navigator.canShare({ files: [file] });
    } catch {
      return false;
    }
  }
  return true;
}

export async function copyScheduleImageToClipboard(
  generated: GeneratedScheduleJpg
): Promise<boolean> {
  if (
    typeof navigator === 'undefined' ||
    !navigator.clipboard ||
    typeof navigator.clipboard.write !== 'function' ||
    typeof ClipboardItem === 'undefined' ||
    !generated.pngBlob
  ) {
    return false;
  }
  try {
    await navigator.clipboard.write([
      new ClipboardItem({ 'image/png': generated.pngBlob }),
    ]);
    return true;
  } catch {
    return false;
  }
}

export function triggerDownloadGeneratedJpg(generated: GeneratedScheduleJpg): void {
  const link = document.createElement('a');
  link.href = generated.previewUrl;
  link.download = generated.fileName;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  link.remove();
}

export async function generateShiftScheduleJpg(
  params: ExportShiftScheduleJpgParams
): Promise<GeneratedScheduleJpg> {
  const {
    companyName,
    companySubtitle,
    shifts,
    employees,
    days = HARI_WEEKDAYS,
    attendanceRecords = [],
    format = 'cetak',
  } = params;

  const activeEmployees = employees
    .filter((e) => e.active)
    .sort((a, b) => a.name.localeCompare(b.name, 'id'));
  const activeWeekDates = getActiveWeekDates();

  const container = createEl('div', {
    position: 'fixed',
    left: '-12000px',
    top: '0',
    width: '1120px',
    backgroundColor: '#FFFFFF',
    color: '#0F172A',
    padding: '28px 32px 32px 32px',
    boxSizing: 'border-box',
    fontFamily:
      'Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
    zIndex: '-1',
    pointerEvents: 'none',
  });

  // ── Official Header ──
  const headerWrap = createEl('div', {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'flex-end',
    gap: '16px',
    borderBottom: '3px solid #0F172A',
    paddingBottom: '14px',
    marginBottom: '20px',
  });

  const headerLeft = createEl('div');
  const eyebrowText = [companyName, companySubtitle].filter(Boolean).join(' · ');
  headerLeft.appendChild(
    createEl(
      'div',
      {
        fontSize: '11px',
        fontWeight: '700',
        letterSpacing: '0.1em',
        textTransform: 'uppercase',
        color: '#64748B',
      },
      eyebrowText
    )
  );
  headerLeft.appendChild(
    createEl(
      'div',
      {
        fontSize: '20px',
        fontWeight: '800',
        textTransform: 'uppercase',
        letterSpacing: '0.02em',
        color: '#0F172A',
        marginTop: '3px',
      },
      format === 'karyawan' ? 'Jadwal Shift Per Karyawan' : 'Jadwal Shift Karyawan'
    )
  );

  const scopeLabel =
    days.length === 1
      ? `Hari ${days[0].label}${activeWeekDates[days[0].index] ? ` (${formatDateBadge(activeWeekDates[days[0].index])})` : ''}`
      : 'Mingguan (Senin – Minggu)';
  headerLeft.appendChild(
    createEl(
      'div',
      {
        fontSize: '12px',
        color: '#475569',
        marginTop: '4px',
        fontWeight: '500',
      },
      `Cakupan: ${scopeLabel} · ${shifts.length} Shift Aktif · ${activeEmployees.length} Karyawan Aktif`
    )
  );

  const headerRight = createEl('div', {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'flex-end',
    gap: '6px',
  });
  const legendRow = createEl('div', {
    display: 'flex',
    flexWrap: 'wrap',
    justifyContent: 'flex-end',
    gap: '6px',
  });
  for (const s of shifts) {
    legendRow.appendChild(
      createEl(
        'span',
        {
          padding: '4px 8px',
          borderRadius: '4px',
          backgroundColor: '#F1F5F9',
          border: '1px solid #CBD5E1',
          fontSize: '11px',
          fontWeight: '700',
          fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
          color: '#1E293B',
        },
        `${s.name}: ${s.startTime}–${s.endTime}`
      )
    );
  }
  headerRight.appendChild(legendRow);
  const nowLabel = new Date().toLocaleDateString('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
  headerRight.appendChild(
    createEl(
      'div',
      {
        fontSize: '10px',
        color: '#64748B',
        fontWeight: '600',
      },
      `Diunduh: ${nowLabel}`
    )
  );

  headerWrap.appendChild(headerLeft);
  headerWrap.appendChild(headerRight);
  container.appendChild(headerWrap);

  // ── Content Body ──
  if (format === 'karyawan') {
    const sickMapByDate = buildSickEmployeeMapByDate(attendanceRecords);
    const groups = groupEmployeesByPosition(activeEmployees);
    const table = createEl('table', {
      width: '100%',
      borderCollapse: 'collapse',
      border: '2px solid #000000',
      tableLayout: 'fixed',
      fontSize: '11px',
      color: '#000000',
    });

    const colGroup = createEl('colgroup');
    colGroup.appendChild(createEl('col', { width: '210px' }));
    for (let i = 0; i < days.length; i++) {
      colGroup.appendChild(createEl('col'));
    }
    colGroup.appendChild(createEl('col', { width: '108px' }));
    table.appendChild(colGroup);

    const thead = createEl('thead');
    const headRow = createEl('tr');
    headRow.appendChild(
      createEl(
        'th',
        {
          backgroundColor: '#0F172A',
          color: '#FFFFFF',
          fontWeight: '700',
          textAlign: 'left',
          padding: '8px 10px',
          borderBottom: '2px solid #000000',
          borderRight: '1px solid #334155',
          fontSize: '11px',
          textTransform: 'uppercase',
        },
        'Karyawan & Jabatan'
      )
    );

    for (const day of days) {
      const dateText = formatDateBadge(activeWeekDates[day.index]);
      const th = createEl('th', {
        backgroundColor: '#00B0F0',
        color: '#000000',
        fontWeight: '800',
        textAlign: 'center',
        padding: '7px 6px',
        borderBottom: '2px solid #000000',
        borderRight: '1px solid #000000',
        fontSize: '11px',
        textTransform: 'uppercase',
      });
      th.appendChild(createEl('div', undefined, day.label));
      if (dateText) {
        th.appendChild(
          createEl(
            'div',
            { fontSize: '9px', fontWeight: '600', marginTop: '2px' },
            dateText
          )
        );
      }
      headRow.appendChild(th);
    }

    headRow.appendChild(
      createEl(
        'th',
        {
          backgroundColor: '#0F172A',
          color: '#FFFFFF',
          fontWeight: '700',
          textAlign: 'center',
          padding: '8px 6px',
          borderBottom: '2px solid #000000',
          fontSize: '11px',
          textTransform: 'uppercase',
        },
        'M / L / S'
      )
    );
    thead.appendChild(headRow);
    table.appendChild(thead);

    const tbody = createEl('tbody');
    if (groups.length === 0) {
      const emptyTr = createEl('tr');
      const emptyTd = createEl(
        'td',
        {
          padding: '16px',
          textAlign: 'center',
          color: '#64748B',
        },
        'Belum ada data karyawan aktif.'
      );
      emptyTd.colSpan = days.length + 2;
      emptyTr.appendChild(emptyTd);
      tbody.appendChild(emptyTr);
    } else {
      for (const group of groups) {
        const groupTr = createEl('tr');
        const groupTd = createEl(
          'td',
          {
            backgroundColor: group.isLeader ? '#FFC000' : '#FFFF00',
            color: '#000000',
            fontWeight: '800',
            fontSize: '11px',
            padding: '5px 10px',
            borderTop: '2px solid #000000',
            borderBottom: '1px solid #000000',
            textTransform: 'uppercase',
          },
          `${group.label} (${group.employees.length})`
        );
        groupTd.colSpan = days.length + 2;
        groupTr.appendChild(groupTd);
        tbody.appendChild(groupTr);

        for (const emp of group.employees) {
          const empTr = createEl('tr');
          const nameTd = createEl('td', {
            backgroundColor: '#FFFFFF',
            padding: '6px 10px',
            borderBottom: '1px solid #CBD5E1',
            borderRight: '1px solid #000000',
            verticalAlign: 'middle',
          });
          nameTd.appendChild(
            createEl(
              'div',
              { fontWeight: '700', fontSize: '11px', color: '#0F172A' },
              emp.name.toUpperCase()
            )
          );
          nameTd.appendChild(
            createEl(
              'div',
              { fontSize: '9px', color: '#64748B', marginTop: '1px' },
              `${emp.employeeCode} · ${emp.position || emp.department}`
            )
          );
          empTr.appendChild(nameTd);

          let workCount = 0;
          let offCount = 0;
          let sickCount = 0;

          for (const day of days) {
            const weekDateStr = activeWeekDates[day.index];
            const isOff = isEmployeeOffOnShiftDay(emp, day.index, weekDateStr).isOff;
            const isSick =
              !isOff &&
              Boolean(weekDateStr && sickMapByDate.get(weekDateStr)?.has(emp.id));
            const scheduled = getEmployeeScheduledShiftsForWeekday(
              emp.id,
              day.index,
              shifts
            )[0];

            let bg = '#F8FAFC';
            let fg = '#94A3B8';
            let mainText = '—';
            let subText = '';
            let weight = '600';

            if (isOff) {
              offCount += 1;
              bg = '#FF0000';
              fg = '#FFFFFF';
              mainText = 'OFF';
              weight = '800';
            } else if (isSick) {
              sickCount += 1;
              bg = '#F3E8FF';
              fg = '#6B21A8';
              mainText = 'SAKIT';
              weight = '800';
            } else if (scheduled) {
              workCount += 1;
              bg = '#EFF6FF';
              fg = '#1E3A8A';
              mainText = scheduled.name.replace(/^shift\s+/i, '').toUpperCase();
              subText = `${scheduled.startTime}-${scheduled.endTime}`;
              weight = '700';
            }

            const td = createEl('td', {
              backgroundColor: bg,
              color: fg,
              textAlign: 'center',
              padding: '6px 4px',
              borderBottom: '1px solid #CBD5E1',
              borderRight: '1px solid #CBD5E1',
              verticalAlign: 'middle',
              fontWeight: weight,
              fontSize: '10px',
            });
            td.appendChild(createEl('div', undefined, mainText));
            if (subText) {
              td.appendChild(
                createEl(
                  'div',
                  { fontSize: '9px', fontWeight: '500', marginTop: '1px', color: '#3B82F6' },
                  subText
                )
              );
            }
            empTr.appendChild(td);
          }

          const summaryTd = createEl('td', {
            backgroundColor: '#FFFFFF',
            textAlign: 'center',
            padding: '6px 6px',
            borderBottom: '1px solid #CBD5E1',
            borderLeft: '1px solid #000000',
            fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
            fontWeight: '700',
            fontSize: '10px',
            color: '#0F172A',
            verticalAlign: 'middle',
          });
          const summaryParts = [`${workCount}M`, `${offCount}L`];
          if (sickCount > 0) summaryParts.push(`${sickCount}S`);
          summaryTd.textContent = summaryParts.join(' / ');
          empTr.appendChild(summaryTd);

          tbody.appendChild(empTr);
        }
      }
    }

    table.appendChild(tbody);
    container.appendChild(table);
  } else {
    const blocks = buildDailyScheduleBlocks({
      shifts,
      employees: activeEmployees,
      days,
      attendanceRecords,
    });

    const blocksWrap = createEl('div', {
      display: 'flex',
      flexDirection: 'column',
      gap: '22px',
    });

    for (const block of blocks) {
      const colCount = Math.max(1, block.shiftHeaders.length);
      const offText = `OFF : ${block.offNames.length > 0 ? block.offNames.join(', ') : '-'}`;
      const sickText = `SAKIT : ${block.sickNames.length > 0 ? block.sickNames.join(', ') : '-'}`;
      const dayDateText = formatDateBadge(activeWeekDates[block.dayIndex]);
      const fullDayHeader = dayDateText ? `${block.dayLabel} (${dayDateText})` : block.dayLabel;

      const table = createEl('table', {
        width: '100%',
        borderCollapse: 'collapse',
        border: '2px solid #000000',
        tableLayout: 'fixed',
        color: '#000000',
      });

      const thead = createEl('thead');

      // Row 1: Blue Day Banner
      const dayTr = createEl('tr');
      const dayTh = createEl(
        'th',
        {
          backgroundColor: '#00B0F0',
          color: '#000000',
          fontWeight: '800',
          textAlign: 'center',
          fontSize: '14px',
          padding: '7px 10px',
          borderBottom: '2px solid #000000',
          textTransform: 'uppercase',
          letterSpacing: '0.03em',
        },
        fullDayHeader
      );
      dayTh.colSpan = colCount;
      dayTr.appendChild(dayTh);
      thead.appendChild(dayTr);

      // Row 2: Shift Column Headers
      const shiftTr = createEl('tr');
      block.shiftHeaders.forEach((header, idx) => {
        const shiftTh = createEl(
          'th',
          {
            backgroundColor: '#FFFFFF',
            color: '#000000',
            fontWeight: '700',
            textAlign: 'center',
            fontSize: '12px',
            padding: '7px 8px',
            borderBottom: '2px solid #000000',
            borderRight: idx < colCount - 1 ? '2px solid #000000' : 'none',
          },
          header
        );
        shiftTr.appendChild(shiftTh);
      });
      thead.appendChild(shiftTr);
      table.appendChild(thead);

      // Body: Role Groups & Member Rows
      const tbody = createEl('tbody');
      if (block.roleGroups.length === 0) {
        const emptyTr = createEl('tr');
        const emptyTd = createEl(
          'td',
          {
            backgroundColor: '#FFFFFF',
            textAlign: 'center',
            fontSize: '12px',
            padding: '16px',
            color: '#64748B',
            borderBottom: '1px solid #000000',
          },
          'Belum ada data karyawan aktif.'
        );
        emptyTd.colSpan = colCount;
        emptyTr.appendChild(emptyTd);
        tbody.appendChild(emptyTr);
      } else {
        for (const group of block.roleGroups) {
          const groupTr = createEl('tr');
          const groupTd = createEl(
            'td',
            {
              backgroundColor: group.isLeader ? '#FFC000' : '#FFFF00',
              color: '#000000',
              fontWeight: '800',
              textAlign: 'center',
              fontSize: '11.5px',
              padding: '4px 8px',
              borderTop: '2px solid #000000',
              borderBottom: '1px solid #000000',
              textTransform: 'uppercase',
            },
            group.label
          );
          groupTd.colSpan = colCount;
          groupTr.appendChild(groupTd);
          tbody.appendChild(groupTr);

          for (const row of group.rows) {
            const tr = createEl('tr');
            row.cells.forEach((cellVal, cIdx) => {
              const td = createEl(
                'td',
                {
                  backgroundColor: '#FFFFFF',
                  color: '#000000',
                  fontWeight: '500',
                  textAlign: 'left',
                  fontSize: '11.5px',
                  lineHeight: '1.35',
                  padding: '6px 10px',
                  height: '28px',
                  borderTop: '1px solid #000000',
                  borderBottom: '1px solid #000000',
                  borderRight: cIdx < colCount - 1 ? '2px solid #000000' : 'none',
                  verticalAlign: 'middle',
                  wordBreak: 'break-word',
                },
                cellVal
              );
              tr.appendChild(td);
            });
            tbody.appendChild(tr);
          }
        }
      }
      table.appendChild(tbody);

      // Footer: OFF & SAKIT rows
      const tfoot = createEl('tfoot');
      const offTr = createEl('tr');
      const offTd = createEl(
        'td',
        {
          backgroundColor: '#FF0000',
          color: '#FFFFFF',
          fontWeight: '800',
          textAlign: 'left',
          fontSize: '11.5px',
          lineHeight: '1.4',
          padding: '7px 10px',
          borderTop: '2px solid #000000',
          textTransform: 'uppercase',
          wordBreak: 'break-word',
        },
        offText
      );
      offTd.colSpan = colCount;
      offTr.appendChild(offTd);
      tfoot.appendChild(offTr);

      const sickTr = createEl('tr');
      const sickTd = createEl(
        'td',
        {
          backgroundColor: '#F3E8FF',
          color: '#6B21A8',
          fontWeight: '800',
          textAlign: 'left',
          fontSize: '11.5px',
          lineHeight: '1.4',
          padding: '7px 10px',
          borderTop: '1px solid #000000',
          textTransform: 'uppercase',
          wordBreak: 'break-word',
        },
        sickText
      );
      sickTd.colSpan = colCount;
      sickTr.appendChild(sickTd);
      tfoot.appendChild(sickTr);

      table.appendChild(tfoot);
      blocksWrap.appendChild(table);
    }

    container.appendChild(blocksWrap);
  }

  document.body.appendChild(container);

  try {
    if ('fonts' in document) {
      try {
        await document.fonts.ready;
      } catch {
        // ignore font readiness errors
      }
    }

    await new Promise<void>((resolve) => {
      requestAnimationFrame(() => resolve());
    });

    const maxScale = Math.min(
      2,
      Math.max(1.2, 12000 / Math.max(1, container.scrollHeight))
    );

    const canvas = await html2canvas(container, {
      scale: maxScale,
      useCORS: true,
      allowTaint: true,
      logging: false,
      backgroundColor: '#FFFFFF',
      windowWidth: 1200,
    });

    const rawJpgBlob = await canvasToBlob(canvas, 'image/jpeg', 0.95);
    const jpgBlob = rawJpgBlob || dataUrlToBlob(canvas.toDataURL('image/jpeg', 0.95));
    const pngBlob = await canvasToBlob(canvas, 'image/png');

    const now = new Date();
    const stamp = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(
      now.getDate()
    ).padStart(2, '0')}`;
    const fileDaySlug =
      days.length === 1
        ? days[0].label.toLowerCase().replace(/[^a-z0-9]+/g, '-')
        : 'mingguan';
    const formatSuffix = format === 'karyawan' ? '-per-karyawan' : '';
    const fileName = `jadwal-shift-${fileDaySlug}${formatSuffix}-${stamp}.jpg`;

    const file = new File([jpgBlob], fileName, { type: 'image/jpeg' });
    const previewUrl = URL.createObjectURL(jpgBlob);
    const daySummaryLabel =
      days.length === 1
        ? `Hari ${days[0].label}${activeWeekDates[days[0].index] ? ` (${formatDateBadge(activeWeekDates[days[0].index])})` : ''}`
        : 'Mingguan (Senin – Minggu)';

    return {
      jpgBlob,
      pngBlob,
      file,
      previewUrl,
      fileName,
      width: canvas.width,
      height: canvas.height,
      daySummaryLabel,
    };
  } finally {
    container.remove();
  }
}

export async function exportShiftScheduleToJpg(
  params: ExportShiftScheduleJpgParams
): Promise<void> {
  const generated = await generateShiftScheduleJpg(params);
  triggerDownloadGeneratedJpg(generated);
  setTimeout(() => URL.revokeObjectURL(generated.previewUrl), 1500);
}
