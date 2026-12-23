import type { BatterySale, InventoryItem } from '../types/pos';

function normalizeKey(value: string): string {
  return String(value || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

/**
 * Matches a battery sale or manual entry against shop inventory
 * by ID first, then by exact normalized battery name (preferring capacity match).
 */
export function findMatchingInventoryItem(
  inventory: InventoryItem[],
  params: {
    inventoryItemId?: string;
    batteryName?: string;
    capacityAh?: string;
  }
): InventoryItem | undefined {
  if (!inventory.length) return undefined;

  if (params.inventoryItemId) {
    const byId = inventory.find((item) => item.id === params.inventoryItemId);
    if (byId) return byId;
  }

  const targetName = normalizeKey(params.batteryName || '');
  if (!targetName) return undefined;

  const targetCap = normalizeKey(params.capacityAh || '');

  // 1. Exact battery name match (preferring same capacityAh if multiple models share name)
  const nameMatches = inventory.filter((item) => {
    const invName = normalizeKey(item.batteryName);
    if (invName === targetName) return true;
    const brandPlusName = normalizeKey(`${item.brand || ''} ${item.batteryName || ''}`);
    return brandPlusName === targetName;
  });

  if (nameMatches.length === 1) return nameMatches[0];
  if (nameMatches.length > 1) {
    if (targetCap) {
      const capMatch = nameMatches.find(
        (item) => normalizeKey(item.capacityAh) === targetCap
      );
      if (capMatch) return capMatch;
    }
    return nameMatches[0];
  }

  return undefined;
}

export interface ResolvedSaleFinancials {
  unitCost: number;
  totalCost: number;
  profit: number;
  hasKnownCost: boolean;
}

/**
 * Resolves exact unitCost, totalCost, and selling profit for any BatterySale.
 * - Uses saved sale.unitCost when > 0.
 * - Automatically falls back to matched Inventory item's purchasePrice when sale.unitCost is 0
 *   (covers manual typed sales or barcode sales recorded before purchasePrice was linked).
 * - Always recomputes profit = totalAmount - unitCost * quantity when cost is known so
 *   stale or corrupted profit values never distort Daily/Weekly/Monthly reports.
 */
export function resolveSaleFinancials(
  sale: BatterySale,
  inventory: InventoryItem[]
): ResolvedSaleFinancials {
  const qty = Math.max(1, Number(sale.quantity) || 1);
  const totalAmount = Number.isFinite(Number(sale.totalAmount))
    ? Number(sale.totalAmount)
    : Math.max(0, (Number(sale.unitPrice) || 0) * qty - (Number(sale.discount) || 0));

  const savedUnitCost = Number(sale.unitCost);
  if (Number.isFinite(savedUnitCost) && savedUnitCost > 0) {
    const totalCost = savedUnitCost * qty;
    return {
      unitCost: savedUnitCost,
      totalCost,
      profit: totalAmount - totalCost,
      hasKnownCost: true,
    };
  }

  const invMatch = findMatchingInventoryItem(inventory, {
    inventoryItemId: sale.inventoryItemId,
    batteryName: sale.batteryName,
    capacityAh: sale.capacityAh,
  });

  if (invMatch && Number.isFinite(invMatch.purchasePrice) && invMatch.purchasePrice > 0) {
    const totalCost = invMatch.purchasePrice * qty;
    return {
      unitCost: invMatch.purchasePrice,
      totalCost,
      profit: totalAmount - totalCost,
      hasKnownCost: true,
    };
  }

  // Fallback when no purchase price exists anywhere
  const savedProfit = Number(sale.profit);
  const fallbackProfit = Number.isFinite(savedProfit) ? savedProfit : totalAmount;
  return {
    unitCost: 0,
    totalCost: 0,
    profit: fallbackProfit,
    hasKnownCost: false,
  };
}
