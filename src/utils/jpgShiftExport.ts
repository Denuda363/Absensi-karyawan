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
  referenceDateStr?: string;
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
    referenceDateStr,
  } = params;

  const activeEmployees = employees
    .filter((e) => e.active)
    .sort((a, b) => a.name.localeCompare(b.name, 'id'));
  const activeWeekDates = getActiveWeekDates(referenceDateStr);

  // Strict Portrait width: sleek 760px vertical layout for daily / 1-day sheets,
  // 860px for 7-day per-karyawan matrix so all 7 weekday columns remain razor-sharp.
  const layoutWidth = format === 'karyawan' && days.length > 2 ? 860 : 760;
  const minPortraitHeight = Math.ceil(layoutWidth * 1.4);

  const container = createEl('div', {
    position: 'fixed',
    left: '-14000px',
    top: '0',
    width: `${layoutWidth}px`,
    minHeight: `${minPortraitHeight}px`,
    display: 'flex',
    flexDirection: 'column',
    backgroundColor: '#FFFFFF',
    color: '#0F172A',
    padding: '28px 28px 26px 28px',
    boxSizing: 'border-box',
    fontFamily:
      '"Plus Jakarta Sans", "DM Sans", Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
    zIndex: '-1',
    pointerEvents: 'none',
  });
  container.style.setProperty('-webkit-font-smoothing', 'antialiased');
  container.style.setProperty('text-rendering', 'geometricPrecision');

  // ── High-Contrast Official Portrait Header ──
  const headerWrap = createEl('div', {
    display: 'flex',
    flexDirection: 'column',
    gap: '12px',
    borderBottom: '3px solid #0F172A',
    paddingBottom: '14px',
    marginBottom: '18px',
  });

  const headerTopRow = createEl('div', {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: '16px',
  });

  const headerLeft = createEl('div', { flex: '1', minWidth: '0' });
  const eyebrowText = [companyName, companySubtitle].filter(Boolean).join(' · ');
  headerLeft.appendChild(
    createEl(
      'div',
      {
        fontSize: '12px',
        fontWeight: '800',
        letterSpacing: '0.09em',
        textTransform: 'uppercase',
        color: '#334155',
      },
      eyebrowText
    )
  );
  headerLeft.appendChild(
    createEl(
      'div',
      {
        fontSize: '23px',
        fontWeight: '800',
        textTransform: 'uppercase',
        letterSpacing: '0.015em',
        lineHeight: '1.2',
        color: '#0F172A',
        marginTop: '4px',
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
        fontSize: '13px',
        color: '#1E293B',
        marginTop: '5px',
        fontWeight: '600',
      },
      `${scopeLabel} · ${shifts.length} Shift Aktif · ${activeEmployees.length} Karyawan`
    )
  );

  const nowLabel = new Date().toLocaleDateString('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
  const dateBadgeBox = createEl(
    'div',
    {
      padding: '7px 12px',
      borderRadius: '8px',
      backgroundColor: '#0F172A',
      color: '#FFFFFF',
      fontSize: '11.5px',
      fontWeight: '700',
      textAlign: 'right',
      whiteSpace: 'nowrap',
      flexShrink: '0',
    },
    `Tanggal Cetak: ${nowLabel}`
  );

  headerTopRow.appendChild(headerLeft);
  headerTopRow.appendChild(dateBadgeBox);
  headerWrap.appendChild(headerTopRow);

  // Full-width crisp shift time bar so portrait headers never feel cramped
  const legendRow = createEl('div', {
    display: 'flex',
    flexWrap: 'wrap',
    gap: '7px',
  });
  for (const s of shifts) {
    legendRow.appendChild(
      createEl(
        'span',
        {
          padding: '5px 10px',
          borderRadius: '6px',
          backgroundColor: '#F1F5F9',
          border: '1.5px solid #94A3B8',
          fontSize: '12px',
          fontWeight: '700',
          fontFamily: '"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace',
          color: '#0F172A',
        },
        `${s.name}: ${s.startTime}–${s.endTime}`
      )
    );
  }
  headerWrap.appendChild(legendRow);
  container.appendChild(headerWrap);

  // ── Content Body ──
  const bodyWrap = createEl('div', {
    flex: '1',
    display: 'flex',
    flexDirection: 'column',
  });

  if (format === 'karyawan') {
    const sickMapByDate = buildSickEmployeeMapByDate(attendanceRecords);
    const groups = groupEmployeesByPosition(activeEmployees);
    const table = createEl('table', {
      width: '100%',
      borderCollapse: 'collapse',
      border: '2px solid #0F172A',
      tableLayout: 'fixed',
      fontSize: '12px',
      color: '#0F172A',
    });

    const colGroup = createEl('colgroup');
    colGroup.appendChild(
      createEl('col', { width: days.length > 2 ? '176px' : '240px' })
    );
    for (let i = 0; i < days.length; i++) {
      colGroup.appendChild(createEl('col'));
    }
    colGroup.appendChild(
      createEl('col', { width: days.length > 2 ? '74px' : '110px' })
    );
    table.appendChild(colGroup);

    const thead = createEl('thead');
    const headRow = createEl('tr');
    headRow.appendChild(
      createEl(
        'th',
        {
          backgroundColor: '#0F172A',
          color: '#FFFFFF',
          fontWeight: '800',
          textAlign: 'left',
          padding: '10px 10px',
          borderBottom: '2px solid #0F172A',
          borderRight: '1.5px solid #334155',
          fontSize: '12px',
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
        padding: '8px 5px',
        borderBottom: '2px solid #0F172A',
        borderRight: '1.5px solid #0F172A',
        fontSize: '12px',
        textTransform: 'uppercase',
      });
      th.appendChild(createEl('div', undefined, day.label));
      if (dateText) {
        th.appendChild(
          createEl(
            'div',
            { fontSize: '10px', fontWeight: '700', marginTop: '2px', color: '#0F172A' },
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
          fontWeight: '800',
          textAlign: 'center',
          padding: '10px 6px',
          borderBottom: '2px solid #0F172A',
          fontSize: '11.5px',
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
          padding: '20px',
          textAlign: 'center',
          fontSize: '13px',
          fontWeight: '600',
          color: '#475569',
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
            fontSize: '12px',
            padding: '7px 10px',
            borderTop: '2px solid #0F172A',
            borderBottom: '1.5px solid #0F172A',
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
            padding: '8px 10px',
            borderBottom: '1.5px solid #94A3B8',
            borderRight: '1.5px solid #0F172A',
            verticalAlign: 'middle',
          });
          nameTd.appendChild(
            createEl(
              'div',
              {
                fontWeight: '700',
                fontSize: '12px',
                lineHeight: '1.3',
                color: '#0F172A',
              },
              emp.name.toUpperCase()
            )
          );
          nameTd.appendChild(
            createEl(
              'div',
              {
                fontSize: '10.5px',
                fontWeight: '600',
                color: '#334155',
                marginTop: '2px',
              },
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
            let fg = '#64748B';
            let mainText = '—';
            let subText = '';
            let weight = '600';

            if (isOff) {
              offCount += 1;
              bg = '#DC2626';
              fg = '#FFFFFF';
              mainText = 'OFF';
              weight = '800';
            } else if (isSick) {
              sickCount += 1;
              bg = '#F3E8FF';
              fg = '#581C87';
              mainText = 'SAKIT';
              weight = '800';
            } else if (scheduled) {
              workCount += 1;
              bg = '#EFF6FF';
              fg = '#0F172A';
              mainText = scheduled.name.replace(/^shift\s+/i, '').toUpperCase();
              subText = `${scheduled.startTime}-${scheduled.endTime}`;
              weight = '800';
            }

            const td = createEl('td', {
              backgroundColor: bg,
              color: fg,
              textAlign: 'center',
              padding: '7px 4px',
              borderBottom: '1.5px solid #94A3B8',
              borderRight: '1.5px solid #CBD5E1',
              verticalAlign: 'middle',
              fontWeight: weight,
              fontSize: '11.5px',
              lineHeight: '1.25',
            });
            td.appendChild(createEl('div', undefined, mainText));
            if (subText) {
              td.appendChild(
                createEl(
                  'div',
                  {
                    fontSize: '10px',
                    fontWeight: '700',
                    marginTop: '2px',
                    color: '#1D4ED8',
                    fontFamily: '"JetBrains Mono", ui-monospace, monospace',
                  },
                  subText
                )
              );
            }
            empTr.appendChild(td);
          }

          const summaryTd = createEl('td', {
            backgroundColor: '#FFFFFF',
            textAlign: 'center',
            padding: '7px 5px',
            borderBottom: '1.5px solid #94A3B8',
            borderLeft: '1.5px solid #0F172A',
            fontFamily: '"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace',
            fontWeight: '800',
            fontSize: '11px',
            color: '#0F172A',
            verticalAlign: 'middle',
          });
          const summaryParts = [`${workCount}M`, `${offCount}L`];
          if (sickCount > 0) summaryParts.push(`${sickCount}S`);
          summaryTd.textContent = summaryParts.join('/');
          empTr.appendChild(summaryTd);

          tbody.appendChild(empTr);
        }
      }
    }

    table.appendChild(tbody);
    bodyWrap.appendChild(table);
  } else {
    const blocks = buildDailyScheduleBlocks({
      shifts,
      employees: activeEmployees,
      days,
      attendanceRecords,
      referenceDateStr,
    });

    const blocksWrap = createEl('div', {
      display: 'flex',
      flexDirection: 'column',
      gap: '24px',
    });

    for (const block of blocks) {
      const colCount = Math.max(1, block.shiftHeaders.length);
      const denseCols = colCount > 4;
      const offText = `OFF : ${block.offNames.length > 0 ? block.offNames.join(', ') : '-'}`;
      const sickText = `SAKIT : ${block.sickNames.length > 0 ? block.sickNames.join(', ') : '-'}`;
      const dayDateText = formatDateBadge(activeWeekDates[block.dayIndex]);
      const fullDayHeader = dayDateText ? `${block.dayLabel} (${dayDateText})` : block.dayLabel;

      const table = createEl('table', {
        width: '100%',
        borderCollapse: 'collapse',
        border: '2.5px solid #0F172A',
        tableLayout: 'fixed',
        color: '#0F172A',
      });

      const thead = createEl('thead');

      // Row 1: High-Contrast Cyan Day Banner
      const dayTr = createEl('tr');
      const dayTh = createEl(
        'th',
        {
          backgroundColor: '#00B0F0',
          color: '#000000',
          fontWeight: '800',
          textAlign: 'center',
          fontSize: '17px',
          padding: '10px 12px',
          borderBottom: '2px solid #0F172A',
          textTransform: 'uppercase',
          letterSpacing: '0.03em',
        },
        fullDayHeader
      );
      dayTh.colSpan = colCount;
      dayTr.appendChild(dayTh);
      thead.appendChild(dayTr);

      // Row 2: Crisp Shift Column Headers
      const shiftTr = createEl('tr');
      block.shiftHeaders.forEach((header, idx) => {
        const shiftTh = createEl(
          'th',
          {
            backgroundColor: '#F8FAFC',
            color: '#0F172A',
            fontWeight: '800',
            textAlign: 'center',
            fontSize: denseCols ? '12px' : '13.5px',
            padding: '9px 8px',
            borderBottom: '2px solid #0F172A',
            borderRight: idx < colCount - 1 ? '2px solid #0F172A' : 'none',
            lineHeight: '1.3',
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
            fontSize: '13px',
            fontWeight: '600',
            padding: '20px',
            color: '#475569',
            borderBottom: '1.5px solid #0F172A',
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
              fontSize: '12.5px',
              padding: '6px 10px',
              borderTop: '2px solid #0F172A',
              borderBottom: '1.5px solid #0F172A',
              textTransform: 'uppercase',
              letterSpacing: '0.03em',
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
                  color: '#0F172A',
                  fontWeight: '600',
                  textAlign: 'left',
                  fontSize: denseCols ? '12px' : '13.5px',
                  lineHeight: '1.4',
                  padding: '8px 11px',
                  height: '34px',
                  borderTop: '1px solid #0F172A',
                  borderBottom: '1px solid #0F172A',
                  borderRight: cIdx < colCount - 1 ? '2px solid #0F172A' : 'none',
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
          backgroundColor: '#DC2626',
          color: '#FFFFFF',
          fontWeight: '800',
          textAlign: 'left',
          fontSize: '12.5px',
          lineHeight: '1.45',
          padding: '9px 12px',
          borderTop: '2px solid #0F172A',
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
          color: '#581C87',
          fontWeight: '800',
          textAlign: 'left',
          fontSize: '12.5px',
          lineHeight: '1.45',
          padding: '9px 12px',
          borderTop: '1.5px solid #0F172A',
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

    bodyWrap.appendChild(blocksWrap);
  }

  container.appendChild(bodyWrap);

  // Clean Official Document Portrait Footer
  const footerWrap = createEl('div', {
    marginTop: '22px',
    paddingTop: '12px',
    borderTop: '1.5px solid #CBD5E1',
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: '12px',
    fontSize: '11.5px',
    fontWeight: '600',
    color: '#334155',
  });
  footerWrap.appendChild(
    createEl(
      'span',
      undefined,
      `${companyName || 'KaryaPresensi'} · Jadwal Shift Resmi (${scopeLabel})`
    )
  );
  footerWrap.appendChild(
    createEl(
      'span',
      { color: '#475569' },
      'OFF = Libur · SAKIT = Izin Sakit'
    )
  );
  container.appendChild(footerWrap);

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

    // Guarantee true Portrait ratio (height >= 1.38 * width) even for compact lists
    const currentH = Math.max(container.scrollHeight, minPortraitHeight);
    if (container.scrollHeight < currentH) {
      container.style.minHeight = `${currentH}px`;
      await new Promise<void>((resolve) => {
        requestAnimationFrame(() => resolve());
      });
    }

    const finalH = Math.max(container.scrollHeight, currentH);
    // Super-sampled HD scale (3.25x on compact/daily portrait, gently bounded only to stay within safe GPU canvas limits)
    const safeMaxScale = Math.min(
      3.25,
      15500 / Math.max(1, finalH),
      Math.sqrt(36_000_000 / Math.max(1, layoutWidth * finalH))
    );
    const renderScale = Math.max(1.8, safeMaxScale);

    const canvas = await html2canvas(container, {
      scale: renderScale,
      useCORS: true,
      allowTaint: true,
      logging: false,
      backgroundColor: '#FFFFFF',
      windowWidth: layoutWidth + 80,
    });

    const rawJpgBlob = await canvasToBlob(canvas, 'image/jpeg', 0.98);
    const jpgBlob = rawJpgBlob || dataUrlToBlob(canvas.toDataURL('image/jpeg', 0.98));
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
    const fileName = `jadwal-shift-${fileDaySlug}${formatSuffix}-portrait-${stamp}.jpg`;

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
