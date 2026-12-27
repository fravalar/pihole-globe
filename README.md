# Pi-hole Globe

Desktop app for Windows, macOS and Linux that turns the DNS queries of your Pi-hole into a visual dashboard: a 3D globe where each query is an arc, blocked or allowed, plus activity panels. Built to be left running on a second monitor at night.

Spanish version: [README.es.md](README.es.md). Changes per release: [CHANGELOG.md](CHANGELOG.md).

![Dashboard with the 3D globe, KPIs and panels](docs/screenshots/dashboard.png)

> The screenshots use demo mode (fictional data). Even so, IPs, MAC addresses, client names and vendors are hidden behind a mosaic so nothing from a real network leaks.

## Download and install

Download the installers from [GitHub Releases](https://github.com/fravalar/pihole-globe/releases). You do not need Node.js to use the app.

| System                 | File                                       | Notes                                    |
| ---------------------- | ------------------------------------------ | ---------------------------------------- |
| Windows (64-bit)       | `pihole-globe-0.1.0-win-x64.exe`           | NSIS installer                           |
| macOS (Intel)          | `pihole-globe-0.1.0-mac-x64.dmg`           |                                          |
| macOS (Apple Silicon)  | `pihole-globe-0.1.0-mac-arm64.dmg`         | M1 chip or later                         |
| Linux (x86_64)         | `pihole-globe-0.1.0-linux-x86_64.AppImage` | See the sandbox warning below            |
| Linux (Debian, Ubuntu) | `pihole-globe-0.1.0-linux-amd64.deb`       | Recommended, especially on Ubuntu 24.04+ |

The installers are not signed with a paid certificate, so your system warns you the first time you run them.

### Windows

1. Run `pihole-globe-0.1.0-win-x64.exe`.
2. Before going further, [verify the download](#verify-the-download). SmartScreen will show "Windows protected your PC". Click **More info**, then **Run anyway**.

### macOS

1. Open the `.dmg` for your Mac (Intel or Apple Silicon; "About This Mac" in the Apple menu shows the chip) and drag the app to Applications.
2. Before opening it, [verify the download](#verify-the-download). When you open it, Gatekeeper says the developer could not be verified. Go to **System Settings → Privacy & Security**, find the notice about the app and click **Open Anyway**.

The app is ad hoc signed and not notarized. This only affects the first launch.

### Linux

- **Debian and Ubuntu (recommended):** `sudo apt install ./pihole-globe-0.1.0-linux-amd64.deb`. The package ships an AppArmor profile that lets the Electron sandbox work on Ubuntu 24.04 and later.
- **AppImage:** `chmod +x pihole-globe-0.1.0-linux-x86_64.AppImage`, then run it. The app never runs without the Chromium sandbox: if your system does not allow it (typical on Ubuntu 24.04 or later, because the AppImage does not include the AppArmor profile), it shows an error and closes, or does not start at all. In that case use the `.deb`.

### Verify the download

Each release includes `SHA256SUMS.txt`. Compare the checksum of your installer with the published one:

- Linux: `sha256sum -c --ignore-missing SHA256SUMS.txt`
- macOS: `shasum -a 256 -c --ignore-missing SHA256SUMS.txt`
- Windows (PowerShell): `Get-FileHash .\pihole-globe-0.1.0-win-x64.exe -Algorithm SHA256`

### Update and uninstall

- **Update:** there is no automatic updater. Install the new version over the old one. Your settings and passwords are kept, because they live in the data folder.
- **Uninstall:** on Windows, from Settings → Apps; on macOS, drag the app to the Trash; on Linux, with your package manager or by deleting the AppImage. Uninstalling on Windows keeps the data folder. To also remove your settings, delete the data folder (see below).

## First run

Without a configured Pi-hole the app shows no data. It shows the "Connect your Pi-hole" screen until you point it to one. That screen has a language selector (Español or English; Spanish by default), applied and saved instantly.

1. **Find a Pi-hole on my network:** scans the local network only when you click it. Each result shows its URL, its version (v5 or v6) and whether its HTTPS is trusted. **Use this one** creates the profile; if the Pi-hole asks for a password, Settings opens so you can enter it.
2. **Set it up by hand:** in Settings → Pi-holes, enter the URL (for example `http://pi.hole` or `http://192.168.1.10:8080`) and the API password of your Pi-hole. Click **Test connection**, then **Save**.
3. **Untrusted certificate:** if the Pi-hole uses HTTPS with a self-signed certificate, the app shows its SHA-256 fingerprint. Compare it with your Pi-hole before trusting it. **Trust this certificate** pins only that fingerprint; if the certificate changes, the app warns you.
4. **Arc destination (home):** on first run it is guessed from the system time zone and language. Change it in Settings → Arc destination with latitude, longitude and a label.

Settings also let you choose the language, turn domain geolocation on or off, and configure up to 10 Pi-holes, each with its own password.

## Features

- **3D globe** with one arc per query. Mint ring = blocked, cream = allowed; orange is reserved for serious events (malware, phishing, abnormal spikes). Category filters, automatic rotation, pause and x1/x2/x3 speed.
- **KPIs**: queries, % blocked, active clients, unique domains and cache, with a threat gauge.
- **Network clients**: search by IP, name, MAC or vendor, sorting and multiple selection. Selecting clients filters the globe and all panels.
- **Client drawer** with what the Pi-hole knows about the device (MAC, vendor, IPs, interface, first and last query) and what was measured in the session.
- **Panels**: LIVE, queries per second, top blocked and allowed domains, categories, severity and per-country detail.
- **Several Pi-holes**: profiles with automatic discovery on the local network.

| Client drawer                                                 | Filtered by several clients                                                |
| ------------------------------------------------------------- | -------------------------------------------------------------------------- |
| ![Detail drawer for one client](docs/screenshots/cliente.png) | ![Dashboard filtered by two clients](docs/screenshots/filtro-clientes.png) |

## Data sources

- Pi-hole **v6** (`/api/*`) and **v5** (`/admin/api.php`). Read-only: authentication and GET requests only.
- Pi-hole v5 is out of support: categories are approximate and list names are not available.
- The code has no fixed URL: on first run the app waits until you configure your Pi-hole (by hand or with "Find a Pi-hole on my network").
- Pi-hole does not report the country of each query. The origin of an arc is the country of the IP of the queried domain (separate DNS resolution + offline DB-IP Lite database). The destination is your home, see "First run".

## Privacy and security

- The Pi-hole password is stored encrypted with Electron's `safeStorage` and never goes to the repository, the logs or the UI. If the system offers no encryption, the app does not store the password and shows an error when you save.
- Electron with `contextIsolation`, `sandbox`, no `nodeIntegration`, a strict CSP and typed IPC. The AppImage refuses to start without the sandbox.
- To locate the server of a domain, the app resolves its IP with an external DNS resolver other than your Pi-hole (Quad9 over DoH by default). Each new public domain queried by any device on the network goes to that resolver; it does not receive which device asked, but the resolver sees your public IP. Local domains never leave your network. You can turn this off with the `geoEnabled` setting, and then no network request is made to geolocate anything.

## Keyboard shortcuts

| Key                      | Action                                     |
| ------------------------ | ------------------------------------------ |
| `Space`                  | Pause or resume                            |
| `1` `2` `3`              | Speed x1, x2, x3                           |
| `R`                      | Automatic globe rotation                   |
| `F`                      | Fullscreen                                 |
| `/`, `Ctrl+F` or `Cmd+F` | Search clients (with a configured Pi-hole) |
| `Esc`                    | Close settings, drawers and panels         |

## Data folder

Settings, profiles and encrypted passwords are stored in:

| System  | Path                                         |
| ------- | -------------------------------------------- |
| Windows | `%APPDATA%\pihole-globe`                     |
| macOS   | `~/Library/Application Support/pihole-globe` |
| Linux   | `~/.config/pihole-globe`                     |

It contains `settings.json` and one `pihole-password-<profile>.bin` file per stored password.

## Common problems

- **Gatekeeper or SmartScreen blocks the app:** this is the warning for missing paid signing, see [Download and install](#download-and-install).
- **macOS does not find the Pi-hole:** the first search asks for permission to access the local network. If you declined, enable it in **System Settings → Privacy & Security → Local Network**.
- **Linux: the password is not saved:** the password needs a secret store, gnome-keyring (GNOME) or KWallet (KDE). Without one, the app does not save the password and shows an error. On some setups Electron may fall back to weak encryption.
- **AppImage does not start or says the sandbox is unavailable (Ubuntu 24.04+):** this is deliberate, the app does not run without the sandbox. Use the `.deb`, see [Linux](#linux).
- **`download.db-ip.com` blocked:** this only affects `node scripts/fetch-geo.mjs`, used when building from source. If your Pi-hole blocks it, the script fails with a DNS error: allow it temporarily or run the script from another network. The installers already include the database.

## From source

Requirements: an even-numbered Node.js version, 22.12 or later (22, 24…), and npm.

```bash
git clone https://github.com/fravalar/pihole-globe.git
cd pihole-globe
npm ci

# DB-IP Lite geolocation database (not included in the repository)
node scripts/fetch-geo.mjs

# desktop app in development
npm run dev

# installer for the current system, in release/
npm run dist
```

### Demo mode in the browser

Without Electron or a Pi-hole, with fictional data (`MockFeed`):

```bash
npm run dev:web   # http://127.0.0.1:5199/
```

Demo mode only exists in this build; the desktop build includes no sample data.

## Scripts

| Script            | What it does                                                        |
| ----------------- | ------------------------------------------------------------------- |
| `npm run dev`     | Electron in development (electron-vite).                            |
| `npm run dev:web` | Renderer only, in the browser, with demo data.                      |
| `npm run build`   | Compiles main, preload and renderer.                                |
| `npm run dist`    | Compiles and packages for the current system; output in `release/`. |
| `npm run icon`    | Regenerates the icons in `build/`.                                  |
| `npm test`        | Tests with Vitest.                                                  |

## Stack

Electron, Vue 3 (Pinia, vue-i18n), three.js, Tailwind CSS 4, Vite (electron-vite), TypeScript and Vitest. Geolocation reader: `maxmind`.

## Project documentation

- [PRODUCT.md](PRODUCT.md): what it is, data, colour semantics and constraints.
- [DESIGN.md](DESIGN.md): tokens, layout, components and states.
- [CHANGELOG.md](CHANGELOG.md): changes per release.
- [CREDITS.md](CREDITS.md): attributions, including DB-IP Lite (CC BY 4.0).

## License

MIT. See [LICENSE](LICENSE).

## Credits

IP Geolocation by [DB-IP](https://db-ip.com), "DB-IP Lite Country" database under the [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) license. Full details in [CREDITS.md](CREDITS.md).
