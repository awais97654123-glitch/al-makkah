import {
  collection,
  disableNetwork,
  doc,
  getDoc,
  getDocFromCache,
  getDocFromServer,
  getDocs,
  getDocsFromCache,
  getDocsFromServer,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type Firestore,
} from 'firebase/firestore';
import type {
  BatteryReturn,
  BatterySale,
  ChargingBatteryItem,
  ChargingTicket,
  CombinedBill,
  InventoryItem,
  KhataEntry,
  KhataPaymentMethod,
  KhataPaymentRecord,
  KhataSourceType,
  KhataStatus,
  PaymentStatus,
  ReturnTypeOption,
  ShopBarcodeCategory,
  ShopBarcodeItem,
  ShopExpense,
  ShopProfile,
  TehzabProductType,
  TehzabSale,
  TerminalSale,
  WarrantyClaim,
  WarrantyClaimAction,
} from '../types/pos';
import { resolveChargingBatteries } from './charging';
import {
  FIELD_LIMITS,
  clampNumber,
  ensureValidDate,
  generateDocId,
  generateReceiptNo,
  getTerminalReceiptNo,
  getTodayDateString,
  sanitizeBarcodeCode,
  sanitizeId,
  sanitizeText,
} from './validation';

export interface MergeableCollectionsSnapshot {
  shopProfile?: ShopProfile | null;
  inventory?: InventoryItem[];
  sales?: BatterySale[];
  chargingTickets?: ChargingTicket[];
  returns?: BatteryReturn[];
  tehzabSales?: TehzabSale[];
  terminalSales?: TerminalSale[];
  expenses?: ShopExpense[];
  warrantyClaims?: WarrantyClaim[];
  barcodeItems?: ShopBarcodeItem[];
  combinedBills?: CombinedBill[];
  khataEntries?: KhataEntry[];
}

export interface CloudMergeResult {
  importedCount: number;
  upgradedCount: number;
  skippedCount: number;
  failedCount: number;
  profileMigrated: boolean;
  secondaryDbReachable: boolean;
  summary: string;
}

export function countSnapshotRecords(snap: MergeableCollectionsSnapshot | null | undefined): number {
  if (!snap) return 0;
  return (
    (snap.inventory?.length || 0) +
    (snap.sales?.length || 0) +
    (snap.chargingTickets?.length || 0) +
    (snap.returns?.length || 0) +
    (snap.tehzabSales?.length || 0) +
    (snap.terminalSales?.length || 0) +
    (snap.expenses?.length || 0) +
    (snap.warrantyClaims?.length || 0) +
    (snap.barcodeItems?.length || 0) +
    (snap.combinedBills?.length || 0) +
    (snap.khataEntries?.length || 0)
  );
}

function getTimestampMillis(val: unknown): number {
  if (!val || typeof val !== 'object') return 0;
  const maybeTs = val as { toMillis?: () => number; seconds?: number; nanoseconds?: number };
  if (typeof maybeTs.toMillis === 'function') {
    try {
      return maybeTs.toMillis();
    } catch {
      return 0;
    }
  }
  if (typeof maybeTs.seconds === 'number') {
    return maybeTs.seconds * 1000 + Math.round((maybeTs.nanoseconds || 0) / 1e6);
  }
  return 0;
}

function safeReceiptKey(value: string | undefined): string {
  return (value || '').trim().toLowerCase();
}

function buildValidReceiptNo(raw: string | undefined, prefix: 'POS' | 'AMB' | 'CHG' | 'RET' | 'TZB' | 'WRN' | 'KHT'): string {
  const sanitized = sanitizeId(raw || '', FIELD_LIMITS.receiptNo);
  if (sanitized && /^[a-zA-Z0-9_-]{1,40}$/.test(sanitized)) return sanitized;
  return generateReceiptNo(prefix);
}

function buildPaymentSplitFields(rec: {
  paidCash?: number;
  paidBank?: number;
  paidScrap?: number;
}): Record<string, number> {
  const out: Record<string, number> = {};
  if (typeof rec.paidCash === 'number' && Number.isFinite(rec.paidCash) && rec.paidCash >= 0) {
    out.paidCash = clampNumber(rec.paidCash, 0, 100000000);
  }
  if (typeof rec.paidBank === 'number' && Number.isFinite(rec.paidBank) && rec.paidBank >= 0) {
    out.paidBank = clampNumber(rec.paidBank, 0, 100000000);
  }
  if (typeof rec.paidScrap === 'number' && Number.isFinite(rec.paidScrap) && rec.paidScrap >= 0) {
    out.paidScrap = clampNumber(rec.paidScrap, 0, 100000000);
  }
  return out;
}

function buildCollidingReceiptSuffix(cleanId: string): string {
  const alnum = cleanId.replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
  return alnum.slice(-4) || 'X1';
}

function resolveUniqueReceiptNo(
  desired: string,
  cleanId: string,
  usedKeys: Set<string>,
  prefix: 'POS' | 'AMB' | 'CHG' | 'RET' | 'TZB' | 'WRN' | 'KHT'
): string {
  const base = buildValidReceiptNo(desired, prefix);
  if (!usedKeys.has(safeReceiptKey(base))) {
    return base;
  }
  const suffix = `-M${buildCollidingReceiptSuffix(cleanId)}`;
  const candidate = `${base.slice(0, Math.max(1, FIELD_LIMITS.receiptNo - suffix.length))}${suffix}`;
  if (!usedKeys.has(safeReceiptKey(candidate))) {
    return candidate;
  }
  const fallback = buildValidReceiptNo('', prefix);
  return fallback;
}

function normalizeFingerprintText(value: unknown): string {
  return String(value ?? '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

function makeBillFingerprint(
  receiptNo: string,
  date: string,
  customerName: string,
  amount: number
): string {
  const roundedAmount = Number.isFinite(amount) ? Math.round(amount * 100) : 0;
  return `${safeReceiptKey(receiptNo)}|${normalizeFingerprintText(date)}|${normalizeFingerprintText(customerName)}|${roundedAmount}`;
}

async function fetchCollectionStrictServer<T extends { id: string }>(
  targetDb: Firestore,
  uid: string,
  subcollection: string
): Promise<T[]> {
  const path = `shops/${uid}/${subcollection}`;
  const q = query(collection(targetDb, path), where('ownerId', '==', uid));
  const snap = await getDocsFromServer(q);
  return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Record<string, unknown>) }) as T);
}

