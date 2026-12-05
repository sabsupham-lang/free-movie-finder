# Tally

Private time clock and paycheck tracker for one person, built as an installable iPhone web app.

- No account and no server: shifts and settings live in the phone's local storage, so nothing personal is sent anywhere (the page's Content-Security-Policy blocks outside connections).
- Clock in/out with breaks, live earnings, overtime (1.5× after 40 h, Monday–Sunday weeks), pay periods and payday projections, analytics, shift editing, logging real paychecks.
- Backup / restore (JSON) and CSV export from Settings. Keep a backup in Files or iCloud Drive.
- Works offline after the first visit (`sw.js`).

Static files only: `index.html`, `sw.js`, `manifest.webmanifest`, icons. Deploy by serving the folder.
