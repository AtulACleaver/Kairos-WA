# Kairos

Kairos quietly watches the WhatsApp DMs you choose and files what matters — meeting requests,
documents, orders, real business questions — into your Notion. Small talk never leaves your PC.

## Download & Quick Start

### 1. Install Kairos

- **macOS (recommended one-line installer):**
  ```sh
  curl -fsSL https://github.com/AtulACleaver/Kairos-WA/releases/latest/download/install.sh | bash
  ```
  *(Uses `curl`, so macOS Gatekeeper does not quarantine the app.)*

- **Windows:**
  Download `Kairos_<version>_x64-setup.exe` from the [Latest Release](https://github.com/AtulACleaver/Kairos-WA/releases/latest) and run the installer.

### 2. First-time setup (inside Kairos)

1. **Connect WhatsApp:** Open the **WhatsApp** tab, scan the QR code from WhatsApp → *Linked Devices*, and choose which DMs Kairos should watch in **Chats**.
2. **Connect Notion:** Open the **Notion** tab and click **Connect with Notion**. Sign in to Notion and select the pages/databases Kairos may access.
3. **Choose where items go:** Either **Map existing databases** (Contacts and Employees are required; Orders, Products, and Invoices are optional) or create a fresh, isolated Kairos test page with all 5 databases ready to go.

Kairos keeps running in the background even when you close the window.

## Editions

| | Windows | macOS |
| --- | --- | --- |
| Package | `Kairos_<ver>_x64-setup.exe` (`npm run dist`) | `Kairos-mac.tar.gz` + `install.sh` (`npm run dist:mac`, app built in CI) |
| Window | Tauri app (system WebView2) + tray | Tauri app + menu bar (falls back to the browser page) |
| Background service | Detached engine started by the app; starts with Windows (Run key) | LaunchAgent `app.kairos.engine`, starts at login |
| Code signing | Not needed | Not needed: `curl -fsSL …/install.sh \| bash` (files fetched by curl are never quarantined) |
| Documents | `Documents\Kairos` | `~/Kairos` (macOS blocks background apps from `~/Documents`) |

Both the Tauri/Rust desktop shell and the Electron shell run the same Node engine and shared UI.
OAuth, database mapping, and invoice review live in that shared layer, so both shells use the same
workflow.

## When things go wrong (and what Kairos does)

| Situation | Behaviour |
| --- | --- |
| Laptop off / asleep / engine crashed | The gap is logged in Activity → *Offline*. On reconnect, each watched chat's recent history is read (Standard engine, ≤ 7 days, one chat at a time) and anything newer than the last seen message is filed. Message ids are persisted, so nothing is filed twice. Baileys: WhatsApp replays missed messages itself. |
| Monitoring paused | Messages are kept aside in `pause-buffer.json`, never filed. On resume a card offers **Sync all / Choose chats / Skip**; late arrivals for a settled pause re-open it. |
| Notion down / offline / rate-limited | The filing goes to `outbox.json` and retries (1 m → 6 h backoff). *Retry now* / *Dismiss* in the UI. Items logged before Notion is connected file themselves once it is. |
| Invoice or quote needs confirmation | Kairos extracts selectable PDF text locally, pauses the filing, and asks you to check the fields in Activity. You can correct them and file, or attach the document without invoice fields. |
| Phone offline ~14 days (WhatsApp unlinks) | QR modal + tray notification; catch-up runs after the re-scan. |
| OpenWA crashes, hangs or outlives the engine | Watchdog restarts it (crash backoff reset after 10 healthy minutes); a leftover one is adopted and supervised. |
| App updated while an old engine runs | `/health` reports the version; the shell stops the old engine and starts the new one. |
| Port 2790 taken by another program | The shell says so instead of loading someone else's page. |
| `config.json` corrupt | Restored from `config.json.bak`; the bad copy is kept as `config.json.corrupt-<time>`. |

Settings → *Copy diagnostics* copies recent logs with secrets and phone numbers removed.

## Releases and updates

`package.json` configures `"kairos": { "releases": "AtulACleaver/Kairos-WA", "notionOAuthBroker": "https://kairos-notion-oauth.oauth-broker.workers.dev" }`. To publish a new release, push a version tag:

```sh
git tag v1.1.0 && git push --tags
```

[`.github/workflows/release.yml`](.github/workflows/release.yml) builds both Windows (`.exe`) and macOS (`Kairos-mac.tar.gz` + `install.sh`) and publishes them to [GitHub Releases](https://github.com/AtulACleaver/Kairos-WA/releases). The app checks for a newer release twice a day and shows a banner; Mac users update by re-running the install command above.

## How it fits together

```
Kairos.exe (Electron) or your browser (Mac)  ← just a view; close it any time
   │  loads and talks to http://127.0.0.1:2790
   ▼
engine/  (detached Node process)             ← keeps running when the window is closed
   ├─ OpenWA  (vendor/openwa, headless WhatsApp Web via whatsapp-web.js, port 2785)
   │     └─ webhooks → engine /hook  (HMAC-signed)
   ├─ Epsilon (llama-server + multilingual-e5-small, port 2791, loads on demand)
   └─ Notion  (OAuth + selected existing databases and mapped properties)
```

| Event in a watched DM | Where it lands |
| --- | --- |
| Meeting request (`kal 4 baje mil sakte hai?`) | To-do on the person's page + *Meeting Request* / *Meeting Date* columns |
| Document (PDF, doc, captioned invoice photo) | `Documents\Kairos\<Contact>\<YYYY-MM>\` on disk + attached to a Notion page; invoice-like PDFs can be reviewed and filed to a mapped Invoices database |
| Order | New row in **Orders**, linked to the contact |
| Catalog product shared | New row in **Products** |
| Business question / payment / complaint | Note on the person's page |
| Greetings, thanks, memes, stickers, voice notes, OTPs | Counted as noise, never stored |

Contacts you tag as **Employee** in *Chats* are filed in **Employees** instead of **Contacts**.

## Connecting Notion

Kairos offers Notion OAuth and an internal integration token fallback. OAuth needs a small HTTPS
broker because Notion's client secret cannot be shipped in a desktop app. The broker only exchanges
the authorization code; WhatsApp monitoring, files, database mapping, and ordinary Notion API
requests stay on the user's computer. It stores no token or workspace data. See
[oauth-broker/README.md](oauth-broker/README.md) to deploy it, then set the broker URL as
`kairos.notionOAuthBroker` in `package.json` for a release or `KAIROS_OAUTH_BROKER_URL` for local
development.

After connecting by either method, choose one of two setup paths: map existing databases, or create
a fresh, isolated Kairos test page with the recommended Contacts, Employees, Products, Orders, and
Invoices databases. The fresh set becomes the active Kairos destination, while your other Notion
databases stay untouched; use **Map existing databases** to switch the app back later.
Mapping requires existing Contacts and Employees destinations; other destinations are optional.
Mapping never changes a schema automatically. If a needed property is missing, use **Add property**
beside that field to explicitly create just that property. Unmapped details stay in the person's
timeline. Invoice PDFs with unclear or missing values pause in Activity for review before filing.

The end-to-end message workflow and data stores are mapped in [docs/workflow.md](docs/workflow.md).

## Sorting and reading messages

1. **Free rules** drop obvious noise (stickers, "ok", emoji, OTPs) and catch clear keywords.
2. **Your corrections** win next: every *Re-file as…* in Activity is remembered (`learned.json`), and the
   same or a near-identical message is sorted your way from then on.
3. **Epsilon** (132 MB embedding model, ~10 ms) matches the rest against [`engine/examples.js`](engine/examples.js).
4. **Details, in plain code** ([`engine/details.js`](engine/details.js)): order items and quantities, the money
   amount (the last money figure: "it should be 7,200"), and the words that say when. A **follow-up** —
   "30 kar do", "cancel that order", "6 nahi 7 baje" — updates the earlier Notion order or meeting instead of
   adding a new one, but only when it both uses change words and names that item; anything less is filed as new.

Measured with `node scripts/eval.js` on [`engine/eval/set.js`](engine/eval/set.js):

| | eval set | held out (written after the rules) |
| --- | --- | --- |
| Sorting, rules + Epsilon | 74% (42 msgs) | |
| Items / amounts / when | 100% / 100% / 88% | 100% / 100% / 100% |
| Follow-up links | 12/12, none to the wrong item | 8/8, none to the wrong item |

Small models were tried for sorting and reading (Nov 2026): Qwen3-1.7B sorted 86% but is 1.1 GB and ~2.5 s a
message; Laya (a 449 MB decision model via llama.cpp `/v1/systemone`) sorted no better than Epsilon zero-shot on
Hinglish and linked "Happy new year!" as an order cancellation. Neither earned its size over Epsilon + rules.
When adding rules, add a fresh held-out batch rather than tuning against the existing one.

## Staying off WhatsApp's radar

* **Read-only, enforced in code** — `engine/openwa.js` refuses every call except session start/stop
  and webhook wiring. Sending, read receipts, typing, presence and reactions throw. (`npm test` checks it.)
* Runs on the user's own PC and IP, one linked device, session persisted (no repeated QR scans).
* Reconnects back off (15 s base, OpenWA) and the OpenWA process restarts with exponential backoff.
* Address book read at most every 10 minutes; profile pictures, statuses and groups are never touched.

## Development

```powershell
npm install
npm run setup     # portable Node 22, pinned OpenWA build, headless Chrome → vendor/
npm start         # Tauri shell in debug mode; runs the engine straight from this folder
npm test
npm run dist      # packs src-tauri/runtime.tar, then the Windows installer (src-tauri/target/release/bundle/nsis)
npm run dist:mac  # dist/Kairos-mac.tar.gz + dist/install.sh (add KAIROS_MAC_APP=<path to Kairos.app> on a Mac)
```

On macOS, `npm start` runs the Tauri debug shell with the engine and UI from this checkout. It
temporarily unloads the installed LaunchAgent to avoid a port conflict; opening the installed
Kairos app later bootstraps that service again. The release app continues to use the installed
runtime.

Engine-only testing without touching your real data: `KAIROS_DATA=<tmp dir> vendor/node/node.exe engine/index.js`.

Data lives in `%APPDATA%\Kairos` (Mac: `~/Library/Application Support/Kairos`) (config, OpenWA session, Epsilon model, logs,
activity, outbox, pause buffer), documents in `Documents\Kairos` (Mac: `~/Kairos`). The unpacked runtime lives in `%LOCALAPPDATA%\Kairos\runtime\<version>`.
Logs: `logs\engine.log` and `logs\openwa.log`.

## Notes

* **Fonts** — Qurova is the *demo* version: personal use only, and it ships placeholder digits, so
  digits fall back to Outfit (SIL OFL). Buy the Qurova licence before selling Kairos.
* OpenWA is pinned to commit `fd8c6e3`, with `better-sqlite3` pinned to 13.0.2 (13.0.3 was
  published without its prebuilt binaries). See `scripts/setup.js`.
* Notion uploads: free workspaces cap files at 5 MB; larger files stay on disk and the Notion page
  shows where.
