import type { Timestamp } from 'firebase/firestore';

export type NavPage =
  | 'dashboard'
  | 'selling'
  | 'inventory'
  | 'charging'
  | 'returns'
  | 'tehzab'
  | 'terminal'
  | 'expenses'
  | 'warranty'
  | 'claims'
  | 'khata'
  | 'history'
  | 'settings';

export type StatementPeriod = 'daily' | 'weekly' | 'monthly';

export type HistoryCategory =
  | 'combined'
  | 'battery'
  | 'tehzab'
  | 'terminal'
  | 'return'
  | 'charging'
  | 'khata'
  | 'expenses';

export type ShopBarcodeCategory = 'selling' | 'charging' | 'tehzab' | 'terminal';

export type ChargingStatus = 'charging' | 'ready' | 'delivered';
export type PaymentStatus = 'paid' | 'pending';
export type ReturnTypeOption =
  | 'warranty_claim'
  | 'cash_refund'
  | 'exchange'
  | 'defective_return';
export type TehzabProductType = 'tehzab' | 'distilled_water' | 'electrolyte';
export type WarrantyStatus = 'active' | 'claimed' | 'voided' | 'none';
export type WarrantyClaimAction = 'replaced_removed' | 'voided_removed' | 'company_claim';

export interface ShopProfile {
  ownerId: string;
  shopName: string;
  username: string;
  email: string;
  phone: string;
  mobileNumber?: string;
  shopEmail?: string;
  proprietorName?: string;
  servedBy?: string;
  address: string;
  currency: string;
  receiptFooter: string;
  defaultTehzabRatePerLiter: number;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface InventoryItem {
  id: string;
  ownerId: string;
  batteryName: string;
  brand: string;
  capacityAh: string;
  voltage: string;
  purchasePrice: number;
  sellingPrice: number;
  quantity: number;
  minStockAlert: number;
  warrantyDefault: string;
  notes: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface BatterySale {
  id: string;
  ownerId: string;
  receiptNo: string;
  saleDate: string;
  customerName: string;
  mobileNumber: string;
  inventoryItemId: string;
  batteryName: string;
  capacityAh: string;
  voltage: string;
  quantity: number;
  warranty: string;
  warrantyCardNo?: string;
  warrantyStatus?: WarrantyStatus;
  warrantyClaimedDate?: string;
  warrantyClaimReason?: string;
  warrantyReplacementSerial?: string;
  warrantyClaimId?: string;
  unitPrice: number;
  unitCost: number;
  discount: number;
  totalAmount: number;
  profit: number;
  paidCash?: number;
  paidBank?: number;
  paidScrap?: number;
  notes: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface WarrantyClaim {
  id: string;
  ownerId: string;
  receiptNo: string;
  saleId: string;
  originalReceiptNo: string;
  claimDate: string;
  originalSaleDate: string;
  customerName: string;
  mobileNumber: string;
  batteryName: string;
  capacityAh: string;
  warrantyPeriod: string;
  warrantyCardNo: string;
  oldBatterySerial: string;
  replacementSerial: string;
  claimAction: WarrantyClaimAction;
  diagnosticFault: string;
  notes: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface ChargingTicket {
  id: string;
  ownerId: string;
  receiptNo: string;
  dropDate: string;
  customerName: string;
  mobileNumber: string;
  batteryName: string;
  voltage: string;
  serialNumber?: string;
  batteries?: ChargingBatteryItem[];
  batteryStates?: Record<string, ChargingBatteryState>;
  amount: number;
  paymentStatus: PaymentStatus;
  paidCash?: number;
  paidBank?: number;
  paidScrap?: number;
  status: ChargingStatus;
  deliveredDate: string;
  notes: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface ChargingBatteryItem {
  id?: string;
  batteryName: string;
  voltage: string;
  serialNumber: string;
  amount: number;
}

export interface ChargingBatteryState {
  handoverStatus: 'pending' | 'received';
  paymentStatus: PaymentStatus;
  deliveredDate: string;
}

export interface BatteryReturn {
  id: string;
  ownerId: string;
  receiptNo: string;
  originalReceiptNo: string;
  returnDate: string;
  customerName: string;
  mobileNumber: string;
  batteryName: string;
  capacityAh: string;
  quantity: number;
  returnType: ReturnTypeOption;
  refundAmount: number;
  restocked: boolean;
  inventoryItemId: string;
  reason: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface TehzabSale {
  id: string;
  ownerId: string;
  receiptNo: string;
  saleDate: string;
  customerName: string;
  mobileNumber: string;
  productType: TehzabProductType;
  litersLabel: string;
  litersNumeric: number;
  quantity: number;
  unitPrice: number;
  totalAmount: number;
  paidCash?: number;
  paidBank?: number;
  paidScrap?: number;
  notes: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface TerminalSale {
  id: string;
  ownerId: string;
  receiptNo?: string;
  saleDate: string;
  terminalName: string;
  quantity?: number;
  unitPrice?: number;
  price: number;
  customerName?: string;
  mobileNumber?: string;
  notes?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface ShopExpense {
  id: string;
  ownerId: string;
  expenseDate: string;
  expenseName: string;
  amount: number;
  notes: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface ShopBarcodeItem {
  id: string;
  ownerId: string;
  code: string;
  category: ShopBarcodeCategory;
  label: string;
  price: number;
  spec: string;
  litersNumeric: number;
  tehzabProductType: TehzabProductType;
  warranty: string;
  inventoryItemId: string;
  unitCost: number;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface CombinedBillLineItem {
  barcodeCode: string;
  category: ShopBarcodeCategory;
  label: string;
  spec: string;
  quantity: number;
  unitPrice: number;
  lineTotal: number;
  warranty: string;
  linkedDocId: string;
  linkedReceiptNo: string;
}

export interface CombinedBill {
  id: string;
  ownerId: string;
  receiptNo: string;
  billDate: string;
  customerName: string;
  mobileNumber: string;
  items: CombinedBillLineItem[];
  itemCount: number;
  subtotal: number;
  discount: number;
  totalAmount: number;
  paymentStatus: PaymentStatus;
  paidCash?: number;
  paidBank?: number;
  paidScrap?: number;
  notes: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export type KhataSourceType = 'battery' | 'tehzab' | 'charging' | 'manual';
export type KhataStatus = 'pending' | 'partial' | 'cleared';
export type KhataPaymentMethod = 'cash' | 'bank' | 'scrap' | 'other';

export interface KhataPaymentRecord {
  id: string;
  date: string;
  amount: number;
  method: KhataPaymentMethod;
  note: string;
  recordedAt: string;
}

export interface KhataEntry {
  id: string;
  ownerId: string;
  receiptNo: string;
  billDate: string;
  customerName: string;
  mobileNumber: string;
  sourceType: KhataSourceType;
  linkedDocId: string;
  linkedReceiptNo: string;
  itemSummary: string;
  totalAmount: number;
  paidAmount: number;
  remainingAmount: number;
  status: KhataStatus;
  payments: KhataPaymentRecord[];
  notes: string;
  clearedDate: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export type ReceiptData =
  | { kind: 'combined'; data: CombinedBill }
  | { kind: 'battery'; data: BatterySale }
  | { kind: 'charging'; data: ChargingTicket }
  | { kind: 'return'; data: BatteryReturn }
  | { kind: 'tehzab'; data: TehzabSale }
  | { kind: 'terminal'; data: TerminalSale }
  | { kind: 'warranty_claim'; data: WarrantyClaim };

export type ActivityLogCategory =
  | 'sale'
  | 'charging'
  | 'tehzab'
  | 'terminal'
  | 'expense'
  | 'return'
  | 'inventory'
  | 'warranty'
  | 'khata'
  | 'barcode'
  | 'print'
  | 'search'
  | 'security';

export type ActivityLogAction =
  | 'bill_print'
  | 'bill_whatsapp'
  | 'bill_search'
  | 'combined_bill_create'
  | 'combined_bill_delete'
  | 'barcode_create'
  | 'barcode_edit'
  | 'barcode_delete'
  | 'sale_create'
  | 'sale_edit'
  | 'sale_delete'
  | 'charging_create'
  | 'charging_ready'
  | 'charging_deliver'
  | 'charging_handover_undo'
  | 'charging_edit'
  | 'charging_delete'
  | 'tehzab_create'
  | 'tehzab_edit'
  | 'tehzab_delete'
  | 'terminal_create'
  | 'terminal_edit'
  | 'terminal_delete'
  | 'expense_create'
  | 'expense_edit'
  | 'expense_delete'
  | 'return_create'
  | 'return_edit'
  | 'return_delete'
  | 'warranty_out'
  | 'khata_create'
  | 'khata_payment'
  | 'khata_clear'
  | 'khata_edit'
  | 'khata_delete'
  | 'inventory_create'
  | 'inventory_edit'
  | 'inventory_stock'
  | 'inventory_delete'
  | 'settings_update'
  | 'backup_restore'
  | 'password_change';

export interface ShopActivityLog {
  id: string;
  ownerId: string;
  category: ActivityLogCategory;
  action: ActivityLogAction;
  title: string;
  detail: string;
  refNo: string;
  actorName: string;
  actorEmail: string;
  createdAt?: Timestamp;
}
