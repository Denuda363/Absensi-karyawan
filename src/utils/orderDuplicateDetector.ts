import type { CustomerOrderItem, CustomerOrderRecord } from './customerOrdersStorage';

export interface DuplicateItemGroup {
  key: string;
  label: string;
  count: number;
  rowNumbers: number[];
}

export interface DuplicateItemRowMeta {
  count: number;
  otherRowNumbers: number[];
}

export interface DuplicateItemsAnalysis {
  duplicateRowIds: Set<string>;
  rowMeta: Map<string, DuplicateItemRowMeta>;
  groups: DuplicateItemGroup[];
}

export type SavedOrderDuplicateLevel = 'exact' | 'same-consumer-date';

export interface SavedOrderDuplicateFlag {
  level: SavedOrderDuplicateLevel;
  count: number;
  matchedDate: string;
  matchedConsumer: string;
}

export interface SavedOrdersDuplicateAnalysis {
  flags: Map<string, SavedOrderDuplicateFlag>;
  exactOrderCount: number;
  flaggedOrderCount: number;
}

export interface DraftDuplicateMatch {
  level: SavedOrderDuplicateLevel;
  matchedOrder: CustomerOrderRecord;
}

export function normalizeCompareKey(value: string): string {
  return String(value || '')
    .toLowerCase()
    .replace(/\u00a0/g, ' ')
    .replace(/[.,;:!?/\\\-_()"'\[\]]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function buildItemsSignature(items: CustomerOrderItem[]): string {
  const normalized = items
    .map((it) => {
      const name = normalizeCompareKey(it.name);
      const qty = normalizeCompareKey(it.qty);
      return name ? `${name}::${qty}` : '';
    })
    .filter(Boolean)
    .sort();
  return normalized.join('|');
}

function buildItemsNamesOnlySignature(items: CustomerOrderItem[]): string {
  const normalized = items
    .map((it) => normalizeCompareKey(it.name))
    .filter(Boolean)
    .sort();
  return normalized.join('|');
}

export function detectDuplicateItemsInList(
  items: CustomerOrderItem[]
): DuplicateItemsAnalysis {
  const buckets = new Map<string, Array<{ id: string; label: string; rowNum: number }>>();

  items.forEach((item, idx) => {
    const key = normalizeCompareKey(item.name);
    if (!key) return;
    const list = buckets.get(key) ?? [];
    list.push({ id: item.id, label: item.name.trim(), rowNum: idx + 1 });
    buckets.set(key, list);
  });

  const duplicateRowIds = new Set<string>();
  const rowMeta = new Map<string, DuplicateItemRowMeta>();
  const groups: DuplicateItemGroup[] = [];

  for (const [key, list] of buckets.entries()) {
    if (list.length < 2) continue;
    const rowNumbers = list.map((entry) => entry.rowNum);
    groups.push({
      key,
      label: list[0].label,
      count: list.length,
      rowNumbers,
    });
    for (const entry of list) {
      duplicateRowIds.add(entry.id);
      rowMeta.set(entry.id, {
        count: list.length,
        otherRowNumbers: rowNumbers.filter((n) => n !== entry.rowNum),
      });
    }
  }

  return { duplicateRowIds, rowMeta, groups };
}

export function mergeDuplicateOrderItems(
  items: CustomerOrderItem[]
): { items: CustomerOrderItem[]; mergedCount: number } {
  const map = new Map<string, CustomerOrderItem>();
  let mergedCount = 0;

  for (const item of items) {
    const key = normalizeCompareKey(item.name);
    if (!key) continue;
    const existing = map.get(key);
    if (!existing) {
      map.set(key, { ...item, name: item.name.trim(), qty: item.qty.trim() });
      continue;
    }
    mergedCount += 1;
    const incomingQty = item.qty.trim();
    if (!existing.qty) {
      existing.qty = incomingQty;
    } else if (incomingQty) {
      const m1 = existing.qty.match(/^(\d+(?:[.,]\d+)?)\s*(.*)$/);
      const m2 = incomingQty.match(/^(\d+(?:[.,]\d+)?)\s*(.*)$/);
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
        existing.qty = `${existing.qty} + ${incomingQty}`;
      }
    }
  }

  return { items: Array.from(map.values()), mergedCount };
}

export function detectDuplicateSavedOrders(
  orders: CustomerOrderRecord[]
): SavedOrdersDuplicateAnalysis {
  const flags = new Map<string, SavedOrderDuplicateFlag>();
  const exactBuckets = new Map<string, CustomerOrderRecord[]>();
  const consumerDateBuckets = new Map<string, CustomerOrderRecord[]>();

  for (const ord of orders) {
    const dateKey = (ord.date || '').trim();
    const consumerKey = normalizeCompareKey(ord.consumer);
    const itemsSig = buildItemsSignature(ord.items);

    // Group exact duplicates: same date + same consumer + same product list (qty included)
    if (itemsSig || consumerKey) {
      const exactKey = `${dateKey}__${consumerKey}__${itemsSig}`;
      const list = exactBuckets.get(exactKey) ?? [];
      list.push(ord);
      exactBuckets.set(exactKey, list);
    }

    // Group same date + same consumer (non-empty) even if items differ
    if (dateKey && consumerKey) {
      const cdKey = `${dateKey}__${consumerKey}`;
      const list = consumerDateBuckets.get(cdKey) ?? [];
      list.push(ord);
      consumerDateBuckets.set(cdKey, list);
    }
  }

  for (const list of exactBuckets.values()) {
    if (list.length < 2) continue;
    for (const ord of list) {
      flags.set(ord.id, {
        level: 'exact',
        count: list.length,
        matchedDate: ord.date,
        matchedConsumer: ord.consumer.trim() || 'Tanpa Nama Konsumen',
      });
    }
  }

  for (const list of consumerDateBuckets.values()) {
    if (list.length < 2) continue;
    for (const ord of list) {
      if (flags.has(ord.id)) continue; // keep stronger 'exact' flag
      flags.set(ord.id, {
        level: 'same-consumer-date',
        count: list.length,
        matchedDate: ord.date,
        matchedConsumer: ord.consumer.trim(),
      });
    }
  }

  let exactOrderCount = 0;
  for (const f of flags.values()) {
    if (f.level === 'exact') exactOrderCount += 1;
  }

  return {
    flags,
    exactOrderCount,
    flaggedOrderCount: flags.size,
  };
}

export interface SavedOrderDupSignature {
  order: CustomerOrderRecord;
  dateKey: string;
  consumerKey: string;
  itemsSig: string;
  namesSig: string;
}

export function buildSavedOrdersDupIndex(
  orders: CustomerOrderRecord[]
): SavedOrderDupSignature[] {
  return orders.map((order) => ({
    order,
    dateKey: (order.date || '').trim(),
    consumerKey: normalizeCompareKey(order.consumer),
    itemsSig: buildItemsSignature(order.items),
    namesSig: buildItemsNamesOnlySignature(order.items),
  }));
}

export function checkDraftDuplicateAgainstSaved(
  draft: {
    id: string | null;
    date: string;
    consumer: string;
    items: CustomerOrderItem[];
  },
  savedOrders: CustomerOrderRecord[],
  precomputedIndex?: SavedOrderDupSignature[]
): DraftDuplicateMatch | null {
  const draftDate = (draft.date || '').trim();
  const draftConsumer = normalizeCompareKey(draft.consumer);
  const draftItems = draft.items.filter((i) => i.name.trim().length > 0);
  if (!draftConsumer && draftItems.length === 0) return null;

  const draftItemsSig = buildItemsSignature(draftItems);
  const draftNamesSig = buildItemsNamesOnlySignature(draftItems);

  let fallbackSameConsumerDate: CustomerOrderRecord | null = null;
  const entries = precomputedIndex ?? buildSavedOrdersDupIndex(savedOrders);

  for (const entry of entries) {
    const ord = entry.order;
    if (draft.id && ord.id === draft.id) continue;
    if (entry.dateKey !== draftDate) continue;

    const sameConsumer = draftConsumer.length > 0 && draftConsumer === entry.consumerKey;
    const sameItemsExact =
      draftItemsSig.length > 0 &&
      draftItemsSig === entry.itemsSig &&
      draftConsumer === entry.consumerKey;
    const sameNamesExact =
      draftNamesSig.length > 0 && draftNamesSig === entry.namesSig && sameConsumer;

    if (sameItemsExact || sameNamesExact) {
      return { level: 'exact', matchedOrder: ord };
    }
    if (sameConsumer && !fallbackSameConsumerDate) {
      fallbackSameConsumerDate = ord;
    }
  }

  if (fallbackSameConsumerDate) {
    return { level: 'same-consumer-date', matchedOrder: fallbackSameConsumerDate };
  }

  return null;
}
