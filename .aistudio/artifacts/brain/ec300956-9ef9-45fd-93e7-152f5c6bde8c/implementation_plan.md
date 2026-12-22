# Al-Makkah POS — Sync Reliability Fixes, WhatsApp Image Billing & Multi-Battery Charging

This update resolves the four critical cloud-sync, mobile QR pairing, backup-restore, and PWA data-mismatch issues experienced on Vercel deployments, and introduces optional printing for quick sales, a unified Print + WhatsApp Bill Image workflow (no auto-print), and multi-battery charging bills with per-battery serial numbers.

---

## User Review & Critical Decisions

> [!IMPORTANT]
> Your confirmed preferences from our clarification questions are locked into this plan:
> - **Firebase Project Alignment**: Keeps the original production Firebase project (`inspired-rush-485015-c1`) so all existing shop history, inventory, and bills remain unified across Vercel, desktop, and mobile.
> - **WhatsApp Bill Image Flow on PC**: Clicking **WhatsApp** renders a crisp PNG bill image, copies that image directly to the clipboard, detects and normalizes the customer's `+92` mobile number, and opens their WhatsApp chat so you simply paste (`Ctrl+V`) and send the image (never plain text).
> - **Post-Save Bill Behavior (No Auto-Print)**: Saving a bill opens the Bill Preview screen with clear **Print** and **WhatsApp** actions and never triggers unwanted automatic print dialogs. Terminal and Tehzab quick sales continue saving silently without opening a modal, with manual **Print / Bill** buttons right on each saved row.
> - **Multi-Battery Charging Structure**: Supports entering multiple batteries for one customer on a single charging bill, each with its own **Battery Name**, **Size (Ah)**, **Serial Number**, and **Individual Fee**, automatically summed into one combined bill total.

> [!NOTE]
> After these updates are built and deployed, Firestore Security Rules will be updated and deployed automatically to `inspired-rush-485015-c1` so that backup-restore status preservation, mobile scanner pairing, and multi-battery charging records validate cleanly on the server. When you push the updated code to GitHub/Vercel, ensure your Vercel domain remains listed under **Firebase Console → Authentication → Settings → Authorized Domains**.

---

## 1. Overview & Core Concept

### What It Does
This release stabilizes real-time multi-device operation across Desktop Web, Mobile Web, and Installed Mobile PWA on Vercel while streamlining counter billing workflows:

1. **Fixes 4 Critical Reliability Bugs**:
   - **Mobile Camera Pairing QR Generation**: Eliminates infinite loading/generation failures when generating the wireless phone-scanner Pairing QR code on Vercel.
   - **Real-Time PC ↔ Mobile Sync**: Guarantees that logging into the same shop account on PC and Mobile always reflects identical live cloud data instead of diverging into stale local caches or silently rejected writes.
   - **Backup Restore Status Integrity**: Ensures restoring a JSON backup preserves every charging ticket's exact **Received / Delivered** (`delivered`) and **Ready** (`ready`) status—even when updating tickets that previously existed as "Not Received".
   - **Installed Mobile PWA Live Data**: Stops the mobile "Add to Home Screen" PWA from serving frozen Service Worker or IndexedDB snapshots by keeping Firebase traffic network-direct and auto-reconnecting on app resume.

2. **Adds 3 High-Impact Counter Features**:
   - **Optional Print & WhatsApp on Terminal & Tehzab Rows**: Quick sales save silently as before, while every saved entry now includes a manual bill/print action if the customer asks for a receipt.
   - **Unified Print + WhatsApp Image Billing (Auto-Print Disabled)**: Replaces intrusive auto-printing across all bill types with a clean post-save Bill Screen featuring one-click **Print** and **WhatsApp Image (`+92`)**.
   - **Multi-Battery Charging with Serial Numbers**: Lets the shopkeeper log 1 to 20 batteries for a single customer under one charging bill—tracking each battery's serial number and individual charging fee—with one unified total and receipt.

### Target Audience & Key Value
Built for the Al-Makkah Battery & Solar System counter staff switching rapidly between a desktop POS terminal (with thermal printer and WhatsApp Desktop/Web) and mobile devices. Staff gain reliable cross-device records, save thermal paper by sending crisp bill images over WhatsApp when preferred, and stop printing separate receipts for multi-battery charging customers.

