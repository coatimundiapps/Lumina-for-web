# Lumina for web

> Browser cleaner extension for **Deepin Browser**, **Google Chrome** and other Chromium-based browsers.

Lumina clears cache, cookies, browsing history, downloads, temporary files and inactive tabs. One click, your choice of what to clean. A dashboard adds site exceptions, automatic cleaning, cleanup history and update checks.

![Lumina for web icon](assets/lumina-extension-icon.png)

---

## Table of Contents

- [Features](#features)
- [Screenshots](#screenshots)
- [Installation](#installation)
- [Compatibility](#compatibility)
- [Privacy](#privacy)
- [Report a Bug](#report-a-bug)
- [Contact](#contact)
- [License](#license)

---

## Features

### Clean in one click
Pick what to clean, then click the center button. A confirmation warns you before any deletion.

- Cache, cookies, browsing history and downloads
- Temporary files and form data
- Close inactive tabs, based on the selected period
- Time range: 1h, 24h, 7 days or all
- Remembered choices: options and period come back on the next opening

Cache is always cleared in full: Chrome cannot filter it by date. Cookies are measured; other values are estimated.

### See what is taking up space
The Details view shows the space breakdown and the largest sites. You can delete data for a single site.

- Breakdown: cache, temporary files, history and cookies
- Largest sites, sorted by size
- Per-site deletion
- Excepted sites are marked **Kept** and cannot be deleted

### Dashboard
Open the dashboard with the gear button in the popup. It groups settings on one page.

- **Site exceptions**: Lumina never removes cookies, cache or history for these sites, including subdomains. Automatic cleaning skips them too.
- **Clean when a tab closes**: when the last tab of a site closes, Lumina removes that site's cache, history and cookies.
- **Clean when the browser closes**: runs at the next browser start, since Chrome cannot run at close.
- **Scheduled cleaning**: every day or every week, with the chosen options and period.
- **Cleanup history**: the last 30 cleanups on this device, with date, options and estimated freed space.
- **Notifications**: turn the notification shown after automatic cleaning on or off.
- **Updates**: check GitHub Releases for a new version, with the option to open the release page.
- **Interface**: light or dark theme, 8 languages (DE, EN, ES, FR, JA, PT, TH, ZH), automatic language detection and manual choice.

---

## Screenshots

| Popup | Details |
|-------|---------|
| ![Lumina for web popup](assets/screenshot-lumina-extension-popup.png) | ![Space details](assets/screenshot-lumina-extension-details.png) |

---

## Installation

### From a release

1. Download the latest release from [GitHub Releases](https://github.com/coatimundiapps/Lumina-for-web/releases).
2. Install the extension in your browser.
3. Open the popup, pick what to clean, and click the center button.

### From the source

1. Download the source archive `Lumina-1.1.0-source.zip` from this repository.
2. Extract the archive.
3. Open `chrome://extensions` in Chrome or Deepin Browser.
4. Turn on **Developer mode**.
5. Click **Load unpacked** and select the extracted `Lumina-1.1.0` folder.

---

## Compatibility

- **Deepin Browser**
- **Google Chrome**
- Other Chromium-based browsers (Chromium 110 or newer)

---

## Privacy

Exceptions and cleanup history stay on this device. Lumina has no account and no analytics.

Lumina contacts GitHub to check for releases, and uses the update manifest URL set in `manifest.json`.

---

## Report a Bug

A question, a suggestion or a bug to report?

👉 [Open an issue on GitHub](https://github.com/coatimundiapps/Lumina-for-web/issues)

The source archive includes `CHANGELOG.md`, with the changes in each version.

---

## Contact

- **X (Twitter)**: [@David_zeng_fr](https://x.com/David_zeng_fr)
- **Deepin Forum**: [bbs.deepin.org/user/315753](https://bbs.deepin.org/user/315753)
- **GitHub**: [github.com/coatimundiapps](https://github.com/coatimundiapps)

---

## License

© 2026 CoatiMundi — David Tavares.
