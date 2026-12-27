# Changelog

All notable changes to this project are documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [semantic versioning](https://semver.org/spec/v2.0.0.html).

Spanish version: [CHANGELOG.es.md](CHANGELOG.es.md).

## [0.1.0] - 2026-12-27

### Added

#### Installation

- Installers for Windows (NSIS) and Linux (AppImage and deb) on GitHub Releases, with `SHA256SUMS.txt`.
- macOS: coming soon. Until then, it can be run from source.
- The DB-IP Lite geolocation database is included in the installers.

#### Globe and panels

- 3D globe with one arc per DNS query, blocked or allowed, with category filters, automatic rotation, pause and x1/x2/x3 speed.
- KPIs (queries, % blocked, active clients, unique domains and cache) and panels for LIVE, queries per second, top domains, categories, severity and per-country detail.
- Switch to stop or start the globe rotation.
- Custom app icon.

#### Pi-hole

- Pi-hole v6 and v5 support in read-only mode, with automatic version detection.
- Several Pi-hole profiles (up to 10), each with its own encrypted password.
- Discovery of Pi-holes on the local network.
- SHA-256 fingerprint pinning for self-signed certificates.

#### Network clients

- Client list with search, sorting and multiple selection.
- Client drawer with what the Pi-hole knows about the device and what was measured in the session.
- Globe and panels filtered by the selected clients.

#### Geolocation

- Domain geolocation using DNS over HTTPS and the offline DB-IP Lite database, with cache and query queue.
- Can be turned off with the `geoEnabled` setting.

#### First run and settings

- Connection screen when no Pi-hole is configured, with a language selector.
- Arc destination (home) guessed from the system time zone and language, editable in settings.
- Settings for language (Spanish and English), geolocation and arc destination.

#### Other

- Demo mode with fictional data in the browser (`npm run dev:web`), only in that build.
- README in Spanish and English with screenshots, MIT license and this changelog.

### Changed

- Dependency updates: `@types/node`, `vue`, `vue-i18n`, `pinia`, `@vitejs/plugin-vue`, TypeScript and Vite.

### Fixed

- Allowed queries are no longer categorized as Gravity blocks.
- The globe uses the home from settings and translated labels.

### Security

- Hardened multi-Pi-hole: changing the URL deletes the stored password, link-local hosts (cloud metadata) are blocked, the main frame of IPC requests is validated, and a race when pinning certificates is fixed.
