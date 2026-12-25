import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  QrCode,
  Camera,
  ScanLine,
  Search,
  X,
  Printer,
  CheckCircle2,
  BatteryCharging,
  Stamp,
  Phone,
  Calendar,
  Zap,
  ShoppingCart,
  RotateCcw,
  Droplets,
  AlertCircle,
  Pencil,
  Trash2,
  Save,
  Smartphone,
  Wifi,
  Copy,
  Check,
  RefreshCw,
  Bluetooth,
  Power,
  ShieldCheck,
  ShieldAlert,
  AlertTriangle,
  ClipboardCheck,
  MessageCircle,
} from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import { auth } from '../firebase';
import { useShop } from '../context/ShopContext';
import type {
  ChargingTicket,
  CombinedBillLineItem,
  PaymentStatus,
  ReceiptData,
  ShopBarcodeItem,
  WarrantyClaimAction,
} from '../types/pos';
import { formatCurrency, formatDateDisplay, getTerminalReceiptNo } from '../utils/validation';
import { BARCODE_CATEGORY_META } from '../utils/barcode128';
import { COMMON_WARRANTY_FAULTS, evaluateBatteryWarranty } from '../utils/warranty';
import { getChargingHandoverSummary, isChargingTicketDelivered, resolveChargingBatteries } from '../utils/charging';
import { extractReceiptNoFromScan } from '../utils/qrBill';
import {
  checkRemoteScannerSessionStatus,
  clearActivePcScannerSession,
  closeRemoteScannerSession,
  createRemoteScannerSession,
  loadActivePcScannerSession,
  subscribeToRemoteScans,
  type RemoteScannerSessionInfo,
} from '../utils/remoteScanner';
import { ChargingScannerModal } from './ChargingScannerModal';
import { InventorySuggestInput } from './InventorySuggestInput';

interface UniversalBillScannerModalProps {
  open: boolean;
  openMobilePairSignal?: number;
  onOpen: () => void;
  onClose: () => void;
  onMobileConnectionChange?: (connected: boolean) => void;
  onBarcodeScanned?: (item: ShopBarcodeItem) => void;
  externalScanPayload?: { code: string; seq: number } | null;
}

const RETURN_TYPE_LABELS: Record<string, string> = {
  warranty_claim: 'Warranty Replacement',
  cash_refund: 'Cash Refund',
  exchange: 'Battery Exchange',
  defective_return: 'Defective Company Return',
};

const TEHZAB_TYPE_LABELS: Record<string, string> = {
  tehzab: 'Battery Acid (Tehzab)',
  distilled_water: 'Distilled Battery Water',
  electrolyte: 'Gravity Electrolyte',
};

const CLAIM_ACTION_LABELS: Record<WarrantyClaimAction, string> = {
  company_claim: 'Old Battery Taken for Company Claim',
  replaced_removed: 'Replaced & Warranty Out',
  voided_removed: 'Warranty Out (Voided)',
};

