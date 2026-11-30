import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Barcode,
  Store,
  Save,
  ShieldCheck,
  LogOut,
  Download,
  Upload,
  CheckCircle2,
  AlertTriangle,
  FileJson,
  RefreshCw,
  Wrench,
  Database,
  Trash2,
  Clock,
  HardDrive,
  RotateCcw,
  KeyRound,
  Mail,
  Eye,
  EyeOff,
  ChevronRight,
  FileText,
  FolderOpen,
  FolderSync,
  Unplug,
  Cloud,
  Copy,
  Check,
} from 'lucide-react';
import { db } from '../firebase';
import { useActivityLogs, useShop } from '../context/ShopContext';
import {
  ALL_RESTORE_SCOPE,
  HISTORY_ONLY_RESTORE_SCOPE,
  INVENTORY_ONLY_RESTORE_SCOPE,
  downloadCategoryBackupJson,
  downloadHistoryBackupJson,
  parseAndVerifyBackupFile,
  triggerFileDownload,
  type RestoreScopeSelection,
  type ShopBackupFile,
} from '../utils/backup';
import {
  formatBytes,
  getNextScheduledBackupDate,
  type AutoBackupIntervalHours,
} from '../utils/autoBackup';
import {
  LOCAL_FOLDER_INTERVAL_OPTIONS,
  getNextLocalFolderSyncDate,
  type LocalFolderIntervalMinutes,
} from '../utils/localFolderBackup';
import {
  buildDiagnosticReportJson,
  clearIncidents,
  getIncidents,
  runDataIntegrityAudit,
  type IntegrityAuditResult,
} from '../utils/diagnostics';
import { DEFAULT_SHOP_FULL_NAME, resolveReceiptShopName } from '../utils/qrBill';
import { ShopBarcodeManager } from '../components/ShopBarcodeManager';
import { ShopBrandLogo } from '../components/ShopBrandLogo';

type SettingsTab = 'barcodes' | 'profile' | 'backup' | 'restore' | 'security';

