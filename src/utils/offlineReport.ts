import type { ShopBackupFile } from './backup';
import { resolveSaleFinancials } from './profit';
import { triggerFileDownload } from './backup';

function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function fmtMoney(amount: number, currency: string): string {
  const num = Number.isFinite(amount) ? amount : 0;
  return `${escapeHtml(currency)} ${Math.round(num).toLocaleString('en-US')}`;
}

/**
 * Builds a completely self-contained, zero-dependency, offline-readable HTML report
 * of the entire shop database. Even if the POS website is completely offline,
 * the shop owner can open this file from Google Drive or any phone/PC browser
 * to view, search, and print all shop finances, stock, bills, charging, and kharcha.
 */
export function buildOfflineReadableHtmlReport(backup: ShopBackupFile): string {
  const shop = backup.shopProfile;
  const currency = shop?.currency || 'Rs.';
  const inv = backup.collections.inventory || [];
  const sales = backup.collections.sales || [];
  const charging = backup.collections.charging || [];
  const tehzab = backup.collections.tehzabSales || [];
  const terminals = backup.collections.terminalSales || [];
  const expenses = backup.collections.expenses || [];
  const returns = backup.collections.returns || [];
  const claims = backup.collections.warrantyClaims || [];

  let batteryRevenue = 0;
  let batteryProfit = 0;
  for (const s of sales) {
    batteryRevenue += Number(s.totalAmount) || 0;
    batteryProfit += resolveSaleFinancials(s, inv).profit;
  }
  const chargingIncome = charging.reduce((sum, c) => sum + (Number(c.amount) || 0), 0);
  const tehzabIncome = tehzab.reduce((sum, t) => sum + (Number(t.totalAmount) || 0), 0);
  const terminalIncome = terminals.reduce((sum, t) => sum + (Number(t.price) || 0), 0);
  const totalRefunds = returns.reduce((sum, r) => sum + (Number(r.refundAmount) || 0), 0);
  const totalExpenses = expenses.reduce((sum, e) => sum + (Number(e.amount) || 0), 0);
  const grossRevenue = batteryRevenue + chargingIncome + tehzabIncome + terminalIncome;
  const overallNetProfit =
    batteryProfit + chargingIncome + tehzabIncome + terminalIncome - totalRefunds - totalExpenses;

  const stockCost = inv.reduce(
    (sum, i) => sum + (Number(i.purchasePrice) || 0) * (Number(i.quantity) || 0),
    0
  );
  const stockRetail = inv.reduce(
    (sum, i) => sum + (Number(i.sellingPrice) || 0) * (Number(i.quantity) || 0),
    0
  );
  const stockUnits = inv.reduce((sum, i) => sum + (Number(i.quantity) || 0), 0);

  const exportedFormatted = new Date(backup.exportedAt).toLocaleString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  });

  const inventoryRows = inv
    .map(
      (i) => `<tr>
        <td>${escapeHtml(i.batteryName)}</td>
        <td>${escapeHtml(i.brand || '-')}</td>
        <td>${escapeHtml(i.capacityAh || '-')}</td>
        <td class="num">${escapeHtml(i.quantity)}</td>
        <td class="num">${fmtMoney(i.purchasePrice, currency)}</td>
        <td class="num">${fmtMoney(i.sellingPrice, currency)}</td>
        <td class="num green">${fmtMoney((i.sellingPrice - i.purchasePrice) * i.quantity, currency)}</td>
      </tr>`
    )
    .join('');

  const salesRows = sales
    .map((s) => {
      const fin = resolveSaleFinancials(s, inv);
      return `<tr>
        <td class="mono">${escapeHtml(s.receiptNo)}</td>
        <td class="mono">${escapeHtml(s.saleDate)}</td>
        <td>${escapeHtml(s.customerName)}${s.mobileNumber ? ` (${escapeHtml(s.mobileNumber)})` : ''}</td>
        <td>${escapeHtml(s.batteryName)} · ${escapeHtml(s.capacityAh)} Ah × ${escapeHtml(s.quantity)}</td>
        <td class="num">${fmtMoney(s.totalAmount, currency)}</td>
        <td class="num ${fin.profit < 0 ? 'red' : 'green'}">${fmtMoney(fin.profit, currency)}</td>
      </tr>`;
    })
    .join('');

  const chargingRows = charging
    .map(
      (c) => `<tr>
        <td class="mono">${escapeHtml(c.receiptNo)}</td>
        <td class="mono">${escapeHtml(c.dropDate)}</td>
        <td>${escapeHtml(c.customerName)}${c.mobileNumber ? ` (${escapeHtml(c.mobileNumber)})` : ''}</td>
        <td>${escapeHtml(c.batteryName)} (${escapeHtml(c.voltage)})</td>
        <td>${escapeHtml(c.status)}</td>
        <td class="num">${fmtMoney(c.amount, currency)}</td>
      </tr>`
    )
    .join('');

  const tehzabRows = tehzab
    .map(
      (t) => `<tr>
        <td class="mono">${escapeHtml(t.receiptNo)}</td>
        <td class="mono">${escapeHtml(t.saleDate)}</td>
        <td>${escapeHtml(t.customerName)}</td>
        <td>${escapeHtml(t.litersLabel)} × ${escapeHtml(t.quantity)}</td>
        <td class="num">${fmtMoney(t.totalAmount, currency)}</td>
      </tr>`
    )
    .join('');

  const terminalRows = terminals
    .map(
      (trm) => `<tr>
        <td class="mono">${escapeHtml(trm.saleDate)}</td>
        <td>${escapeHtml(trm.terminalName)}</td>
        <td class="num">${fmtMoney(trm.price, currency)}</td>
      </tr>`
    )
    .join('');

  const expenseRows = expenses
    .map(
      (ex) => `<tr>
        <td class="mono">${escapeHtml(ex.expenseDate)}</td>
        <td>${escapeHtml(ex.expenseName)}</td>
        <td>${escapeHtml(ex.notes || '-')}</td>
        <td class="num red">${fmtMoney(ex.amount, currency)}</td>
      </tr>`
    )
    .join('');

  const returnRows = returns
    .map(
      (r) => `<tr>
        <td class="mono">${escapeHtml(r.receiptNo)}</td>
        <td class="mono">${escapeHtml(r.returnDate)}</td>
        <td>${escapeHtml(r.customerName)}</td>
        <td>${escapeHtml(r.batteryName)} (${escapeHtml(r.returnType)})</td>
        <td class="num red">${fmtMoney(r.refundAmount, currency)}</td>
      </tr>`
    )
    .join('');

  const claimRows = claims
    .map(
      (cl) => `<tr>
        <td class="mono">${escapeHtml(cl.originalReceiptNo)}</td>
        <td class="mono">${escapeHtml(cl.claimDate)}</td>
        <td>${escapeHtml(cl.customerName)}${cl.mobileNumber ? ` (${escapeHtml(cl.mobileNumber)})` : ''}</td>
        <td>${escapeHtml(cl.batteryName)}</td>
        <td>${escapeHtml(cl.claimAction)}</td>
        <td>${escapeHtml(cl.notes || '-')}</td>
      </tr>`
    )
    .join('');

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>${escapeHtml(backup.shopName)} — Offline Backup Report</title>
<style>
  * { box-sizing: border-box; }
  body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; margin: 0; padding: 24px; background: #F8FAFC; color: #0F172A; line-height: 1.45; }
  .wrap { max-width: 1200px; margin: 0 auto; }
  .header { background: #fff; border: 1px solid #E2E8F0; border-radius: 14px; padding: 20px 24px; display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 16px; margin-bottom: 20px; }
  h1 { margin: 0; font-size: 22px; }
  .sub { font-size: 12px; color: #64748B; margin-top: 4px; }
  .actions { display: flex; gap: 10px; align-items: center; }
  input[type="search"] { padding: 8px 12px; border: 1px solid #CBD5E1; border-radius: 8px; font-size: 13px; min-width: 220px; }
  button { padding: 8px 14px; border: 0; border-radius: 8px; background: #1D4ED8; color: #fff; font-weight: 600; font-size: 13px; cursor: pointer; }
  .kpis { display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: 12px; margin-bottom: 20px; }
  .kpi { background: #fff; border: 1px solid #E2E8F0; border-radius: 12px; padding: 14px 16px; }
  .kpi label { display: block; font-size: 11px; color: #64748B; font-weight: 600; }
  .kpi .val { font-size: 18px; font-weight: 800; font-variant-numeric: tabular-nums; margin-top: 4px; }
  .card { background: #fff; border: 1px solid #E2E8F0; border-radius: 14px; margin-bottom: 18px; overflow: hidden; }
  .card h2 { margin: 0; padding: 14px 18px; font-size: 14px; border-bottom: 1px solid #E2E8F0; background: #F8FAFC; }
  .tbl-wrap { overflow-x: auto; }
  table { width: 100%; border-collapse: collapse; font-size: 12px; }
  th, td { padding: 9px 14px; text-align: left; border-bottom: 1px solid #F1F5F9; }
  th { font-size: 11px; color: #64748B; text-transform: uppercase; letter-spacing: 0.03em; background: #fff; }
  .num { text-align: right; font-variant-numeric: tabular-nums; font-weight: 600; white-space: nowrap; }
  .mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; white-space: nowrap; }
  .green { color: #047857; }
  .red { color: #B91C1C; }
  .empty { padding: 16px 18px; font-size: 12px; color: #64748B; }
  @media print { .actions { display: none; } body { background: #fff; padding: 0; } .card { break-inside: avoid; } }
</style>
</head>
<body>
<div class="wrap">
  <div class="header">
    <div>
      <h1>${escapeHtml(backup.shopName)} — Complete Offline Data Backup</h1>
      <div class="sub">${escapeHtml(shop?.address || '')}${shop?.phone ? ` · Tel: ${escapeHtml(shop.phone)}` : ''} · Synced: ${escapeHtml(exportedFormatted)} · Total Records: ${escapeHtml(backup.recordCounts.total)}</div>
    </div>
    <div class="actions">
      <input id="q" type="search" placeholder="Search customer, receipt, battery..." oninput="filterRows(this.value)" />
      <button onclick="window.print()">Print Report</button>
    </div>
  </div>

  <div class="kpis">
    <div class="kpi"><label>Overall Shop Profit</label><div class="val ${overallNetProfit < 0 ? 'red' : 'green'}">${fmtMoney(overallNetProfit, currency)}</div></div>
    <div class="kpi"><label>Gross Sales</label><div class="val">${fmtMoney(grossRevenue, currency)}</div></div>
    <div class="kpi"><label>Battery Profit</label><div class="val ${batteryProfit < 0 ? 'red' : 'green'}">${fmtMoney(batteryProfit, currency)}</div></div>
    <div class="kpi"><label>Stock Value (${stockUnits} units)</label><div class="val">${fmtMoney(stockCost, currency)}</div><div class="sub">Retail: ${fmtMoney(stockRetail, currency)}</div></div>
    <div class="kpi"><label>Charging Total</label><div class="val">${fmtMoney(chargingIncome, currency)}</div></div>
    <div class="kpi"><label>Tehzab + Terminal</label><div class="val">${fmtMoney(tehzabIncome + terminalIncome, currency)}</div></div>
    <div class="kpi"><label>Daily Kharcha</label><div class="val red">${fmtMoney(totalExpenses, currency)}</div></div>
    <div class="kpi"><label>Returns / Refunds</label><div class="val red">${fmtMoney(totalRefunds, currency)}</div></div>
  </div>

  <div class="card">
    <h2>1. Inventory Stock (${inv.length} models · ${stockUnits} units)</h2>
    ${inv.length ? `<div class="tbl-wrap"><table><thead><tr><th>Battery</th><th>Brand</th><th>Ah</th><th class="num">Qty</th><th class="num">Cost</th><th class="num">Selling</th><th class="num">Est. Profit</th></tr></thead><tbody>${inventoryRows}</tbody></table></div>` : '<div class="empty">No inventory items recorded.</div>'}
  </div>

  <div class="card">
    <h2>2. Battery Sales (${sales.length} bills)</h2>
    ${sales.length ? `<div class="tbl-wrap"><table><thead><tr><th>Receipt</th><th>Date</th><th>Customer</th><th>Battery</th><th class="num">Total</th><th class="num">Profit</th></tr></thead><tbody>${salesRows}</tbody></table></div>` : '<div class="empty">No battery sales recorded.</div>'}
  </div>

  <div class="card">
    <h2>3. Charging Bills (${charging.length} jobs)</h2>
    ${charging.length ? `<div class="tbl-wrap"><table><thead><tr><th>Receipt</th><th>Date</th><th>Customer</th><th>Battery</th><th>Status</th><th class="num">Amount</th></tr></thead><tbody>${chargingRows}</tbody></table></div>` : '<div class="empty">No charging bills recorded.</div>'}
  </div>

  <div class="card">
    <h2>4. Tehzab Sales (${tehzab.length} bills)</h2>
    ${tehzab.length ? `<div class="tbl-wrap"><table><thead><tr><th>Receipt</th><th>Date</th><th>Customer</th><th>Quantity</th><th class="num">Amount</th></tr></thead><tbody>${tehzabRows}</tbody></table></div>` : '<div class="empty">No tehzab sales recorded.</div>'}
  </div>

  <div class="card">
    <h2>5. Terminal Sales (${terminals.length} records)</h2>
    ${terminals.length ? `<div class="tbl-wrap"><table><thead><tr><th>Date</th><th>Terminal</th><th class="num">Price</th></tr></thead><tbody>${terminalRows}</tbody></table></div>` : '<div class="empty">No terminal sales recorded.</div>'}
  </div>

  <div class="card">
    <h2>6. Daily Shop Kharcha (${expenses.length} entries)</h2>
    ${expenses.length ? `<div class="tbl-wrap"><table><thead><tr><th>Date</th><th>Item / Kharcha</th><th>Notes</th><th class="num">Amount</th></tr></thead><tbody>${expenseRows}</tbody></table></div>` : '<div class="empty">No kharcha entries recorded.</div>'}
  </div>

  <div class="card">
    <h2>7. Returns &amp; Refunds (${returns.length} records)</h2>
    ${returns.length ? `<div class="tbl-wrap"><table><thead><tr><th>Receipt</th><th>Date</th><th>Customer</th><th>Battery</th><th class="num">Refund</th></tr></thead><tbody>${returnRows}</tbody></table></div>` : '<div class="empty">No returns recorded.</div>'}
  </div>

  <div class="card">
    <h2>8. Warranty Claims (${claims.length} records)</h2>
    ${claims.length ? `<div class="tbl-wrap"><table><thead><tr><th>Orig. Bill</th><th>Date</th><th>Customer</th><th>Battery</th><th>Action</th><th>Notes</th></tr></thead><tbody>${claimRows}</tbody></table></div>` : '<div class="empty">No warranty claims recorded.</div>'}
  </div>

  <div class="sub" style="text-align:center; padding: 12px 0;">SHA-256 Backup Verification Hash: <span class="mono">${escapeHtml(backup.checksumSha256)}</span></div>
</div>
<script>
function filterRows(q) {
  var term = (q || '').toLowerCase().trim();
  var rows = document.querySelectorAll('tbody tr');
  for (var i = 0; i < rows.length; i++) {
    rows[i].style.display = !term || rows[i].textContent.toLowerCase().indexOf(term) !== -1 ? '' : 'none';
  }
}
</script>
</body>
</html>`;
}

export function downloadOfflineReadableReport(backup: ShopBackupFile): void {
  const html = buildOfflineReadableHtmlReport(backup);
  const safeShop = (backup.shopName || 'al-makka-battery')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
  const dateTag = new Date().toISOString().slice(0, 10);
  triggerFileDownload(html, `${safeShop}-offline-report-${dateTag}.html`, 'text/html;charset=utf-8');
}
