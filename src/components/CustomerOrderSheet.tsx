import React from 'react';
import {
  CustomerOrderItem,
  CustomerOrderSheetImage,
} from '../utils/customerOrdersStorage';
import { formatOrderDateProfessional } from '../utils/orderTextParser';

export interface CustomerOrderSheetProps {
  date: string; // YYYY-MM-DD
  consumer: string;
  leader: string;
  dispen: string;
  packaging: string;
  qc: string;
  delivery: string;
  items: CustomerOrderItem[];
  showQtyColumn?: boolean;
  minRows?: number;
  notes?: string;
  sheetImages?: CustomerOrderSheetImage[];
  compact?: boolean;
  duplicateRowIds?: Set<string>;
}

/**
 * Clean printable order template matching the Excel reference layout:
 * - Tanggal (Hari, DD Bulan YYYY) & Konsumen header rows
 * - LEADER | DISPEN | PACKAGING | QC | DELIVERY steel-blue band
 * - no | PRODUK | QTY / check-box table
 * - Optional enhanced attached photo(s) directly below the table
 */
export const CustomerOrderSheet: React.FC<CustomerOrderSheetProps> = React.memo(({
  date,
  consumer,
  leader,
  dispen,
  packaging,
  qc,
  delivery,
  items,
  showQtyColumn = true,
  minRows = 4,
  notes,
  sheetImages,
  compact = false,
  duplicateRowIds,
}) => {
  const paddedRowCount = Math.max(minRows, items.length);
  const rows = Array.from({ length: paddedRowCount }, (_, idx) => items[idx] ?? null);
  const formattedDate = date ? formatOrderDateProfessional(date) : '-';
  const hasAnyQty = showQtyColumn && items.some((i) => i.qty.trim().length > 0);
  const attachedImages = (sheetImages ?? []).filter((img) =>
    img.dataUrl?.startsWith('data:image/')
  );

  const cellPad = compact ? 'px-2.5 py-1.5' : 'px-3.5 py-2';
  const fontBase = compact ? 'text-[13px] leading-snug' : 'text-[15.5px] leading-snug';
  const labelColWidth = compact ? '104px' : '128px';
  const rightColWidth = compact ? '108px' : '132px';
  const noColWidth = compact ? '48px' : '58px';
  const rowMinHeight = compact ? 'h-8' : 'h-10';

  return (
    <div
      className={`order-sheet-card bg-white text-slate-950 font-sans border border-slate-900 ${fontBase}`}
      style={{
        breakInside: 'avoid',
        pageBreakInside: 'avoid',
        WebkitPrintColorAdjust: 'exact',
        printColorAdjust: 'exact',
      }}
    >
      {/* Top Info Table: Tanggal & Konsumen */}
      <table className="w-full border-collapse table-fixed">
        <colgroup>
          <col style={{ width: labelColWidth }} />
          <col />
          <col style={{ width: rightColWidth }} />
        </colgroup>
        <tbody>
          <tr className="border-b border-slate-900">
            <td className={`${cellPad} font-bold border-r border-slate-900 bg-white`}>
              Tanggal
            </td>
            <td
              className={`${cellPad} font-bold border-r border-slate-900 tabular-nums ${
                compact ? 'text-[13.5px]' : 'text-[16px]'
              }`}
            >
              {formattedDate}
            </td>
            <td
              className={`${cellPad} text-center font-semibold text-slate-600 ${
                compact ? 'text-[11.5px]' : 'text-[13.5px]'
              }`}
            >
              {items.length > 0 ? `${items.length} item` : '-'}
            </td>
          </tr>
          <tr className="border-b border-slate-900 h-2.5">
            <td className="border-r border-slate-900" />
            <td className="border-r border-slate-900" />
            <td />
          </tr>
          <tr className="border-b border-slate-900">
            <td className={`${cellPad} font-bold border-r border-slate-900 bg-white`}>
              Konsumen
            </td>
            <td
              className={`${cellPad} font-bold border-r border-slate-900 break-words ${
                compact ? 'text-[13.5px]' : 'text-[16.5px]'
              }`}
            >
              {consumer.trim() || <span className="text-slate-300 font-normal">-</span>}
            </td>
            <td className={`${cellPad} text-center`} />
          </tr>
        </tbody>
      </table>

      {/* Thin visual spacer matching Excel Row 4 */}
      <div className="h-2.5 border-b border-slate-900 bg-white" />

      {/* PIC Workflow Row: LEADER | DISPEN | PACKAGING | QC | DELIVERY */}
      <table className="w-full border-collapse table-fixed">
        <thead>
          <tr
            style={{ backgroundColor: '#b4c6e7' }}
            className={`border-b border-slate-900 text-slate-950 font-bold uppercase tracking-wide ${
              compact ? 'text-[11.5px]' : 'text-[13.5px]'
            }`}
          >
            <th className={`${cellPad} text-center border-r border-slate-900`}>LEADER</th>
            <th className={`${cellPad} text-center border-r border-slate-900`}>DISPEN</th>
            <th className={`${cellPad} text-center border-r border-slate-900`}>PACKAGING</th>
            <th className={`${cellPad} text-center border-r border-slate-900`}>QC</th>
            <th className={`${cellPad} text-center`}>DELIVERY</th>
          </tr>
        </thead>
        <tbody>
          <tr
            className={`border-b border-slate-900 ${compact ? 'h-8 text-[12.5px]' : 'h-10 text-[15px]'}`}
          >
            <td className={`${cellPad} text-center font-semibold border-r border-slate-900 break-words`}>
              {leader.trim()}
            </td>
            <td className={`${cellPad} text-center font-semibold border-r border-slate-900 break-words`}>
              {dispen.trim()}
            </td>
            <td className={`${cellPad} text-center font-semibold border-r border-slate-900 break-words`}>
              {packaging.trim()}
            </td>
            <td className={`${cellPad} text-center font-semibold border-r border-slate-900 break-words`}>
              {qc.trim()}
            </td>
            <td className={`${cellPad} text-center font-semibold break-words`}>
              {delivery.trim()}
            </td>
          </tr>
        </tbody>
      </table>

      {/* Thin visual spacer matching Excel Row 8 */}
      <div className="h-2.5 border-b border-slate-900 bg-white" />

      {/* Product List Table: no | PRODUK | QTY / Checkbox */}
      <table className="w-full border-collapse table-fixed">
        <colgroup>
          <col style={{ width: noColWidth }} />
          <col />
          <col style={{ width: rightColWidth }} />
        </colgroup>
        <thead>
          <tr
            style={{ backgroundColor: '#b4c6e7' }}
            className={`border-b border-slate-900 text-slate-950 font-bold ${
              compact ? 'text-[12.5px]' : 'text-[14.5px]'
            }`}
          >
            <th className={`${cellPad} text-center border-r border-slate-900 lowercase`}>
              no
            </th>
            <th className={`${cellPad} text-center border-r border-slate-900 uppercase tracking-wide`}>
              PRODUK
            </th>
            <th className={`${cellPad} text-center uppercase tracking-wide`}>
              {hasAnyQty ? 'QTY' : ''}
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((item, idx) => {
            const isDupRow = Boolean(item && duplicateRowIds?.has(item.id));
            return (
              <tr
                key={item?.id ?? `blank_${idx}`}
                className={`${idx < rows.length - 1 ? 'border-b border-slate-900' : ''} ${
                  isDupRow ? 'bg-amber-50/90 print:bg-white' : ''
                }`}
              >
                <td
                  className={`${cellPad} text-center font-bold border-r border-slate-900 tabular-nums ${rowMinHeight} ${
                    isDupRow ? 'text-amber-800 print:text-slate-950' : ''
                  }`}
                >
                  {idx + 1}
                </td>
                <td
                  className={`${cellPad} font-semibold border-r border-slate-900 break-words align-middle ${
                    compact ? 'text-[13px]' : 'text-[16px]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="min-w-0 break-words">{item?.name || ''}</span>
                    {isDupRow && (
                      <span className="print:hidden shrink-0 text-[10px] font-bold uppercase tracking-wide px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 border border-amber-300">
                        Sama
                      </span>
                    )}
                  </div>
                </td>
                <td
                  className={`${cellPad} text-center font-bold tabular-nums align-middle ${
                    compact ? 'text-[13px]' : 'text-[16px]'
                  }`}
                >
                  {showQtyColumn ? item?.qty || '' : ''}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>

      {notes && notes.trim().length > 0 && (
        <div
          className={`${cellPad} border-t border-slate-900 bg-slate-50/70 ${
            compact ? 'text-[12.5px]' : 'text-[14.5px]'
          }`}
        >
          <span className="font-bold">Catatan:</span>{' '}
          <span className="text-slate-900">{notes.trim()}</span>
        </div>
      )}

      {attachedImages.length > 0 && (
        <div
          className="border-t border-slate-900 bg-white"
          style={{ breakInside: 'avoid', pageBreakInside: 'avoid' }}
        >
          <div
            style={{ backgroundColor: '#eef3fb' }}
            className={`${cellPad} border-b border-slate-900 font-bold uppercase tracking-wide text-slate-900 ${
              compact ? 'text-[11px]' : 'text-[13px]'
            }`}
          >
            Lampiran Foto Orderan ({attachedImages.length})
          </div>
          <div
            className={`${compact ? 'p-2 gap-2' : 'p-3 gap-3'} ${
              attachedImages.length === 1 ? 'flex justify-center' : 'grid grid-cols-2'
            }`}
          >
            {attachedImages.map((img) => (
              <div
                key={img.id}
                className="border border-slate-300 bg-white rounded overflow-hidden flex items-center justify-center w-full"
                style={{ breakInside: 'avoid', pageBreakInside: 'avoid' }}
              >
                <img
                  src={img.dataUrl}
                  alt={img.name || 'Lampiran Foto Orderan'}
                  className={`w-full object-contain bg-white ${
                    attachedImages.length === 1
                      ? compact
                        ? 'max-h-[260px]'
                        : 'max-h-[520px]'
                      : compact
                        ? 'max-h-[190px]'
                        : 'max-h-[340px]'
                  }`}
                />
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
});
CustomerOrderSheet.displayName = 'CustomerOrderSheet';