export const SettingsPage = React.memo(function SettingsPage() {
  const {
    shopProfile,
    user,
    lastCloudSyncAt,
    syncNowFromCloud,
    inventory,
    sales,
    chargingTickets,
    returns,
    tehzabSales,
    terminalSales,
    expenses,
    barcodeItems,
    combinedBills,
    warrantyClaims,
    updateShopProfile,
    restoreShopBackup,
    clearLocalCacheAndResync,
    autoBackupConfig,
    vaultBackups,
    backupRunning,
    updateAutoBackupConfig,
    runManualFirestoreBackup,
    downloadVaultBackupById,
    loadVaultBackupForRestore,
    deleteVaultBackupById,
    localFolderSupported,
    localFolderConnected,
    localFolderNeedsPermission,
    localFolderSyncing,
    localFolderConfig,
    localFolderFiles,
    selectLocalBackupFolder,
    reconnectLocalBackupFolder,
    disconnectLocalBackupFolder,
    updateLocalFolderConfig,
    syncNowToLocalFolder,
    refreshLocalFolderFiles,
    loadLocalFolderBackupForRestore,
    deleteLocalFolderFileByName,
    downloadOfflineHtmlReportNow,
    sendPasswordReset,
    changeUserPassword,
    logout,
    notify,
  } = useShop();
  const activityLogs = useActivityLogs();

  const [activeTab, setActiveTab] = useState<SettingsTab>('barcodes');

  // Shop Profile State
  const [shopName, setShopName] = useState(
    resolveReceiptShopName(shopProfile?.shopName)
  );
  const [username, setUsername] = useState(shopProfile?.username || '');
  const [proprietorName, setProprietorName] = useState(
    shopProfile?.proprietorName ?? shopProfile?.username ?? ''
  );
  const [phone, setPhone] = useState(shopProfile?.phone || '');
  const [mobileNumber, setMobileNumber] = useState(shopProfile?.mobileNumber || '');
  const [shopEmail, setShopEmail] = useState(
    shopProfile?.shopEmail ?? shopProfile?.email ?? ''
  );
  const [servedBy, setServedBy] = useState(shopProfile?.servedBy || 'Served by Al-Makkah');
  const [address, setAddress] = useState(shopProfile?.address || '');
  const [currency, setCurrency] = useState(shopProfile?.currency || 'Rs.');
  const [defaultTehzabRatePerLiter, setDefaultTehzabRatePerLiter] = useState(
    String(shopProfile?.defaultTehzabRatePerLiter ?? 120)
  );
  const [receiptFooter, setReceiptFooter] = useState(shopProfile?.receiptFooter || '');
  const [saving, setSaving] = useState(false);

  // Backup, Restore & Maintenance State
  const [restoring, setRestoring] = useState(false);
  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const [restoreScope, setRestoreScope] = useState<RestoreScopeSelection>({
    ...ALL_RESTORE_SCOPE,
  });
  const [pendingBackup, setPendingBackup] = useState<{
    file: ShopBackupFile;
    warning?: string;
    newRecordsCount: number;
    perSection: {
      inventory: { total: number; missing: number };
      sales: { total: number; missing: number };
      charging: { total: number; missing: number };
      tehzabSales: { total: number; missing: number };
      terminalSales: { total: number; missing: number };
      combinedBills: { total: number; missing: number };
      returns: { total: number; missing: number };
      expenses: { total: number; missing: number };
      warrantyClaims: { total: number; missing: number };
      barcodeItems: { total: number; missing: number };
    };
  } | null>(null);
  const [restoreError, setRestoreError] = useState('');
  const [lastRestoreOutcome, setLastRestoreOutcome] = useState<{
    restoredCount: number;
    skippedCount: number;
    profileRestored?: boolean;
    at: string;
  } | null>(null);
  const [cloudSyncing, setCloudSyncing] = useState(false);
  const [copiedUid, setCopiedUid] = useState(false);
  const [auditResult, setAuditResult] = useState<IntegrityAuditResult | null>(null);
  const [incidentsTick, setIncidentsTick] = useState(0);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Free Local Folder Auto-Backup UI State
  const [folderSelecting, setFolderSelecting] = useState(false);
  const [loadingFolderFileName, setLoadingFolderFileName] = useState<string | null>(null);

  // Password Reset & Change Password State
  const [showChangePassword, setShowChangePassword] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [showPwdFields, setShowPwdFields] = useState(false);
  const [pwdSubmitting, setPwdSubmitting] = useState(false);
  const [resetEmailSending, setResetEmailSending] = useState(false);
  const [pwdError, setPwdError] = useState<string | null>(null);
  const [pwdSuccess, setPwdSuccess] = useState<string | null>(null);

  const hasPasswordProvider = useMemo(
    () => Boolean(user?.providerData?.some((p) => p.providerId === 'password')),
    [user?.providerData]
  );

  useEffect(() => {
    if (!shopProfile) return;
    setShopName(resolveReceiptShopName(shopProfile.shopName));
    setUsername(shopProfile.username);
    setProprietorName(shopProfile.proprietorName ?? shopProfile.username ?? '');
    setPhone(shopProfile.phone);
    setMobileNumber(shopProfile.mobileNumber || '');
    setShopEmail(shopProfile.shopEmail ?? shopProfile.email ?? '');
    setServedBy(shopProfile.servedBy || 'Served by Al-Makkah');
    setAddress(shopProfile.address);
    setCurrency(shopProfile.currency);
    setDefaultTehzabRatePerLiter(String(shopProfile.defaultTehzabRatePerLiter));
    setReceiptFooter(shopProfile.receiptFooter);
  }, [shopProfile]);

  const totalRecords =
    inventory.length +
    sales.length +
    chargingTickets.length +
    returns.length +
    tehzabSales.length +
    terminalSales.length +
    expenses.length +
    barcodeItems.length +
    combinedBills.length +
    warrantyClaims.length +
    activityLogs.length;

  const recentIncidents = useMemo(
    () => getIncidents(user?.uid ?? null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [user?.uid, incidentsTick, vaultBackups.length]
  );

  const nextScheduledDate = useMemo(
    () => getNextScheduledBackupDate(autoBackupConfig),
    [autoBackupConfig]
  );

  const nextLocalFolderSyncDate = useMemo(
    () => getNextLocalFolderSyncDate(localFolderConfig),
    [localFolderConfig]
  );

  const localFolderJsonFiles = useMemo(
    () => localFolderFiles.filter((f) => f.kind === 'json'),
    [localFolderFiles]
  );

  const historyRecordCount =
    sales.length +
    chargingTickets.length +
    tehzabSales.length +
    terminalSales.length +
    expenses.length +
    returns.length +
    combinedBills.length +
    warrantyClaims.length;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await updateShopProfile({
        shopName: shopName.trim() || DEFAULT_SHOP_FULL_NAME,
        username: username.trim() || proprietorName.trim() || 'Shop Owner',
        phone: phone.trim(),
        mobileNumber: mobileNumber.trim(),
        shopEmail: shopEmail.trim(),
        proprietorName: proprietorName.trim(),
        servedBy: servedBy.trim(),
        address: address.trim(),
        currency: currency.trim() || 'Rs.',
        receiptFooter: receiptFooter.trim(),
        defaultTehzabRatePerLiter: Math.max(0, Number(defaultTehzabRatePerLiter) || 0),
      });
    } finally {
      setSaving(false);
    }
  };

  const prepareBackupForRestore = (backup: ShopBackupFile, warning?: string) => {
    const countSection = <T extends { id?: string }>(
      backupItems: T[] | undefined,
      existingItems: { id: string }[]
    ) => {
      const list = Array.isArray(backupItems) ? backupItems : [];
      const existingSet = new Set(existingItems.map((i) => i.id));
      const missing = list.filter((item) => !item.id || !existingSet.has(item.id)).length;
      return { total: list.length, missing };
    };

    const perSection = {
      inventory: countSection(backup.collections.inventory, inventory),
      sales: countSection(backup.collections.sales, sales),
      charging: countSection(backup.collections.charging, chargingTickets),
      tehzabSales: countSection(backup.collections.tehzabSales, tehzabSales),
      terminalSales: countSection(backup.collections.terminalSales, terminalSales),
      combinedBills: countSection(backup.collections.combinedBills, combinedBills),
      returns: countSection(backup.collections.returns, returns),
      expenses: countSection(backup.collections.expenses, expenses),
      warrantyClaims: countSection(backup.collections.warrantyClaims, warrantyClaims),
      barcodeItems: countSection(backup.collections.barcodeItems, barcodeItems),
    };

    const newRecordsCount = Object.values(perSection).reduce((sum, s) => sum + s.missing, 0);

    // Pre-select sections that have records (or all if full backup)
    const hasOnlyInventory =
      perSection.inventory.total > 0 &&
      perSection.sales.total === 0 &&
      perSection.charging.total === 0 &&
      perSection.tehzabSales.total === 0 &&
      perSection.terminalSales.total === 0 &&
      perSection.combinedBills.total === 0 &&
      perSection.returns.total === 0 &&
      perSection.expenses.total === 0 &&
      perSection.warrantyClaims.total === 0 &&
      perSection.barcodeItems.total === 0;

    setRestoreScope(
      hasOnlyInventory
        ? { ...INVENTORY_ONLY_RESTORE_SCOPE }
        : { ...ALL_RESTORE_SCOPE }
    );
    setRestoreError('');
    setPendingBackup({
      file: backup,
      warning,
      newRecordsCount,
      perSection,
    });
  };

  const processBackupFile = async (file: File) => {
    if (!user) return;
    setRestoreError('');
    setPendingBackup(null);
    const text = await file.text();
    const verified = await parseAndVerifyBackupFile(text, user.uid);
    if (!verified.valid || !verified.backup) {
      setRestoreError(verified.error || 'Backup file verification failed.');
      return;
    }
    prepareBackupForRestore(verified.backup, verified.warning);
  };

  const handleSelectBackupFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    await processBackupFile(file);
  };

  const handleDropBackupFile = async (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDraggingFile(false);
    const file = e.dataTransfer.files?.[0];
    if (!file) return;
    await processBackupFile(file);
  };

  const handleRestoreFromVault = async (vaultId: string) => {
    const backup = await loadVaultBackupForRestore(vaultId);
    if (!backup) return;
    prepareBackupForRestore(backup);
    setActiveTab('restore');
  };

  const handleSelectLocalFolder = async () => {
    setFolderSelecting(true);
    try {
      await selectLocalBackupFolder();
    } finally {
      setFolderSelecting(false);
    }
  };

  const handleReconnectLocalFolder = async () => {
    setFolderSelecting(true);
    try {
      await reconnectLocalBackupFolder();
    } finally {
      setFolderSelecting(false);
    }
  };

  const handleRestoreFromLocalFolder = async (fileName: string) => {
    setLoadingFolderFileName(fileName);
    try {
      const result = await loadLocalFolderBackupForRestore(fileName);
      if (!result) return;
      prepareBackupForRestore(result.backup, result.warning);
      setActiveTab('restore');
    } finally {
      setLoadingFolderFileName(null);
    }
  };

  const selectedRestoreMissingCount = useMemo(() => {
    if (!pendingBackup) return 0;
    const s = pendingBackup.perSection;
    let total = 0;
    if (restoreScope.inventory) total += s.inventory.missing;
    if (restoreScope.sales) total += s.sales.missing;
    if (restoreScope.charging) total += s.charging.missing;
    if (restoreScope.tehzabSales) total += s.tehzabSales.missing;
    if (restoreScope.terminalSales) total += s.terminalSales.missing;
    if (restoreScope.combinedBills) total += s.combinedBills.missing;
    if (restoreScope.returns) total += s.returns.missing;
    if (restoreScope.expenses) total += s.expenses.missing;
    if (restoreScope.warrantyClaims) total += s.warrantyClaims.missing;
    if (restoreScope.barcodeItems) total += s.barcodeItems.missing;
    return total;
  }, [pendingBackup, restoreScope]);

  const hasAnyRestoreScopeSelected = useMemo(
    () => Object.values(restoreScope).some(Boolean),
    [restoreScope]
  );

  const handleConfirmRestore = async () => {
    if (!pendingBackup || !hasAnyRestoreScopeSelected) return;
    setRestoring(true);
    setRestoreError('');
    try {
      const outcome = await restoreShopBackup(pendingBackup.file, restoreScope);
      setLastRestoreOutcome({
        ...outcome,
        at: new Date().toISOString(),
      });
      setPendingBackup(null);
      setIncidentsTick((t) => t + 1);
    } catch (err) {
      const msg =
        err instanceof Error && err.message.trim()
          ? err.message
          : 'Failed to restore backup. Please check your internet connection and try again.';
      setRestoreError(msg);
      notify('error', msg);
    } finally {
      setRestoring(false);
    }
  };

  const handleSyncFromCloud = async () => {
    setCloudSyncing(true);
    try {
      const res = await syncNowFromCloud();
      if (res.ok) {
        notify('success', `Synced ${res.syncedDocs} record(s) directly from Firebase server.`);
        setIncidentsTick((t) => t + 1);
      } else {
        notify('error', res.error || 'Could not reach Firebase server. Check internet connection.');
      }
    } finally {
      setCloudSyncing(false);
    }
  };

  const handleCopyUid = async () => {
    if (!user?.uid) return;
    try {
      await navigator.clipboard.writeText(user.uid);
      setCopiedUid(true);
      setTimeout(() => setCopiedUid(false), 1800);
    } catch {
      // Clipboard unavailable
    }
  };

  const handleExportAllHistoryJson = async () => {
    if (!user || !shopProfile) return;
    await downloadHistoryBackupJson({
      uid: user.uid,
      shopProfile,
      sales,
      chargingTickets,
      returns,
      tehzabSales,
      terminalSales,
      expenses,
      combinedBills,
      warrantyClaims,
    });
    notify(
      'success',
      `Downloaded All History backup (${historyRecordCount} records across sales, charging, tehzab, terminal, kharcha, returns & warranty) as .json.`
    );
  };

  const handleRunAudit = () => {
    if (!user) return;
    const result = runDataIntegrityAudit({
      uid: user.uid,
      shopProfile,
      inventory,
      sales,
      chargingTickets,
      returns,
      tehzabSales,
    });
    setAuditResult(result);
    notify(
      result.passed ? 'success' : 'info',
      result.passed
        ? `Integrity audit passed across all ${result.totalRecords} records.`
        : 'Integrity audit finished with recommendations.'
    );
  };

  const handleExportDiagnostics = () => {
    const audit =
      auditResult ||
      (user
        ? runDataIntegrityAudit({
            uid: user.uid,
            shopProfile,
            inventory,
            sales,
            chargingTickets,
            returns,
            tehzabSales,
          })
        : null);
    const json = buildDiagnosticReportJson({
      uid: user?.uid ?? null,
      shopName: shopProfile?.shopName || 'Al Makka Battery',
      email: user?.email ?? null,
      recordCounts: {
        inventory: inventory.length,
        sales: sales.length,
        charging: chargingTickets.length,
        returns: returns.length,
        tehzabSales: tehzabSales.length,
      },
      audit,
    });
    triggerFileDownload(
      json,
      `al-makka-diagnostic-report-${new Date().toISOString().slice(0, 10)}.json`,
      'application/json;charset=utf-8'
    );
    notify('success', 'Diagnostic support report downloaded.');
  };

  const handleExportCategoryJson = async (
    type:
      | 'sales'
      | 'inventory'
      | 'charging'
      | 'returns'
      | 'tehzab'
      | 'terminal'
      | 'expenses'
      | 'barcodes'
      | 'combined'
      | 'warranty'
  ) => {
    if (!user || !shopProfile) return;
    if (type === 'sales') {
      await downloadCategoryBackupJson({
        uid: user.uid,
        shopProfile,
        category: 'sales',
        sales,
      });
      notify('success', `Downloaded Battery Sales backup (${sales.length} records) as .json.`);
    } else if (type === 'inventory') {
      await downloadCategoryBackupJson({
        uid: user.uid,
        shopProfile,
        category: 'inventory',
        inventory,
      });
      notify('success', `Downloaded Inventory backup (${inventory.length} items) as .json.`);
    } else if (type === 'charging') {
      await downloadCategoryBackupJson({
        uid: user.uid,
        shopProfile,
        category: 'charging',
        chargingTickets,
      });
      notify('success', `Downloaded Charging Log backup (${chargingTickets.length} bills) as .json.`);
    } else if (type === 'returns') {
      await downloadCategoryBackupJson({
        uid: user.uid,
        shopProfile,
        category: 'returns',
        returns,
      });
      notify('success', `Downloaded Returns backup (${returns.length} records) as .json.`);
    } else if (type === 'terminal') {
      await downloadCategoryBackupJson({
        uid: user.uid,
        shopProfile,
        category: 'terminalSales',
        terminalSales,
      });
      notify('success', `Downloaded Terminal Sales backup (${terminalSales.length} records) as .json.`);
    } else if (type === 'expenses') {
      await downloadCategoryBackupJson({
        uid: user.uid,
        shopProfile,
        category: 'expenses',
        expenses,
      });
      notify('success', `Downloaded Daily Kharcha backup (${expenses.length} entries) as .json.`);
    } else if (type === 'barcodes') {
      await downloadCategoryBackupJson({
        uid: user.uid,
        shopProfile,
        category: 'barcodeItems',
        barcodeItems,
      });
      notify('success', `Downloaded Shop Barcodes backup (${barcodeItems.length} codes) as .json.`);
    } else if (type === 'combined') {
      await downloadCategoryBackupJson({
        uid: user.uid,
        shopProfile,
        category: 'combinedBills',
        combinedBills,
      });
      notify('success', `Downloaded Combined Bills backup (${combinedBills.length} bills) as .json.`);
    } else if (type === 'warranty') {
      await downloadCategoryBackupJson({
        uid: user.uid,
        shopProfile,
        category: 'warrantyClaims',
        warrantyClaims,
      });
      notify('success', `Downloaded Warranty Claims backup (${warrantyClaims.length} records) as .json.`);
    } else {
      await downloadCategoryBackupJson({
        uid: user.uid,
        shopProfile,
        category: 'tehzabSales',
        tehzabSales,
      });
      notify('success', `Downloaded Tehzab Sales backup (${tehzabSales.length} bills) as .json.`);
    }
  };

  const handleSendResetEmailFromSettings = async () => {
    if (!user?.email) return;
    setResetEmailSending(true);
    setPwdError(null);
    setPwdSuccess(null);
    try {
      await sendPasswordReset(user.email);
      setPwdSuccess(
        `Password reset link sent to ${user.email}. Check your inbox (or spam folder) to set a new password.`
      );
      notify('success', `Password reset email sent to ${user.email}.`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not send password reset email.';
      setPwdError(msg);
    } finally {
      setResetEmailSending(false);
    }
  };

  const handleChangePasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setPwdError(null);
    setPwdSuccess(null);

    if (newPassword.length < 6) {
      setPwdError('New password must be at least 6 characters long.');
      return;
    }
    if (newPassword !== confirmNewPassword) {
      setPwdError('New password and confirmation do not match.');
      return;
    }

    setPwdSubmitting(true);
    try {
      await changeUserPassword(currentPassword, newPassword);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmNewPassword('');
      setShowChangePassword(false);
      setPwdSuccess('Your account password has been updated successfully.');
    } catch (err) {
      const code =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code?: string }).code)
          : '';
      if (code === 'auth/wrong-password' || code === 'auth/invalid-credential') {
        setPwdError('Current password is incorrect. You can use "Send Reset Email" instead.');
      } else if (code === 'auth/weak-password') {
        setPwdError('Please choose a stronger password (at least 6 characters).');
      } else if (code === 'auth/requires-recent-login') {
        setPwdError('Please sign out and sign in again, or use "Send Reset Email".');
      } else {
        setPwdError(err instanceof Error ? err.message : 'Failed to update password.');
      }
    } finally {
      setPwdSubmitting(false);
    }
  };

  const tabs: {
    id: SettingsTab;
    label: string;
    subtitle: string;
    icon: React.ComponentType<{ className?: string }>;
    meta?: string;
  }[] = [
    {
      id: 'barcodes',
      label: 'Shop Barcodes',
      subtitle: 'Quick-scan codes & print sheet',
      icon: Barcode,
      meta: String(barcodeItems.length),
    },
    {
      id: 'profile',
      label: 'Shop Information',
      subtitle: 'Name, phone, address & receipt',
      icon: Store,
    },
    {
      id: 'backup',
      label: 'Backup & Export',
      subtitle: 'Cloud vault, schedule & JSON',
      icon: Database,
      meta: String(totalRecords),
    },
    {
      id: 'restore',
      label: 'Restore Data',
      subtitle: 'Safe merge from file or vault',
      icon: RotateCcw,
      meta: pendingBackup ? 'Ready' : undefined,
    },
    {
      id: 'security',
      label: 'Security & Audit',
      subtitle: 'Password, integrity & cache',
      icon: ShieldCheck,
    },
  ];

  const liveCollections = [
    { label: 'Shop Barcodes', count: barcodeItems.length },
    { label: 'Combined Bills', count: combinedBills.length },
    { label: 'Inventory', count: inventory.length },
    { label: 'Battery Sales', count: sales.length },
    { label: 'Charging Bills', count: chargingTickets.length },
    { label: 'Tehzab Sales', count: tehzabSales.length },
    { label: 'Terminal Sales', count: terminalSales.length },
    { label: 'Daily Kharcha', count: expenses.length },
    { label: 'Returns', count: returns.length },
    { label: 'Warranty Claims', count: warrantyClaims.length },
    { label: 'Activity Logs', count: activityLogs.length },
  ];

  const categoryExports = [
    { id: 'sales' as const, label: 'Battery Sales', count: sales.length },
    { id: 'inventory' as const, label: 'Inventory Stock', count: inventory.length },
    { id: 'charging' as const, label: 'Charging Log', count: chargingTickets.length },
    { id: 'tehzab' as const, label: 'Tehzab Sales', count: tehzabSales.length },
    { id: 'terminal' as const, label: 'Terminal Sales', count: terminalSales.length },
    { id: 'expenses' as const, label: 'Daily Kharcha', count: expenses.length },
    { id: 'returns' as const, label: 'Returns', count: returns.length },
    { id: 'combined' as const, label: 'Combined Bills', count: combinedBills.length },
    { id: 'barcodes' as const, label: 'Shop Barcodes', count: barcodeItems.length },
    { id: 'warranty' as const, label: 'Warranty Claims', count: warrantyClaims.length },
  ];

  return (
    <div className="max-w-6xl mx-auto">
      {/* Hidden File Input shared for Restore Data */}
      <input
        ref={fileInputRef}
        type="file"
        accept=".json,application/json"
        onChange={(e) => void handleSelectBackupFile(e)}
        className="hidden"
      />

      {/* Modern Two-Column SaaS Settings Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-[260px_1fr] gap-6 items-start">
        {/* LEFT SIDEBAR NAVIGATION (Sticky on Desktop, Horizontal Tab Bar on Mobile) */}
        <aside className="lg:sticky lg:top-22 space-y-4">
          <div className="bg-white border border-slate-200 rounded-2xl p-3 sm:p-4">
            <div className="px-2 pb-3 mb-2 border-b border-slate-100 hidden lg:block">
              <h1 className="text-base font-extrabold text-slate-900 font-display">
                Shop Settings
              </h1>
              <p className="text-xs text-slate-500 mt-0.5">
                Profile, barcodes, backup &amp; security
              </p>
            </div>

            <nav
              role="tablist"
              aria-label="Settings sections"
              className="flex lg:flex-col items-stretch gap-1 overflow-x-auto lg:overflow-visible no-scrollbar"
            >
              {tabs.map((tab) => {
                const Icon = tab.icon;
                const isActive = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    role="tab"
                    type="button"
                    aria-selected={isActive}
                    onClick={() => setActiveTab(tab.id)}
                    className={`group flex items-center justify-between gap-2.5 px-3 py-2.5 rounded-xl text-left transition-all duration-150 whitespace-nowrap lg:whitespace-normal shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 ${
                      isActive
                        ? 'bg-blue-50/90 text-blue-800 ring-1 ring-blue-200/80'
                        : 'text-slate-700 hover:bg-slate-50 hover:text-slate-950'
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div
                        className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 transition-colors ${
                          isActive
                            ? 'bg-blue-700 text-white'
                            : 'bg-slate-100 text-slate-500 group-hover:bg-slate-200/70 group-hover:text-slate-700'
                        }`}
                      >
                        <Icon className="w-4 h-4" />
                      </div>
                      <div className="min-w-0">
                        <p
                          className={`text-xs sm:text-[13px] leading-tight ${
                            isActive ? 'font-bold text-blue-900' : 'font-semibold text-slate-800'
                          }`}
                        >
                          {tab.label}
                        </p>
                        <p className="hidden lg:block text-[11px] text-slate-500 truncate mt-0.5">
                          {tab.subtitle}
                        </p>
                      </div>
                    </div>

                    {tab.meta !== undefined ? (
                      <span
                        className={`font-mono-num text-[11px] font-bold tabular-nums shrink-0 ${
                          isActive
                            ? 'text-blue-700'
                            : tab.id === 'restore' && pendingBackup
                              ? 'text-emerald-700'
                              : 'text-slate-400'
                        }`}
                      >
                        {tab.meta}
                      </span>
                    ) : (
                      <ChevronRight
                        className={`hidden lg:block w-3.5 h-3.5 shrink-0 transition-transform ${
                          isActive
                            ? 'text-blue-600 translate-x-0.5'
                            : 'text-slate-300 group-hover:text-slate-400'
                        }`}
                      />
                    )}
                  </button>
                );
              })}
            </nav>
          </div>

          {/* Compact Account Card (Desktop Sidebar Footer) */}
          <div className="hidden lg:block bg-white border border-slate-200 rounded-2xl p-4 space-y-3">
            <div className="min-w-0">
              <p className="text-xs font-bold text-slate-900 truncate">
                {shopProfile?.shopName || 'Al Makka Battery'}
              </p>
              <p className="text-[11px] text-slate-500 truncate mt-0.5">{user?.email}</p>
            </div>
            <button
              type="button"
              onClick={() => void logout()}
              className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-red-700 bg-red-50/80 hover:bg-red-100 rounded-xl transition-colors cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              Sign Out
            </button>
          </div>
        </aside>

        {/* RIGHT CONTENT WORKSPACE */}
        <div key={activeTab} className="min-w-0 space-y-5 page-enter">
          {/* TAB 1: SHOP BARCODES GENERATOR & STICKER PRINT SHEET */}
          {activeTab === 'barcodes' && <ShopBarcodeManager />}

          {/* TAB 2: SHOP INFORMATION & RECEIPT PRINT SETTINGS */}
          {activeTab === 'profile' && (
            <form
              onSubmit={handleSubmit}
              className="bg-white border border-slate-200 rounded-2xl overflow-hidden"
            >
              <div className="px-6 py-5 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
                <div>
                  <h2 className="text-base sm:text-lg font-bold text-slate-900 font-display">
                    Shop Information &amp; Bill Print Settings
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Details &amp; logo printed on every customer thermal slip, A4 invoice, and digital bill image
                  </p>
                </div>
                <div className="flex items-center gap-3 px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl shrink-0">
                  <ShopBrandLogo variant="brand" size="sm" />
                </div>
              </div>

              <div className="p-6 space-y-6">
                {/* Identity & Bill Header Details */}
                <div className="space-y-4">
                  <div>
                    <p className="text-xs font-bold text-slate-900">
                      Bill Header Details (Editable Anytime)
                    </p>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      Printed cleanly below your shop logo on every bill: Shop Name → Phone → Mobile → Email → Proprietor → Served By
                    </p>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                        Shop Name
                      </label>
                      <input
                        type="text"
                        required
                        maxLength={100}
                        value={shopName}
                        onChange={(e) => setShopName(e.target.value)}
                        placeholder="Al-Makkah Battery & Solar System"
                        className="w-full h-10 px-3.5 text-sm bg-white border border-slate-300 rounded-xl focus:outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-600/15 transition-shadow"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                        Proprietor Name (Printed on Bill)
                      </label>
                      <input
                        type="text"
                        maxLength={80}
                        value={proprietorName}
                        onChange={(e) => setProprietorName(e.target.value)}
                        placeholder="e.g. Malik Saif Ullah Khan"
                        className="w-full h-10 px-3.5 text-sm bg-white border border-slate-300 rounded-xl focus:outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-600/15 transition-shadow"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                        Phone Number (Tel / Landline)
                      </label>
                      <input
                        type="tel"
                        maxLength={30}
                        value={phone}
                        onChange={(e) => setPhone(e.target.value)}
                        placeholder="e.g. 0316-9933895 or 051-1234567"
                        className="w-full h-10 px-3.5 text-sm font-mono-num bg-white border border-slate-300 rounded-xl focus:outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-600/15 transition-shadow"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                        Mobile Number (Printed on Bill)
                      </label>
                      <input
                        type="tel"
                        maxLength={30}
                        value={mobileNumber}
                        onChange={(e) => setMobileNumber(e.target.value)}
                        placeholder="e.g. 0300-1234567"
                        className="w-full h-10 px-3.5 text-sm font-mono-num bg-white border border-slate-300 rounded-xl focus:outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-600/15 transition-shadow"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                        Shop Email (Printed on Bill)
                      </label>
                      <input
                        type="email"
                        maxLength={120}
                        value={shopEmail}
                        onChange={(e) => setShopEmail(e.target.value)}
                        placeholder="e.g. shop@gmail.com"
                        className="w-full h-10 px-3.5 text-sm bg-white border border-slate-300 rounded-xl focus:outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-600/15 transition-shadow"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                        Served By Line
                      </label>
                      <input
                        type="text"
                        maxLength={80}
                        value={servedBy}
                        onChange={(e) => setServedBy(e.target.value)}
                        placeholder="Served by Al-Makkah"
                        className="w-full h-10 px-3.5 text-sm bg-white border border-slate-300 rounded-xl focus:outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-600/15 transition-shadow"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                        Account Display Name
                      </label>
                      <input
                        type="text"
                        required
                        maxLength={60}
                        value={username}
                        onChange={(e) => setUsername(e.target.value)}
                        className="w-full h-10 px-3.5 text-sm bg-white border border-slate-300 rounded-xl focus:outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-600/15 transition-shadow"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                        Currency Symbol
                      </label>
                      <select
                        value={currency}
                        onChange={(e) => setCurrency(e.target.value)}
                        className="w-full h-10 px-3.5 text-sm bg-white border border-slate-300 rounded-xl focus:outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-600/15 transition-shadow"
                      >
                        <option value="Rs.">Rs. (PKR)</option>
                        <option value="PKR">PKR</option>
                        <option value="SAR">SAR</option>
                        <option value="AED">AED</option>
                        <option value="INR">INR (₹)</option>
                        <option value="$">USD ($)</option>
                      </select>
                    </div>
                  </div>
                </div>

                {/* Address & Receipt Terms */}
                <div className="pt-5 border-t border-slate-100 space-y-4">
                  <p className="text-xs font-bold text-slate-900">
                    Address, Pricing &amp; Receipt Terms &amp; Conditions
                  </p>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                      Shop Address (Printed on Bill)
                    </label>
                    <input
                      type="text"
                      maxLength={250}
                      value={address}
                      onChange={(e) => setAddress(e.target.value)}
                      placeholder="e.g. Shop #12, Main Battery Market, City"
                      className="w-full h-10 px-3.5 text-sm bg-white border border-slate-300 rounded-xl focus:outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-600/15 transition-shadow"
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                        Default Tehzab Rate per Liter ({currency})
                      </label>
                      <input
                        type="number"
                        min={0}
                        step="any"
                        value={defaultTehzabRatePerLiter}
                        onChange={(e) => setDefaultTehzabRatePerLiter(e.target.value)}
                        className="w-full h-10 px-3.5 text-sm font-mono-num bg-white border border-slate-300 rounded-xl focus:outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-600/15 transition-shadow"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                      Receipt Terms &amp; Conditions (One condition per line — leave default or edit)
                    </label>
                    <textarea
                      rows={4}
                      maxLength={500}
                      value={receiptFooter}
                      onChange={(e) => setReceiptFooter(e.target.value)}
                      placeholder="Please collect your warranty card at the time of purchase; the shop will not be responsible afterwards."
                      className="w-full px-3.5 py-2.5 text-sm bg-white border border-slate-300 rounded-xl focus:outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-600/15 resize-y transition-shadow"
                    />
                  </div>
                </div>
              </div>

              <div className="px-6 py-4 bg-slate-50/70 border-t border-slate-100 flex items-center justify-between gap-3">
                <p className="text-xs text-slate-500">
                  Changes sync immediately across all bills and devices.
                </p>
                <button
                  type="submit"
                  disabled={saving}
                  className="inline-flex items-center gap-2 px-5 py-2.5 text-xs sm:text-sm font-bold text-white bg-blue-700 hover:bg-blue-800 rounded-xl transition-colors disabled:opacity-60 cursor-pointer shrink-0"
                >
                  <Save className="w-4 h-4" />
                  {saving ? 'Saving...' : 'Save Changes'}
                </button>
              </div>
            </form>
          )}

          {/* TAB 3: REDESIGNED BACKUP & JSON EXPORT */}
          {activeTab === 'backup' && (
            <div className="space-y-5">
              {/* Hero Cloud Backup Header Card */}
              <div className="bg-white border border-slate-200 rounded-2xl p-6 space-y-5">
                <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
                  <div>
                    <h2 className="text-base sm:text-lg font-bold text-slate-900 font-display">
                      Complete Shop Backup &amp; JSON Export
                    </h2>
                    <p className="text-xs text-slate-500 mt-1">
                      <span className="font-mono-num font-bold text-slate-800 tabular-nums">
                        {totalRecords}
                      </span>{' '}
                      live records (Inventory + All History + Barcodes + Profile) · SHA-256 verified ·{' '}
                      {autoBackupConfig.lastBackupAt
                        ? `Last backup ${new Date(autoBackupConfig.lastBackupAt).toLocaleString()}`
                        : 'No backup taken yet'}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => void downloadOfflineHtmlReportNow()}
                      className="inline-flex items-center gap-2 px-4 py-2.5 text-xs sm:text-sm font-semibold text-slate-800 bg-white hover:bg-slate-50 border border-slate-300 rounded-xl transition-colors cursor-pointer"
                    >
                      <FileText className="w-4 h-4 text-emerald-700" />
                      Offline Report (.html)
                    </button>
                    <button
                      type="button"
                      disabled={backupRunning}
                      onClick={() => void runManualFirestoreBackup({ downloadFile: false })}
                      className="inline-flex items-center gap-2 px-4 py-2.5 text-xs sm:text-sm font-semibold text-slate-800 bg-white hover:bg-slate-50 border border-slate-300 rounded-xl transition-colors disabled:opacity-60 cursor-pointer"
                    >
                      <HardDrive className="w-4 h-4 text-blue-700" />
                      Save Vault Snapshot
                    </button>
                  </div>
                </div>

                {/* 3 One-Click Verified Backup Bundles: All Data, Inventory Only, All History */}
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3 pt-4 border-t border-slate-100">
                  <button
                    type="button"
                    disabled={backupRunning}
                    onClick={() => void runManualFirestoreBackup({ downloadFile: true })}
                    className="group p-4 rounded-xl bg-blue-700 hover:bg-blue-800 text-white text-left transition-colors disabled:opacity-60 cursor-pointer flex flex-col justify-between gap-3"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-extrabold uppercase tracking-wider text-blue-100">
                        Recommended
                      </span>
                      <Download className="w-4 h-4 text-white shrink-0" />
                    </div>
                    <div>
                      <p className="text-sm font-extrabold font-display">
                        {backupRunning ? 'Exporting Full Backup...' : 'Full Shop Backup (All)'}
                      </p>
                      <p className="text-[11px] text-blue-100 mt-0.5">
                        Inventory + All History + Barcodes + Profile ({totalRecords} records)
                      </p>
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => void handleExportCategoryJson('inventory')}
                    className="group p-4 rounded-xl bg-white hover:bg-slate-50 border border-slate-200 hover:border-blue-300 text-left transition-colors cursor-pointer flex flex-col justify-between gap-3"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-700">
                        Stock Only
                      </span>
                      <Download className="w-4 h-4 text-slate-400 group-hover:text-blue-700 shrink-0" />
                    </div>
                    <div>
                      <p className="text-sm font-extrabold text-slate-900 font-display">
                        Inventory Backup (.json)
                      </p>
                      <p className="text-[11px] text-slate-500 mt-0.5">
                        All {inventory.length} stock items, purchase &amp; selling prices
                      </p>
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => void handleExportAllHistoryJson()}
                    className="group p-4 rounded-xl bg-white hover:bg-slate-50 border border-slate-200 hover:border-blue-300 text-left transition-colors cursor-pointer flex flex-col justify-between gap-3"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-bold uppercase tracking-wider text-blue-700">
                        Complete Ledger
                      </span>
                      <Download className="w-4 h-4 text-slate-400 group-hover:text-blue-700 shrink-0" />
                    </div>
                    <div>
                      <p className="text-sm font-extrabold text-slate-900 font-display">
                        All History Backup (.json)
                      </p>
                      <p className="text-[11px] text-slate-500 mt-0.5">
                        {historyRecordCount} records (Sales, Charging, Tehzab, Kharcha, Returns &amp; Warranty)
                      </p>
                    </div>
                  </button>
                </div>
              </div>

              {/* 100% Free Local Computer / USB Folder Auto-Backup */}
              <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
                <div className="p-6 border-b border-slate-100 flex flex-col md:flex-row md:items-center md:justify-between gap-4">
                  <div className="flex items-start gap-3">
                    <div
                      className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                        localFolderConnected
                          ? 'bg-emerald-50 text-emerald-700'
                          : localFolderNeedsPermission
                            ? 'bg-amber-50 text-amber-700'
                            : 'bg-blue-50 text-blue-700'
                      }`}
                    >
                      <FolderSync className="w-5 h-5" />
                    </div>
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-sm sm:text-base font-bold text-slate-900 font-display">
                          Free Local Folder Auto-Backup (PC / USB / Sync Folder)
                        </h3>
                        <span
                          className={`text-[11px] font-bold ${
                            localFolderConnected
                              ? 'text-emerald-700'
                              : localFolderNeedsPermission
                                ? 'text-amber-700'
                                : 'text-slate-500'
                          }`}
                        >
                          ·{' '}
                          {localFolderConnected
                            ? localFolderSyncing
                              ? 'Saving now...'
                              : `Connected (${localFolderConfig.folderName || 'Folder'})`
                            : localFolderNeedsPermission
                              ? 'Reconnect Needed'
                              : '100% Free · No Cloud Fees'}
                        </span>
                      </div>
                      <p className="text-xs text-slate-500 mt-0.5">
                        Continuously saves SHA-256 verified JSON backups &amp; an offline-readable
                        HTML report directly to any folder on your computer, USB drive, or free
                        desktop sync folder — completely free forever.
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {!localFolderSupported ? (
                      <button
                        type="button"
                        onClick={() => void downloadOfflineHtmlReportNow()}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold text-white bg-emerald-700 hover:bg-emerald-800 rounded-xl cursor-pointer"
                      >
                        <FileText className="w-3.5 h-3.5" />
                        Download Offline Report
                      </button>
                    ) : !localFolderConnected ? (
                      <>
                        {localFolderNeedsPermission && (
                          <button
                            type="button"
                            disabled={folderSelecting}
                            onClick={() => void handleReconnectLocalFolder()}
                            className="inline-flex items-center gap-2 px-4 py-2.5 text-xs sm:text-sm font-bold text-white bg-emerald-700 hover:bg-emerald-800 rounded-xl transition-colors disabled:opacity-60 cursor-pointer"
                          >
                            <FolderOpen className="w-4 h-4" />
                            {folderSelecting
                              ? 'Reconnecting...'
                              : `Reconnect "${localFolderConfig.folderName || 'Backup Folder'}"`}
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={folderSelecting}
                          onClick={() => void handleSelectLocalFolder()}
                          className="inline-flex items-center gap-2 px-4 py-2.5 text-xs sm:text-sm font-bold text-white bg-blue-700 hover:bg-blue-800 rounded-xl transition-colors disabled:opacity-60 cursor-pointer"
                        >
                          <FolderOpen className="w-4 h-4" />
                          {folderSelecting ? 'Opening Picker...' : 'Choose PC / USB Folder'}
                        </button>
                      </>
                    ) : (
                      <>
                        <button
                          type="button"
                          disabled={localFolderSyncing}
                          onClick={() =>
                            void syncNowToLocalFolder({ createSnapshot: false, reason: 'manual' })
                          }
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold text-white bg-blue-700 hover:bg-blue-800 rounded-xl transition-colors disabled:opacity-60 cursor-pointer"
                        >
                          <RefreshCw
                            className={`w-3.5 h-3.5 ${localFolderSyncing ? 'animate-spin' : ''}`}
                          />
                          {localFolderSyncing ? 'Saving...' : 'Sync Now'}
                        </button>
                        <button
                          type="button"
                          disabled={localFolderSyncing}
                          onClick={() =>
                            void syncNowToLocalFolder({ createSnapshot: true, reason: 'manual' })
                          }
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-xl transition-colors disabled:opacity-60 cursor-pointer"
                        >
                          <HardDrive className="w-3.5 h-3.5" />
                          Save Snapshot
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleSelectLocalFolder()}
                          className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 rounded-xl transition-colors cursor-pointer"
                        >
                          Change Folder
                        </button>
                        <button
                          type="button"
                          onClick={() => void disconnectLocalBackupFolder()}
                          title="Disconnect local folder"
                          className="inline-flex items-center gap-1 px-2.5 py-2 text-xs font-semibold text-slate-500 hover:text-red-700 hover:bg-red-50 rounded-xl transition-colors cursor-pointer"
                        >
                          <Unplug className="w-3.5 h-3.5" />
                        </button>
                      </>
                    )}
                  </div>
                </div>

                {/* Automated Local Folder Sync Controls */}
                <div className="p-6 space-y-5">
                  {!localFolderSupported && (
                    <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-600">
                      Direct folder auto-sync works in desktop <strong>Chrome, Edge, or Brave</strong>.
                      On this browser, use the <strong>100% Free Automated Backup Vault</strong> +{' '}
                      <strong>Auto-Download .json</strong> below and the{' '}
                      <strong>Offline Report (.html)</strong> button above.
                    </div>
                  )}

                  {localFolderNeedsPermission && !localFolderConnected && (
                    <div className="p-3.5 bg-amber-50 border border-amber-200 rounded-xl flex items-start gap-2.5 text-xs text-amber-900">
                      <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                      <p>
                        Your browser requires a quick 1-click confirmation after restarting to keep
                        writing into <strong>{localFolderConfig.folderName}</strong>. Click{' '}
                        <strong>Reconnect</strong> above to resume free auto-backups.
                      </p>
                    </div>
                  )}

                  {localFolderConfig.lastSyncError && (
                    <div className="p-3.5 bg-red-50 border border-red-200 rounded-xl flex items-start gap-2.5 text-xs text-red-800">
                      <AlertTriangle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                      <p className="break-words">{localFolderConfig.lastSyncError}</p>
                    </div>
                  )}

                  {localFolderSupported && (
                    <>
                      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-4 border-b border-slate-100">
                        <div>
                          <p className="text-xs sm:text-sm font-bold text-slate-900">
                            Continuous Background Folder Auto-Sync
                          </p>
                          <p className="text-xs text-slate-500 mt-0.5">
                            Automatically updates your PC/USB folder at your chosen interval and on
                            shop edits — zero cloud cost
                          </p>
                        </div>

                        <button
                          type="button"
                          role="switch"
                          aria-checked={localFolderConfig.enabled}
                          aria-label="Enable free local folder auto-backup"
                          disabled={!localFolderConnected && !localFolderConfig.enabled}
                          onClick={() =>
                            updateLocalFolderConfig({ enabled: !localFolderConfig.enabled })
                          }
                          className={`relative inline-flex h-6 w-11 shrink-0 rounded-full transition-colors duration-150 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2 ${
                            localFolderConfig.enabled ? 'bg-emerald-600' : 'bg-slate-300'
                          }`}
                        >
                          <span
                            className={`pointer-events-none inline-block h-5 w-5 rounded-full bg-white shadow-xs transform transition-transform duration-150 mt-0.5 ${
                              localFolderConfig.enabled ? 'translate-x-5.5' : 'translate-x-0.5'
                            }`}
                          />
                        </button>
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-start">
                        <div className="md:col-span-4">
                          <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                            Periodic Snapshot Interval
                          </label>
                          <select
                            value={localFolderConfig.intervalMinutes}
                            onChange={(e) =>
                              updateLocalFolderConfig({
                                intervalMinutes: Number(
                                  e.target.value
                                ) as LocalFolderIntervalMinutes,
                              })
                            }
                            className="w-full h-10 px-3 text-xs font-semibold bg-white border border-slate-300 rounded-xl focus:outline-none focus:border-blue-600"
                          >
                            {LOCAL_FOLDER_INTERVAL_OPTIONS.map((opt) => (
                              <option key={opt.value} value={opt.value}>
                                {opt.label}
                              </option>
                            ))}
                          </select>
                        </div>

                        <div className="md:col-span-8 space-y-2.5 pt-1">
                          <label className="flex items-center gap-2.5 text-xs font-medium text-slate-700 cursor-pointer select-none">
                            <input
                              type="checkbox"
                              checked={localFolderConfig.syncOnDataChange}
                              onChange={(e) =>
                                updateLocalFolderConfig({ syncOnDataChange: e.target.checked })
                              }
                              className="w-4 h-4 accent-blue-700 rounded cursor-pointer"
                            />
                            <span>
                              Auto-save live JSON 15 seconds after any inventory, sale, or receipt
                              change
                            </span>
                          </label>

                          <label className="flex items-center gap-2.5 text-xs font-medium text-slate-700 cursor-pointer select-none">
                            <input
                              type="checkbox"
                              checked={localFolderConfig.createPeriodicSnapshots}
                              onChange={(e) =>
                                updateLocalFolderConfig({
                                  createPeriodicSnapshots: e.target.checked,
                                })
                              }
                              className="w-4 h-4 accent-blue-700 rounded cursor-pointer"
                            />
                            <span>
                              Save a separate timestamped JSON snapshot on every periodic interval
                            </span>
                          </label>

                          <label className="flex items-center gap-2.5 text-xs font-medium text-slate-700 cursor-pointer select-none">
                            <input
                              type="checkbox"
                              checked={localFolderConfig.includeHtmlReport}
                              onChange={(e) =>
                                updateLocalFolderConfig({ includeHtmlReport: e.target.checked })
                              }
                              className="w-4 h-4 accent-blue-700 rounded cursor-pointer"
                            />
                            <span>
                              Keep standalone Offline Readable Report (.html) updated in folder
                              (opens without internet)
                            </span>
                          </label>
                        </div>
                      </div>

                      <div className="pt-4 border-t border-slate-100 grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                        <div>
                          <span className="text-slate-500 block">Last Folder Sync</span>
                          <span className="font-mono-num font-bold text-slate-900 tabular-nums">
                            {localFolderConfig.lastSyncAt
                              ? new Date(localFolderConfig.lastSyncAt).toLocaleString()
                              : 'Not synced yet'}
                          </span>
                        </div>
                        <div>
                          <span className="text-slate-500 block">Next Periodic Snapshot</span>
                          <span className="font-mono-num font-bold text-blue-700 tabular-nums">
                            {localFolderConnected &&
                            localFolderConfig.enabled &&
                            nextLocalFolderSyncDate
                              ? nextLocalFolderSyncDate.toLocaleString()
                              : localFolderConfig.enabled
                                ? 'Waiting for folder reconnect'
                                : 'Paused'}
                          </span>
                        </div>
                        <div>
                          <span className="text-slate-500 block">Last Saved Volume</span>
                          <span className="font-mono-num font-bold text-slate-900 tabular-nums">
                            {localFolderConfig.lastSyncedRecordCount > 0
                              ? `${localFolderConfig.lastSyncedRecordCount} records · ${localFolderConfig.totalSyncs} saves`
                              : '0 records'}
                          </span>
                        </div>
                      </div>
                    </>
                  )}
                </div>

                {/* Files Inside Connected Local Backup Folder */}
                {localFolderConnected && (
                  <div className="border-t border-slate-100">
                    <div className="px-6 py-3.5 bg-slate-50/70 flex items-center justify-between gap-2">
                      <p className="text-xs font-bold text-slate-800">
                        Saved Files in &ldquo;{localFolderConfig.folderName}&rdquo; (
                        {localFolderFiles.length})
                      </p>
                      <button
                        type="button"
                        onClick={() => void refreshLocalFolderFiles()}
                        className="inline-flex items-center gap-1 text-[11px] font-semibold text-blue-700 hover:text-blue-800 cursor-pointer"
                      >
                        <RefreshCw className="w-3 h-3" />
                        Refresh
                      </button>
                    </div>

                    {localFolderFiles.length === 0 ? (
                      <div className="px-6 py-6 text-center text-xs text-slate-500">
                        Folder is connected. Click <strong>Sync Now</strong> above to save your
                        first JSON backup and offline-readable HTML report.
                      </div>
                    ) : (
                      <div className="divide-y divide-slate-100 max-h-60 overflow-y-auto">
                        {localFolderFiles.map((file) => (
                          <div
                            key={file.name}
                            className="px-6 py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 hover:bg-slate-50/60 transition-colors"
                          >
                            <div className="min-w-0">
                              <p className="text-xs font-bold text-slate-900 truncate">
                                {file.name}
                              </p>
                              <p className="text-[11px] text-slate-500 font-mono-num tabular-nums">
                                {new Date(file.modifiedTime).toLocaleString()} ·{' '}
                                {formatBytes(file.size)}
                              </p>
                            </div>

                            <div className="flex items-center gap-2 shrink-0">
                              {file.kind === 'json' && (
                                <button
                                  type="button"
                                  disabled={loadingFolderFileName === file.name}
                                  onClick={() => void handleRestoreFromLocalFolder(file.name)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-emerald-800 bg-emerald-50 hover:bg-emerald-100 rounded-lg disabled:opacity-60 cursor-pointer"
                                >
                                  <RotateCcw className="w-3.5 h-3.5" />
                                  {loadingFolderFileName === file.name ? 'Loading...' : 'Restore'}
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => void deleteLocalFolderFileByName(file.name)}
                                title={`Delete ${file.name}`}
                                aria-label={`Delete ${file.name}`}
                                className="p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-lg cursor-pointer"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* 2-Column Balanced Row: Automated Schedule + Live Cloud Collections */}
              <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
                {/* Automated Backup Schedule (7 cols) */}
                <div className="xl:col-span-7 bg-white border border-slate-200 rounded-2xl p-6 flex flex-col justify-between gap-5">
                  <div className="space-y-4">
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-start gap-3">
                        <div className="w-9 h-9 rounded-xl bg-blue-50 text-blue-700 flex items-center justify-center shrink-0">
                          <Clock className="w-4.5 h-4.5" />
                        </div>
                        <div>
                          <h3 className="text-sm font-bold text-slate-900 font-display">
                            Automated Backup Schedule
                          </h3>
                          <p className="text-xs text-slate-500 mt-0.5">
                            Automatically capture verified snapshots in the background
                          </p>
                        </div>
                      </div>

                      {/* Sleek Accessible Toggle Switch */}
                      <button
                        type="button"
                        role="switch"
                        aria-checked={autoBackupConfig.enabled}
                        aria-label="Enable automated backups"
                        onClick={() =>
                          updateAutoBackupConfig({ enabled: !autoBackupConfig.enabled })
                        }
                        className={`relative inline-flex h-6 w-11 shrink-0 rounded-full transition-colors duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2 ${
                          autoBackupConfig.enabled ? 'bg-blue-700' : 'bg-slate-300'
                        }`}
                      >
                        <span
                          className={`pointer-events-none inline-block h-5 w-5 rounded-full bg-white shadow-xs transform transition-transform duration-150 mt-0.5 ${
                            autoBackupConfig.enabled ? 'translate-x-5.5' : 'translate-x-0.5'
                          }`}
                        />
                      </button>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                          Frequency
                        </label>
                        <select
                          disabled={!autoBackupConfig.enabled}
                          value={autoBackupConfig.intervalHours}
                          onChange={(e) =>
                            updateAutoBackupConfig({
                              intervalHours: Number(e.target.value) as AutoBackupIntervalHours,
                            })
                          }
                          className="w-full h-10 px-3 text-xs font-semibold bg-white border border-slate-300 rounded-xl focus:outline-none focus:border-blue-600 disabled:opacity-50"
                        >
                          <option value={6}>Every 6 Hours</option>
                          <option value={12}>Every 12 Hours</option>
                          <option value={24}>Daily (Every 24 Hours)</option>
                          <option value={168}>Weekly (Every 7 Days)</option>
                        </select>
                      </div>

                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                          Vault Retention
                        </label>
                        <select
                          disabled={!autoBackupConfig.enabled}
                          value={autoBackupConfig.maxSnapshots}
                          onChange={(e) =>
                            updateAutoBackupConfig({
                              maxSnapshots: Number(e.target.value) as 5 | 10 | 20,
                            })
                          }
                          className="w-full h-10 px-3 text-xs font-semibold bg-white border border-slate-300 rounded-xl focus:outline-none focus:border-blue-600 disabled:opacity-50"
                        >
                          <option value={5}>Keep Last 5 Snapshots</option>
                          <option value={10}>Keep Last 10 Snapshots</option>
                          <option value={20}>Keep Last 20 Snapshots</option>
                        </select>
                      </div>
                    </div>

                    <label className="inline-flex items-center gap-2.5 text-xs font-medium text-slate-700 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        disabled={!autoBackupConfig.enabled}
                        checked={autoBackupConfig.autoDownloadJson}
                        onChange={(e) =>
                          updateAutoBackupConfig({ autoDownloadJson: e.target.checked })
                        }
                        className="w-4 h-4 accent-blue-700 rounded cursor-pointer disabled:opacity-50"
                      />
                      <span>Also auto-download a local .json file when scheduled backup runs</span>
                    </label>
                  </div>

                  <div className="pt-4 border-t border-slate-100 grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                    <div>
                      <span className="text-slate-500 block">Last Backup</span>
                      <span className="font-mono-num font-bold text-slate-900 tabular-nums">
                        {autoBackupConfig.lastBackupAt
                          ? `${new Date(autoBackupConfig.lastBackupAt).toLocaleString()} · ${
                              autoBackupConfig.lastBackupTrigger === 'auto' ? 'Auto' : 'Manual'
                            }`
                          : 'Not taken yet'}
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-500 block">Next Scheduled</span>
                      <span className="font-mono-num font-bold text-blue-700 tabular-nums">
                        {autoBackupConfig.enabled && nextScheduledDate
                          ? nextScheduledDate.toLocaleString()
                          : 'Paused'}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Live Cloud Data Summary (5 cols — Clean Hairline Ledger, Zero Nested Boxes) */}
                <div className="xl:col-span-5 bg-white border border-slate-200 rounded-2xl p-6">
                  <div className="flex items-center justify-between gap-2 pb-3 mb-2 border-b border-slate-100">
                    <h3 className="text-sm font-bold text-slate-900 font-display">
                      Live Cloud Records
                    </h3>
                    <span className="text-xs font-mono-num font-bold text-blue-700 tabular-nums">
                      {totalRecords} total
                    </span>
                  </div>

                  <div className="grid grid-cols-2 gap-x-6 divide-y divide-slate-100">
                    {liveCollections.map((col) => (
                      <div
                        key={col.label}
                        className="py-2 flex items-center justify-between gap-2 text-xs"
                      >
                        <span className="text-slate-600 truncate">{col.label}</span>
                        <span className="font-mono-num font-bold text-slate-900 tabular-nums">
                          {col.count}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              {/* Saved Backup Vault History */}
              <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
                <div className="px-6 py-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-bold text-slate-900 font-display">
                      Saved Backup Vault ({vaultBackups.length})
                    </h3>
                    <p className="text-xs text-slate-500 mt-0.5">
                      SHA-256 verified snapshots isolated strictly to your shop account
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setActiveTab('restore')}
                    className="text-xs font-semibold text-blue-700 hover:text-blue-800 cursor-pointer"
                  >
                    Open Restore Workspace →
                  </button>
                </div>

                {vaultBackups.length === 0 ? (
                  <div className="p-8 text-center">
                    <p className="text-sm font-semibold text-slate-800">No vault snapshots yet</p>
                    <p className="text-xs text-slate-500 mt-1 max-w-md mx-auto">
                      Click <strong>Save Vault Snapshot</strong> or{' '}
                      <strong>Export Full Backup (.json)</strong> above to capture your first
                      recovery point.
                    </p>
                  </div>
                ) : (
                  <div className="divide-y divide-slate-100 max-h-72 overflow-y-auto">
                    {vaultBackups.map((snap) => (
                      <div
                        key={snap.id}
                        className="px-6 py-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 hover:bg-slate-50/70 transition-colors"
                      >
                        <div className="min-w-0 space-y-0.5">
                          <div className="flex flex-wrap items-center gap-2 text-xs">
                            <span
                              className={`font-bold ${
                                snap.trigger === 'auto' ? 'text-blue-700' : 'text-emerald-700'
                              }`}
                            >
                              {snap.trigger === 'auto' ? 'Automated' : 'Manual'}
                            </span>
                            <span className="text-slate-300">·</span>
                            <span className="font-mono-num font-bold text-slate-900 tabular-nums">
                              {new Date(snap.createdAt).toLocaleString()}
                            </span>
                            <span className="text-slate-300">·</span>
                            <span className="font-mono-num text-slate-500 tabular-nums">
                              {formatBytes(snap.byteSize)}
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-500 font-mono-num tabular-nums">
                            {snap.totalRecords} records ({snap.recordCounts.sales} sales ·{' '}
                            {snap.recordCounts.inventory} stock · {snap.recordCounts.charging}{' '}
                            charging · {snap.recordCounts.tehzabSales} tehzab ·{' '}
                            {snap.recordCounts.terminalSales || 0} terminal ·{' '}
                            {snap.recordCounts.expenses || 0} kharcha · {snap.recordCounts.returns}{' '}
                            returns)
                          </p>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() => void downloadVaultBackupById(snap.id)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg cursor-pointer"
                          >
                            <Download className="w-3.5 h-3.5 text-blue-700" />
                            JSON
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleRestoreFromVault(snap.id)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-emerald-800 bg-emerald-50 hover:bg-emerald-100 rounded-lg cursor-pointer"
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                            Restore
                          </button>
                          <button
                            type="button"
                            onClick={() => void deleteVaultBackupById(snap.id)}
                            title="Delete snapshot"
                            aria-label="Delete snapshot"
                            className="p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-lg cursor-pointer"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Individual Category Restorable JSON Exports */}
              <div className="bg-white border border-slate-200 rounded-2xl p-6 space-y-4">
                <div className="flex items-center gap-2.5">
                  <FileJson className="w-4.5 h-4.5 text-blue-700 shrink-0" />
                  <div>
                    <h3 className="text-sm font-bold text-slate-900 font-display">
                      Download Separate Category Files (.json)
                    </h3>
                    <p className="text-xs text-slate-500">
                      Each file is SHA-256 signed and can be directly restored later
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5">
                  {categoryExports.map((cat) => (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => void handleExportCategoryJson(cat.id)}
                      className="group p-3 rounded-xl border border-slate-200 hover:border-blue-300 hover:bg-blue-50/40 text-left transition-colors cursor-pointer flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-slate-800 group-hover:text-blue-800 truncate">
                          {cat.label}
                        </p>
                        <p className="text-[11px] font-mono-num text-slate-500 mt-0.5 tabular-nums">
                          {cat.count} {cat.count === 1 ? 'record' : 'records'}
                        </p>
                      </div>
                      <Download className="w-3.5 h-3.5 text-slate-400 group-hover:text-blue-700 shrink-0" />
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* TAB 4: REDESIGNED RESTORE DATA WORKSPACE */}
          {activeTab === 'restore' && (
            <div className="space-y-5">
              {/* Safe Restore Overview & 3-Step Flow */}
              <div className="bg-white border border-slate-200 rounded-2xl p-6 space-y-5">
                <div>
                  <h2 className="text-base sm:text-lg font-bold text-slate-900 font-display">
                    Restore Shop Data (Safe Non-Destructive Merge)
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Only missing or new records are imported — your existing cloud records are never
                    deleted or overwritten.
                  </p>
                </div>

                {/* Clean 3-Step Process Strip */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-4 border-t border-slate-100 text-xs">
                  <div>
                    <p className="font-bold text-slate-900">01. Choose Backup</p>
                    <p className="text-slate-500 mt-0.5">
                      Drop a local .json file or pick any saved snapshot from your vault.
                    </p>
                  </div>
                  <div>
                    <p className="font-bold text-slate-900">02. SHA-256 Verification</p>
                    <p className="text-slate-500 mt-0.5">
                      App validates file signature and counts exact missing records first.
                    </p>
                  </div>
                  <div>
                    <p className="font-bold text-slate-900">03. Safe Cloud Merge</p>
                    <p className="text-slate-500 mt-0.5">
                      Confirm restore to sync missing items safely into your shop account.
                    </p>
                  </div>
                </div>

                {/* Drag & Drop JSON Upload Zone */}
                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                    setIsDraggingFile(true);
                  }}
                  onDragLeave={() => setIsDraggingFile(false)}
                  onDrop={(e) => void handleDropBackupFile(e)}
                  className={`p-7 border-2 border-dashed rounded-2xl text-center space-y-3 transition-colors ${
                    isDraggingFile
                      ? 'border-blue-600 bg-blue-50/70'
                      : 'border-slate-300 bg-slate-50/60 hover:border-slate-400'
                  }`}
                >
                  <div className="w-12 h-12 rounded-2xl bg-white border border-slate-200 text-blue-700 shadow-xs flex items-center justify-center mx-auto">
                    <Upload className="w-5 h-5" />
                  </div>
                  <div>
                    <p className="text-sm font-bold text-slate-900">
                      {isDraggingFile
                        ? 'Drop your .json backup file here'
                        : 'Drag & drop a .json backup file here, or browse'}
                    </p>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Supports full Al Makka Battery backups and individual category JSON exports
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex items-center gap-2 px-5 py-2.5 text-xs sm:text-sm font-bold text-white bg-blue-700 hover:bg-blue-800 rounded-xl transition-colors cursor-pointer"
                  >
                    <Upload className="w-4 h-4" />
                    Select .json Backup File
                  </button>
                </div>

                {/* Restore Error */}
                {restoreError && (
                  <div className="p-4 bg-red-50 border border-red-200 rounded-xl flex items-start gap-2.5 text-xs text-red-800">
                    <AlertTriangle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                    <p className="font-medium">{restoreError}</p>
                  </div>
                )}

                {/* Permanent Restore Confirmation Banner */}
                {lastRestoreOutcome && !pendingBackup && (
                  <div className="p-4 bg-emerald-50 border border-emerald-300 rounded-xl flex items-start justify-between gap-3 text-xs text-emerald-950">
                    <div className="flex items-start gap-2.5">
                      <CheckCircle2 className="w-5 h-5 text-emerald-700 shrink-0 mt-0.5" />
                      <div>
                        <p className="font-bold text-sm">
                          Permanent Cloud Restore Completed
                        </p>
                        <p className="mt-0.5 text-emerald-900">
                          <strong className="font-mono-num">{lastRestoreOutcome.restoredCount}</strong> record(s) permanently written to Firebase Firestore
                          {lastRestoreOutcome.profileRestored ? ' + Shop Profile updated' : ''}
                          {lastRestoreOutcome.skippedCount > 0
                            ? ` (${lastRestoreOutcome.skippedCount} already existed cleanly)`
                            : ''}
                          . Saved across refreshes and devices.
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setLastRestoreOutcome(null)}
                      className="text-[11px] font-semibold text-emerald-800 hover:underline shrink-0 cursor-pointer"
                    >
                      Dismiss
                    </button>
                  </div>
                )}

                {/* Verified Backup Preview & Selective / Full Safe Merge */}
                {pendingBackup && (
                  <div className="p-5 bg-emerald-50/70 border border-emerald-300 rounded-2xl space-y-4">
                    <div className="flex items-start gap-3">
                      <CheckCircle2 className="w-5 h-5 text-emerald-700 shrink-0 mt-0.5" />
                      <div className="text-xs text-slate-800 space-y-1.5">
                        <p className="text-sm font-extrabold text-emerald-950">
                          SHA-256 Integrity Verified · {resolveReceiptShopName(pendingBackup.file.shopName)}
                        </p>
                        <p>
                          Exported on{' '}
                          <span className="font-mono-num font-semibold tabular-nums">
                            {new Date(pendingBackup.file.exportedAt).toLocaleString()}
                          </span>{' '}
                          · File contains{' '}
                          <span className="font-mono-num font-bold tabular-nums">
                            {pendingBackup.file.recordCounts.total}
                          </span>{' '}
                          records (
                          <span className="font-mono-num font-bold text-emerald-800 tabular-nums">
                            {pendingBackup.newRecordsCount} missing/new
                          </span>{' '}
                          across all categories; existing data stays untouched).
                        </p>
                        {pendingBackup.warning && (
                          <p className="text-amber-800 font-semibold">{pendingBackup.warning}</p>
                        )}
                      </div>
                    </div>

                    {/* Choose What to Restore: Quick Presets + Per-Category Checkboxes */}
                    <div className="bg-white/95 border border-emerald-200 rounded-xl p-4 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="text-xs font-bold text-slate-900">
                          Select Data to Restore (Inventory, History, or All)
                        </p>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => setRestoreScope({ ...ALL_RESTORE_SCOPE })}
                            className="px-2.5 py-1 text-[11px] font-bold rounded-lg bg-blue-700 text-white hover:bg-blue-800 cursor-pointer"
                          >
                            All Data
                          </button>
                          <button
                            type="button"
                            onClick={() => setRestoreScope({ ...INVENTORY_ONLY_RESTORE_SCOPE })}
                            className="px-2.5 py-1 text-[11px] font-bold rounded-lg bg-slate-100 text-slate-800 hover:bg-slate-200 cursor-pointer"
                          >
                            Inventory Only
                          </button>
                          <button
                            type="button"
                            onClick={() => setRestoreScope({ ...HISTORY_ONLY_RESTORE_SCOPE })}
                            className="px-2.5 py-1 text-[11px] font-bold rounded-lg bg-slate-100 text-slate-800 hover:bg-slate-200 cursor-pointer"
                          >
                            All History Only
                          </button>
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                        {(
                          [
                            {
                              key: 'inventory',
                              label: 'Inventory Stock',
                              stats: pendingBackup.perSection.inventory,
                            },
                            {
                              key: 'sales',
                              label: 'Battery Sales',
                              stats: pendingBackup.perSection.sales,
                            },
                            {
                              key: 'charging',
                              label: 'Charging Bills',
                              stats: pendingBackup.perSection.charging,
                            },
                            {
                              key: 'tehzabSales',
                              label: 'Tehzab Sales',
                              stats: pendingBackup.perSection.tehzabSales,
                            },
                            {
                              key: 'terminalSales',
                              label: 'Terminal Sales',
                              stats: pendingBackup.perSection.terminalSales,
                            },
                            {
                              key: 'expenses',
                              label: 'Daily Kharcha',
                              stats: pendingBackup.perSection.expenses,
                            },
                            {
                              key: 'returns',
                              label: 'Returns',
                              stats: pendingBackup.perSection.returns,
                            },
                            {
                              key: 'combinedBills',
                              label: 'Combined Bills',
                              stats: pendingBackup.perSection.combinedBills,
                            },
                            {
                              key: 'warrantyClaims',
                              label: 'Warranty Claims',
                              stats: pendingBackup.perSection.warrantyClaims,
                            },
                            {
                              key: 'barcodeItems',
                              label: 'Shop Barcodes',
                              stats: pendingBackup.perSection.barcodeItems,
                            },
                          ] as const
                        ).map((item) => (
                          <label
                            key={item.key}
                            className={`flex items-center justify-between gap-2 px-3 py-2 rounded-lg border text-xs cursor-pointer select-none transition-colors ${
                              restoreScope[item.key]
                                ? 'bg-emerald-50/80 border-emerald-300 text-slate-900'
                                : 'bg-slate-50/70 border-slate-200 text-slate-500'
                            }`}
                          >
                            <span className="inline-flex items-center gap-2 min-w-0">
                              <input
                                type="checkbox"
                                checked={restoreScope[item.key]}
                                onChange={(e) =>
                                  setRestoreScope((prev) => ({
                                    ...prev,
                                    [item.key]: e.target.checked,
                                  }))
                                }
                                className="w-3.5 h-3.5 accent-emerald-700 rounded cursor-pointer shrink-0"
                              />
                              <span className="font-semibold truncate">{item.label}</span>
                            </span>
                            <span className="font-mono-num text-[11px] shrink-0 tabular-nums">
                              {item.stats.total}
                              {item.stats.missing > 0 && (
                                <span className="text-emerald-700 font-bold">
                                  {' '}
                                  (+{item.stats.missing})
                                </span>
                              )}
                            </span>
                          </label>
                        ))}

                        <label
                          className={`flex items-center justify-between gap-2 px-3 py-2 rounded-lg border text-xs cursor-pointer select-none transition-colors ${
                            restoreScope.shopProfile
                              ? 'bg-emerald-50/80 border-emerald-300 text-slate-900'
                              : 'bg-slate-50/70 border-slate-200 text-slate-500'
                          }`}
                        >
                          <span className="inline-flex items-center gap-2 min-w-0">
                            <input
                              type="checkbox"
                              checked={restoreScope.shopProfile}
                              onChange={(e) =>
                                setRestoreScope((prev) => ({
                                  ...prev,
                                  shopProfile: e.target.checked,
                                }))
                              }
                              className="w-3.5 h-3.5 accent-emerald-700 rounded cursor-pointer shrink-0"
                            />
                            <span className="font-semibold truncate">Shop Profile</span>
                          </span>
                          <span className="font-mono-num text-[11px] shrink-0">Settings</span>
                        </label>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2.5">
                      <button
                        type="button"
                        disabled={restoring || !hasAnyRestoreScopeSelected}
                        onClick={() => void handleConfirmRestore()}
                        className="inline-flex items-center gap-2 px-5 py-2.5 text-xs sm:text-sm font-bold text-white bg-emerald-700 hover:bg-emerald-800 rounded-xl disabled:opacity-60 cursor-pointer"
                      >
                        <RotateCcw className="w-4 h-4" />
                        {restoring
                          ? 'Restoring to Cloud...'
                          : `Confirm Safe Merge (${selectedRestoreMissingCount} new records)`}
                      </button>
                      <button
                        type="button"
                        onClick={() => setPendingBackup(null)}
                        className="px-4 py-2.5 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-xl cursor-pointer"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {/* Restore Directly From Connected PC / USB Backup Folder */}
              {localFolderSupported && (
                <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
                  <div className="px-6 py-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-bold text-slate-900 font-display">
                        Restore From Local Backup Folder (
                        {localFolderConnected ? localFolderJsonFiles.length : 0} available)
                      </h3>
                      <p className="text-xs text-slate-500 mt-0.5">
                        Load any SHA-256 verified JSON backup directly from your connected PC/USB
                        folder
                      </p>
                    </div>

                    {!localFolderConnected ? (
                      <button
                        type="button"
                        disabled={folderSelecting}
                        onClick={() =>
                          void (localFolderNeedsPermission
                            ? handleReconnectLocalFolder()
                            : handleSelectLocalFolder())
                        }
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold text-white bg-blue-700 hover:bg-blue-800 rounded-xl cursor-pointer disabled:opacity-60"
                      >
                        <FolderOpen className="w-3.5 h-3.5" />
                        {localFolderNeedsPermission ? 'Reconnect Folder' : 'Choose Backup Folder'}
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => void refreshLocalFolderFiles()}
                        className="inline-flex items-center gap-1 text-xs font-semibold text-blue-700 hover:text-blue-800 cursor-pointer"
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                        Refresh List
                      </button>
                    )}
                  </div>

                  {!localFolderConnected ? (
                    <div className="p-6 text-center text-xs text-slate-500">
                      Connect your PC or USB backup folder above to restore saved snapshots with one
                      click.
                    </div>
                  ) : localFolderJsonFiles.length === 0 ? (
                    <div className="p-6 text-center text-xs text-slate-500">
                      No JSON backups found in{' '}
                      <strong>{localFolderConfig.folderName}</strong> yet.
                    </div>
                  ) : (
                    <div className="divide-y divide-slate-100 max-h-60 overflow-y-auto">
                      {localFolderJsonFiles.map((file) => (
                        <div
                          key={file.name}
                          className="px-6 py-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 hover:bg-slate-50/70 transition-colors"
                        >
                          <div className="min-w-0 space-y-0.5">
                            <p className="text-xs font-bold text-slate-900 truncate">{file.name}</p>
                            <p className="text-[11px] text-slate-500 font-mono-num tabular-nums">
                              Modified {new Date(file.modifiedTime).toLocaleString()} ·{' '}
                              {formatBytes(file.size)}
                            </p>
                          </div>

                          <button
                            type="button"
                            disabled={loadingFolderFileName === file.name}
                            onClick={() => void handleRestoreFromLocalFolder(file.name)}
                            className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-bold text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-xl shrink-0 disabled:opacity-60 cursor-pointer"
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                            {loadingFolderFileName === file.name
                              ? 'Verifying...'
                              : 'Load for Restore'}
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* Restore Directly From Saved Vault */}
              <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
                <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-bold text-slate-900 font-display">
                      Restore From Saved Vault ({vaultBackups.length} available)
                    </h3>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Load any previously saved snapshot directly for safe verification and merge
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setActiveTab('backup')}
                    className="text-xs font-semibold text-blue-700 hover:text-blue-800 whitespace-nowrap cursor-pointer"
                  >
                    Backup Settings →
                  </button>
                </div>

                {vaultBackups.length === 0 ? (
                  <div className="p-8 text-center text-xs text-slate-500">
                    No vault snapshots saved yet. Open <strong>Backup &amp; Export</strong> to
                    capture a snapshot, or drop a .json file above.
                  </div>
                ) : (
                  <div className="divide-y divide-slate-100 max-h-72 overflow-y-auto">
                    {vaultBackups.map((snap) => (
                      <div
                        key={snap.id}
                        className="px-6 py-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 hover:bg-slate-50/70 transition-colors"
                      >
                        <div className="min-w-0 space-y-0.5">
                          <div className="flex flex-wrap items-center gap-2 text-xs">
                            <span
                              className={`font-bold ${
                                snap.trigger === 'auto' ? 'text-blue-700' : 'text-emerald-700'
                              }`}
                            >
                              {snap.trigger === 'auto' ? 'Automated' : 'Manual'}
                            </span>
                            <span className="text-slate-300">·</span>
                            <span className="font-mono-num font-bold text-slate-900 tabular-nums">
                              {new Date(snap.createdAt).toLocaleString()}
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-500 font-mono-num tabular-nums">
                            {snap.totalRecords} total records · {formatBytes(snap.byteSize)}
                          </p>
                        </div>

                        <button
                          type="button"
                          onClick={() => void handleRestoreFromVault(snap.id)}
                          className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-bold text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-xl shrink-0 cursor-pointer"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          Load for Restore
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* TAB 5: ACCOUNT SECURITY, PASSWORD & DATA INTEGRITY AUDIT */}
          {activeTab === 'security' && (
            <div className="space-y-5">
              {/* Account Security & Password Management */}
              <div className="bg-white border border-slate-200 rounded-2xl p-6 space-y-5">
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
                  <div className="flex items-start gap-3">
                    <div className="w-10 h-10 rounded-xl bg-emerald-50 text-emerald-700 flex items-center justify-center shrink-0">
                      <ShieldCheck className="w-5 h-5" />
                    </div>
                    <div>
                      <h2 className="text-base font-bold text-slate-900 font-display">
                        Account Security &amp; Password
                      </h2>
                      <p className="text-xs text-slate-500 mt-0.5">
                        Signed in as{' '}
                        <span className="font-semibold text-slate-900">{user?.email}</span> · UID{' '}
                        <span className="font-mono-num text-slate-700">
                          {user?.uid?.slice(0, 10)}...
                        </span>
                      </p>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => void logout()}
                    className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold text-red-700 bg-red-50 hover:bg-red-100 rounded-xl transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    Sign Out
                  </button>
                </div>

                <div className="pt-4 border-t border-slate-100 space-y-3">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <button
                      type="button"
                      disabled={resetEmailSending || !user?.email}
                      onClick={() => void handleSendResetEmailFromSettings()}
                      className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 rounded-xl transition-colors disabled:opacity-60 cursor-pointer"
                    >
                      <Mail className="w-3.5 h-3.5 text-blue-700" />
                      {resetEmailSending ? 'Sending Reset Email...' : 'Send Password Reset Email'}
                    </button>

                    {hasPasswordProvider && (
                      <button
                        type="button"
                        onClick={() => {
                          setShowChangePassword((prev) => !prev);
                          setPwdError(null);
                          setPwdSuccess(null);
                        }}
                        className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 rounded-xl transition-colors cursor-pointer"
                      >
                        <KeyRound className="w-3.5 h-3.5" />
                        {showChangePassword ? 'Cancel Password Change' : 'Change Password Directly'}
                      </button>
                    )}
                  </div>

                  {!hasPasswordProvider && (
                    <p className="text-[11px] text-slate-500">
                      You signed in with Google. Clicking <strong>Send Password Reset Email</strong>{' '}
                      also lets you set an email/password login for{' '}
                      <span className="font-semibold text-slate-700">{user?.email}</span>.
                    </p>
                  )}

                  {pwdError && (
                    <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700">
                      {pwdError}
                    </div>
                  )}

                  {pwdSuccess && (
                    <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 flex items-center gap-2">
                      <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
                      <span>{pwdSuccess}</span>
                    </div>
                  )}

                  {showChangePassword && hasPasswordProvider && (
                    <form
                      onSubmit={handleChangePasswordSubmit}
                      className="p-4 bg-slate-50 border border-slate-200 rounded-xl space-y-3"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-xs font-bold text-slate-900">Change Account Password</p>
                        <button
                          type="button"
                          onClick={() => setShowPwdFields((prev) => !prev)}
                          className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-600 hover:text-slate-900 cursor-pointer"
                        >
                          {showPwdFields ? (
                            <>
                              <EyeOff className="w-3.5 h-3.5" />
                              Hide
                            </>
                          ) : (
                            <>
                              <Eye className="w-3.5 h-3.5" />
                              Show
                            </>
                          )}
                        </button>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                            Current Password
                          </label>
                          <input
                            type={showPwdFields ? 'text' : 'password'}
                            required
                            value={currentPassword}
                            onChange={(e) => setCurrentPassword(e.target.value)}
                            placeholder="Current password"
                            className="w-full h-9 px-3 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-blue-600"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                            New Password
                          </label>
                          <input
                            type={showPwdFields ? 'text' : 'password'}
                            required
                            minLength={6}
                            value={newPassword}
                            onChange={(e) => setNewPassword(e.target.value)}
                            placeholder="Min. 6 characters"
                            className="w-full h-9 px-3 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-blue-600"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                            Confirm New Password
                          </label>
                          <input
                            type={showPwdFields ? 'text' : 'password'}
                            required
                            minLength={6}
                            value={confirmNewPassword}
                            onChange={(e) => setConfirmNewPassword(e.target.value)}
                            placeholder="Re-enter password"
                            className="w-full h-9 px-3 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-blue-600"
                          />
                        </div>
                      </div>

                      <div className="flex justify-end">
                        <button
                          type="submit"
                          disabled={pwdSubmitting}
                          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors disabled:opacity-60 cursor-pointer"
                        >
                          <KeyRound className="w-3.5 h-3.5" />
                          {pwdSubmitting ? 'Updating Password...' : 'Update Password'}
                        </button>
                      </div>
                    </form>
                  )}
                </div>
              </div>

              {/* Data Integrity Audit & Maintenance Tools */}
              <div className="bg-white border border-slate-200 rounded-2xl p-6 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pb-3 border-b border-slate-100">
                  <div className="flex items-start gap-3">
                    <div className="w-9 h-9 rounded-xl bg-blue-50 text-blue-700 flex items-center justify-center shrink-0">
                      <Cloud className="w-4.5 h-4.5" />
                    </div>
                    <div>
                      <h3 className="text-base font-bold text-slate-900 font-display">
                        Firebase Cloud Connection &amp; Sync
                      </h3>
                      <p className="text-xs text-slate-500 mt-0.5">
                        Project:{' '}
                        <span className="font-mono font-semibold text-slate-800">
                          {db.app.options.projectId || 'inspired-rush-485015-c1'}
                        </span>{' '}
                        · Records Loaded:{' '}
                        <span className="font-mono-num font-bold text-slate-900 tabular-nums">
                          {totalRecords}
                        </span>
                        {lastCloudSyncAt
                          ? ` · Synced ${new Date(lastCloudSyncAt).toLocaleTimeString()}`
                          : ''}
                      </p>
                      <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[11px] text-slate-600">
                        <span>
                          Account UID:{' '}
                          <code className="px-1.5 py-0.5 bg-slate-100 rounded font-mono text-slate-800">
                            {user?.uid || '—'}
                          </code>
                        </span>
                        {user?.uid && (
                          <button
                            type="button"
                            onClick={() => void handleCopyUid()}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold cursor-pointer"
                          >
                            {copiedUid ? (
                              <Check className="w-3 h-3 text-emerald-600" />
                            ) : (
                              <Copy className="w-3 h-3" />
                            )}
                            {copiedUid ? 'Copied' : 'Copy UID'}
                          </button>
                        )}
                      </div>
                    </div>
                  </div>

                  <button
                    type="button"
                    disabled={cloudSyncing}
                    onClick={() => void handleSyncFromCloud()}
                    className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-blue-700 hover:bg-blue-800 rounded-xl disabled:opacity-60 disabled:cursor-not-allowed cursor-pointer shrink-0"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${cloudSyncing ? 'animate-spin' : ''}`} />
                    {cloudSyncing ? 'Syncing Server...' : 'Sync Now From Server'}
                  </button>
                </div>

                <div className="flex items-start gap-3">
                  <div className="w-9 h-9 rounded-xl bg-slate-100 text-slate-800 flex items-center justify-center shrink-0">
                    <Wrench className="w-4.5 h-4.5" />
                  </div>
                  <div>
                    <h3 className="text-base font-bold text-slate-900 font-display">
                      Integrity Audit &amp; Maintenance
                    </h3>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Verify strict account isolation, inspect record health, or refresh local cloud
                      cache
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2.5 pt-1">
                  <button
                    type="button"
                    onClick={handleRunAudit}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-slate-900 hover:bg-slate-800 rounded-xl cursor-pointer"
                  >
                    <ShieldCheck className="w-4 h-4" />
                    Run Data Integrity Audit
                  </button>

                  <button
                    type="button"
                    onClick={handleExportDiagnostics}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 rounded-xl cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Diagnostic Report (.json)
                  </button>

                  <button
                    type="button"
                    onClick={clearLocalCacheAndResync}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 rounded-xl cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    Clear Cache &amp; Resync
                  </button>
                </div>

                {auditResult && (
                  <div className="space-y-2 pt-2">
                    {auditResult.checks.map((chk) => (
                      <div
                        key={chk.id}
                        className={`p-3.5 rounded-xl border flex items-start gap-2.5 text-xs ${
                          chk.status === 'pass'
                            ? 'bg-emerald-50/60 border-emerald-200 text-emerald-950'
                            : 'bg-amber-50/70 border-amber-200 text-amber-950'
                        }`}
                      >
                        {chk.status === 'pass' ? (
                          <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
                        ) : (
                          <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                        )}
                        <div>
                          <p className="font-bold">{chk.label}</p>
                          <p className="opacity-90 mt-0.5">{chk.detail}</p>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {recentIncidents.length > 0 && (
                  <div className="pt-4 border-t border-slate-100 space-y-2">
                    <div className="flex items-center justify-between">
                      <p className="text-xs font-bold text-slate-700">
                        Maintenance Activity Log ({recentIncidents.length})
                      </p>
                      <button
                        type="button"
                        onClick={() => {
                          clearIncidents(user?.uid ?? null);
                          setIncidentsTick((t) => t + 1);
                          notify('info', 'Activity log cleared.');
                        }}
                        className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-500 hover:text-red-700 cursor-pointer"
                      >
                        <Trash2 className="w-3 h-3" />
                        Clear Log
                      </button>
                    </div>
                    <div className="max-h-44 overflow-y-auto divide-y divide-slate-100 border border-slate-200 rounded-xl bg-slate-50/60">
                      {recentIncidents.slice(0, 10).map((inc) => (
                        <div
                          key={inc.id}
                          className="px-3.5 py-2 text-[11px] flex items-start justify-between gap-2"
                        >
                          <div className="min-w-0">
                            <span
                              className={`font-bold uppercase mr-1.5 ${
                                inc.severity === 'error'
                                  ? 'text-red-700'
                                  : inc.severity === 'warning'
                                    ? 'text-amber-700'
                                    : 'text-blue-700'
                              }`}
                            >
                              [{inc.source}]
                            </span>
                            <span className="text-slate-800 break-words">{inc.message}</span>
                          </div>
                          <span className="font-mono-num text-slate-400 shrink-0 tabular-nums">
                            {new Date(inc.timestamp).toLocaleTimeString()}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
});
