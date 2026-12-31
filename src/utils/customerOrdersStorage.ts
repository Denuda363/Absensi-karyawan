export interface CustomerOrderItem {
  id: string;
  name: string;
  qty: string;
}

export type OrderSheetImageEnhanceMode = 'document' | 'crisp-color' | 'original';

export interface CustomerOrderSheetImage {
  id: string;
  name: string;
  dataUrl: string;
  enhanceMode: OrderSheetImageEnhanceMode;
  sourceAttachmentId?: string;
}

export interface CustomerOrderRecord {
  id: string;
  date: string; // YYYY-MM-DD
  consumer: string;
  leader: string;
  dispen: string;
  packaging: string;
  qc: string;
  delivery: string;
  items: CustomerOrderItem[];
  rawInput: string;
  notes?: string;
  sheetImages?: CustomerOrderSheetImage[];
  createdAt: string;
  updatedAt: string;
}

export interface CustomerOrderPicHistory {
  consumers: string[];
  leader: string[];
  dispen: string[];
  packaging: string[];
  qc: string[];
  delivery: string[];
}

const ORDERS_STORAGE_KEY = 'kp_customer_orders_v1';
const PIC_HISTORY_STORAGE_KEY = 'kp_customer_order_pic_history_v1';

const EMPTY_HISTORY: CustomerOrderPicHistory = {
  consumers: [],
  leader: [],
  dispen: [],
  packaging: [],
  qc: [],
  delivery: [],
};

function safeUniquePrepend(list: string[], value: string, max = 25): string[] {
  const clean = value.trim();
  if (!clean) return list;
  const lower = clean.toLowerCase();
  const filtered = list.filter((item) => item.toLowerCase() !== lower);
  return [clean, ...filtered].slice(0, max);
}

export function createOrderItemId(): string {
  return `oi_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

export function createOrderId(): string {
  return `ord_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

export function loadLocalCustomerOrders(): CustomerOrderRecord[] {
  try {
    const raw = localStorage.getItem(ORDERS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((o) => o && typeof o === 'object' && typeof o.id === 'string')
      .map((o) => ({
        id: String(o.id),
        date: typeof o.date === 'string' ? o.date : '',
        consumer: typeof o.consumer === 'string' ? o.consumer : '',
        leader: typeof o.leader === 'string' ? o.leader : '',
        dispen: typeof o.dispen === 'string' ? o.dispen : '',
        packaging: typeof o.packaging === 'string' ? o.packaging : '',
        qc: typeof o.qc === 'string' ? o.qc : '',
        delivery: typeof o.delivery === 'string' ? o.delivery : '',
        items: Array.isArray(o.items)
          ? o.items
              .filter((it: unknown) => it && typeof it === 'object')
              .map((it: Record<string, unknown>) => ({
                id: typeof it.id === 'string' ? it.id : createOrderItemId(),
                name: typeof it.name === 'string' ? it.name : '',
                qty: typeof it.qty === 'string' ? it.qty : '',
              }))
          : [],
        rawInput: typeof o.rawInput === 'string' ? o.rawInput : '',
        notes: typeof o.notes === 'string' ? o.notes : '',
        sheetImages: Array.isArray(o.sheetImages)
          ? o.sheetImages
              .filter(
                (img: unknown) =>
                  img &&
                  typeof img === 'object' &&
                  typeof (img as Record<string, unknown>).dataUrl === 'string' &&
                  ((img as Record<string, unknown>).dataUrl as string).startsWith('data:image/')
              )
              .map((img: Record<string, unknown>) => {
                const mode = img.enhanceMode;
                const safeMode: OrderSheetImageEnhanceMode =
                  mode === 'document' || mode === 'crisp-color' || mode === 'original'
                    ? mode
                    : 'document';
                return {
                  id:
                    typeof img.id === 'string'
                      ? img.id
                      : createOrderItemId(),
                  name: typeof img.name === 'string' ? img.name : 'Foto Orderan',
                  dataUrl: String(img.dataUrl),
                  enhanceMode: safeMode,
                };
              })
          : undefined,
        createdAt: typeof o.createdAt === 'string' ? o.createdAt : new Date().toISOString(),
        updatedAt: typeof o.updatedAt === 'string' ? o.updatedAt : new Date().toISOString(),
      }))
      .sort((a, b) => (b.updatedAt || b.createdAt).localeCompare(a.updatedAt || a.createdAt));
  } catch {
    return [];
  }
}

export function saveLocalCustomerOrders(orders: CustomerOrderRecord[]): boolean {
  try {
    localStorage.setItem(ORDERS_STORAGE_KEY, JSON.stringify(orders));
    return true;
  } catch {
    return false;
  }
}

export function loadPicHistory(): CustomerOrderPicHistory {
  try {
    const raw = localStorage.getItem(PIC_HISTORY_STORAGE_KEY);
    if (!raw) return EMPTY_HISTORY;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return EMPTY_HISTORY;
    return {
      consumers: Array.isArray(parsed.consumers) ? parsed.consumers.map(String) : [],
      leader: Array.isArray(parsed.leader) ? parsed.leader.map(String) : [],
      dispen: Array.isArray(parsed.dispen) ? parsed.dispen.map(String) : [],
      packaging: Array.isArray(parsed.packaging) ? parsed.packaging.map(String) : [],
      qc: Array.isArray(parsed.qc) ? parsed.qc.map(String) : [],
      delivery: Array.isArray(parsed.delivery) ? parsed.delivery.map(String) : [],
    };
  } catch {
    return EMPTY_HISTORY;
  }
}

export function recordPicHistoryFromOrder(
  order: {
    consumer: string;
    leader: string;
    dispen: string;
    packaging: string;
    qc: string;
    delivery: string;
  },
  existingHistory?: CustomerOrderPicHistory
): CustomerOrderPicHistory {
  const prev = existingHistory ?? loadPicHistory();
  const next: CustomerOrderPicHistory = {
    consumers: safeUniquePrepend(prev.consumers, order.consumer, 40),
    leader: safeUniquePrepend(prev.leader, order.leader, 20),
    dispen: safeUniquePrepend(prev.dispen, order.dispen, 20),
    packaging: safeUniquePrepend(prev.packaging, order.packaging, 20),
    qc: safeUniquePrepend(prev.qc, order.qc, 20),
    delivery: safeUniquePrepend(prev.delivery, order.delivery, 20),
  };
  try {
    localStorage.setItem(PIC_HISTORY_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // ignore storage quota errors
  }
  return next;
}