async function fetchCollectionCacheOnly<T extends { id: string }>(
  targetDb: Firestore,
  uid: string,
  subcollection: string
): Promise<T[]> {
  const path = `shops/${uid}/${subcollection}`;
  const byId = new Map<string, T>();
  const addDocs = (docs: Array<{ id: string; data: () => Record<string, unknown> }>) => {
    for (const d of docs) {
      const raw = d.data() || {};
      const rowOwner = typeof raw.ownerId === 'string' ? raw.ownerId : '';
      if (rowOwner && rowOwner !== uid) continue;
      if (!byId.has(d.id)) {
        byId.set(d.id, { id: d.id, ...raw } as T);
      }
    }
  };
  try {
    const unfiltered = await getDocsFromCache(collection(targetDb, path));
    addDocs(unfiltered.docs as Array<{ id: string; data: () => Record<string, unknown> }>);
  } catch {
    // Try filtered cache query next
  }
  try {
    const filtered = await getDocsFromCache(
      query(collection(targetDb, path), where('ownerId', '==', uid))
    );
    addDocs(filtered.docs as Array<{ id: string; data: () => Record<string, unknown> }>);
  } catch {
    // No cached docs for this subcollection
  }
  return Array.from(byId.values());
}

async function fetchAllCollectionsFromDb(
  targetDb: Firestore,
  uid: string,
  mode: 'server' | 'cache' | 'cache-offline'
): Promise<MergeableCollectionsSnapshot> {
  if (mode === 'cache-offline') {
    await disableNetwork(targetDb).catch(() => {});
  }
  const reader = mode === 'server' ? fetchCollectionStrictServer : fetchCollectionCacheOnly;
  const [
    inventory,
    sales,
    chargingTickets,
    returns,
    tehzabSales,
    terminalSales,
    expenses,
    warrantyClaims,
    barcodeItems,
    combinedBills,
    khataEntries,
  ] = await Promise.all([
    reader<InventoryItem>(targetDb, uid, 'inventory'),
    reader<BatterySale>(targetDb, uid, 'sales'),
    reader<ChargingTicket>(targetDb, uid, 'charging'),
    reader<BatteryReturn>(targetDb, uid, 'returns'),
    reader<TehzabSale>(targetDb, uid, 'tehzabSales'),
    reader<TerminalSale>(targetDb, uid, 'terminalSales'),
    reader<ShopExpense>(targetDb, uid, 'expenses'),
    reader<WarrantyClaim>(targetDb, uid, 'warrantyClaims'),
    reader<ShopBarcodeItem>(targetDb, uid, 'barcodeItems'),
    reader<CombinedBill>(targetDb, uid, 'combinedBills'),
    reader<KhataEntry>(targetDb, uid, 'khata').catch((err: unknown) => {
      const msg = (err instanceof Error ? err.message : String(err || '')).toLowerCase();
      if (
        (err as { code?: string } | null)?.code === 'permission-denied' ||
        msg.includes('missing or insufficient permissions') ||
        msg.includes('permission-denied')
      ) {
        return [] as KhataEntry[];
      }
      throw err;
    }),
  ]);

  let shopProfile: ShopProfile | null = null;
  if (mode !== 'server') {
    try {
      const cachedProf = await getDocFromCache(doc(targetDb, 'shops', uid));
      if (cachedProf.exists()) {
        shopProfile = cachedProf.data() as ShopProfile;
      }
    } catch {
      // Ignore cache miss
    }
  } else {
    const profSnap = await getDocFromServer(doc(targetDb, 'shops', uid)).catch(() =>
      getDoc(doc(targetDb, 'shops', uid))
    );
    if (profSnap.exists()) {
      shopProfile = profSnap.data() as ShopProfile;
    }
  }

  return {
    shopProfile,
    inventory,
    sales,
    chargingTickets,
    returns,
    tehzabSales,
    terminalSales,
    expenses,
    warrantyClaims,
    barcodeItems,
    combinedBills,
    khataEntries,
  };
}

export async function probeSecondaryShopProfile(
  secondaryDb: Firestore | null,
  uid: string
): Promise<ShopProfile | null> {
  if (!secondaryDb) return null;
  await disableNetwork(secondaryDb).catch(() => {});
  try {
    const cached = await getDocFromCache(doc(secondaryDb, 'shops', uid));
    if (cached.exists()) return cached.data() as ShopProfile;
  } catch {
    return null;
  }
  return null;
}

