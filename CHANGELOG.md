# Changelog

## 1.1.0 — Changes since version 1.0.1

### Added

- Dashboard page, opened by the gear button in the popup. The gear keeps the blue badge when a new version is available. If a dashboard tab is already open, Lumina focuses it.
- Site exceptions: cookies, cache and history of excepted sites are never removed. Protection also covers subdomains. Automatic cleaning skips excepted sites. Excepted sites are marked **Kept** in the popup Details view, and their delete button is disabled.
- Local cleanup history: the last 30 cleanups on this device, with date, options and estimated freed space. Sources: manual cleanup, tab close, browser start and single site.
- Automatic cleaning when a tab closes: when the last tab of a site closes, Lumina removes that site's cache, history and cookies. Excepted sites stay untouched.
- Automatic cleaning when the browser closes: Chrome cannot run at close, so Lumina cleans at the next browser start with the chosen options and period.
- Scheduled automatic cleaning: every day or every week, with the chosen options (cache, cookies, history, temp files, inactive tabs) and period (1h, 24h, 7d, all).
- Popup choices are remembered: selected options, **Close inactive tabs** and period are restored at the next opening.
- Safer inactive tabs: only tabs inactive since the chosen period are closed. The confirmation shows how many tabs will close. Excepted sites stay open.
- Notification after automatic cleaning (tab close, browser start, scheduled): success, partial or failure, in the selected language.
- Notifications toggle in the dashboard to turn automatic cleaning notifications on or off (on by default).
- Language selector in the dashboard: **Automatic (browser)** or one of the 8 languages. The saved choice applies to the popup, the dashboard and notifications.
- Translations for all new texts in the 8 supported languages (DE, EN, ES, FR, JA, PT, TH, ZH).

### Changed

- Reset statistics moved from the popup to the dashboard. After a confirmation, it clears the local cleanup history and the last cleanup date.
- Updates moved from the popup to the dashboard. The popup keeps the gear badge.
- The estimated space to free in the popup excludes excepted sites.
- The browser language is detected automatically. If it is not supported, the extension uses English. A saved language choice takes priority.
- New permissions in `manifest.json`: `alarms` and `notifications`.
- Dashboard switches use the Deepin 25 toggle style from Munita.
- Dashboard layout: two independent card columns without empty gaps, Schedule and Period side by side, and a wider language selector with no cut text.
- Code cleanup: one shared size formatter for the popup and the dashboard, the same `7d` period value everywhere, and no unused translation keys or CSS rules.
- Version 1.1.0 in the manifest, the popup, the dashboard and the Lumina entry of `updates.xml`.

### Fixed

- Cleanup result messages use the plural for zero items ("0 cookies removed", "0 history entries removed").

## 1.0.1 — Changes since version 1.0.0

### Added

- Update detection from GitHub Releases in the Settings menu: shows the current version, the update status and the date of the last check.
- Warning when a new version is available: status message in Settings, blue badge on the settings button and tooltip.
- **Download vX.Y.Z** button opens the release page so the user chooses whether to download the new version. **Later** hides the badge.
- **Check now** button and **Releases on GitHub** link (`https://github.com/coatimundiapps/Lumina-for-web/releases`).
- Update manifest URL in `manifest.json`: `https://coatimundi.b-cdn.net/Extentions/updates.xml`.
- Translations for all new update texts in the 8 supported languages (DE, EN, ES, FR, JA, PT, TH, ZH).

### Changed

- The update check runs when the popup opens, at most once every 24 hours. **Check now** starts a check immediately.
- If the GitHub API is unavailable, the check falls back to the `releases/latest` page.
- Version 1.0.1 in the manifest, the popup and the Lumina entry of `updates.xml`.

### Fixed

- German confirmation text uses the correct case: "den gesamten Verlauf" and "den gewählten Zeitraum".
- French extension description uses correct possessives: "votre cache, vos cookies, votre historique…".