---

## 2. User Experience & Visual Design

### Key User Flows

#### Flow A: Mobile Camera Wireless Pairing (Fixed)
1. Click **Pair Phone** (from Header, Scanner modal, or Charging page).
2. The system verifies the shop profile exists on the cloud server, creates a pairing session with a bounded network timeout and automatic retry, and immediately renders the high-contrast Pairing QR code.
3. If the device is temporarily offline or blocked, an explicit error banner with a **Retry QR** button replaces the loading state (never stuck on *"Generating Pairing QR..."*).
4. Scanning the QR with any phone camera opens the wireless scanner on the active Vercel origin and stays linked all day.

#### Flow B: Counter Billing — Print or WhatsApp Image (No Auto-Print)
1. Shopkeeper saves a **Battery Sale**, **Charging Bill**, **Return**, or **Combined POS Bill**.
2. The **Bill Preview Modal** opens cleanly on screen—**no print dialog pops up automatically**.
3. The top action bar presents two primary choices side by side:
   - **WhatsApp Image** (emerald primary action): Generates the 2× Retina PNG receipt with QR code, copies the PNG image to the clipboard, auto-formats the customer's number to `+92`, and opens their WhatsApp chat. If the bill has no phone number recorded, a compact inline number input pops open right inside the toolbar so the user can type the number and launch WhatsApp immediately. On mobile browsers supporting native image sharing, offers direct image share or clipboard + WhatsApp launch.
   - **Print** (blue primary action): Triggers the exact-height thermal (`58mm`/`80mm`) or `A4` print layout on demand (`Enter` shortcut still works inside the modal).
4. **Terminal & Tehzab Quick Sales**: Saving a new entry stays instant and silent (no popup). Each row in the ledger table and mobile card view displays a **Bill / Print** button that opens the same Bill Preview Modal (with **Print**, **WhatsApp Image**, and **Save Img**) whenever a customer asks for a slip.

#### Flow C: Multi-Battery Charging Entry with Serial Numbers
1. In the **Battery Charging** form, enter the customer's Name, Mobile Number, Date, and Payment Status once at the top.
2. Under **Batteries on This Bill**, Battery #1 displays inputs for **Battery Name**, **Size (Ah)** (with quick presets), **Serial Number**, and **Fee (Rs.)**.
3. Clicking **+ Add Another Battery** appends Battery #2, #3, etc., each with its own serial number and fee input, plus a remove button for extra rows.
4. A live **Combined Bill Total** strip updates automatically as fees change (e.g., *2 Batteries · Total Rs. 600*).
5. Saving generates **one Charging Bill** listing every battery, its size, serial number, and fee in a structured itemized table on the screen preview, thermal print, PNG image, WhatsApp image, Charging ledger, and Scanner view.

#### Flow D: Reliable Cross-Device & PWA Sync
1. Opening the POS on PC, Mobile Browser, or Mobile Home Screen PWA automatically refreshes the session token and reconnects the live Firestore channel on focus/resume.
2. Any unsynced pending writes or cloud connection drops show a subtle non-intrusive sync badge in the top profile/settings area with a one-tap **Force Cloud Sync** option (which purges stale local cache and reloads fresh server state).

### Visual Identity & Theme
- **Aesthetic Direction**: Clean, utilitarian industrial POS dashboard optimized for fast counter scanning under bright shop lighting. Single-elevation crisp surfaces (`border border-slate-200`) with zero nested card clutter and zero decorative pills.
- **Color Palette & Mood**:
  - Surfaces: Cool canvas (`#F8FAFC`) with crisp white (`#FFFFFF`) work panels and dark slate (`#0F172A`) receipt headers.
  - Primary Action (Print / Save): Industrial Cobalt (`#1D4ED8`).
  - WhatsApp Image / Received Status: Deep Emerald (`#047857` / `#15803D`).
  - Charging Active / Warning: Warm Amber (`#D97706`).
  - Not Received / Warranty Out / Delete: High-Contrast Crimson (`#DC2626`).
