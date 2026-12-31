import React from 'react';
import { CustomerOrderItem } from '../utils/customerOrdersStorage';
import { formatOrderDateShort } from '../utils/orderTextParser';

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
  compact?: boolean;
  duplicateRowIds?: Set<string>;
}

/**
 * Clean printable order template matching the Excel reference layout:
 * - Tanggal (DD.MM.YY) & Konsumen header rows
 * - LEADER | DISPEN | PACKAGING | QC | DELIVERY steel-blue band
 * - no | PRODUK | QTY / check-box table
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
  compact = false,
  duplicateRowIds,
}) => {
  const paddedRowCount = Math.max(minRows, items.length);
  const rows = Array.from({ length: paddedRowCount }, (_, idx) => items[idx] ?? null);
  const shortDate = date ? formatOrderDateShort(date) : '-';
  const hasAnyQty = showQtyColumn && items.some((i) => i.qty.trim().length > 0);
  const cellPad = compact ? 'px-2 py-1' : 'px-2.5 py-1.5';
  const fontBase = compact ? 'text-[11px]' : 'text-[12px]';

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
          <col style={{ width: '92px' }} />
          <col />
          <col style={{ width: '108px' }} />
        </colgroup>
        <tbody>
          <tr className="border-b border-slate-900">
            <td className={`${cellPad} font-bold border-r border-slate-900 bg-white`}>
              Tanggal
            </td>
            <td className={`${cellPad} font-bold border-r border-slate-900 tabular-nums`}>
              {shortDate}
            </td>
            <td className={`${cellPad} text-center text-[10px] text-slate-400`}>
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
              className={`${cellPad} font-bold border-r border-slate-900 break-words`}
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
            className="border-b border-slate-900 text-slate-950 font-bold uppercase tracking-wide"
          >
            <th className={`${cellPad} text-center border-r border-slate-900`}>LEADER</th>
            <th className={`${cellPad} text-center border-r border-slate-900`}>DISPEN</th>
            <th className={`${cellPad} text-center border-r border-slate-900`}>PACKAGING</th>
            <th className={`${cellPad} text-center border-r border-slate-900`}>QC</th>
            <th className={`${cellPad} text-center`}>DELIVERY</th>
          </tr>
        </thead>
        <tbody>
          <tr className="border-b border-slate-900 h-7">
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
          <col style={{ width: '50px' }} />
          <col />
          <col style={{ width: '108px' }} />
        </colgroup>
        <thead>
          <tr
            style={{ backgroundColor: '#b4c6e7' }}
            className="border-b border-slate-900 text-slate-950 font-bold"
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
                  className={`${cellPad} text-center font-bold border-r border-slate-900 tabular-nums h-7 ${
                    isDupRow ? 'text-amber-800 print:text-slate-950' : ''
                  }`}
                >
                  {idx + 1}
                </td>
                <td
                  className={`${cellPad} font-medium border-r border-slate-900 break-words align-middle`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="min-w-0 break-words">{item?.name || ''}</span>
                    {isDupRow && (
                      <span className="print:hidden shrink-0 text-[9.5px] font-bold uppercase tracking-wide px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 border border-amber-300">
                        Sama
                      </span>
                    )}
                  </div>
                </td>
                <td
                  className={`${cellPad} text-center font-semibold tabular-nums align-middle`}
                >
                  {showQtyColumn ? item?.qty || '' : ''}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>

      {notes && notes.trim().length > 0 && (
        <div className={`${cellPad} border-t border-slate-900 bg-slate-50/70 text-[11px]`}>
          <span className="font-bold">Catatan:</span>{' '}
          <span className="text-slate-800">{notes.trim()}</span>
        </div>
      )}
    </div>
  );
});
CustomerOrderSheet.displayName = 'CustomerOrderSheet';
