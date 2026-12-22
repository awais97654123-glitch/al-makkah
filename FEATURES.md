# Al-Makkah Battery POS — Feature Overview

This document summarizes the main features available in the Al-Makkah Battery
POS website.

## Main Sections

### Dashboard

- View sales, charging, terminal, returns, and expense summaries.
- Review business totals and visual reports.
- Open frequently used POS sections from dashboard shortcuts.
- Search for customer bills and records from the universal search.

### Selling

- Record battery sales with customer, battery, quantity, and pricing details.
- Create combined bills containing multiple items.
- Apply discounts and record payment received through cash, bank, or scrap deductions.
- Update stock as sales are recorded.
- Open and print receipts or share them through WhatsApp.

### Inventory

- Add, edit, and manage shop stock.
- Review item quantities and low-stock indicators.
- Use product barcodes for quicker lookup and billing.

### Charging

- Create one charging ticket for a customer with one or more batteries.
- Record battery details, charging charges, and payment status.
- Track handover separately for each battery, including partial handovers.
- Mark batteries as received as they are collected; keep uncollected batteries pending.
- Find a charging ticket by receipt number or QR scan.
- Print or share the charging receipt.

### Returns

- Record battery returns against the original sale and receipt.
- Track return type and details, including exchange, cash refund, and defective returns.
- Review return records in history.

### Tehzab

- Record sales of battery acid (Tehzab), distilled water, and electrolyte.
- Enter carton quantities or loose pieces.
- Use carton sizes of 12 pieces for 1.5L and 6 pieces for 3L.
- Calculate quantities, liters, and totals from the selected product and price.
- Open, print, and share the saved receipt.

### Terminal

- Record terminal-product sales with quantity and unit price.
- Calculate the bill total and save a receipt for each sale.
- Reopen saved terminal receipts for printing or sharing.

### Kharcha (Expenses)

- Record and review shop expenses.
- Include expense records in history, reports, and backups.

### Warranty

- Review battery warranty information and warranty status.
- Identify warranty-expired or warranty-out records.

### Claims

- Record and review warranty claims.
- Track claim actions and related battery details.

### History & Statements

- Browse saved sales, charging tickets, returns, Tehzab, terminal, expense, and
  other shop records.
- Search and filter records, then open the related receipt or details.
- Print statements and historical records.

## Shared POS Features

### Receipts and Printing

- Generate receipts for supported sales, charging, returns, Tehzab, terminal,
  and claim workflows.
- Print using 58mm, 80mm, 88mm, or large/A4 layouts.
- Receipts include shop and customer details, bill information, totals, and a
  QR code for finding the related record.
- Charging receipts show per-battery handover and payment status.
- Choose WhatsApp app or WhatsApp Web as the sharing target where supported by
  the device.

### Barcode and QR Scanning

- Scan product barcodes and bill QR codes using a connected scanner or the
  device camera.
- Use the mobile camera pairing QR to connect a phone as a wireless scanner for
  the POS.
- A phone scan can send a bill code to the connected POS to find the matching
  record.

### Shop Profile and Barcodes

- Configure shop identity and receipt details, including shop name, proprietor,
  contact information, address, currency, Tehzab default rate, and receipt
  footer.
- Manage shop product barcodes for faster product lookup and billing.

## Accounts, Data, and Maintenance

- Sign in with Google or an email and password.
- Register a shop account, verify email, and reset or change the account
  password.
- Sync shop records through Firebase so the same shop account can use its data
  on multiple devices.
- Use cached app and shop data while offline; cloud synchronization requires a
  connection and resumes when Firebase is available.
- Download JSON backups, restore all or selected data categories, and use
  available cloud or local-folder backup options.
- Run data-integrity checks, view diagnostic information, and clear the local
  cache to resynchronize.

## Mobile and Installation

- Responsive layout for desktop, tablet, and mobile screens.
- Install the website as a Progressive Web App (PWA) on supported browsers.
- Show network status and use the app's offline cache when available.

## Setup Notes

- Firebase Authentication and a configured Firestore database with the
  applicable security rules are required for sign-in, cloud synchronization,
  cloud backups, and mobile scanner pairing.
- Camera scanning and mobile pairing need browser camera permissions. Pairing
  from a phone requires a reachable HTTPS website.
- WhatsApp sharing opens the selected WhatsApp client; it does not represent an
  automated WhatsApp messaging service.