- **Typography & Hierarchy**:
  - Headings & Navigation: `Plus Jakarta Sans` (`700`–`800` weight).
  - Dense UI & Forms: `DM Sans` (`500`–`600` weight, 12px–14px).
  - All Prices, Serial Numbers, Phone Numbers, Bill IDs, and Dates: `JetBrains Mono` with strict `tabular-nums` alignment so columns and totals never jitter.
- **State Completeness**:
  - Multi-battery rows handle single-item default, multi-item dynamic addition/removal, inline validation errors, and empty search states.
  - WhatsApp action handles instant clipboard copy success, missing-phone quick entry, clipboard-blocked download fallback, and loading state while rendering the 2× PNG.
  - Pairing QR panel handles generating skeleton, live QR, connected badge, and explicit error + retry state.

---

## 3. Key Product Decisions & Trade-Offs

### 1. Fixing Cross-Device & Mobile PWA Data Mismatch
- **Chosen Approach**: Treat live Firestore server snapshots as the authoritative source of truth, bypass Service Worker caching for all Firebase/Google API endpoints (`NetworkOnly`), trigger automatic auth token refresh + Firestore network reconnection + Service Worker update checks on app resume (`visibilitychange` / `pageshow` / `online`), and track write failures/pending state transparently instead of silently swallowing errors into local IndexedDB.
- **Why**: The root cause of PC vs Mobile and Mobile PWA showing different data is a combination of (a) stale localStorage warm cache and Service Worker bundles inside standalone mobile PWAs, (b) silent fire-and-forget writes that stay trapped in local IndexedDB on one device when transport drops or rules reject them, and (c) suspended mobile PWA network channels not waking cleanly.
- **Alternatives Considered**: Disabling IndexedDB offline caching completely would hurt shop operation during brief internet drops; instead, keeping offline cache while surfacing pending writes, bypassing SW interception of Firestore, and offering one-tap hard cloud resync gives both offline resilience and guaranteed live convergence.

### 2. Atomic Backup Restore with Status Upgrade (Fixing "Not Received" Bug)
- **Chosen Approach**: Update Firestore Security Rules so verified shop owners can create charging documents directly with their true historical status (`charging`, `ready`, or `delivered` with `paymentStatus: 'paid'` and `deliveredDate`), eliminating the fragile 2-pass create-then-update dance during backup restore. Additionally, when restoring a backup over records that already exist in the database as `charging`/`ready`, upgrade them to `delivered` if the backup marks them `delivered`.
- **Why**: Previously, backup restore created every charging record as `charging` first and relied on a second batch update to mark it `delivered`, AND completely skipped any document whose ID already existed—causing restored tickets that had been marked Received on the original site to remain stuck on "Not Received".
- **Alternatives Considered**: Relying purely on client-side retries of the 2-pass update still fails when restoring into an account that already has older versions of those charging IDs.

### 3. Hardening Wireless Mobile QR Pairing on Vercel
- **Chosen Approach**: Ensure the shop profile document exists on the server before creating a pairing session, add a bounded 10-second write timeout with retry, display the exact actionable error + Retry button if creation fails (never leaving the UI stuck on `"Generating Pairing QR..."`), and add clean SPA fallback routing configuration for Vercel so `?pair=...` and `?bill=...` URLs always load cleanly.
- **Why**: On Vercel, any rejected or stalled session creation left the QR box permanently stuck in a loading message because the UI treated `!remoteSession` as "still generating".

### 4. WhatsApp PNG Image Delivery via Clipboard + `+92` Deep Link
- **Chosen Approach**: Reuse the existing high-resolution 2× Retina receipt canvas renderer (upgraded to include Terminal bills and multi-battery Charging rows with serial numbers), write the PNG blob directly to the system clipboard, normalize Pakistani phone formats (`03xx`, `3xx`, `+923xx`) to `923xxxxxxxxx`, and launch WhatsApp chat via a direct anchor navigation (`https://wa.me/92...`) with a clear one-step paste banner—plus automatic PNG file download fallback if a browser blocks clipboard image writes.
- **Why**: Browsers cannot inject image attachments directly into WhatsApp Web URL parameters; clipboard image copy + instant `+92` chat open is the fastest 1-paste PC workflow and guarantees the customer receives the exact visual bill image rather than plain text.

