# Al-Makkah Battery & Solar System POS — Windows Desktop Setup (.exe)

## Why Windows Smart App Control Blocked `BUILD-WINDOWS-SETUP.bat`

On **Windows 11**, **Smart App Control** automatically blocks:
1. Any `.bat` / `.cmd` / `.ps1` file extracted from a downloaded `.zip` archive.
2. Any **unsigned `.exe` installer** (built without a paid Microsoft-trusted Code Signing certificate).

---

## Option 1 — Build the `.exe` Setup Cleanly via Terminal (No `.bat` File Needed)

1. Install **Node.js (LTS)** from `https://nodejs.org/`.
2. Before extracting the downloaded `.zip`: right-click the `.zip` file → **Properties** → check **Unblock** → **Apply** → extract the folder.
3. Open the extracted project folder, click the File Explorer address bar, type **`powershell`** (or **`cmd`**), and press **Enter**.
4. Run this single command:
   ```bash
   npm run setup:win
   ```
5. When finished, open the **`release\`** folder — your installer is ready:
   - **`Al-Makkah-Battery-POS-Setup-1.0.0.exe`**

---

## Option 2 — Build Automatically on GitHub (No Local Build Needed)

1. Push this project to your GitHub repository.
2. Open **Actions → Build Windows Desktop Installer (.exe) → Run workflow** (it also runs automatically on push to `main`).
3. Download **`Al-Makkah-Battery-POS-Windows-Setup`** from the completed workflow **Artifacts**.

---

## Installing `Al-Makkah-Battery-POS-Setup-1.0.0.exe` on Windows 11 (Smart App Control)

Because locally compiled `.exe` files do not include a paid commercial Authenticode signature (~$200+/yr or Microsoft Trusted Signing):
- **If Windows SmartScreen shows "Windows protected your PC"**: Click **More info → Run anyway**.
- **If Windows 11 Smart App Control blocks the `.exe` completely**:
  - Open **Windows Security → App & browser control → Smart App Control settings** and switch it to **Off** (note: Microsoft only lets you turn it back on via a Windows reset).
  - *For distributing to random customer PCs with Smart App Control turned On*, add a trusted code-signing certificate via GitHub Secrets (`WIN_CSC_LINK` & `WIN_CSC_KEY_PASSWORD`) or Microsoft Trusted Signing.

### Launching & Data Sync
- Installs a standard Windows app with **Desktop** & **Start Menu** shortcuts (`Next → Install → Finish`).
- Runs on local `http://localhost` with a clean Chrome User-Agent so **Google Sign-In** works directly inside the desktop app.
- Connects to your existing Firebase project (`inspired-rush-485015-c1`), preserving all existing shop accounts, inventory, sales, bills, and offline cache.