export function buildSafeProfilePayload(
  uid: string,
  profile: Partial<ShopProfile>,
  fallbackEmail: string,
  fallbackUsername: string
): Record<string, unknown> {
  const email = sanitizeText(profile.email || fallbackEmail || 'owner@almakkabattery.com', FIELD_LIMITS.email);
  return {
    ownerId: uid,
    shopName: sanitizeText(profile.shopName || 'Al Makka Battery', FIELD_LIMITS.shopName) || 'Al Makka Battery',
    username: sanitizeText(profile.username || fallbackUsername || 'Shop Owner', FIELD_LIMITS.username) || 'Shop Owner',
    email: email.length >= 3 ? email : 'owner@almakkabattery.com',
    phone: sanitizeText(profile.phone || '', FIELD_LIMITS.phone),
    ...(profile.mobileNumber ? { mobileNumber: sanitizeText(profile.mobileNumber, FIELD_LIMITS.mobileNumber) } : {}),
    ...(profile.shopEmail ? { shopEmail: sanitizeText(profile.shopEmail, FIELD_LIMITS.email) } : {}),
    ...(profile.proprietorName ? { proprietorName: sanitizeText(profile.proprietorName, FIELD_LIMITS.proprietorName) } : {}),
    ...(profile.servedBy ? { servedBy: sanitizeText(profile.servedBy, FIELD_LIMITS.servedBy) } : {}),
    address: sanitizeText(profile.address || '', FIELD_LIMITS.address),
    currency: sanitizeText(profile.currency || 'Rs.', FIELD_LIMITS.currency) || 'Rs.',
    receiptFooter:
      sanitizeText(
        profile.receiptFooter ||
          'We have no other branch. New and second-hand battery & solar system repair work is done satisfactorily. Solar system installation is available.',
        FIELD_LIMITS.receiptFooter
      ) || 'Thank you for your business!',
    defaultTehzabRatePerLiter: clampNumber(
      Number(profile.defaultTehzabRatePerLiter) || 120,
      0,
      1000000
    ),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
}

/**
 * Safely merges records from Secondary Firestore DB (e.g., `(default)` vs named DB)
 * and device-local caches/snapshots into the authoritative Primary Firestore DB
 * without overwriting or corrupting existing cloud data.
 */
export async function mergeAllSourcesIntoPrimaryCloud(params: {
  uid: string;
  primaryDb: Firestore;
  secondaryDb: Firestore | null;
  fallbackEmail: string;
  fallbackUsername: string;
  localSnapshots: MergeableCollectionsSnapshot[];
}): Promise<CloudMergeResult> {
  const { uid, primaryDb, secondaryDb, fallbackEmail, fallbackUsername, localSnapshots } = params;

  // Fetch authoritative cloud state from server; throw if unreachable so we never treat stale cache as cloud state
  const primaryData = await fetchAllCollectionsFromDb(primaryDb, uid, 'server');
  const sources: MergeableCollectionsSnapshot[] = [];
  let secondaryDbReachable = false;

  // Rescue any offline/unsynced/cached docs still sitting in this device's primary IndexedDB cache
  try {
    const primaryLocalCache = await fetchAllCollectionsFromDb(primaryDb, uid, 'cache');
    sources.push(primaryLocalCache);
  } catch {
    // Non-fatal if IndexedDB cache is unavailable
  }

  if (secondaryDb) {
    try {
      const secondaryCachedData = await fetchAllCollectionsFromDb(secondaryDb, uid, 'cache-offline');
      secondaryDbReachable = true;
      sources.push(secondaryCachedData);
    } catch {
      secondaryDbReachable = false;
    }
  }

  for (const snap of localSnapshots) {
    if (snap) sources.push(snap);
  }

  // Ensure parent shop document exists on Primary before any subcollection writes (required by isShopOwner rule)
  let profileMigrated = false;
  if (!primaryData.shopProfile) {
    const sourceProfile =
      sources.map((s) => s.shopProfile).find((p): p is ShopProfile => Boolean(p && (!p.ownerId || p.ownerId === uid))) ||
      null;
    if (sourceProfile) {
      await setDoc(
        doc(primaryDb, 'shops', uid),
        buildSafeProfilePayload(uid, sourceProfile, fallbackEmail, fallbackUsername)
      );
      profileMigrated = true;
    } else {
      // Cannot merge subcollections if no shop profile exists anywhere for this account
      return {
        importedCount: 0,
        upgradedCount: 0,
        skippedCount: 0,
        failedCount: 0,
        profileMigrated: false,
        secondaryDbReachable,
        summary: 'No shop profile found to initialize merge.',
      };
    }
  }

  const seenInvIds = new Set((primaryData.inventory || []).map((i) => i.id));
  const seenSaleIds = new Set((primaryData.sales || []).map((s) => s.id));
  const seenSaleReceipts = new Set((primaryData.sales || []).map((s) => safeReceiptKey(s.receiptNo)).filter(Boolean));
  const seenSaleFingerprints = new Set(
    (primaryData.sales || []).map((s) =>
      makeBillFingerprint(s.receiptNo, s.saleDate, s.customerName, Number(s.totalAmount) || 0)
    )
  );
  const seenChgById = new Map((primaryData.chargingTickets || []).map((c) => [c.id, c]));
  const seenChgReceipts = new Set(
    (primaryData.chargingTickets || []).map((c) => safeReceiptKey(c.receiptNo)).filter(Boolean)
  );
  const seenChgFingerprints = new Set(
    (primaryData.chargingTickets || []).map((c) =>
      makeBillFingerprint(c.receiptNo, c.dropDate, c.customerName, Number(c.amount) || 0)
    )
  );
  const seenRetIds = new Set((primaryData.returns || []).map((r) => r.id));
  const seenRetReceipts = new Set(
    (primaryData.returns || []).map((r) => safeReceiptKey(r.receiptNo)).filter(Boolean)
  );
  const seenRetFingerprints = new Set(
    (primaryData.returns || []).map((r) =>
      makeBillFingerprint(r.receiptNo, r.returnDate, r.customerName, Number(r.refundAmount) || 0)
    )
  );
  const seenTzbIds = new Set((primaryData.tehzabSales || []).map((t) => t.id));
  const seenTzbReceipts = new Set(
    (primaryData.tehzabSales || []).map((t) => safeReceiptKey(t.receiptNo)).filter(Boolean)
  );
  const seenTzbFingerprints = new Set(
    (primaryData.tehzabSales || []).map((t) =>
      makeBillFingerprint(t.receiptNo, t.saleDate, t.customerName, Number(t.totalAmount) || 0)
    )
  );
  const seenTermIds = new Set((primaryData.terminalSales || []).map((t) => t.id));
  const seenExpIds = new Set((primaryData.expenses || []).map((e) => e.id));
  const seenBarcodeIds = new Set((primaryData.barcodeItems || []).map((b) => b.id));
  const seenBarcodeCodes = new Set(
    (primaryData.barcodeItems || []).map((b) => (b.code || '').trim().toUpperCase()).filter(Boolean)
  );
  const seenCombinedIds = new Set((primaryData.combinedBills || []).map((b) => b.id));
  const seenCombinedReceipts = new Set(
    (primaryData.combinedBills || []).map((b) => safeReceiptKey(b.receiptNo)).filter(Boolean)
  );
  const seenCombinedFingerprints = new Set(
    (primaryData.combinedBills || []).map((b) =>
      makeBillFingerprint(b.receiptNo, b.billDate, b.customerName, Number(b.totalAmount) || 0)
    )
  );
  const seenClaimIds = new Set((primaryData.warrantyClaims || []).map((w) => w.id));
  const seenClaimReceipts = new Set(
    (primaryData.warrantyClaims || []).map((w) => safeReceiptKey(w.receiptNo)).filter(Boolean)
  );
  const seenKhataIds = new Set((primaryData.khataEntries || []).map((k) => k.id));
  const seenKhataReceipts = new Set(
    (primaryData.khataEntries || []).map((k) => safeReceiptKey(k.receiptNo)).filter(Boolean)
  );
  const seenKhataFingerprints = new Set(
    (primaryData.khataEntries || []).map((k) =>
      makeBillFingerprint(k.receiptNo, k.billDate, k.customerName, Number(k.totalAmount) || 0)
    )
  );

  const createOps: { refPath: string; id: string; data: Record<string, unknown> }[] = [];
  const claimCreateOps: { refPath: string; id: string; data: Record<string, unknown> }[] = [];
  const chargingUpgrades: {
    id: string;
    status: 'charging' | 'ready' | 'delivered';
    paymentStatus: PaymentStatus;
    deliveredDate?: string;
    batteryStates: Record<string, { handoverStatus: 'pending' | 'received'; paymentStatus: PaymentStatus; deliveredDate: string }>;
  }[] = [];
  let skippedCount = 0;

  for (const src of sources) {
    // 1. Inventory
    for (const item of src.inventory || []) {
      if (item.ownerId && item.ownerId !== uid) continue;
      const cleanId = sanitizeId(item.id || '') || generateDocId('inv');
      if (seenInvIds.has(cleanId)) {
        skippedCount++;
        continue;
      }
      seenInvIds.add(cleanId);
      createOps.push({
        refPath: `shops/${uid}/inventory`,
        id: cleanId,
        data: {
          ownerId: uid,
          batteryName: sanitizeText(item.batteryName || 'Battery', FIELD_LIMITS.batteryName) || 'Battery',
          brand: sanitizeText(item.brand || '', FIELD_LIMITS.brand),
          capacityAh: sanitizeText(item.capacityAh || '100', FIELD_LIMITS.capacityAh) || '100',
          voltage: sanitizeText(item.voltage || '12V', FIELD_LIMITS.voltage) || '12V',
          purchasePrice: clampNumber(Number(item.purchasePrice) || 0, 0, 10000000),
          sellingPrice: clampNumber(Number(item.sellingPrice) || 0, 0, 10000000),
          quantity: clampNumber(Math.round(Number(item.quantity) || 0), 0, 1000000),
          minStockAlert: clampNumber(Math.round(Number(item.minStockAlert) || 0), 0, 100000),
          warrantyDefault: sanitizeText(item.warrantyDefault || '', FIELD_LIMITS.warranty),
          notes: sanitizeText(item.notes || '', FIELD_LIMITS.notes),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        },
      });
    }

    // 2. Battery Sales
    for (const sale of src.sales || []) {
      if (sale.ownerId && sale.ownerId !== uid) continue;
      const cleanId = sanitizeId(sale.id || '') || generateDocId('sale');
      const saleDate = ensureValidDate(sale.saleDate);
      const customerName = sanitizeText(sale.customerName || 'Customer', FIELD_LIMITS.customerName) || 'Customer';
      const totalAmount = clampNumber(Number(sale.totalAmount) || 0, 0, 100000000);
      const rawReceipt = buildValidReceiptNo(sale.receiptNo, 'AMB');
      const fp = makeBillFingerprint(rawReceipt, saleDate, customerName, totalAmount);
      if (seenSaleIds.has(cleanId) || seenSaleFingerprints.has(fp)) {
        skippedCount++;
        continue;
      }
      const receiptNo = resolveUniqueReceiptNo(rawReceipt, cleanId, seenSaleReceipts, 'AMB');
      const rKey = safeReceiptKey(receiptNo);
      seenSaleIds.add(cleanId);
      if (rKey) seenSaleReceipts.add(rKey);
      seenSaleFingerprints.add(fp);
      const safeWarrantyStatus =
        sale.warrantyStatus === 'active' || sale.warrantyStatus === 'none'
          ? { warrantyStatus: sale.warrantyStatus }
          : {};
      const safeWarrantyCard =
        typeof sale.warrantyCardNo === 'string' && sale.warrantyCardNo.trim()
          ? { warrantyCardNo: sanitizeText(sale.warrantyCardNo, FIELD_LIMITS.warranty) }
          : {};
      createOps.push({
        refPath: `shops/${uid}/sales`,
        id: cleanId,
        data: {
          ownerId: uid,
          receiptNo,
          saleDate: ensureValidDate(sale.saleDate),
          customerName: sanitizeText(sale.customerName || 'Customer', FIELD_LIMITS.customerName) || 'Customer',
          mobileNumber: sanitizeText(sale.mobileNumber || '', FIELD_LIMITS.mobileNumber),
          inventoryItemId: sanitizeId(sale.inventoryItemId || ''),
          batteryName: sanitizeText(sale.batteryName || 'Battery', FIELD_LIMITS.batteryName) || 'Battery',
          capacityAh: sanitizeText(sale.capacityAh || '100', FIELD_LIMITS.capacityAh) || '100',
          voltage: sanitizeText(sale.voltage || '12V', FIELD_LIMITS.voltage),
          quantity: clampNumber(Math.round(Number(sale.quantity) || 1), 1, 10000),
          warranty: sanitizeText(sale.warranty || '', FIELD_LIMITS.warranty),
          unitPrice: clampNumber(Number(sale.unitPrice) || 0, 0, 10000000),
          unitCost: clampNumber(Number(sale.unitCost) || 0, 0, 10000000),
          discount: clampNumber(Number(sale.discount) || 0, 0, 10000000),
          totalAmount: clampNumber(Number(sale.totalAmount) || 0, 0, 100000000),
          profit: clampNumber(Number(sale.profit) || 0, -100000000, 100000000),
          ...buildPaymentSplitFields(sale),
          ...safeWarrantyStatus,
          ...safeWarrantyCard,
          notes: sanitizeText(sale.notes || '', FIELD_LIMITS.notes),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        },
      });
    }

    // 3. Charging Tickets (respects newer Undo updates cleanly!)
    for (const chg of src.chargingTickets || []) {
      if (chg.ownerId && chg.ownerId !== uid) continue;
      const cleanId = sanitizeId(chg.id || '') || generateDocId('chg');
      const targetStatus: 'charging' | 'ready' | 'delivered' =
        chg.status === 'delivered' ? 'delivered' : chg.status === 'ready' ? 'ready' : 'charging';
      const resolvedDeliveredDate =
        targetStatus === 'delivered'
          ? sanitizeText(chg.deliveredDate || chg.dropDate || getTodayDateString(), 30) || getTodayDateString()
          : '';

      const existingPrimary = seenChgById.get(cleanId);
      if (existingPrimary) {
        const primaryUpdatedMs = getTimestampMillis(existingPrimary.updatedAt);
        const sourceUpdatedMs = getTimestampMillis(chg.updatedAt);
        if (sourceUpdatedMs > primaryUpdatedMs) {
          const primaryBatteries = resolveChargingBatteries(existingPrimary);
          const sourceBatteries = resolveChargingBatteries(chg);
          const sourceById = new Map(sourceBatteries.map((b) => [b.id, b]));
          let hasUpgrade = false;
          const nextStates: Record<
            string,
            { handoverStatus: 'pending' | 'received'; paymentStatus: PaymentStatus; deliveredDate: string }
          > = {};

          for (const pb of primaryBatteries) {
            const sb = sourceById.get(pb.id);
            const primaryReceived = pb.handoverStatus === 'received';
            const sourceReceived = sb?.handoverStatus === 'received';
            if (!primaryReceived && sourceReceived) {
              hasUpgrade = true;
              nextStates[pb.id] = {
                handoverStatus: 'received',
                paymentStatus: sb?.paymentStatus === 'paid' ? 'paid' : pb.paymentStatus,
                deliveredDate:
                  sanitizeText(sb?.deliveredDate || resolvedDeliveredDate || getTodayDateString(), 30) ||
                  getTodayDateString(),
              };
            } else {
              nextStates[pb.id] = {
                handoverStatus: pb.handoverStatus,
                paymentStatus: pb.paymentStatus,
                deliveredDate: sanitizeText(pb.deliveredDate || '', 30),
              };
            }
          }

          const allReceived = Object.values(nextStates).every((s) => s.handoverStatus === 'received');
          const allPaid = Object.values(nextStates).every((s) => s.paymentStatus === 'paid');

          if (
            existingPrimary.status !== 'delivered' &&
            (targetStatus === 'delivered' || allReceived)
          ) {
            const finalStates = Object.fromEntries(
              Object.entries(nextStates).map(([bid, st]) => [
                bid,
                {
                  handoverStatus: 'received' as const,
                  paymentStatus:
                    targetStatus === 'delivered' && st.paymentStatus !== 'paid'
                      ? (chg.paymentStatus === 'paid' ? 'paid' : st.paymentStatus)
                      : st.paymentStatus,
                  deliveredDate: st.deliveredDate || resolvedDeliveredDate || getTodayDateString(),
                },
              ])
            );
            chargingUpgrades.push({
              id: cleanId,
              status: 'delivered',
              paymentStatus: allPaid || chg.paymentStatus === 'paid' ? 'paid' : 'pending',
              deliveredDate: resolvedDeliveredDate || getTodayDateString(),
              batteryStates: finalStates,
            });
          } else if (hasUpgrade) {
            chargingUpgrades.push({
              id: cleanId,
              status: existingPrimary.status,
              paymentStatus: allPaid ? 'paid' : 'pending',
              batteryStates: nextStates,
            });
          } else {
            skippedCount++;
          }
        } else {
          skippedCount++;
        }
        continue;
      }

      const chgDropDate = ensureValidDate(chg.dropDate);
      const chgCustomerName = sanitizeText(chg.customerName || 'Customer', FIELD_LIMITS.customerName) || 'Customer';
      const chgAmount = clampNumber(Number(chg.amount) || 0, 0, 100000000);
      const rawChgReceipt = buildValidReceiptNo(chg.receiptNo, 'CHG');
      const chgFp = makeBillFingerprint(rawChgReceipt, chgDropDate, chgCustomerName, chgAmount);
      if (seenChgFingerprints.has(chgFp)) {
        skippedCount++;
        continue;
      }
      const receiptNo = resolveUniqueReceiptNo(rawChgReceipt, cleanId, seenChgReceipts, 'CHG');
      const rKey = safeReceiptKey(receiptNo);
      seenChgById.set(cleanId, chg);
      if (rKey) seenChgReceipts.add(rKey);
      seenChgFingerprints.add(chgFp);

      const paymentStatus: PaymentStatus =
        targetStatus === 'delivered' || chg.paymentStatus === 'paid' ? 'paid' : 'pending';
      const mergedBatteries: ChargingBatteryItem[] = Array.isArray(chg.batteries)
        ? chg.batteries
            .slice(0, 20)
            .map((b, idx) => ({
              id: sanitizeId(b.id || '') || `${cleanId}-battery-${idx + 1}`,
              batteryName: sanitizeText(b.batteryName || 'Battery', FIELD_LIMITS.batteryName) || 'Battery',
              voltage: sanitizeText(b.voltage || '150 Ah', FIELD_LIMITS.chargingVoltage) || '150 Ah',
              serialNumber: sanitizeText(b.serialNumber || '', FIELD_LIMITS.serialNumber),
              amount: clampNumber(Number(b.amount) || 0, 0, 100000000),
            }))
            .filter((b) => b.batteryName.length > 0)
        : [];
      const mergedBatteryStates =
        chg.batteryStates && typeof chg.batteryStates === 'object'
          ? Object.fromEntries(
              Object.entries(chg.batteryStates)
                .slice(0, 20)
                .filter(([, st]) => st && typeof st === 'object')
                .map(([bid, st]) => [
                  sanitizeId(bid) || bid.slice(0, 40),
                  {
                    handoverStatus:
                      st.handoverStatus === 'received' ? ('received' as const) : ('pending' as const),
                    paymentStatus: st.paymentStatus === 'paid' ? ('paid' as const) : ('pending' as const),
                    deliveredDate: sanitizeText(st.deliveredDate || '', 30),
                  },
                ])
            )
          : mergedBatteries.length > 0
            ? Object.fromEntries(
                mergedBatteries.map((b, idx) => [
                  b.id || `${cleanId}-battery-${idx + 1}`,
                  {
                    handoverStatus: targetStatus === 'delivered' ? ('received' as const) : ('pending' as const),
                    paymentStatus,
                    deliveredDate: targetStatus === 'delivered' ? resolvedDeliveredDate : '',
                  },
                ])
              )
            : undefined;
      const serial = sanitizeText(chg.serialNumber || '', FIELD_LIMITS.serialNumber);

      createOps.push({
        refPath: `shops/${uid}/charging`,
        id: cleanId,
        data: {
          ownerId: uid,
          receiptNo,
          dropDate: ensureValidDate(chg.dropDate),
          customerName: sanitizeText(chg.customerName || 'Customer', FIELD_LIMITS.customerName) || 'Customer',
          mobileNumber: sanitizeText(chg.mobileNumber || '', FIELD_LIMITS.mobileNumber),
          batteryName: sanitizeText(chg.batteryName || 'Battery', FIELD_LIMITS.batteryName) || 'Battery',
          voltage: sanitizeText(chg.voltage || '150 Ah', FIELD_LIMITS.chargingVoltage) || '150 Ah',
          ...(serial ? { serialNumber: serial } : {}),
          ...(mergedBatteries.length > 0 ? { batteries: mergedBatteries } : {}),
          ...(mergedBatteryStates && Object.keys(mergedBatteryStates).length > 0
            ? { batteryStates: mergedBatteryStates }
            : {}),
          amount: clampNumber(Number(chg.amount) || 0, 0, 100000000),
          paymentStatus,
          status: targetStatus,
          deliveredDate: resolvedDeliveredDate,
          ...buildPaymentSplitFields(chg),
          notes: sanitizeText(chg.notes || '', FIELD_LIMITS.notes),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        },
      });
    }

    // 4. Returns
    const validReturnTypes: ReturnTypeOption[] = [
      'warranty_claim',
      'cash_refund',
      'exchange',
      'defective_return',
    ];
    for (const ret of src.returns || []) {
      if (ret.ownerId && ret.ownerId !== uid) continue;
      const cleanId = sanitizeId(ret.id || '') || generateDocId('ret');
      const retDate = ensureValidDate(ret.returnDate);
      const retCustomerName = sanitizeText(ret.customerName || 'Customer', FIELD_LIMITS.customerName) || 'Customer';
      const retRefund = clampNumber(Number(ret.refundAmount) || 0, 0, 100000000);
      const rawRetReceipt = buildValidReceiptNo(ret.receiptNo, 'RET');
      const retFp = makeBillFingerprint(rawRetReceipt, retDate, retCustomerName, retRefund);
      if (seenRetIds.has(cleanId) || seenRetFingerprints.has(retFp)) {
        skippedCount++;
        continue;
      }
      const receiptNo = resolveUniqueReceiptNo(rawRetReceipt, cleanId, seenRetReceipts, 'RET');
      const rKey = safeReceiptKey(receiptNo);
      seenRetIds.add(cleanId);
      if (rKey) seenRetReceipts.add(rKey);
      seenRetFingerprints.add(retFp);
      const safeType = validReturnTypes.includes(ret.returnType) ? ret.returnType : 'warranty_claim';
      createOps.push({
        refPath: `shops/${uid}/returns`,
        id: cleanId,
        data: {
          ownerId: uid,
          receiptNo,
          originalReceiptNo: sanitizeText(ret.originalReceiptNo || '', FIELD_LIMITS.receiptNo),
          returnDate: ensureValidDate(ret.returnDate),
          customerName: sanitizeText(ret.customerName || 'Customer', FIELD_LIMITS.customerName) || 'Customer',
          mobileNumber: sanitizeText(ret.mobileNumber || '', FIELD_LIMITS.mobileNumber),
          batteryName: sanitizeText(ret.batteryName || 'Battery', FIELD_LIMITS.batteryName) || 'Battery',
          capacityAh: sanitizeText(ret.capacityAh || '', FIELD_LIMITS.capacityAh),
          quantity: clampNumber(Math.round(Number(ret.quantity) || 1), 1, 10000),
          returnType: safeType,
          refundAmount: clampNumber(Number(ret.refundAmount) || 0, 0, 100000000),
          restocked: Boolean(ret.restocked),
          inventoryItemId: sanitizeId(ret.inventoryItemId || ''),
          reason: sanitizeText(ret.reason || '', FIELD_LIMITS.reason),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        },
      });
    }

    // 5. Tehzab Sales
    const validTzbTypes: TehzabProductType[] = ['tehzab', 'distilled_water', 'electrolyte'];
    for (const tzb of src.tehzabSales || []) {
      if (tzb.ownerId && tzb.ownerId !== uid) continue;
      const cleanId = sanitizeId(tzb.id || '') || generateDocId('tzb');
      const tzbDate = ensureValidDate(tzb.saleDate);
      const tzbCustomerName = sanitizeText(tzb.customerName || 'Walk-in Customer', FIELD_LIMITS.customerName) || 'Walk-in Customer';
      const tzbTotal = clampNumber(Number(tzb.totalAmount) || 0, 0, 100000000);
      const rawTzbReceipt = buildValidReceiptNo(tzb.receiptNo, 'TZB');
      const tzbFp = makeBillFingerprint(rawTzbReceipt, tzbDate, tzbCustomerName, tzbTotal);
      if (seenTzbIds.has(cleanId) || seenTzbFingerprints.has(tzbFp)) {
        skippedCount++;
        continue;
      }
      const receiptNo = resolveUniqueReceiptNo(rawTzbReceipt, cleanId, seenTzbReceipts, 'TZB');
      const rKey = safeReceiptKey(receiptNo);
      seenTzbIds.add(cleanId);
      if (rKey) seenTzbReceipts.add(rKey);
      seenTzbFingerprints.add(tzbFp);
      const safeType = validTzbTypes.includes(tzb.productType) ? tzb.productType : 'tehzab';
      createOps.push({
        refPath: `shops/${uid}/tehzabSales`,
        id: cleanId,
        data: {
          ownerId: uid,
          receiptNo,
          saleDate: ensureValidDate(tzb.saleDate),
          customerName: sanitizeText(tzb.customerName || 'Walk-in Customer', FIELD_LIMITS.customerName) || 'Walk-in Customer',
          mobileNumber: sanitizeText(tzb.mobileNumber || '', FIELD_LIMITS.mobileNumber),
          productType: safeType,
          litersLabel: sanitizeText(tzb.litersLabel || '1L', FIELD_LIMITS.litersLabel) || '1L',
          litersNumeric: clampNumber(Number(tzb.litersNumeric) || 1, 0.1, 100000),
          quantity: clampNumber(Math.round(Number(tzb.quantity) || 1), 1, 10000),
          unitPrice: clampNumber(Number(tzb.unitPrice) || 0, 0, 1000000),
          totalAmount: clampNumber(Number(tzb.totalAmount) || 0, 0, 100000000),
          ...buildPaymentSplitFields(tzb),
          notes: sanitizeText(tzb.notes || '', FIELD_LIMITS.notes),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        },
      });
    }

    // 6. Terminal Sales
    for (const trm of src.terminalSales || []) {
      if (trm.ownerId && trm.ownerId !== uid) continue;
      const cleanId = sanitizeId(trm.id || '') || generateDocId('trm');
      if (seenTermIds.has(cleanId)) {
        skippedCount++;
        continue;
      }
      seenTermIds.add(cleanId);
      const qty = clampNumber(Math.round(Number(trm.quantity) || 1), 1, 10000);
      const price = clampNumber(Number(trm.price) || 0, 0, 100000000);
      const unitPrice = clampNumber(
        Number(trm.unitPrice) > 0 ? Number(trm.unitPrice) : price / qty,
        0,
        10000000
      );
      const receiptNo = sanitizeId(trm.receiptNo || '', FIELD_LIMITS.receiptNo) || getTerminalReceiptNo({ id: cleanId });
      createOps.push({
        refPath: `shops/${uid}/terminalSales`,
        id: cleanId,
        data: {
          ownerId: uid,
          receiptNo,
          saleDate: ensureValidDate(trm.saleDate),
          terminalName: sanitizeText(trm.terminalName || 'Battery Terminal', FIELD_LIMITS.terminalName) || 'Battery Terminal',
          quantity: qty,
          unitPrice,
          price,
          customerName: sanitizeText(trm.customerName || 'Walk-in Customer', FIELD_LIMITS.customerName),
          mobileNumber: sanitizeText(trm.mobileNumber || '', FIELD_LIMITS.mobileNumber),
          notes: sanitizeText(trm.notes || '', FIELD_LIMITS.notes),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        },
      });
    }

    // 7. Expenses
    for (const exp of src.expenses || []) {
      if (exp.ownerId && exp.ownerId !== uid) continue;
      const cleanId = sanitizeId(exp.id || '') || generateDocId('exp');
      if (seenExpIds.has(cleanId)) {
        skippedCount++;
        continue;
      }
      seenExpIds.add(cleanId);
      createOps.push({
        refPath: `shops/${uid}/expenses`,
        id: cleanId,
        data: {
          ownerId: uid,
          expenseDate: ensureValidDate(exp.expenseDate),
          expenseName: sanitizeText(exp.expenseName || 'Shop Expense', FIELD_LIMITS.expenseName) || 'Shop Expense',
          amount: clampNumber(Number(exp.amount) || 0, 0, 10000000),
          notes: sanitizeText(exp.notes || '', FIELD_LIMITS.notes),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        },
      });
    }

    // 8. Shop Barcodes
    const validCats: ShopBarcodeCategory[] = ['selling', 'charging', 'tehzab', 'terminal'];
    for (const bc of src.barcodeItems || []) {
      if (bc.ownerId && bc.ownerId !== uid) continue;
      const cleanId = sanitizeId(bc.id || '') || generateDocId('bc');
      const cleanCode = sanitizeBarcodeCode(bc.code || '') || `BC-${cleanId.slice(-4).toUpperCase()}`;
      if (seenBarcodeIds.has(cleanId) || seenBarcodeCodes.has(cleanCode.toUpperCase())) {
        skippedCount++;
        continue;
      }
      seenBarcodeIds.add(cleanId);
      seenBarcodeCodes.add(cleanCode.toUpperCase());
      const safeCat = validCats.includes(bc.category) ? bc.category : 'selling';
      const safeTzb = validTzbTypes.includes(bc.tehzabProductType) ? bc.tehzabProductType : 'tehzab';
      createOps.push({
        refPath: `shops/${uid}/barcodeItems`,
        id: cleanId,
        data: {
          ownerId: uid,
          code: cleanCode,
          category: safeCat,
          label: sanitizeText(bc.label || 'Shop Item', FIELD_LIMITS.barcodeLabel) || 'Shop Item',
          price: clampNumber(Number(bc.price) || 0, 0, 10000000),
          spec: sanitizeText(bc.spec || '', FIELD_LIMITS.barcodeSpec),
          litersNumeric: clampNumber(Number(bc.litersNumeric) || 0, 0, 100000),
          tehzabProductType: safeTzb,
          warranty: sanitizeText(bc.warranty || '', FIELD_LIMITS.warranty),
          inventoryItemId: sanitizeId(bc.inventoryItemId || ''),
          unitCost: clampNumber(Number(bc.unitCost) || 0, 0, 10000000),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        },
      });
    }

    // 9. Combined Bills
    for (const cb of src.combinedBills || []) {
      if (cb.ownerId && cb.ownerId !== uid) continue;
      if (!Array.isArray(cb.items) || cb.items.length === 0) continue;
      const cleanId = sanitizeId(cb.id || '') || generateDocId('pos');
      const cbDate = ensureValidDate(cb.billDate);
      const cbCustomerName = sanitizeText(cb.customerName || 'Walk-in Customer', FIELD_LIMITS.customerName) || 'Walk-in Customer';
      const cbTotal = clampNumber(Number(cb.totalAmount) || 0, 0, 100000000);
      const rawCbReceipt = buildValidReceiptNo(cb.receiptNo, 'POS');
      const cbFp = makeBillFingerprint(rawCbReceipt, cbDate, cbCustomerName, cbTotal);
      if (seenCombinedIds.has(cleanId) || seenCombinedFingerprints.has(cbFp)) {
        skippedCount++;
        continue;
      }
      const receiptNo = resolveUniqueReceiptNo(rawCbReceipt, cleanId, seenCombinedReceipts, 'POS');
      const rKey = safeReceiptKey(receiptNo);
      seenCombinedIds.add(cleanId);
      if (rKey) seenCombinedReceipts.add(rKey);
      seenCombinedFingerprints.add(cbFp);
      const safeItems = cb.items.slice(0, 30).map((it) => ({
        barcodeCode: sanitizeText(it.barcodeCode || '', FIELD_LIMITS.barcodeCode),
        category: validCats.includes(it.category) ? it.category : 'selling',
        label: sanitizeText(it.label || 'Item', FIELD_LIMITS.barcodeLabel) || 'Item',
        spec: sanitizeText(it.spec || '', FIELD_LIMITS.barcodeSpec),
        quantity: clampNumber(Math.round(Number(it.quantity) || 1), 1, 10000),
        unitPrice: clampNumber(Number(it.unitPrice) || 0, 0, 10000000),
        lineTotal: clampNumber(Number(it.lineTotal) || 0, 0, 100000000),
        warranty: sanitizeText(it.warranty || '', FIELD_LIMITS.warranty),
        linkedDocId: sanitizeId(it.linkedDocId || ''),
        linkedReceiptNo: sanitizeText(it.linkedReceiptNo || '', FIELD_LIMITS.receiptNo),
      }));
      createOps.push({
        refPath: `shops/${uid}/combinedBills`,
        id: cleanId,
        data: {
          ownerId: uid,
          receiptNo,
          billDate: ensureValidDate(cb.billDate),
          customerName: sanitizeText(cb.customerName || 'Walk-in Customer', FIELD_LIMITS.customerName) || 'Walk-in Customer',
          mobileNumber: sanitizeText(cb.mobileNumber || '', FIELD_LIMITS.mobileNumber),
          items: safeItems,
          itemCount: safeItems.length,
          subtotal: clampNumber(Number(cb.subtotal) || 0, 0, 100000000),
          discount: clampNumber(Number(cb.discount) || 0, 0, 10000000),
          totalAmount: clampNumber(Number(cb.totalAmount) || 0, 0, 100000000),
          paymentStatus: cb.paymentStatus === 'pending' ? 'pending' : 'paid',
          ...buildPaymentSplitFields(cb),
          notes: sanitizeText(cb.notes || '', FIELD_LIMITS.notes),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        },
      });
    }

    // 10. Warranty Claims (must follow parent sales commit)
    const validActions: WarrantyClaimAction[] = ['replaced_removed', 'voided_removed', 'company_claim'];
    for (const wc of src.warrantyClaims || []) {
      if (wc.ownerId && wc.ownerId !== uid) continue;
      const cleanId = sanitizeId(wc.id || '') || generateDocId('claim');
      const cleanSaleId = sanitizeId(wc.saleId || '');
      if (!cleanSaleId || !seenSaleIds.has(cleanSaleId)) {
        skippedCount++;
        continue;
      }
      const receiptNo = buildValidReceiptNo(wc.receiptNo, 'WRN');
      const rKey = safeReceiptKey(receiptNo);
      if (seenClaimIds.has(cleanId) || (rKey && seenClaimReceipts.has(rKey))) {
        skippedCount++;
        continue;
      }
      seenClaimIds.add(cleanId);
      if (rKey) seenClaimReceipts.add(rKey);
      const safeAction = validActions.includes(wc.claimAction) ? wc.claimAction : 'replaced_removed';
      claimCreateOps.push({
        refPath: `shops/${uid}/warrantyClaims`,
        id: cleanId,
        data: {
          ownerId: uid,
          receiptNo,
          saleId: cleanSaleId,
          originalReceiptNo: sanitizeText(wc.originalReceiptNo || receiptNo, FIELD_LIMITS.receiptNo) || receiptNo,
          claimDate: ensureValidDate(wc.claimDate),
          originalSaleDate: ensureValidDate(wc.originalSaleDate),
          customerName: sanitizeText(wc.customerName || 'Customer', FIELD_LIMITS.customerName) || 'Customer',
          mobileNumber: sanitizeText(wc.mobileNumber || '', FIELD_LIMITS.mobileNumber),
          batteryName: sanitizeText(wc.batteryName || 'Battery', FIELD_LIMITS.batteryName) || 'Battery',
          capacityAh: sanitizeText(wc.capacityAh || '', FIELD_LIMITS.capacityAh),
          warrantyPeriod: sanitizeText(wc.warrantyPeriod || '', FIELD_LIMITS.warranty),
          warrantyCardNo: sanitizeText(wc.warrantyCardNo || '', FIELD_LIMITS.warranty),
          oldBatterySerial: sanitizeText(wc.oldBatterySerial || '', FIELD_LIMITS.warranty),
          replacementSerial: sanitizeText(wc.replacementSerial || '', FIELD_LIMITS.warranty),
          claimAction: safeAction,
          diagnosticFault: sanitizeText(wc.diagnosticFault || 'Warranty Claim', FIELD_LIMITS.diagnosticFault) || 'Warranty Claim',
          notes: sanitizeText(wc.notes || '', FIELD_LIMITS.notes),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        },
      });
    }

    // 11. Khata (Customer Credit / Udhar Ledger)
    const validKhataSources: KhataSourceType[] = ['battery', 'tehzab', 'charging', 'manual'];
    const validKhataStatuses: KhataStatus[] = ['pending', 'partial', 'cleared'];
    const validKhataMethods: KhataPaymentMethod[] = ['cash', 'bank', 'scrap', 'other'];
    for (const kh of src.khataEntries || []) {
      if (kh.ownerId && kh.ownerId !== uid) continue;
      const cleanId = sanitizeId(kh.id || '') || generateDocId('kht');
      const billDate = ensureValidDate(kh.billDate);
      const customerName = sanitizeText(kh.customerName || 'Customer', FIELD_LIMITS.customerName) || 'Customer';
      const totalAmount = clampNumber(Number(kh.totalAmount) || 0, 0, 100000000);
      const rawReceipt = buildValidReceiptNo(kh.receiptNo, 'KHT');
      const khFp = makeBillFingerprint(rawReceipt, billDate, customerName, totalAmount);
      if (seenKhataIds.has(cleanId) || seenKhataFingerprints.has(khFp)) {
        skippedCount++;
        continue;
      }
      const receiptNo = resolveUniqueReceiptNo(rawReceipt, cleanId, seenKhataReceipts, 'KHT');
      const rKey = safeReceiptKey(receiptNo);
      seenKhataIds.add(cleanId);
      if (rKey) seenKhataReceipts.add(rKey);
      seenKhataFingerprints.add(khFp);

      const paidAmount = clampNumber(Number(kh.paidAmount) || 0, 0, totalAmount);
      const remainingAmount = Math.max(0, Math.round((totalAmount - paidAmount) * 100) / 100);
      const status: KhataStatus =
        remainingAmount <= 0
          ? 'cleared'
          : validKhataStatuses.includes(kh.status)
            ? kh.status
            : paidAmount > 0
              ? 'partial'
              : 'pending';
      const safePayments: KhataPaymentRecord[] = Array.isArray(kh.payments)
        ? kh.payments.slice(0, 50).map((p, idx) => ({
            id: sanitizeId(p.id || '') || `${cleanId}_p${idx}`,
            date: ensureValidDate(p.date || billDate),
            amount: clampNumber(Number(p.amount) || 0, 0, 100000000),
            method: validKhataMethods.includes(p.method) ? p.method : 'cash',
            note: sanitizeText(p.note || '', 160),
            recordedAt:
              typeof p.recordedAt === 'string' && p.recordedAt.length <= 40
                ? p.recordedAt
                : new Date().toISOString(),
          }))
        : [];
      const clearedDateRaw = sanitizeText(kh.clearedDate || '', 20);
      const clearedDate =
        status === 'cleared'
          ? ensureValidDate(clearedDateRaw || billDate)
          : '';
      createOps.push({
        refPath: `shops/${uid}/khata`,
        id: cleanId,
        data: {
          ownerId: uid,
          receiptNo,
          billDate,
          customerName,
          mobileNumber: sanitizeText(kh.mobileNumber || '', FIELD_LIMITS.mobileNumber),
          sourceType: validKhataSources.includes(kh.sourceType) ? kh.sourceType : 'manual',
          linkedDocId: sanitizeId(kh.linkedDocId || ''),
          linkedReceiptNo: sanitizeText(kh.linkedReceiptNo || '', FIELD_LIMITS.receiptNo),
          itemSummary: sanitizeText(kh.itemSummary || 'Credit Bill', FIELD_LIMITS.notes) || 'Credit Bill',
          totalAmount,
          paidAmount,
          remainingAmount,
          status,
          payments: safePayments,
          notes: sanitizeText(kh.notes || '', FIELD_LIMITS.notes),
          clearedDate,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        },
      });
    }
  }

  let succeededCreateOps = 0;
  let succeededClaimOps = 0;
  let succeededUpgrades = 0;
  let failedCount = 0;

  const commitWriteChunks = async (ops: { refPath: string; id: string; data: Record<string, unknown> }[]) => {
    const CHUNK_SIZE = 100;
    let okCount = 0;
    for (let i = 0; i < ops.length; i += CHUNK_SIZE) {
      const slice = ops.slice(i, i + CHUNK_SIZE);
      try {
        const batch = writeBatch(primaryDb);
        for (const op of slice) {
          batch.set(doc(primaryDb, op.refPath, op.id), op.data);
        }
        await batch.commit();
        okCount += slice.length;
      } catch {
        // Fallback per-doc so 1 malformed legacy record never aborts valid documents
        for (const op of slice) {
          try {
            await setDoc(doc(primaryDb, op.refPath, op.id), op.data);
            okCount += 1;
          } catch (singleErr) {
            failedCount += 1;
            console.warn(`Skipped invalid legacy doc during merge (${op.refPath}/${op.id}):`, singleErr);
          }
        }
      }
    }
    return okCount;
  };

  succeededCreateOps = await commitWriteChunks(createOps);
  succeededClaimOps = await commitWriteChunks(claimCreateOps);

  for (let i = 0; i < chargingUpgrades.length; i += 100) {
    const slice = chargingUpgrades.slice(i, i + 100);
    const buildUpgradePayload = (upd: (typeof chargingUpgrades)[number]) =>
      upd.status === 'delivered' && upd.deliveredDate
        ? {
            status: upd.status,
            paymentStatus: upd.paymentStatus,
            deliveredDate: upd.deliveredDate,
            batteryStates: upd.batteryStates,
            updatedAt: serverTimestamp(),
          }
        : {
            paymentStatus: upd.paymentStatus,
            batteryStates: upd.batteryStates,
            updatedAt: serverTimestamp(),
          };
    try {
      const batch = writeBatch(primaryDb);
      for (const upd of slice) {
        batch.update(doc(primaryDb, `shops/${uid}/charging`, upd.id), buildUpgradePayload(upd));
      }
      await batch.commit();
      succeededUpgrades += slice.length;
    } catch {
      for (const upd of slice) {
        try {
          await updateDoc(doc(primaryDb, `shops/${uid}/charging`, upd.id), buildUpgradePayload(upd));
          succeededUpgrades += 1;
        } catch {
          failedCount += 1;
        }
      }
    }
  }

  const importedCount = succeededCreateOps + succeededClaimOps;
  const upgradedCount = succeededUpgrades;
  const summary =
    importedCount === 0 && upgradedCount === 0 && !profileMigrated
      ? failedCount > 0
        ? `Merge finished with ${failedCount} skipped/rejected item(s) and ${skippedCount} already synced.`
        : `All cloud & device records are already in sync (${skippedCount} verified).`
      : `Merged ${importedCount} missing record(s)${
          upgradedCount > 0 ? `, updated ${upgradedCount} handover status(es)` : ''
        }${profileMigrated ? ' + restored Shop Profile' : ''}${
          failedCount > 0 ? ` (${failedCount} skipped)` : ''
        } safely without altering existing data.`;

  return {
    importedCount,
    upgradedCount,
    skippedCount,
    failedCount,
    profileMigrated,
    secondaryDbReachable,
    summary,
  };
}