### 5. Single-Document Multi-Battery Charging Schema (100% Backward Compatible)
- **Chosen Approach**: Keep one Charging Ticket document per customer bill, adding an optional `serialNumber` string and an optional `batteries` array of `{ batteryName, voltage, serialNumber, amount }` items alongside the existing summary fields (`batteryName`, `voltage`, `amount`).
- **Why**: Keeps one receipt number (`CHG-...`), one QR code, one Received/Delivered workflow, and ensures all existing historical single-battery charging records and backups continue working with zero migration risk.

---

## 4. Technical Architecture & Data Strategy *(Technical Reference)*

### Architecture & Component Diagram

```
┌───────────────────────────────────────────────────────────────────────────┐
│                Al-Makkah POS (Desktop / Mobile / Installed PWA)           │
├───────────────────────────────────────────────────────────────────────────┤
│                                                                           │
│  ┌─────────────────────────────────────────────────────────────────────┐  │
│  │  Real-Time Sync & PWA Resilience Layer                              │  │
│  │  • Firebase Auth + Firestore (inspired-rush-485015-c1, default DB)  │  │
│  │  • NetworkOnly SW bypass for Firestore/Auth + auto-update on resume │  │
│  │  • Visibility/Online reconnect (enableNetwork + token refresh)      │  │
│  │  • Pending-Write & Server-Source Tracker + Hard Cache Resync        │  │
│  └───────────────┬─────────────────────────────────────┬───────────────┘  │
│                  │ Live Server Snapshots               │ Atomic Writes    │
│                  ▼                                     ▼                  │
│  ┌───────────────────────────────┐     ┌───────────────────────────────┐  │
│  │  POS Modules & Billing Views  │     │  Universal Scanner & Pairing  │  │
│  │  • Selling / Returns / Claims │     │  • Bounded-Timeout QR Pairing │  │
│  │  • Multi-Battery Charging     │     │  • Explicit Error + Retry UI  │  │
│  │    (Serial # + Dynamic Rows)  │     │  • Phone Camera Push Link     │  │
│  │  • Terminal & Tehzab Ledgers  │     │  • Serial # & Bill Lookup     │  │
│  │    (Silent Save + Row Print)  │     └───────────────────────────────┘  │
│  └───────────────┬───────────────┘                                        │
│                  │ Open Bill Preview (Auto-Print OFF)                     │
│                  ▼                                                        │
│  ┌─────────────────────────────────────────────────────────────────────┐  │
│  │  Unified Bill Preview, Print & WhatsApp Image Engine                │  │
│  │  • Thermal (58mm/80mm) & A4 Layout  ──► On-Demand Manual Print      │  │
│  │  • 2× Retina Canvas PNG Renderer    ──► Clipboard Image Blob        │  │
│  │  • +92 Phone Normalizer             ──► WhatsApp Chat Deep Link     │  │
│  │  • Terminal, Multi-Battery Charging, Selling, Tehzab, Return Bills  │  │
│  └─────────────────────────────────────────────────────────────────────┘  │
└───────────────────────────────────────────────────────────────────────────┘
```

### Data Model & State

1. **Charging Ticket (Extended, Backward-Compatible)**:
   - Preserves all existing fields (`receiptNo`, `dropDate`, `customerName`, `mobileNumber`, `batteryName`, `voltage`, `amount`, `paymentStatus`, `status`, `deliveredDate`, `notes`, timestamps).
   - Adds optional `serialNumber` (string, up to 60 chars) for single-battery quick display and search.
   - Adds optional `batteries` array (1 to 20 items), where each item stores:
     - `batteryName` (string, 1–120 chars)
     - `voltage` (battery size/Ah string, 1–30 chars)
     - `serialNumber` (string, 0–60 chars)
     - `amount` (number, 0–1,000,000)
   - For multi-battery bills, `amount` equals the sum of all item fees, `batteryName` holds a clean summary (e.g., `"Osaka 150 + 2 more"`), and `voltage` summarizes sizes so existing reports, search, and profit dashboards stay accurate automatically.

2. **Terminal Sale Receipt Support**:
   - Adds `'terminal'` as a supported receipt type in the unified bill modal, QR payload encoder, and PNG image renderer, generating a clean deterministic bill number (`TRM-...`) without requiring breaking changes to existing Terminal records.