export function UniversalBillScannerModal({
  open,
  openMobilePairSignal = 0,
  onOpen,
  onClose,
  onMobileConnectionChange,
  onBarcodeScanned,
  externalScanPayload = null,
}: UniversalBillScannerModalProps) {
  const {
    user,
    authLoading,
    shopProfile,
    inventory,
    sales,
    chargingTickets,
    returns,
    tehzabSales,
    terminalSales,
    warrantyClaims,
    combinedBills,
    findBarcodeByCode,
    findBillByScan,
    deleteCombinedBill,
    updateBatterySale,
    deleteBatterySale,
    markChargingReady,
    deliverChargingTicket,
    updateChargingPayment,
    deleteChargingTicket,
    updateBatteryReturnReason,
    deleteBatteryReturn,
    updateTehzabSaleNotes,
    deleteTehzabSale,
    markBatteryWarrantyOut,
    setActiveReceipt,
    notify,
    logActivity,
  } = useShop();

  const currency = shopProfile?.currency || 'Rs.';
  const needsHostedPairingOrigin =
    typeof window !== 'undefined' &&
    (window.location.protocol !== 'https:' ||
      /^(localhost|127(?:\.\d{1,3}){3}|\[::1\])$/i.test(window.location.hostname));

  const [scanInput, setScanInput] = useState('');
  const [cameraOpen, setCameraOpen] = useState(false);
  const [showMobilePair, setShowMobilePair] = useState(false);
  const [remoteSession, setRemoteSession] = useState<RemoteScannerSessionInfo | null>(null);
  const [remoteCreating, setRemoteCreating] = useState(false);
  const [remoteError, setRemoteError] = useState('');
  const [remoteConnected, setRemoteConnected] = useState(false);
  const [remoteDeviceLabel, setRemoteDeviceLabel] = useState('');
  const [listenerNonce, setListenerNonce] = useState(0);
  const [copiedPairUrl, setCopiedPairUrl] = useState(false);
  const remoteCreatingRef = useRef(false);
  const [scannedRef, setScannedRef] = useState<{
    kind: ReceiptData['kind'];
    id: string;
  } | null>(null);
  const [notFoundCode, setNotFoundCode] = useState<string | null>(null);

  // Shopkeeper Inline Edit & Delete State
  const [editing, setEditing] = useState(false);
  const [savingEdit, setSavingEdit] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  // Inline Warranty Out Form State (Mandatory Fault/Reason)
  const [warrantyOutOpen, setWarrantyOutOpen] = useState(false);
  const [warrantyFault, setWarrantyFault] = useState('');
  const [warrantyAction, setWarrantyAction] = useState<WarrantyClaimAction>('company_claim');
  const [warrantyOldSerial, setWarrantyOldSerial] = useState('');
  const [warrantyRepSerial, setWarrantyRepSerial] = useState('');
  const [warrantyNotes, setWarrantyNotes] = useState('');
  const [warrantyError, setWarrantyError] = useState('');
  const [submittingWarrantyOut, setSubmittingWarrantyOut] = useState(false);

  // Battery Sale Edit Fields
  const [editDate, setEditDate] = useState('');
  const [editCustomer, setEditCustomer] = useState('');
  const [editMobile, setEditMobile] = useState('');
  const [editBattery, setEditBattery] = useState('');
  const [editCapacity, setEditCapacity] = useState('');
  const [editQty, setEditQty] = useState('1');
  const [editUnitPrice, setEditUnitPrice] = useState('0');
  const [editDiscount, setEditDiscount] = useState('0');
  const [editWarranty, setEditWarranty] = useState('');
  const [editNotes, setEditNotes] = useState('');

  // Charging Edit Fields
  const [editChgPayment, setEditChgPayment] = useState<PaymentStatus>('pending');
  const [editChgAmount, setEditChgAmount] = useState('0');
  const [batteryPaymentChoices, setBatteryPaymentChoices] = useState<Record<string, PaymentStatus>>(
    {}
  );
  const [receivingBatteryId, setReceivingBatteryId] = useState<string | null>(null);
  const receivingLockRef = useRef(false);

  const handleDeliverChargingBattery = useCallback(
    async (ticketId: string, batteryId: string, status: PaymentStatus) => {
      if (receivingLockRef.current) return;
      receivingLockRef.current = true;
      setReceivingBatteryId(batteryId);
      try {
        await deliverChargingTicket(ticketId, batteryId, status);
      } finally {
        receivingLockRef.current = false;
        setReceivingBatteryId(null);
      }
    },
    [deliverChargingTicket]
  );

  const inputRef = useRef<HTMLInputElement | null>(null);

  const resetWarrantyOutForm = useCallback(() => {
    setWarrantyOutOpen(false);
    setWarrantyFault('');
    setWarrantyAction('company_claim');
    setWarrantyOldSerial('');
    setWarrantyRepSerial('');
    setWarrantyNotes('');
    setWarrantyError('');
  }, []);

  // Always resolve the live Firestore record so updates reflect instantaneously
  const activeBill: ReceiptData | null = useMemo(() => {
    if (!scannedRef) return null;
    if (scannedRef.kind === 'combined') {
      const b = combinedBills.find((x) => x.id === scannedRef.id);
      return b ? { kind: 'combined', data: b } : null;
    }
    if (scannedRef.kind === 'battery') {
      const s = sales.find((x) => x.id === scannedRef.id);
      return s ? { kind: 'battery', data: s } : null;
    }
    if (scannedRef.kind === 'charging') {
      const c = chargingTickets.find((x) => x.id === scannedRef.id);
      return c ? { kind: 'charging', data: c } : null;
    }
    if (scannedRef.kind === 'return') {
      const r = returns.find((x) => x.id === scannedRef.id);
      return r ? { kind: 'return', data: r } : null;
    }
    if (scannedRef.kind === 'warranty_claim') {
      const w = warrantyClaims.find((x) => x.id === scannedRef.id);
      return w ? { kind: 'warranty_claim', data: w } : null;
    }
    if (scannedRef.kind === 'terminal') {
      const trm = terminalSales.find((x) => x.id === scannedRef.id);
      return trm ? { kind: 'terminal', data: trm } : null;
    }
    const t = tehzabSales.find((x) => x.id === scannedRef.id);
    return t ? { kind: 'tehzab', data: t } : null;
  }, [
    scannedRef,
    combinedBills,
    sales,
    chargingTickets,
    returns,
    tehzabSales,
    terminalSales,
    warrantyClaims,
  ]);

  const activeBatteryWarranty = useMemo(() => {
    if (!activeBill || activeBill.kind !== 'battery') return null;
    return evaluateBatteryWarranty(activeBill.data);
  }, [activeBill]);

  // Live linked charging tickets for Combined Bills (powers the smart Battery Receiving gate)
  const linkedCombinedCharging = useMemo(() => {
    if (!activeBill || activeBill.kind !== 'combined') return [];
    const entries: { lineItem: CombinedBillLineItem; ticket: ChargingTicket }[] = [];
    for (const item of activeBill.data.items) {
      if (item.category !== 'charging') continue;
      const ticket =
        chargingTickets.find((t) => item.linkedDocId && t.id === item.linkedDocId) ||
        chargingTickets.find(
          (t) =>
            item.linkedReceiptNo &&
            t.receiptNo.toLowerCase() === item.linkedReceiptNo.toLowerCase()
        );
      if (ticket) {
        entries.push({ lineItem: item, ticket });
      }
    }
    return entries;
  }, [activeBill, chargingTickets]);

  const batteryChoiceKey = useMemo(() => {
    if (activeBill?.kind === 'charging') return activeBill.data.id;
    if (activeBill?.kind === 'combined') {
      return linkedCombinedCharging.map(({ ticket }) => ticket.id).join('|');
    }
    return '';
  }, [activeBill, linkedCombinedCharging]);
  useEffect(() => {
    const tickets =
      activeBill?.kind === 'charging'
        ? [activeBill.data]
        : activeBill?.kind === 'combined'
          ? linkedCombinedCharging.map(({ ticket }) => ticket)
          : [];
    setBatteryPaymentChoices(
      Object.fromEntries(
        tickets.flatMap((ticket) =>
          resolveChargingBatteries(ticket).map((battery) => [
            battery.id,
            battery.paymentStatus,
          ])
        )
      )
    );
  }, [batteryChoiceKey]);

  const pendingCombinedCharging = useMemo(
    () => linkedCombinedCharging.filter((e) => !isChargingTicketDelivered(e.ticket)),
    [linkedCombinedCharging]
  );

  const hasPendingCombinedCharging =
    activeBill?.kind === 'combined' && pendingCombinedCharging.length > 0;
  const isStandaloneChargingUnreceived =
    activeBill?.kind === 'charging' && !isChargingTicketDelivered(activeBill.data);
  // Unified Conditional Gate: battery_received === false triggers Battery Receiving Form first
  const needsBatteryReceiving = isStandaloneChargingUnreceived || hasPendingCombinedCharging;
  const allCombinedChargingReceived =
    activeBill?.kind === 'combined' &&
    linkedCombinedCharging.length > 0 &&
    pendingCombinedCharging.length === 0;
  const combinedChargingDeliveredDate = useMemo(() => {
    if (!allCombinedChargingReceived) return '';
    return (
      linkedCombinedCharging
        .map((e) => e.ticket.deliveredDate)
        .filter(Boolean)
        .sort()
        .slice(-1)[0] || ''
    );
  }, [allCombinedChargingReceived, linkedCombinedCharging]);

  const startEditingBill = useCallback((bill: ReceiptData) => {
    setConfirmDelete(false);
    if (bill.kind === 'battery') {
      const s = bill.data;
      setEditDate(s.saleDate);
      setEditCustomer(s.customerName);
      setEditMobile(s.mobileNumber);
      setEditBattery(s.batteryName);
      setEditCapacity(s.capacityAh);
      setEditQty(String(s.quantity));
      setEditUnitPrice(String(s.unitPrice));
      setEditDiscount(String(s.discount));
      setEditWarranty(s.warranty);
      setEditNotes(s.notes);
    } else if (bill.kind === 'charging') {
      const c = bill.data;
      setEditChgPayment(c.paymentStatus);
      setEditChgAmount(String(c.amount));
      setEditNotes(c.notes);
    } else if (bill.kind === 'return') {
      setEditNotes(bill.data.reason);
    } else {
      setEditNotes(bill.data.notes || '');
    }
    setEditing(true);
  }, []);

  const handleOpenByRawScan = useCallback(
    (rawValue: string, sourceLabel?: string) => {
      const cleaned = rawValue.trim();
      if (!cleaned) return;

      // 1. Check Shop Barcode Catalog FIRST (e.g. BC-CHG-200, BC-TZB-15L) so phone/camera scans add directly to Multi-Item Bill!
      const matchedBarcode = findBarcodeByCode(cleaned);
      if (matchedBarcode && onBarcodeScanned) {
        setCameraOpen(false);
        setShowMobilePair(false);
        setNotFoundCode(null);
        setScanInput('');
        onClose();
        onBarcodeScanned(matchedBarcode);
        return;
      }

      const matched = findBillByScan(cleaned);
      setCameraOpen(false);
      setShowMobilePair(false);
      setEditing(false);
      setConfirmDelete(false);
      resetWarrantyOutForm();

      if (matched) {
        setScannedRef({ kind: matched.kind, id: matched.data.id });
        setNotFoundCode(null);
        setScanInput('');
        onOpen();
        notify(
          'success',
          sourceLabel
            ? `Bill ${matched.data.receiptNo} opened from ${sourceLabel}.`
            : `Bill ${matched.data.receiptNo} opened on screen.`
        );
        void logActivity({
          category: 'search',
          action: 'bill_search',
          title: sourceLabel ? `Bill Scanned (${sourceLabel})` : 'Bill Scanned / Searched',
          detail: `Opened ${matched.kind} bill for ${matched.data.customerName}.`,
          refNo: matched.data.receiptNo,
        });
      } else {
        const extracted = extractReceiptNoFromScan(cleaned) || cleaned;
        setScannedRef(null);
        setNotFoundCode(extracted);
        setScanInput(extracted);
        onOpen();
        notify('error', `No bill or shop barcode found for "${extracted}".`);
        void logActivity({
          category: 'search',
          action: 'bill_search',
          title: 'Bill Search (Not Found)',
          detail: `Searched "${extracted}" — no matching bill found.`,
          refNo: extracted.slice(0, 60),
        });
      }
    },
    [findBarcodeByCode, onBarcodeScanned, onClose, findBillByScan, resetWarrantyOutForm, notify, onOpen, logActivity]
  );

  // Auto-restore today's active PC pairing session from localStorage so refreshes never break the phone link
  useEffect(() => {
    if (!user || !user.emailVerified) return;
    let cancelled = false;
    const saved = loadActivePcScannerSession(user.uid);
    if (!saved) return;

    setRemoteSession((curr) => curr ?? saved);
    setRemoteConnected(true);
    setRemoteDeviceLabel((curr) => curr || 'Mobile Scanner');

    void checkRemoteScannerSessionStatus(saved.sessionId).then((status) => {
      if (cancelled) return;
      if (status === 'closed') {
        clearActivePcScannerSession(user.uid);
        setRemoteSession((curr) => (curr?.sessionId === saved.sessionId ? null : curr));
        setRemoteConnected(false);
        setRemoteDeviceLabel('');
      }
    });

    return () => {
      cancelled = true;
    };
  }, [user]);

  useEffect(() => {
    if (!remoteSession?.claimExpiresAtMs) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void checkRemoteScannerSessionStatus(remoteSession.sessionId).then((status) => {
        if (cancelled || status !== 'closed') return;
        clearActivePcScannerSession(remoteSession.ownerId);
        setRemoteSession((current) =>
          current?.sessionId === remoteSession.sessionId ? null : current
        );
        setRemoteConnected(false);
        setRemoteDeviceLabel('');
        setRemoteError('Pairing QR expired or disconnected. Generate a fresh QR to pair a phone.');
      });
    }, Math.max(0, remoteSession.claimExpiresAtMs - Date.now() + 250));
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [remoteSession?.sessionId, remoteSession?.claimExpiresAtMs, remoteSession?.ownerId]);

  const startMobilePairingSession = useCallback(
    async (forceNew = false) => {
      if (remoteCreatingRef.current) return;
      if (remoteSession && !forceNew) return;

      remoteCreatingRef.current = true;
      setRemoteError('');
      setRemoteCreating(true);
      try {
        if (typeof navigator !== 'undefined' && navigator.onLine === false) {
          const message = 'You are offline. Connect to the internet to generate a Mobile Pairing QR.';
          setRemoteError(message);
          notify('error', message);
          return;
        }

        if (!user && !auth.currentUser) {
          await Promise.race([
            auth.authStateReady(),
            new Promise<void>((resolve) => window.setTimeout(resolve, 5000)),
          ]);
        }
        const activeUser = user || auth.currentUser;
        if (!activeUser || !activeUser.emailVerified) {
          const message = 'Please sign in with a verified account to pair a mobile camera.';
          setRemoteError(message);
          notify('error', message);
          return;
        }

        if (forceNew) {
          if (remoteSession) {
            void closeRemoteScannerSession(remoteSession.sessionId, activeUser.uid);
          }
          clearActivePcScannerSession(activeUser.uid);
          setRemoteSession(null);
        } else {
          const saved = loadActivePcScannerSession(activeUser.uid);
          if (saved) {
            const status = await checkRemoteScannerSessionStatus(saved.sessionId);
            if (status !== 'closed') {
              setRemoteSession(saved);
              return;
            }
            clearActivePcScannerSession(activeUser.uid);
          }
        }

        setRemoteConnected(false);
        setRemoteDeviceLabel('');
        const created = await createRemoteScannerSession(
          activeUser.uid,
          shopProfile?.shopName || 'Al Makka Battery'
        );
        setRemoteSession(created);
      } catch (error) {
        const message =
          error instanceof Error && error.message.trim()
            ? error.message
            : 'Could not generate mobile pairing QR. Check internet connection and tap Retry QR.';
        setRemoteError(message);
        notify('error', message);
      } finally {
        remoteCreatingRef.current = false;
        setRemoteCreating(false);
      }
    },
    [user, shopProfile?.shopName, remoteSession, notify]
  );

  const startMobilePairingSessionRef = useRef(startMobilePairingSession);
  startMobilePairingSessionRef.current = startMobilePairingSession;

  const handleDisconnectMobile = useCallback(async () => {
    if (!remoteSession) return;
    const idToClose = remoteSession.sessionId;
    const ownerId = user?.uid || remoteSession.ownerId;
    setRemoteSession(null);
    setRemoteConnected(false);
    setRemoteDeviceLabel('');
    await closeRemoteScannerSession(idToClose, ownerId);
    notify('info', 'Mobile camera scanner disconnected.');
  }, [remoteSession, user?.uid, notify]);

  // Notify parent Layout/ChargingPage when mobile phone live status changes
  useEffect(() => {
    onMobileConnectionChange?.(Boolean(remoteSession && remoteConnected));
  }, [remoteSession, remoteConnected, onMobileConnectionChange]);

  // Re-attach live scan stream cleanly if PC wakes from sleep or regains network
  useEffect(() => {
    if (!remoteSession) return;
    const handleWake = () => {
      if (document.visibilityState === 'visible') {
        setListenerNonce((n) => n + 1);
      }
    };
    window.addEventListener('online', handleWake);
    document.addEventListener('visibilitychange', handleWake);
    return () => {
      window.removeEventListener('online', handleWake);
      document.removeEventListener('visibilitychange', handleWake);
    };
  }, [remoteSession]);

  // Keep real-time Firestore subscription alive across ALL pages while a mobile phone is paired!
  const handleOpenByRawScanRef = useRef(handleOpenByRawScan);
  handleOpenByRawScanRef.current = handleOpenByRawScan;
  const lastConnectToastRef = useRef<number>(0);

  useEffect(() => {
    if (!remoteSession) return;
    const activeSessionId = remoteSession.sessionId;
    const activeOwnerId = remoteSession.ownerId;

    const unsub = subscribeToRemoteScans(activeSessionId, activeOwnerId, {
      onPhoneConnected: (deviceLabel) => {
        setRemoteConnected(true);
        setRemoteDeviceLabel(deviceLabel);
        const now = Date.now();
        // Avoid repeating toast on silent phone app-resume pings within 2 minutes
        if (now - lastConnectToastRef.current > 120000) {
          lastConnectToastRef.current = now;
          notify('success', `${deviceLabel} connected! Stays live all day until Disconnect.`);
        }
      },
      onScan: (scanCode, deviceLabel) => {
        setRemoteConnected(true);
        setRemoteDeviceLabel(deviceLabel);
        handleOpenByRawScanRef.current(scanCode, deviceLabel);
      },
      onSessionClosed: () => {
        clearActivePcScannerSession(activeOwnerId);
        setRemoteSession((curr) => (curr?.sessionId === activeSessionId ? null : curr));
        setRemoteConnected(false);
        setRemoteDeviceLabel('');
      },
      onError: () => {
        // Non-fatal transient listener warning — Firestore resumes automatically
      },
    });
    return () => unsub();
  }, [remoteSession, listenerNonce, notify]);

  // Open directly to the Connect Mobile Camera pairing screen when triggered from Header or ChargingPage
  const lastHandledPairSignalRef = useRef(0);
  useEffect(() => {
    if (openMobilePairSignal > 0 && openMobilePairSignal !== lastHandledPairSignalRef.current) {
      lastHandledPairSignalRef.current = openMobilePairSignal;
      setScannedRef(null);
      setNotFoundCode(null);
      setEditing(false);
      setConfirmDelete(false);
      setCameraOpen(false);
      setRemoteError('');
      setShowMobilePair(true);
      void startMobilePairingSessionRef.current(false);
    }
  }, [openMobilePairSignal]);

  // Automatically generate pairing QR once auth completes if Pair Phone panel opened during warm hydration
  useEffect(() => {
    if (
      open &&
      showMobilePair &&
      !remoteSession &&
      !remoteCreating &&
      !remoteError &&
      !authLoading &&
      user?.uid &&
      user.emailVerified
    ) {
      void startMobilePairingSessionRef.current(false);
    }
  }, [open, showMobilePair, remoteSession, remoteCreating, remoteError, authLoading, user]);

  // Handle external USB bill scan routed from AppShell when scanner modal was not mounted yet
  const lastExternalScanSeqRef = useRef(0);
  useEffect(() => {
    if (!externalScanPayload || externalScanPayload.seq === lastExternalScanSeqRef.current) return;
    lastExternalScanSeqRef.current = externalScanPayload.seq;
    handleOpenByRawScanRef.current(externalScanPayload.code, 'USB Scanner');
  }, [externalScanPayload]);

  const handleCopyPairUrl = async () => {
    if (!remoteSession) return;
    try {
      try {
        await navigator.clipboard.writeText(remoteSession.pairUrl);
      } catch {
        const input = document.createElement('textarea');
        input.value = remoteSession.pairUrl;
        input.setAttribute('readonly', '');
        input.style.position = 'fixed';
        input.style.opacity = '0';
        document.body.appendChild(input);
        let copied = false;
        try {
          input.select();
          copied = document.execCommand('copy');
        } finally {
          input.remove();
        }
        if (!copied) throw new Error('Clipboard access is unavailable.');
      }
      setCopiedPairUrl(true);
      notify('success', 'Mobile scanner pairing link copied.');
      setTimeout(() => setCopiedPairUrl(false), 2000);
    } catch {
      notify('error', 'Could not copy link. Scan the QR code directly with your phone camera.');
    }
  };

  // Global Physical USB / Handheld QR Scanner Listener + F2 Shortcut (Works on EVERY POS Page!)
  useEffect(() => {
    let buffer = '';
    let lastKeyTime = 0;

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'F2' && !e.ctrlKey && !e.altKey && !e.metaKey) {
        e.preventDefault();
        setScannedRef(null);
        setNotFoundCode(null);
        setEditing(false);
        setConfirmDelete(false);
        onOpen();
        return;
      }

      if (e.key === 'Escape' && open && !cameraOpen) {
        e.preventDefault();
        if (editing) {
          setEditing(false);
        } else {
          onClose();
        }
        return;
      }

      const target = e.target as HTMLElement | null;
      const isEditable =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);

      if (isEditable || cameraOpen) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;

      const now = Date.now();
      if (now - lastKeyTime > 85) {
        buffer = '';
      }
      lastKeyTime = now;

      if (e.key === 'Enter') {
        if (buffer.length >= 4) {
          const code = buffer;
          buffer = '';
          const matchedBarcode = findBarcodeByCode(code);
          if (matchedBarcode) {
            e.preventDefault();
            handleOpenByRawScan(code);
            return;
          }
          const extracted = extractReceiptNoFromScan(code);
          if (extracted) {
            e.preventDefault();
            handleOpenByRawScan(code);
          }
        } else {
          buffer = '';
        }
        return;
      }

      if (typeof e.key === 'string' && e.key.length === 1) {
        buffer += e.key;
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, cameraOpen, editing, onOpen, onClose, findBarcodeByCode, handleOpenByRawScan]);

  useEffect(() => {
    if (open && !activeBill && !cameraOpen) {
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, [open, activeBill, cameraOpen]);

  const quickSearchResults = useMemo<ReceiptData[]>(() => {
    const q = scanInput.trim().toLowerCase();
    if (!q) return [];
    const results: ReceiptData[] = [];

    for (const b of combinedBills) {
      if (
        b.receiptNo.toLowerCase().includes(q) ||
        b.customerName.toLowerCase().includes(q) ||
        b.mobileNumber.toLowerCase().includes(q) ||
        b.items.some((it) => it.label.toLowerCase().includes(q))
      ) {
        results.push({ kind: 'combined', data: b });
      }
    }
    for (const s of sales) {
      if (
        s.receiptNo.toLowerCase().includes(q) ||
        s.customerName.toLowerCase().includes(q) ||
        s.mobileNumber.toLowerCase().includes(q) ||
        s.batteryName.toLowerCase().includes(q)
      ) {
        results.push({ kind: 'battery', data: s });
      }
    }
    for (const c of chargingTickets) {
      if (
        c.receiptNo.toLowerCase().includes(q) ||
        c.customerName.toLowerCase().includes(q) ||
        c.mobileNumber.toLowerCase().includes(q) ||
        c.batteryName.toLowerCase().includes(q)
      ) {
        results.push({ kind: 'charging', data: c });
      }
    }
    for (const r of returns) {
      if (
        r.receiptNo.toLowerCase().includes(q) ||
        r.originalReceiptNo.toLowerCase().includes(q) ||
        r.customerName.toLowerCase().includes(q) ||
        r.mobileNumber.toLowerCase().includes(q) ||
        r.batteryName.toLowerCase().includes(q)
      ) {
        results.push({ kind: 'return', data: r });
      }
    }
    for (const t of tehzabSales) {
      if (
        t.receiptNo.toLowerCase().includes(q) ||
        t.customerName.toLowerCase().includes(q) ||
        t.mobileNumber.toLowerCase().includes(q)
      ) {
        results.push({ kind: 'tehzab', data: t });
      }
    }
    for (const w of warrantyClaims) {
      if (
        w.receiptNo.toLowerCase().includes(q) ||
        w.originalReceiptNo.toLowerCase().includes(q) ||
        w.customerName.toLowerCase().includes(q) ||
        w.mobileNumber.toLowerCase().includes(q) ||
        w.batteryName.toLowerCase().includes(q)
      ) {
        results.push({ kind: 'warranty_claim', data: w });
      }
    }

    return results.slice(0, 12);
  }, [scanInput, combinedBills, sales, chargingTickets, returns, tehzabSales, warrantyClaims]);

  const handleManualSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!scanInput.trim()) return;
    handleOpenByRawScan(scanInput);
  };

  const handleCloseAll = () => {
    setCameraOpen(false);
    setShowMobilePair(false);
    setScannedRef(null);
    setNotFoundCode(null);
    setScanInput('');
    setEditing(false);
    setConfirmDelete(false);
    resetWarrantyOutForm();
    onClose();
  };

  const handleConfirmWarrantyOut = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeBill || activeBill.kind !== 'battery') return;
    const cleanReason = warrantyFault.trim();
    if (!cleanReason) {
      setWarrantyError('Please enter or select the battery fault / reason (required).');
      return;
    }
    setWarrantyError('');
    setSubmittingWarrantyOut(true);
    try {
      await markBatteryWarrantyOut({
        saleId: activeBill.data.id,
        diagnosticFault: cleanReason,
        claimAction: warrantyAction,
        oldBatterySerial: warrantyOldSerial.trim(),
        replacementSerial: warrantyRepSerial.trim(),
        notes: warrantyNotes.trim(),
      });
      resetWarrantyOutForm();
    } catch (err) {
      setWarrantyError(err instanceof Error ? err.message : 'Failed to mark Warranty Out.');
    } finally {
      setSubmittingWarrantyOut(false);
    }
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeBill) return;
    setSavingEdit(true);
    try {
      if (activeBill.kind === 'battery') {
        const qty = Math.max(1, Math.round(Number(editQty) || 1));
        const unitPrice = Math.max(0, Number(editUnitPrice) || 0);
        const discount = Math.max(0, Number(editDiscount) || 0);
        const totalAmount = Math.max(0, unitPrice * qty - discount);
        await updateBatterySale(activeBill.data.id, {
          saleDate: editDate || activeBill.data.saleDate,
          customerName: editCustomer.trim() || activeBill.data.customerName,
          mobileNumber: editMobile.trim(),
          batteryName: editBattery.trim() || activeBill.data.batteryName,
          capacityAh: editCapacity.trim() || activeBill.data.capacityAh,
          quantity: qty,
          warranty: editWarranty.trim(),
          unitPrice,
          unitCost: activeBill.data.unitCost,
          discount,
          totalAmount,
          notes: editNotes.trim(),
        });
      } else if (activeBill.kind === 'charging') {
        if (activeBill.data.status !== 'delivered') {
          await updateChargingPayment(
            activeBill.data.id,
            editChgPayment,
            Math.max(0, Number(editChgAmount) || 0),
            editNotes.trim()
          );
        }
      } else if (activeBill.kind === 'return') {
        await updateBatteryReturnReason(activeBill.data.id, editNotes.trim());
      } else if (activeBill.kind === 'tehzab') {
        await updateTehzabSaleNotes(activeBill.data.id, editNotes.trim());
      }
      setEditing(false);
    } finally {
      setSavingEdit(false);
    }
  };

  const handleConfirmDeleteBill = async () => {
    if (!activeBill) return;
    const { kind, data } = activeBill;
    setConfirmDelete(false);
    setEditing(false);
    setScannedRef(null);
    if (kind === 'combined') {
      await deleteCombinedBill(data.id);
    } else if (kind === 'battery') {
      await deleteBatterySale(data.id);
    } else if (kind === 'charging') {
      await deleteChargingTicket(data.id);
    } else if (kind === 'return') {
      await deleteBatteryReturn(data.id);
    } else if (kind === 'tehzab') {
      await deleteTehzabSale(data.id);
    }
  };

  const billBadgeMeta: Record<
    ReceiptData['kind'],
    { label: string; colorClass: string; icon: React.ComponentType<{ className?: string }> }
  > = {
    combined: {
      label: 'COMBINED POS BILL',
      colorClass: 'bg-blue-50 text-blue-800 border-blue-200',
      icon: ShoppingCart,
    },
    battery: {
      label: 'BATTERY SALE BILL',
      colorClass: 'bg-blue-50 text-blue-800 border-blue-200',
      icon: ShoppingCart,
    },
    charging: {
      label: 'CHARGING BILL',
      colorClass: 'bg-amber-50 text-amber-800 border-amber-200',
      icon: BatteryCharging,
    },
    return: {
      label: 'RETURN / CLAIM BILL',
      colorClass: 'bg-red-50 text-red-800 border-red-200',
      icon: RotateCcw,
    },
    tehzab: {
      label: 'TEHZAB SALE BILL',
      colorClass: 'bg-cyan-50 text-cyan-800 border-cyan-200',
      icon: Droplets,
    },
    terminal: {
      label: 'TERMINAL SALE BILL',
      colorClass: 'bg-indigo-50 text-indigo-800 border-indigo-200',
      icon: ShoppingCart,
    },
    warranty_claim: {
      label: 'WARRANTY CLAIM SLIP',
      colorClass: 'bg-red-50 text-red-800 border-red-300',
      icon: ClipboardCheck,
    },
  };

  const canEditActiveBill =
    activeBill !== null &&
    activeBill.kind !== 'warranty_claim' &&
    activeBill.kind !== 'combined' &&
    activeBill.kind !== 'terminal' &&
    !(activeBill.kind === 'charging' && activeBill.data.status === 'delivered') &&
    !(
      activeBill.kind === 'battery' &&
      (activeBill.data.warrantyStatus === 'claimed' || activeBill.data.warrantyStatus === 'voided')
    );

  const canDeleteActiveBill =
    activeBill !== null &&
    activeBill.kind !== 'warranty_claim' &&
    activeBill.kind !== 'terminal';

  const computedBatteryEditTotal = Math.max(
    0,
    (Number(editUnitPrice) || 0) * Math.max(1, Math.round(Number(editQty) || 1)) -
      (Number(editDiscount) || 0)
  );

  const editInputCls =
    'w-full h-11 sm:h-9 px-3 text-base sm:text-sm text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600';
  const activeReceiptNo = activeBill
    ? activeBill.kind === 'terminal'
      ? getTerminalReceiptNo(activeBill.data)
      : activeBill.data.receiptNo
    : '';

  if (!open && !cameraOpen) return null;

  return (
    <>
      {open && !cameraOpen && (
        <div
          className="no-print fixed inset-0 z-50 bg-slate-900/55 backdrop-blur-[2px] flex items-center justify-center p-2.5 sm:p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
          aria-label="Universal Bill QR Scanner"
        >
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-2xl shadow-2xl overflow-hidden my-auto max-h-[94vh] flex flex-col">
            {/* Modal Header */}
            <div className="px-4 sm:px-5 py-3.5 sm:py-4 border-b border-slate-200 bg-slate-50 flex items-center justify-between gap-3 shrink-0">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-9 h-9 rounded-lg bg-blue-700 text-white flex items-center justify-center shrink-0">
                  <QrCode className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <h2 className="text-sm sm:text-base font-extrabold text-slate-900 font-display truncate">
                    {activeBill
                      ? needsBatteryReceiving && !editing
                        ? `Battery Receiving · ${activeReceiptNo}`
                        : `Bill ${activeReceiptNo}`
                      : 'Barcode & Bill Scanner'}
                  </h2>
                  <p className="text-[11px] sm:text-xs text-slate-500 truncate">
                    {activeBill
                      ? editing
                        ? 'Edit bill details — updates save live to Firestore'
                        : needsBatteryReceiving
                        ? 'Battery not received yet — complete receiving form to open final bill'
                        : 'Check Warranty, Stamp Status, Print, or Manage Bill'
                      : 'Scan 1D Shop Barcodes to create a bill, or scan any printed Bill'}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
                {activeBill && !editing && (
                  <button
                    type="button"
                    onClick={() => {
                      setScannedRef(null);
                      setNotFoundCode(null);
                      setScanInput('');
                      setConfirmDelete(false);
                      resetWarrantyOutForm();
                    }}
                    className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 text-xs font-bold text-blue-700 bg-blue-50 hover:bg-blue-100 rounded-lg cursor-pointer"
                  >
                    <ScanLine className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">Scan Another</span>
                    <span className="sm:hidden">New</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleCloseAll}
                  aria-label="Close scanner"
                  className="p-2 text-slate-500 hover:text-slate-900 hover:bg-slate-200 rounded-lg cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="overflow-y-auto flex-1">
            {/* MODE 1: SCAN / LOOKUP ANY BILL */}
            {!activeBill ? (
              <div className="p-4 sm:p-6 space-y-4 sm:space-y-5">
                <form onSubmit={handleManualSubmit} className="space-y-3">
                  <label
                    htmlFor="universal-scan-input"
                    className="block text-xs font-bold text-slate-700"
                  >
                    Scan 1D Barcode or Search by Bill #, Customer Name, or Mobile
                  </label>
                  <div className="flex flex-col sm:flex-row gap-2.5">
                    <div className="relative flex-1">
                      <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                      <input
                        ref={inputRef}
                        id="universal-scan-input"
                        type="text"
                        value={scanInput}
                        onChange={(e) => {
                          setScanInput(e.target.value);
                          if (notFoundCode) setNotFoundCode(null);
                        }}
                        placeholder="BC-CHG- / BC-TZB- / POS- / CHG- / AMB- or customer name..."
                        className="w-full h-11 pl-10 pr-9 text-base sm:text-sm bg-slate-50 border border-slate-300 rounded-lg focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600 font-mono-num"
                      />
                      {scanInput && (
                        <button
                          type="button"
                          onClick={() => {
                            setScanInput('');
                            setNotFoundCode(null);
                          }}
                          className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      )}
                    </div>

                    <div className="grid grid-cols-3 sm:flex gap-2">
                      <button
                        type="submit"
                        className="h-11 px-3 sm:px-4 text-xs sm:text-sm font-bold text-white bg-blue-700 hover:bg-blue-800 rounded-lg whitespace-nowrap cursor-pointer"
                      >
                        Open Bill
                      </button>

                      <button
                        type="button"
                        onClick={() => setCameraOpen(true)}
                        className="inline-flex items-center justify-center gap-1.5 h-11 px-3 sm:px-3.5 text-xs sm:text-sm font-bold text-slate-800 bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded-lg whitespace-nowrap cursor-pointer"
                      >
                        <Camera className="w-4 h-4 text-blue-700" />
                        Camera
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          const next = !showMobilePair;
                          setShowMobilePair(next);
                          if (next) {
                            setRemoteError('');
                            void startMobilePairingSessionRef.current(false);
                          }
                        }}
                        className={`inline-flex items-center justify-center gap-1.5 h-11 px-3 sm:px-3.5 text-xs sm:text-sm font-bold rounded-lg border whitespace-nowrap cursor-pointer transition-colors ${
                          showMobilePair || remoteConnected
                            ? 'bg-emerald-700 text-white border-emerald-700 hover:bg-emerald-800'
                            : 'bg-blue-50 text-blue-800 border-blue-200 hover:bg-blue-100'
                        }`}
                      >
                        <Smartphone className="w-4 h-4" />
                        {remoteConnected ? 'Live' : 'Pair Phone'}
                      </button>
                    </div>
                  </div>
                </form>

                {/* WIRELESS MOBILE CAMERA PAIRING PANEL (Use Phone Camera as PC Scanner) */}
                {showMobilePair && (
                  <div className="p-4 sm:p-5 bg-slate-50 border-2 border-blue-200 rounded-xl space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <div
                          className={`w-8 h-8 rounded-lg flex items-center justify-center ${
                            remoteConnected
                              ? 'bg-emerald-600 text-white'
                              : 'bg-blue-700 text-white'
                          }`}
                        >
                          <Smartphone className="w-4 h-4" />
                        </div>
                        <div>
                          <h3 className="text-sm font-extrabold text-slate-900 font-display">
                            Connect Mobile Phone Camera to This PC
                          </h3>
                          <p className="text-[11px] text-slate-600">
                            Scan any bill with your phone camera — bill opens immediately on this PC
                          </p>
                        </div>
                      </div>

                      {remoteConnected ? (
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-extrabold text-emerald-800 bg-emerald-100 border border-emerald-300 rounded-lg">
                          <span className="w-2 h-2 rounded-full bg-emerald-600 animate-pulse" />
                          {remoteDeviceLabel || 'Phone'} Connected
                        </span>
                      ) : remoteError ? (
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-bold text-red-800 bg-red-100 border border-red-200 rounded-lg">
                          <AlertTriangle className="w-3.5 h-3.5" />
                          QR Generation Failed
                        </span>
                      ) : remoteCreating ? (
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-bold text-blue-800 bg-blue-100 border border-blue-200 rounded-lg">
                          <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                          Generating QR...
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-bold text-blue-800 bg-blue-100 border border-blue-200 rounded-lg">
                          <Wifi className="w-3.5 h-3.5" />
                          Waiting for Phone Scan
                        </span>
                      )}
                    </div>

                    {needsHostedPairingOrigin && (
                      <p
                        role="note"
                        className="rounded-lg border border-amber-300 bg-amber-50 p-2.5 text-xs text-amber-900"
                      >
                        This POS is open on a local or non-HTTPS address. The pairing QR and copied
                        link use the hosted HTTPS app so your phone can open the scanner securely.
                      </p>
                    )}

                    <div className="grid grid-cols-1 sm:grid-cols-12 gap-4 items-center">
                      {/* Pairing QR Box */}
                      <div className="sm:col-span-5 flex flex-col items-center justify-center bg-white border border-slate-200 rounded-xl p-3.5">
                        {remoteCreating ? (
                          <div className="w-40 h-40 flex flex-col items-center justify-center gap-2 text-xs font-semibold text-slate-500 text-center px-2">
                            <RefreshCw className="w-6 h-6 text-blue-600 animate-spin" />
                            <span>Generating Pairing QR...</span>
                          </div>
                        ) : remoteError ? (
                          <div
                            role="alert"
                            className="w-full min-h-40 flex flex-col items-center justify-center gap-2 text-center px-2 py-2"
                          >
                            <AlertTriangle className="w-5 h-5 text-red-600 shrink-0" />
                            <p className="break-words text-xs font-semibold text-red-700">
                              {remoteError}
                            </p>
                            <button
                              type="button"
                              onClick={() => void startMobilePairingSessionRef.current(true)}
                              className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-bold text-white bg-blue-700 hover:bg-blue-800 rounded-lg cursor-pointer"
                            >
                              <RefreshCw className="w-3.5 h-3.5" />
                              Retry QR
                            </button>
                          </div>
                        ) : !remoteSession ? (
                          <div className="w-full min-h-40 flex flex-col items-center justify-center gap-2 text-center px-2 py-2">
                            <p className="text-xs font-semibold text-slate-500">
                              Pairing session is not available. Retry to generate a QR code.
                            </p>
                            <button
                              type="button"
                              onClick={() => void startMobilePairingSessionRef.current(true)}
                              className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-bold text-white bg-blue-700 hover:bg-blue-800 rounded-lg cursor-pointer"
                            >
                              <RefreshCw className="w-3.5 h-3.5" />
                              Generate QR
                            </button>
                          </div>
                        ) : (
                          <>
                            <QRCodeSVG
                              value={remoteSession.pairUrl}
                              size={184}
                              level="M"
                              marginSize={3}
                              bgColor="#FFFFFF"
                              fgColor="#000000"
                            />
                            <p className="text-[10px] font-bold text-slate-500 mt-2 uppercase tracking-wider">
                              Scan Once With Phone Camera
                            </p>
                            <p className="text-[10px] text-slate-500 mt-1 text-center">
                              Claim within 5 minutes. One phone only.
                            </p>
                          </>
                        )}
                      </div>

                      {/* Clear Setup Instructions + Controls */}
                      <div className="sm:col-span-7 space-y-3">
                        <ol className="space-y-1.5 text-xs text-slate-700 list-decimal list-inside">
                          <li>
                            Open your <span className="font-bold text-slate-900">Mobile Camera</span>{' '}
                            (or QR Scanner) and scan this Pairing QR code.
                          </li>
                          <li>
                            Tap the link — your phone becomes a{' '}
                            <span className="font-bold text-slate-900">Live Wireless Scanner</span>{' '}
                            (no app install or phone login required).
                          </li>
                          <li>
                            Point your phone camera at <span className="font-bold text-slate-900">any bill QR</span>{' '}
                            — the bill opens right here on your PC with Edit, Mark Received &amp; Print!
                          </li>
                        </ol>

                        <div className="p-2.5 bg-white border border-slate-200 rounded-lg flex items-start gap-2 text-[11px] text-slate-600">
                          <Bluetooth className="w-4 h-4 text-blue-600 shrink-0 mt-0.5" />
                          <span>
                            <strong className="text-slate-800">All-Day Persistent Link:</strong> Once paired, stays connected even if you switch apps on mobile, lock your screen, or refresh PC — until you click <strong className="text-slate-800">Disconnect</strong> here. Works over Wi-Fi, 4G, or Hotspot.
                          </span>
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            disabled={!remoteSession}
                            onClick={() => void handleCopyPairUrl()}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-slate-800 bg-white border border-slate-300 hover:bg-slate-100 rounded-lg cursor-pointer"
                          >
                            {copiedPairUrl ? (
                              <Check className="w-3.5 h-3.5 text-emerald-600" />
                            ) : (
                              <Copy className="w-3.5 h-3.5" />
                            )}
                            {copiedPairUrl ? 'Copied Link' : 'Copy Phone Link'}
                          </button>

                          <button
                            type="button"
                            disabled={remoteCreating}
                            onClick={() => void startMobilePairingSession(true)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-lg cursor-pointer"
                          >
                            <RefreshCw className="w-3.5 h-3.5" />
                            New QR
                          </button>

                          {remoteSession && (
                            <button
                              type="button"
                              onClick={() => void handleDisconnectMobile()}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-red-700 bg-red-50 hover:bg-red-100 border border-red-200 rounded-lg cursor-pointer"
                            >
                              <Power className="w-3.5 h-3.5" />
                              Disconnect
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                )}

                {notFoundCode && (
                  <div className="p-3.5 bg-red-50 border border-red-200 rounded-lg flex items-start gap-2.5">
                    <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                    <div className="text-xs text-red-800">
                      <p className="font-bold">Bill not found in your shop records</p>
                      <p className="mt-0.5">
                        No Battery Sale, Charging, Return, or Tehzab bill matched{' '}
                        <span className="font-mono-num font-bold">{notFoundCode}</span>.
                      </p>
                    </div>
                  </div>
                )}

                {scanInput.trim() && quickSearchResults.length > 0 && (
                  <div className="border border-slate-200 rounded-xl overflow-hidden">
                    <div className="px-4 py-2 bg-slate-50 border-b border-slate-200 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                      Matching Bills ({quickSearchResults.length}) — Click to Open
                    </div>
                    <div className="divide-y divide-slate-100 max-h-64 overflow-y-auto">
                      {quickSearchResults.map((item) => {
                        const meta = billBadgeMeta[item.kind];
                        const dateStr =
                          item.kind === 'combined'
                            ? item.data.billDate
                            : item.kind === 'charging'
                            ? item.data.dropDate
                            : item.kind === 'return'
                            ? item.data.returnDate
                            : item.kind === 'warranty_claim'
                            ? item.data.claimDate
                            : item.data.saleDate;
                        const amountVal =
                          item.kind === 'combined'
                            ? item.data.totalAmount
                            : item.kind === 'charging'
                            ? item.data.amount
                            : item.kind === 'return'
                            ? item.data.refundAmount
                            : item.kind === 'terminal'
                            ? item.data.price
                            : item.kind === 'warranty_claim'
                            ? 0
                            : item.data.totalAmount;
                        const receiptNo =
                          item.kind === 'terminal'
                            ? getTerminalReceiptNo(item.data)
                            : item.data.receiptNo;
                        return (
                          <button
                            key={`${item.kind}-${item.data.id}`}
                            type="button"
                            onClick={() => {
                              setScannedRef({ kind: item.kind, id: item.data.id });
                              setNotFoundCode(null);
                              setScanInput('');
                              setEditing(false);
                              setConfirmDelete(false);
                              void logActivity({
                                category: 'search',
                                action: 'bill_search',
                                title: 'Bill Opened via Search',
                                detail: `Opened ${item.kind} bill for ${item.data.customerName}.`,
                                refNo: receiptNo,
                              });
                            }}
                            className="w-full px-4 py-3 text-left hover:bg-blue-50/50 transition-colors flex items-center justify-between gap-3 cursor-pointer"
                          >
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-2 text-xs">
                                <span
                                  className={`px-2 py-0.5 text-[10px] font-extrabold rounded border ${meta.colorClass}`}
                                >
                                  {meta.label}
                                </span>
                                <span className="font-mono-num font-bold text-blue-700">
                                  {receiptNo}
                                </span>
                                <span className="text-slate-400 font-mono-num">
                                  {formatDateDisplay(dateStr)}
                                </span>
                              </div>
                              <p className="text-sm font-bold text-slate-900 mt-1 truncate">
                                {item.data.customerName}
                                {item.data.mobileNumber && (
                                  <span className="font-mono-num font-normal text-xs text-slate-500 ml-2">
                                    {item.data.mobileNumber}
                                  </span>
                                )}
                              </p>
                            </div>
                            <span className="font-mono-num font-extrabold text-sm text-slate-950 shrink-0">
                              {formatCurrency(amountVal, currency)}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {!scanInput.trim() && (
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 pt-1">
                    {(
                      [
                        {
                          label: 'Battery Sales',
                          prefix: 'AMB-...',
                          count: sales.length,
                          icon: ShoppingCart,
                        },
                        {
                          label: 'Charging Slips',
                          prefix: 'CHG-...',
                          count: chargingTickets.length,
                          icon: BatteryCharging,
                        },
                        {
                          label: 'Return Bills',
                          prefix: 'RET-...',
                          count: returns.length,
                          icon: RotateCcw,
                        },
                        {
                          label: 'Tehzab Bills',
                          prefix: 'TZB-...',
                          count: tehzabSales.length,
                          icon: Droplets,
                        },
                      ] as const
                    ).map((cat) => {
                      const Icon = cat.icon;
                      return (
                        <div
                          key={cat.label}
                          className="p-3 bg-slate-50 border border-slate-200 rounded-lg"
                        >
                          <div className="flex items-center justify-between">
                            <Icon className="w-4 h-4 text-blue-700" />
                            <span className="text-xs font-mono-num font-bold text-slate-900">
                              {cat.count}
                            </span>
                          </div>
                          <p className="text-xs font-bold text-slate-800 mt-1.5">{cat.label}</p>
                          <p className="text-[11px] font-mono-num text-slate-500">{cat.prefix}</p>
                        </div>
                      );
                    })}
                  </div>
                )}

                <p className="text-[11px] text-slate-500">
                  Tip: With a physical USB QR scanner connected to your PC, you can scan any printed
                  bill directly from any screen in the POS — the bill opens immediately with Edit,
                  Status, Print, and Delete controls.
                </p>
              </div>
            ) : editing ? (
              /* MODE 2B: SHOPKEEPER INLINE BILL EDITOR */
              <form onSubmit={handleSaveEdit} className="p-5 sm:p-6 space-y-4">
                {activeBill.kind === 'battery' && (
                  <>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                          Sale Date
                        </label>
                        <input
                          type="date"
                          required
                          value={editDate}
                          onChange={(e) => setEditDate(e.target.value)}
                          className={`${editInputCls} font-mono-num`}
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                          Customer Name *
                        </label>
                        <input
                          type="text"
                          required
                          maxLength={100}
                          value={editCustomer}
                          onChange={(e) => setEditCustomer(e.target.value)}
                          className={editInputCls}
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                          Mobile Number
                        </label>
                        <input
                          type="tel"
                          maxLength={30}
                          value={editMobile}
                          onChange={(e) => setEditMobile(e.target.value)}
                          className={`${editInputCls} font-mono-num`}
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <div className="sm:col-span-2">
                        <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                          Battery Name *
                        </label>
                        <InventorySuggestInput
                          required
                          value={editBattery}
                          onChange={setEditBattery}
                          inventory={inventory}
                          currency={currency}
                          onSelectItem={(item) => {
                            setEditBattery(item.batteryName);
                            if (item.capacityAh) setEditCapacity(item.capacityAh);
                            if (item.sellingPrice > 0) setEditUnitPrice(String(item.sellingPrice));
                            if (item.warrantyDefault) setEditWarranty(item.warrantyDefault);
                          }}
                          placeholder="Type battery name..."
                          className={editInputCls}
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                          Capacity (Ah) *
                        </label>
                        <input
                          type="text"
                          required
                          maxLength={30}
                          value={editCapacity}
                          onChange={(e) => setEditCapacity(e.target.value)}
                          className={`${editInputCls} font-mono-num`}
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                          Quantity *
                        </label>
                        <input
                          type="number"
                          min={1}
                          required
                          value={editQty}
                          onChange={(e) => setEditQty(e.target.value)}
                          className={`${editInputCls} font-mono-num`}
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                          Unit Price ({currency})
                        </label>
                        <input
                          type="number"
                          min={0}
                          step="any"
                          required
                          value={editUnitPrice}
                          onChange={(e) => setEditUnitPrice(e.target.value)}
                          className={`${editInputCls} font-mono-num`}
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                          Discount ({currency})
                        </label>
                        <input
                          type="number"
                          min={0}
                          step="any"
                          value={editDiscount}
                          onChange={(e) => setEditDiscount(e.target.value)}
                          className={`${editInputCls} font-mono-num`}
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                          Warranty
                        </label>
                        <input
                          type="text"
                          maxLength={60}
                          value={editWarranty}
                          onChange={(e) => setEditWarranty(e.target.value)}
                          placeholder="e.g. 12 Months"
                          className={editInputCls}
                        />
                      </div>
                    </div>

                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                        Notes
                      </label>
                      <input
                        type="text"
                        maxLength={300}
                        value={editNotes}
                        onChange={(e) => setEditNotes(e.target.value)}
                        className={editInputCls}
                      />
                    </div>

                    <div className="px-4 py-2.5 bg-blue-50 border border-blue-200 rounded-lg flex items-center justify-between text-xs">
                      <span className="font-bold text-blue-900">Updated Net Total</span>
                      <span className="font-mono-num font-black text-base text-blue-950">
                        {formatCurrency(computedBatteryEditTotal, currency)}
                      </span>
                    </div>
                  </>
                )}

                {activeBill.kind === 'charging' && (
                  <>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                          Charging Fee ({currency})
                        </label>
                        <input
                          type="number"
                          min={0}
                          step="any"
                          required
                          value={editChgAmount}
                          onChange={(e) => setEditChgAmount(e.target.value)}
                          className={`${editInputCls} font-mono-num font-bold`}
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                          Payment Status
                        </label>
                        <div className="grid grid-cols-2 gap-2 h-9">
                          <button
                            type="button"
                            onClick={() => setEditChgPayment('paid')}
                            className={`text-xs font-bold rounded-lg border cursor-pointer ${
                              editChgPayment === 'paid'
                                ? 'bg-emerald-700 text-white border-emerald-700'
                                : 'bg-white text-slate-700 border-slate-300'
                            }`}
                          >
                            Paid
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditChgPayment('pending')}
                            className={`text-xs font-bold rounded-lg border cursor-pointer ${
                              editChgPayment === 'pending'
                                ? 'bg-amber-600 text-white border-amber-600'
                                : 'bg-white text-slate-700 border-slate-300'
                            }`}
                          >
                            Pay on Pickup
                          </button>
                        </div>
                      </div>
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                        Battery Condition / Notes
                      </label>
                      <input
                        type="text"
                        maxLength={300}
                        value={editNotes}
                        onChange={(e) => setEditNotes(e.target.value)}
                        className={editInputCls}
                      />
                    </div>
                  </>
                )}

                {activeBill.kind === 'return' && (
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                      Return Reason / Shop Remarks
                    </label>
                    <textarea
                      rows={3}
                      maxLength={300}
                      value={editNotes}
                      onChange={(e) => setEditNotes(e.target.value)}
                      className="w-full px-3 py-2 text-sm text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600 resize-none"
                    />
                  </div>
                )}

                {activeBill.kind === 'tehzab' && (
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                      Tehzab Bill Notes / Remarks
                    </label>
                    <textarea
                      rows={3}
                      maxLength={300}
                      value={editNotes}
                      onChange={(e) => setEditNotes(e.target.value)}
                      className="w-full px-3 py-2 text-sm text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600 resize-none"
                    />
                  </div>
                )}

                <div className="pt-3 border-t border-slate-200 flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setEditing(false)}
                    className="px-4 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={savingEdit}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-blue-700 hover:bg-blue-800 rounded-lg disabled:opacity-60 cursor-pointer"
                  >
                    <Save className="w-3.5 h-3.5" />
                    {savingEdit ? 'Saving...' : 'Save Changes'}
                  </button>
                </div>
              </form>
            ) : needsBatteryReceiving &&
              (activeBill.kind === 'combined' || activeBill.kind === 'charging') ? (
              /* MODE 2C: UNIFIED BATTERY RECEIVING FORM (battery_received === false) */
              <div className="p-4 sm:p-6 space-y-4 sm:space-y-5">
                <div className="p-4 bg-amber-50 border-2 border-amber-300 rounded-xl flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-start gap-3 min-w-0">
                    <div className="w-10 h-10 rounded-lg bg-amber-600 text-white flex items-center justify-center shrink-0">
                      <BatteryCharging className="w-5 h-5" />
                    </div>
                    <div className="min-w-0">
                      <p className="text-xs sm:text-sm font-black text-amber-950 uppercase tracking-wide">
                        Battery Receiving Required — Pending Pickup
                      </p>
                      <p className="text-xs text-amber-900 mt-0.5">
                        {activeBill.kind === 'charging' ? (
                          <>
                            Battery on slip{' '}
                            <span className="font-mono-num font-bold">
                              {activeBill.data.receiptNo}
                            </span>{' '}
                            is not marked received yet. Hand over &amp; confirm receiving to open
                            the final bill.
                          </>
                        ) : (
                          <>
                            {pendingCombinedCharging.length} batter
                            {pendingCombinedCharging.length === 1 ? 'y is' : 'ies are'} still in
                            shop on bill{' '}
                            <span className="font-mono-num font-bold">
                              {activeBill.data.receiptNo}
                            </span>
                            . Hand over &amp; mark received to open the final overall bill.
                          </>
                        )}
                      </p>
                    </div>
                  </div>

                  <div className="text-right shrink-0">
                    <p className="text-[11px] font-semibold text-amber-800 uppercase">
                      {activeBill.kind === 'charging' ? 'Charging Fee' : 'Bill Total'}
                    </p>
                    <p className="text-lg font-black font-mono-num text-slate-950">
                      {formatCurrency(
                        activeBill.kind === 'charging'
                          ? activeBill.data.amount
                          : activeBill.data.totalAmount,
                        currency
                      )}
                    </p>
                  </div>
                </div>

                {/* Customer Info */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 bg-slate-50 border border-slate-200 rounded-xl p-4">
                  <div>
                    <p className="text-[11px] font-semibold text-slate-500">Customer Name</p>
                    <p className="text-sm font-extrabold text-slate-900 mt-0.5">
                      {activeBill.data.customerName}
                    </p>
                  </div>
                  <div>
                    <p className="text-[11px] font-semibold text-slate-500">Mobile Number</p>
                    <p className="text-sm font-mono-num font-bold text-slate-900 mt-0.5">
                      {activeBill.data.mobileNumber || 'Not provided'}
                    </p>
                  </div>
                  <div>
                    <p className="text-[11px] font-semibold text-slate-500">Drop Date &amp; Payment</p>
                    <p className="text-xs font-bold mt-1">
                      <span className="font-mono-num text-slate-900">
                        {formatDateDisplay(
                          activeBill.kind === 'charging'
                            ? activeBill.data.dropDate
                            : activeBill.data.billDate
                        )}
                      </span>
                      <span className="text-slate-400"> · </span>
                      <span
                        className={
                          activeBill.data.paymentStatus === 'paid'
                            ? 'text-emerald-700'
                            : 'text-amber-700'
                        }
                      >
                        {activeBill.data.paymentStatus === 'paid' ? 'PAID' : 'PAY ON PICKUP'}
                      </span>
                    </p>
                  </div>
                </div>

                {/* Standalone Charging Ticket Details OR Combined Bill Pending Batteries */}
                {activeBill.kind === 'charging' ? (
                  <div className="space-y-2.5">
                    <p className="text-xs font-bold text-slate-700">
                      Batteries on this charging receipt
                    </p>
                    <div className="space-y-2">
                      {resolveChargingBatteries(activeBill.data).map((battery, index) => (
                        <div
                          key={battery.id}
                          className="border border-slate-200 rounded-xl bg-white p-3.5 flex flex-wrap items-center justify-between gap-3"
                        >
                          <div className="min-w-0">
                            <p className="text-sm font-extrabold text-slate-900">
                              {index + 1}. {battery.batteryName}{' '}
                              <span className="font-mono-num text-blue-700">({battery.voltage})</span>
                            </p>
                            <p className="text-xs text-slate-600 mt-0.5">
                              Slip <span className="font-mono-num font-semibold">{activeBill.data.receiptNo}</span>
                              {' · '}Fee <span className="font-mono-num font-bold text-slate-900">{formatCurrency(battery.amount, currency)}</span>
                              {battery.serialNumber ? ` · SN ${battery.serialNumber}` : ''}
                            </p>
                            {battery.handoverStatus === 'received' && (
                              <p className="mt-1 text-[11px] font-bold text-emerald-700">
                                RECEIVED{battery.deliveredDate ? ` · ${formatDateDisplay(battery.deliveredDate)}` : ''}
                                {' · '}{battery.paymentStatus === 'paid' ? 'PAID' : 'PAYMENT PENDING'}
                              </p>
                            )}
                          </div>

                          {battery.handoverStatus === 'received' ? (
                            <span className="rounded-md bg-emerald-100 px-2.5 py-1 text-[11px] font-extrabold text-emerald-800">
                              RECEIVED
                            </span>
                          ) : (
                            <div className="flex flex-wrap items-center gap-2">
                              <select
                                aria-label={`Payment status for battery ${index + 1}`}
                                value={batteryPaymentChoices[battery.id] ?? battery.paymentStatus}
                                onChange={(event) =>
                                  setBatteryPaymentChoices((current) => ({
                                    ...current,
                                    [battery.id]: event.target.value as PaymentStatus,
                                  }))
                                }
                                className="h-9 rounded-lg border border-slate-300 bg-white px-2 text-xs font-semibold"
                              >
                                <option value="paid">Fee Paid</option>
                                <option value="pending">Fee Pending</option>
                              </select>
                              <button
                                type="button"
                                disabled={receivingBatteryId !== null}
                                onClick={() =>
                                  void handleDeliverChargingBattery(
                                    activeBill.data.id,
                                    battery.id,
                                    batteryPaymentChoices[battery.id] ?? battery.paymentStatus
                                  )
                                }
                                className="inline-flex min-h-[40px] sm:h-9 items-center gap-1.5 rounded-lg bg-emerald-700 px-3 text-xs font-bold text-white hover:bg-emerald-800 cursor-pointer disabled:cursor-not-allowed disabled:opacity-60"
                              >
                                <CheckCircle2 className="h-3.5 w-3.5" />
                                {receivingBatteryId === battery.id ? 'Syncing…' : 'Mark Received'}
                              </button>
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {activeBill.data.status === 'charging' && (
                        <button
                          type="button"
                          onClick={() => void markChargingReady(activeBill.data.id)}
                          className="px-3 py-1.5 text-xs font-bold text-blue-800 bg-blue-50 hover:bg-blue-100 rounded-lg cursor-pointer"
                        >
                          Mark All Ready
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => startEditingBill(activeBill)}
                        className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer"
                      >
                        <Pencil className="w-3 h-3" />
                        Edit Fee
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    <p className="text-xs font-bold text-slate-700">
                      Batteries Waiting for Customer Pickup ({pendingCombinedCharging.length})
                    </p>
                    <div className="divide-y divide-slate-200 border border-slate-200 rounded-xl overflow-hidden bg-white">
                      {pendingCombinedCharging.map(({ lineItem, ticket }) => (
                        <div
                          key={ticket.id}
                          className="p-3.5 space-y-2 border-b border-slate-100 last:border-b-0"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <p className="text-sm font-extrabold text-slate-900">
                              {ticket.batteryName}{' '}
                              {ticket.voltage ? (
                                <span className="font-mono-num text-blue-700">
                                  ({ticket.voltage})
                                </span>
                              ) : null}
                            </p>
                            <p className="text-xs text-slate-600 mt-0.5">
                              Slip{' '}
                              <span className="font-mono-num font-semibold">
                                {ticket.receiptNo}
                              </span>
                              {' · '}Qty {lineItem.quantity} · Fee{' '}
                              <span className="font-mono-num font-bold text-slate-900">
                                {formatCurrency(ticket.amount, currency)}
                              </span>
                              {' · '}{getChargingHandoverSummary(ticket).receivedCount}/
                              {getChargingHandoverSummary(ticket).totalCount} received
                            </p>
                            {ticket.status === 'charging' && (
                              <button
                                type="button"
                                onClick={() => void markChargingReady(ticket.id)}
                                className="px-3 py-1.5 text-xs font-bold text-blue-800 bg-blue-50 hover:bg-blue-100 rounded-lg cursor-pointer"
                              >
                                Mark Ready
                              </button>
                            )}
                          </div>
                          <div className="space-y-2">
                            {resolveChargingBatteries(ticket)
                              .filter((battery) => battery.handoverStatus !== 'received')
                              .map((battery, index) => (
                                <div
                                  key={battery.id}
                                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-slate-50 p-2.5"
                                >
                                  <span className="text-xs font-semibold text-slate-800">
                                    {battery.batteryName} ({battery.voltage}) ·{' '}
                                    {formatCurrency(battery.amount, currency)}
                                  </span>
                                  <div className="flex flex-wrap items-center gap-2">
                                    <select
                                      aria-label={`Payment status for battery ${index + 1}`}
                                      value={batteryPaymentChoices[battery.id] ?? battery.paymentStatus}
                                      onChange={(event) =>
                                        setBatteryPaymentChoices((current) => ({
                                          ...current,
                                          [battery.id]: event.target.value as PaymentStatus,
                                        }))
                                      }
                                      className="h-8 rounded-md border border-slate-300 bg-white px-2 text-[11px] font-semibold"
                                    >
                                      <option value="paid">Paid</option>
                                      <option value="pending">Pending</option>
                                    </select>
                                    <button
                                      type="button"
                                      disabled={receivingBatteryId !== null}
                                      onClick={() =>
                                        void handleDeliverChargingBattery(
                                          ticket.id,
                                          battery.id,
                                          batteryPaymentChoices[battery.id] ?? battery.paymentStatus
                                        )
                                      }
                                      className="inline-flex min-h-[40px] sm:min-h-0 items-center gap-1 rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-extrabold text-white hover:bg-emerald-800 cursor-pointer disabled:cursor-not-allowed disabled:opacity-60"
                                    >
                                      <CheckCircle2 className="h-3.5 w-3.5" />
                                      {receivingBatteryId === battery.id ? 'Syncing…' : 'Receive'}
                                    </button>
                                  </div>
                                </div>
                              ))}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}


                <div className="pt-3 border-t border-slate-200 flex items-center justify-between gap-2">
                  <span className="text-[11px] text-slate-500">
                    {activeBill.kind === 'charging'
                      ? 'Once marked received, the final stamped charging bill opens automatically.'
                      : `Once marked received, the full bill (${activeBill.data.items.length} item${
                          activeBill.data.items.length === 1 ? '' : 's'
                        }) opens automatically.`}
                  </span>
                  <button
                    type="button"
                    onClick={handleCloseAll}
                    className="px-4 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer"
                  >
                    Close
                  </button>
                </div>
              </div>
            ) : (
              /* MODE 2A: DIRECT ON-SCREEN BILL VIEWER WITH SHOPKEEPER ACTIONS */
              <div className="p-4 sm:p-6 space-y-4 sm:space-y-5">
                {/* Bill Type Header & Amount Strip */}
                <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-200">
                  <div className="flex flex-wrap items-center gap-2">
                    {(() => {
                      const meta = billBadgeMeta[activeBill.kind];
                      const Icon = meta.icon;
                      return (
                        <span
                          className={`inline-flex items-center gap-1.5 px-3 py-1 text-xs font-extrabold rounded-md border ${meta.colorClass}`}
                        >
                          <Icon className="w-3.5 h-3.5" />
                          {meta.label}
                        </span>
                      );
                    })()}
                    <span className="text-xs font-mono-num font-semibold text-slate-500 flex items-center gap-1">
                      <Calendar className="w-3.5 h-3.5" />
                      {formatDateDisplay(
                        activeBill.kind === 'combined'
                          ? activeBill.data.billDate
                          : activeBill.kind === 'charging'
                          ? activeBill.data.dropDate
                          : activeBill.kind === 'return'
                          ? activeBill.data.returnDate
                          : activeBill.kind === 'warranty_claim'
                          ? activeBill.data.claimDate
                          : activeBill.data.saleDate
                      )}
                    </span>
                  </div>

                  <div className="text-right">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                      {activeBill.kind === 'charging'
                        ? 'Charging Fee'
                        : activeBill.kind === 'return'
                        ? 'Refund / Credit'
                        : activeBill.kind === 'warranty_claim'
                        ? 'Claim Status'
                        : 'Net Total'}
                    </p>
                    {activeBill.kind === 'warranty_claim' ? (
                      <p className="text-base font-black text-red-700 uppercase tracking-wide">
                        WARRANTY OUT
                      </p>
                    ) : (
                      <p className="text-xl sm:text-2xl font-black font-mono-num text-slate-950">
                        {formatCurrency(
                          activeBill.kind === 'combined'
                            ? activeBill.data.totalAmount
                            : activeBill.kind === 'charging'
                            ? activeBill.data.amount
                            : activeBill.kind === 'return'
                            ? activeBill.data.refundAmount
                            : activeBill.kind === 'terminal'
                            ? activeBill.data.price
                            : activeBill.data.totalAmount,
                          currency
                        )}
                      </p>
                    )}
                  </div>
                </div>

                {/* CHARGING RECEIVED STAMP BANNER (Standalone Charging OR Combined Bill after handover) */}
                {((activeBill.kind === 'charging' && activeBill.data.status === 'delivered') ||
                  allCombinedChargingReceived) && (
                  <div className="flex justify-center py-1">
                    <div className="border-4 border-emerald-700 rounded-xl p-1 -rotate-2 bg-emerald-50/90">
                      <div className="border-2 border-emerald-700 rounded-lg px-6 py-2 text-center">
                        <div className="flex items-center justify-center gap-2 text-emerald-800">
                          <Stamp className="w-5 h-5" />
                          <span className="text-xl font-black tracking-widest uppercase font-display">
                            RECEIVED
                          </span>
                        </div>
                        <p className="text-[11px] font-mono-num font-bold text-emerald-800 mt-0.5 uppercase">
                          Battery Handed Over to Customer
                          {activeBill.kind === 'charging' && activeBill.data.deliveredDate
                            ? ` · ${formatDateDisplay(activeBill.data.deliveredDate)}`
                            : allCombinedChargingReceived && combinedChargingDeliveredDate
                            ? ` · ${formatDateDisplay(combinedChargingDeliveredDate)}`
                            : ''}
                        </p>
                      </div>
                    </div>
                  </div>
                )}

                {/* BATTERY WARRANTY STATUS BANNER & RED "WARRANTY OUT" STAMP */}
                {activeBill.kind === 'battery' && activeBatteryWarranty && (
                  <>
                    {activeBatteryWarranty.state === 'warranty_out' && (
                      <div className="flex flex-col items-center py-1 space-y-2">
                        <div className="border-4 border-red-700 rounded-xl p-1 -rotate-2 bg-red-50/95 shadow-xs">
                          <div className="border-2 border-red-700 rounded-lg px-6 py-2 text-center">
                            <div className="flex items-center justify-center gap-2 text-red-700">
                              <ShieldAlert className="w-5 h-5" />
                              <span className="text-xl font-black tracking-widest uppercase font-display">
                                WARRANTY OUT
                              </span>
                            </div>
                            <p className="text-[11px] font-mono-num font-bold text-red-900 mt-0.5 uppercase">
                              {activeBatteryWarranty.claimedDate
                                ? `Claimed · ${formatDateDisplay(activeBatteryWarranty.claimedDate)}`
                                : 'Warranty Closed'}
                            </p>
                          </div>
                        </div>
                        {activeBatteryWarranty.claimReason && (
                          <p className="text-xs font-semibold text-red-800 bg-red-50 border border-red-200 px-3 py-1.5 rounded-lg text-center max-w-md">
                            Fault / Reason: {activeBatteryWarranty.claimReason}
                          </p>
                        )}
                      </div>
                    )}

                    {activeBatteryWarranty.state === 'expired' && (
                      <div className="p-3.5 sm:p-4 bg-red-50 border-2 border-red-300 rounded-xl flex items-start gap-3">
                        <AlertTriangle className="w-5 h-5 text-red-700 shrink-0 mt-0.5" />
                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-black text-red-800 uppercase tracking-wide">
                            WARRANTY EXPIRED
                          </p>
                          <p className="text-xs font-semibold text-red-700 mt-0.5">
                            {activeBatteryWarranty.subline}
                          </p>
                          <p className="text-[11px] text-red-600/90 mt-1">
                            Sold on {formatDateDisplay(activeBill.data.saleDate)} with{' '}
                            <strong>{activeBatteryWarranty.warrantyLabel}</strong> warranty. This
                            battery is no longer covered under warranty.
                          </p>
                        </div>
                      </div>
                    )}

                    {activeBatteryWarranty.state === 'active' && (
                      <div className="p-3.5 sm:p-4 bg-emerald-50/90 border border-emerald-300 rounded-xl space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-start gap-2.5">
                            <ShieldCheck className="w-5 h-5 text-emerald-700 shrink-0 mt-0.5" />
                            <div>
                              <p className="text-sm font-black text-emerald-900 uppercase tracking-wide">
                                IN WARRANTY · {activeBatteryWarranty.warrantyLabel}
                              </p>
                              <p className="text-xs font-semibold text-emerald-800 mt-0.5">
                                {activeBatteryWarranty.subline}
                              </p>
                            </div>
                          </div>

                          {!warrantyOutOpen && (
                            <button
                              type="button"
                              onClick={() => {
                                setWarrantyOutOpen(true);
                                setWarrantyError('');
                              }}
                              className="inline-flex items-center justify-center gap-1.5 h-10 px-4 text-xs font-extrabold text-white bg-red-600 hover:bg-red-700 rounded-lg shadow-xs transition-colors cursor-pointer w-full sm:w-auto"
                            >
                              <ShieldAlert className="w-4 h-4" />
                              Warranty Out (Claim Old Battery)
                            </button>
                          )}
                        </div>

                        {warrantyOutOpen && (
                          <form
                            onSubmit={handleConfirmWarrantyOut}
                            className="bg-white border-2 border-red-200 rounded-xl p-3.5 sm:p-4 space-y-3"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <p className="text-xs font-extrabold text-red-800 uppercase tracking-wide">
                                Take Old Battery in Warranty · Reason Required
                              </p>
                              <button
                                type="button"
                                onClick={resetWarrantyOutForm}
                                className="text-xs font-semibold text-slate-500 hover:text-slate-800 cursor-pointer"
                              >
                                Cancel
                              </button>
                            </div>

                            {/* Quick Fault Preset Buttons */}
                            <div className="flex flex-wrap gap-1.5">
                              {COMMON_WARRANTY_FAULTS.map((fault) => (
                                <button
                                  key={fault}
                                  type="button"
                                  onClick={() => {
                                    setWarrantyFault(fault);
                                    setWarrantyError('');
                                  }}
                                  className={`px-2.5 py-1 text-[11px] font-bold rounded-md border transition-colors cursor-pointer ${
                                    warrantyFault === fault
                                      ? 'bg-red-600 text-white border-red-600'
                                      : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-red-50 hover:border-red-200'
                                  }`}
                                >
                                  {fault}
                                </button>
                              ))}
                            </div>

                            <div>
                              <label className="block text-[11px] font-bold text-slate-700 mb-1">
                                Battery Fault / Problem Reason *
                              </label>
                              <input
                                type="text"
                                required
                                maxLength={100}
                                value={warrantyFault}
                                onChange={(e) => {
                                  setWarrantyFault(e.target.value);
                                  if (warrantyError) setWarrantyError('');
                                }}
                                placeholder="e.g. Dead cell, not holding charge, weak backup..."
                                className="w-full h-11 sm:h-10 px-3 text-base sm:text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-red-600/20 focus:border-red-600"
                              />
                            </div>

                            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                              <div>
                                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                                  Claim Action
                                </label>
                                <select
                                  value={warrantyAction}
                                  onChange={(e) =>
                                    setWarrantyAction(e.target.value as WarrantyClaimAction)
                                  }
                                  className="w-full h-10 sm:h-9 px-2.5 text-sm sm:text-xs font-semibold bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-red-600"
                                >
                                  <option value="company_claim">Company Claim (Old Battery)</option>
                                  <option value="replaced_removed">Replaced &amp; Warranty Out</option>
                                  <option value="voided_removed">Voided / Warranty Out</option>
                                </select>
                              </div>
                              <div>
                                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                                  Old Battery S/N (Opt.)
                                </label>
                                <input
                                  type="text"
                                  maxLength={60}
                                  value={warrantyOldSerial}
                                  onChange={(e) => setWarrantyOldSerial(e.target.value)}
                                  placeholder="Serial #"
                                  className="w-full h-10 sm:h-9 px-2.5 text-sm sm:text-xs font-mono-num bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-red-600"
                                />
                              </div>
                              <div>
                                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                                  New Replacement S/N (Opt.)
                                </label>
                                <input
                                  type="text"
                                  maxLength={60}
                                  value={warrantyRepSerial}
                                  onChange={(e) => setWarrantyRepSerial(e.target.value)}
                                  placeholder="Serial #"
                                  className="w-full h-10 sm:h-9 px-2.5 text-sm sm:text-xs font-mono-num bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-red-600"
                                />
                              </div>
                            </div>

                            <div>
                              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                                Extra Remarks (Optional)
                              </label>
                              <input
                                type="text"
                                maxLength={300}
                                value={warrantyNotes}
                                onChange={(e) => setWarrantyNotes(e.target.value)}
                                placeholder="Any inspection notes, gravity reading, or customer note..."
                                className="w-full h-10 sm:h-9 px-3 text-sm sm:text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-red-600"
                              />
                            </div>

                            {warrantyError && (
                              <p className="text-xs font-bold text-red-700">{warrantyError}</p>
                            )}

                            <button
                              type="submit"
                              disabled={submittingWarrantyOut}
                              className="w-full h-11 inline-flex items-center justify-center gap-2 px-4 text-xs sm:text-sm font-extrabold text-white bg-red-600 hover:bg-red-700 rounded-lg transition-colors disabled:opacity-60 cursor-pointer"
                            >
                              <ShieldAlert className="w-4 h-4" />
                              {submittingWarrantyOut
                                ? 'Applying WARRANTY OUT Stamp...'
                                : 'Confirm WARRANTY OUT & Move to Claim Page'}
                            </button>
                          </form>
                        )}
                      </div>
                    )}

                    {activeBatteryWarranty.state === 'no_warranty' && (
                      <div className="px-3.5 py-2.5 bg-slate-100 border border-slate-200 rounded-lg text-xs font-semibold text-slate-600">
                        This battery was sold without warranty coverage.
                      </div>
                    )}
                  </>
                )}

                {/* WARRANTY CLAIM SLIP RED STAMP */}
                {activeBill.kind === 'warranty_claim' && (
                  <div className="flex justify-center py-1">
                    <div className="border-4 border-red-700 rounded-xl p-1 -rotate-2 bg-red-50/95">
                      <div className="border-2 border-red-700 rounded-lg px-6 py-2 text-center">
                        <div className="flex items-center justify-center gap-2 text-red-700">
                          <ShieldAlert className="w-5 h-5" />
                          <span className="text-xl font-black tracking-widest uppercase font-display">
                            WARRANTY OUT
                          </span>
                        </div>
                        <p className="text-[11px] font-mono-num font-bold text-red-900 mt-0.5 uppercase">
                          Claim Logged · {formatDateDisplay(activeBill.data.claimDate)}
                        </p>
                      </div>
                    </div>
                  </div>
                )}

                {/* Customer & Item Details Grid */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 bg-slate-50 border border-slate-200 rounded-xl p-4">
                  <div>
                    <p className="text-[11px] font-semibold text-slate-500">Customer Name</p>
                    <p className="text-sm font-extrabold text-slate-900 mt-0.5">
                      {activeBill.data.customerName}
                    </p>
                  </div>

                  <div>
                    <p className="text-[11px] font-semibold text-slate-500 flex items-center gap-1">
                      <Phone className="w-3 h-3" /> Mobile Number
                    </p>
                    <p className="text-sm font-mono-num font-bold text-slate-900 mt-0.5">
                      {activeBill.data.mobileNumber || 'Not provided'}
                    </p>
                  </div>

                  {activeBill.kind === 'combined' && (
                    <div className="sm:col-span-2 pt-2 border-t border-slate-200 space-y-2">
                      <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                        Combined Bill Items ({activeBill.data.itemCount})
                      </p>
                      <div className="divide-y divide-slate-200 bg-white border border-slate-200 rounded-lg overflow-hidden">
                        {activeBill.data.items.map((it, idx) => {
                          const linkedChg =
                            it.category === 'charging'
                              ? linkedCombinedCharging.find(
                                  (e) =>
                                    e.lineItem.linkedDocId === it.linkedDocId &&
                                    e.lineItem.barcodeCode === it.barcodeCode
                                )?.ticket
                              : undefined;
                          return (
                            <div
                              key={`${it.barcodeCode}_${idx}`}
                              className="px-3 py-2 flex items-center justify-between gap-2 text-xs"
                            >
                              <div className="min-w-0">
                                <p className="font-bold text-slate-900 truncate">{it.label}</p>
                                <p className="text-[10px] text-slate-500">
                                  <span className={BARCODE_CATEGORY_META[it.category].toneText}>
                                    {BARCODE_CATEGORY_META[it.category].shortLabel}
                                  </span>
                                  {it.spec ? ` · ${it.spec}` : ''} · Qty {it.quantity} ×{' '}
                                  {formatCurrency(it.unitPrice, currency)}
                                  {linkedChg && linkedChg.status === 'delivered' && (
                                    <span className="text-emerald-700 font-bold">
                                      {' '}
                                      · RECEIVED
                                      {linkedChg.deliveredDate
                                        ? ` (${formatDateDisplay(linkedChg.deliveredDate)})`
                                        : ''}
                                    </span>
                                  )}
                                </p>
                              </div>
                              <span className="font-mono-num font-bold text-slate-950 shrink-0">
                                {formatCurrency(it.lineTotal, currency)}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {activeBill.kind === 'battery' && (
                    <>
                      <div>
                        <p className="text-[11px] font-semibold text-slate-500 flex items-center gap-1">
                          <Zap className="w-3 h-3" /> Battery &amp; Capacity
                        </p>
                        <p className="text-sm font-extrabold text-slate-900 mt-0.5">
                          {activeBill.data.batteryName}{' '}
                          <span className="font-mono-num text-blue-700">
                            ({activeBill.data.capacityAh} Ah)
                          </span>
                        </p>
                      </div>

                      <div>
                        <p className="text-[11px] font-semibold text-slate-500">
                          Quantity &amp; Rate
                        </p>
                        <p className="text-sm font-mono-num font-bold text-slate-900 mt-0.5">
                          {activeBill.data.quantity} ×{' '}
                          {formatCurrency(activeBill.data.unitPrice, currency)}
                          {activeBill.data.discount > 0
                            ? ` (− ${formatCurrency(activeBill.data.discount, currency)})`
                            : ''}
                        </p>
                      </div>

                      <div>
                        <p className="text-[11px] font-semibold text-slate-500">Warranty</p>
                        <p className="text-sm font-bold text-slate-900 mt-0.5">
                          {activeBill.data.warranty || 'No Warranty'}
                        </p>
                      </div>

                      <div>
                        <p className="text-[11px] font-semibold text-slate-500">Bill Reference</p>
                        <p className="text-sm font-mono-num font-bold text-blue-700 mt-0.5">
                          {activeBill.data.receiptNo}
                        </p>
                      </div>
                    </>
                  )}

                  {activeBill.kind === 'charging' && (
                    <>
                      <div>
                        <p className="text-[11px] font-semibold text-slate-500 flex items-center gap-1">
                          <Zap className="w-3 h-3" /> Battery &amp; Size
                        </p>
                        <p className="text-sm font-extrabold text-slate-900 mt-0.5">
                          {activeBill.data.batteryName}{' '}
                          <span className="font-mono-num text-blue-700">
                            ({activeBill.data.voltage})
                          </span>
                        </p>
                      </div>

                      <div>
                        <p className="text-[11px] font-semibold text-slate-500">
                          Payment &amp; Status
                        </p>
                        <p className="text-xs font-bold mt-1">
                          <span
                            className={
                              activeBill.data.paymentStatus === 'paid'
                                ? 'text-emerald-700'
                                : 'text-amber-700'
                            }
                          >
                            {activeBill.data.paymentStatus === 'paid' ? 'PAID' : 'PAY ON PICKUP'}
                          </span>
                          <span className="text-slate-400"> · </span>
                          <span
                            className={
                              activeBill.data.status === 'delivered'
                                ? 'text-emerald-800'
                                : activeBill.data.status === 'ready'
                                ? 'text-blue-700'
                                : 'text-amber-700'
                            }
                          >
                            {activeBill.data.status === 'delivered'
                              ? 'RECEIVED (OUT OF SHOP)'
                              : activeBill.data.status === 'ready'
                              ? 'READY FOR PICKUP'
                              : 'IN SHOP (CHARGING)'}
                          </span>
                        </p>
                      </div>
                    </>
                  )}

                  {activeBill.kind === 'return' && (
                    <>
                      <div>
                        <p className="text-[11px] font-semibold text-slate-500">Returned Battery</p>
                        <p className="text-sm font-extrabold text-slate-900 mt-0.5">
                          {activeBill.data.batteryName}
                          {activeBill.data.capacityAh ? ` (${activeBill.data.capacityAh} Ah)` : ''} ×{' '}
                          {activeBill.data.quantity}
                        </p>
                      </div>

                      <div>
                        <p className="text-[11px] font-semibold text-slate-500">Return Type</p>
                        <p className="text-sm font-bold text-slate-900 mt-0.5">
                          {RETURN_TYPE_LABELS[activeBill.data.returnType] ||
                            activeBill.data.returnType}
                        </p>
                      </div>

                      {activeBill.data.originalReceiptNo && (
                        <div>
                          <p className="text-[11px] font-semibold text-slate-500">
                            Original Bill #
                          </p>
                          <p className="text-sm font-mono-num font-bold text-blue-700 mt-0.5">
                            {activeBill.data.originalReceiptNo}
                          </p>
                        </div>
                      )}

                      <div>
                        <p className="text-[11px] font-semibold text-slate-500">Inventory Action</p>
                        <p className="text-sm font-bold text-slate-900 mt-0.5">
                          {activeBill.data.restocked ? 'Restocked to Inventory' : 'Not Restocked'}
                        </p>
                      </div>
                    </>
                  )}

                  {activeBill.kind === 'tehzab' && (
                    <>
                      <div>
                        <p className="text-[11px] font-semibold text-slate-500">Product</p>
                        <p className="text-sm font-extrabold text-slate-900 mt-0.5">
                          {TEHZAB_TYPE_LABELS[activeBill.data.productType] ||
                            'Battery Acid (Tehzab)'}
                        </p>
                      </div>

                      <div>
                        <p className="text-[11px] font-semibold text-slate-500">
                          Pack Size &amp; Qty
                        </p>
                        <p className="text-sm font-mono-num font-bold text-slate-900 mt-0.5">
                          {activeBill.data.litersLabel} × {activeBill.data.quantity} (@{' '}
                          {formatCurrency(activeBill.data.unitPrice, currency)})
                        </p>
                      </div>
                    </>
                  )}

                  {activeBill.kind === 'terminal' && (
                    <>
                      <div>
                        <p className="text-[11px] font-semibold text-slate-500">Terminal / Item</p>
                        <p className="text-sm font-extrabold text-slate-900 mt-0.5">
                          {activeBill.data.terminalName}
                        </p>
                      </div>
                      <div>
                        <p className="text-[11px] font-semibold text-slate-500">Quantity × Unit Price</p>
                        <p className="text-sm font-mono-num font-bold text-slate-900 mt-0.5">
                          {activeBill.data.quantity || 1} ×{' '}
                          {formatCurrency(
                            activeBill.data.unitPrice ??
                              activeBill.data.price / (activeBill.data.quantity || 1),
                            currency
                          )}
                        </p>
                      </div>
                      <div>
                        <p className="text-[11px] font-semibold text-slate-500">Bill Reference</p>
                        <p className="text-sm font-mono-num font-bold text-blue-700 mt-0.5">
                          {getTerminalReceiptNo(activeBill.data)}
                        </p>
                      </div>
                    </>
                  )}

                  {activeBill.kind === 'warranty_claim' && (
                    <>
                      <div>
                        <p className="text-[11px] font-semibold text-slate-500">Old Battery</p>
                        <p className="text-sm font-extrabold text-slate-900 mt-0.5">
                          {activeBill.data.batteryName}
                          {activeBill.data.capacityAh ? ` (${activeBill.data.capacityAh} Ah)` : ''}
                        </p>
                      </div>
                      <div>
                        <p className="text-[11px] font-semibold text-slate-500">
                          Original Sale Bill &amp; Date
                        </p>
                        <p className="text-sm font-mono-num font-bold text-blue-700 mt-0.5">
                          {activeBill.data.originalReceiptNo} ·{' '}
                          {formatDateDisplay(activeBill.data.originalSaleDate)}
                        </p>
                      </div>
                      <div>
                        <p className="text-[11px] font-semibold text-slate-500">Fault / Reason</p>
                        <p className="text-sm font-extrabold text-red-700 mt-0.5">
                          {activeBill.data.diagnosticFault}
                        </p>
                      </div>
                      <div>
                        <p className="text-[11px] font-semibold text-slate-500">Claim Action</p>
                        <p className="text-sm font-bold text-slate-900 mt-0.5">
                          {CLAIM_ACTION_LABELS[activeBill.data.claimAction] ||
                            activeBill.data.claimAction}
                        </p>
                      </div>
                    </>
                  )}
                </div>

                {/* Notes / Reason */}
                {'notes' in activeBill.data && activeBill.data.notes && (
                  <div className="px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-lg">
                    <p className="text-[11px] font-semibold text-slate-500">Notes</p>
                    <p className="text-xs font-medium text-slate-800 mt-0.5">
                      {activeBill.data.notes}
                    </p>
                  </div>
                )}
                {activeBill.kind === 'return' && activeBill.data.reason && (
                  <div className="px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-lg">
                    <p className="text-[11px] font-semibold text-slate-500">Return Reason</p>
                    <p className="text-xs font-medium text-slate-800 mt-0.5">
                      {activeBill.data.reason}
                    </p>
                  </div>
                )}



                {/* Inline Delete Confirmation Bar */}
                {confirmDelete && (
                  <div className="p-3 bg-red-50 border border-red-200 rounded-lg flex flex-wrap items-center justify-between gap-2 text-xs">
                    <p className="font-bold text-red-900">
                      Permanently delete bill {activeBill.data.receiptNo}?
                    </p>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setConfirmDelete(false)}
                        className="px-3 py-1.5 font-semibold text-slate-700 bg-white border border-slate-300 rounded-md cursor-pointer"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleConfirmDeleteBill()}
                        className="px-3 py-1.5 font-bold text-white bg-red-600 hover:bg-red-700 rounded-md cursor-pointer"
                      >
                        Yes, Delete
                      </button>
                    </div>
                  </div>
                )}

                {/* Shopkeeper Action Footer: Edit | Print | Delete | Close */}
                <div className="pt-3 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setActiveReceipt(activeBill, false);
                        handleCloseAll();
                      }}
                      className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-blue-700 hover:bg-blue-800 rounded-lg cursor-pointer"
                    >
                      <Printer className="w-3.5 h-3.5" />
                      Print Bill
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setActiveReceipt(activeBill, false, 'whatsapp');
                        handleCloseAll();
                      }}
                      className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg cursor-pointer"
                    >
                      <MessageCircle className="w-3.5 h-3.5" />
                      Send WhatsApp
                    </button>

                    {canEditActiveBill && (
                      <button
                        type="button"
                        onClick={() => startEditingBill(activeBill)}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold text-slate-800 bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded-lg cursor-pointer"
                      >
                        <Pencil className="w-3.5 h-3.5 text-blue-700" />
                        Edit Bill
                      </button>
                    )}

                    {canDeleteActiveBill && (
                      <button
                        type="button"
                        onClick={() => setConfirmDelete(true)}
                        className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-bold text-red-700 bg-red-50 hover:bg-red-100 border border-red-200 rounded-lg cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        Delete
                      </button>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={handleCloseAll}
                    className="px-4 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer"
                  >
                    Close
                  </button>
                </div>
              </div>
            )}
            </div>
          </div>
        </div>
      )}

      {/* PC CAMERA QR SCANNER (Universal for ALL Bill Types) */}
      <ChargingScannerModal
        open={cameraOpen}
        onClose={() => setCameraOpen(false)}
        onDetected={handleOpenByRawScan}
        onSwitchToPhysical={() => {
          setCameraOpen(false);
          onOpen();
        }}
        title="Universal Bill Camera QR Scanner"
        subtitle="Point camera at ANY Battery, Charging, Return, or Tehzab receipt QR code"
      />
    </>
  );
}