3. **Sync Health & Backup Restore State**:
   - Tracks `hasPendingWrites`, `isServingFromCache`, and `lastServerSyncAt` across active Firestore listeners.
   - Backup export/restore includes `serialNumber` and `batteries` on charging tickets and reconciles charging `status` (`charging` → `ready` → `delivered`) and `deliveredDate` both for newly imported and already-present documents.

4. **Firestore Security Rules & Blueprint Synchronization**:
   - Synchronizes the blueprint schema and security rules for:
     - Charging ticket `serialNumber` and `batteries` list validation (enforcing array size and field bounds).
     - Charging `allow create` permitting verified owners to create already-`ready` or `delivered` tickets (with `paymentStatus == 'paid'` and valid `deliveredDate`) for atomic, lossless backup restoration.
     - Remote scanner pairing session creation verified cleanly for authenticated shop owners.

### Interactive Component & State Mapping

| Interactive Area | Trigger & Validation | State & Cloud Transition | Error Recovery |
| :--- | :--- | :--- | :--- |
| **Mobile QR Pairing Panel** | Click **Pair Phone** or **New QR**; validates verified user & active shop profile | Ensures shop profile exists on server → writes pairing session with 10s timeout → renders QR & starts real-time scan listener | Timeout or Firestore error clears spinner immediately, displays exact cause + **Retry QR** button |
| **Multi-Battery Charging Form** | Add/remove battery rows; requires customer name and at least 1 battery with name & non-negative fee | Auto-sums total fee → creates single `CHG-` doc with `batteries[]` & `serialNumber` → opens Bill Preview Modal (no auto-print) | Inline field validation; surfaces any Firestore rejection toast instead of silent failure |
| **Bill Preview Modal (Global)** | Opens after bill save or clicking Print/Bill on any ledger row (including Terminal & Tehzab) | Auto-print defaults OFF; **Print** triggers exact-height print; **WhatsApp** renders PNG → copies image blob → opens `+92` WhatsApp chat | Missing phone shows quick inline phone box; blocked clipboard auto-downloads PNG and still opens WhatsApp chat |
| **Terminal & Tehzab Ledgers** | Quick-save form submits silently; clicking **Print / Bill** icon on any row opens Bill Modal | Creates record silently without interrupting rapid entry; manual row button opens full ReceiptModal with Print & WhatsApp | Inline edit & 2-step delete remain intact; optimistic state reconciles with server snapshots |
| **Backup Restore Engine** | User uploads JSON backup file & confirms restore | Imports missing docs with exact final `delivered` status + upgrades existing `charging`/`ready` docs to `delivered` if backup is newer | Reports exact counts (restored, upgraded, skipped) and surfaces rule/network errors cleanly |
| **PWA & Sync Resync Controls** | Automatic on `online`/`visibilitychange`/`pageshow` + manual **Force Cloud Sync** button | Refreshes auth token, calls Firestore `enableNetwork`, checks SW update; manual resync clears IndexedDB + localStorage + SW cache and reloads fresh server state | Non-intrusive offline/pending banner when network is actually unreachable |

### Key Sequences & Integrations

1. **WhatsApp Bill Image Sequence**:
   - User clicks **WhatsApp** → normalize customer phone (`03xx...` → `923xx...`; if missing, prompt inline) → mount hidden crisp QR canvas → render 2× Retina PNG via canvas renderer → convert DataURL to `image/png` Blob → copy Blob to clipboard (`navigator.clipboard.write`) → navigate to `https://wa.me/<92phone>` in a new tab → show toast *"Bill image copied — press Ctrl+V in WhatsApp chat to send"*.
2. **Vercel & PWA Routing Configuration**:
   - Add SPA rewrite rules for Vercel deployment so deep links (`/?pair=...`, `/?bill=...`) and manifest/service-worker assets serve cleanly with proper cache headers (`no-cache` on `sw.js` and `index.html`, immutable cache on hashed assets).
   - Configure Workbox `runtimeCaching` so all Google/Firebase API origins (`firestore.googleapis.com`, `identitytoolkit.googleapis.com`, `securetoken.googleapis.com`) strictly use `NetworkOnly` and never return stale cached responses.
