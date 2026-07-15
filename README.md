# Knack Community Share

Community scripts for Knack builders — starting with a reliable **Knack → Google Sheets** backup that lands dated workbooks in a Shared Drive.

---

## What’s included

| File | Purpose |
|------|---------|
| [`backup.gs`](./backup.gs) | Apps Script that exports selected Knack objects into a new Google Spreadsheet each run |

Each run creates a file named `knack_backup_YYYY-MM-DD` with one sheet tab per configured object, headers on row 1, and all records from the Knack REST API.

---

## Prerequisites

Before you start, make sure you have:

1. **A Knack app** with Builder access (for App ID + API key)
2. **A Google account** that can use [Google Apps Script](https://script.google.com)
3. **A Shared Drive** you can write to (personal My Drive folders are not supported)
4. The **object keys** you want to export (e.g. `object_1`, `object_2`)

> Tip: In Knack Builder, open an object’s settings — the key looks like `object_XX`.

---

## Quick start

### 1. Create an Apps Script project

1. Go to [script.google.com](https://script.google.com) → **New project**
2. Delete the stub `Code.gs` content
3. Paste the full contents of [`backup.gs`](./backup.gs)
4. Rename the project (e.g. `Knack Backup`)

### 2. Enable the Drive API

1. In the left sidebar, open **Services** (`+`)
2. Find **Drive API** → **Add**

The script creates spreadsheets **inside a Shared Drive** via the Drive advanced service. `SpreadsheetApp.create()` cannot do that on its own.

### 3. Set Script Properties

Open **Project Settings** (gear icon) → **Script Properties** → **Add script property**.

#### Required

| Property | Description |
|----------|-------------|
| `KNACK_APP_ID` | Your Knack Application ID |
| `KNACK_API_KEY` | Your Knack REST API key |
| `BACKUP_SHARED_DRIVE_ID` | Shared Drive ID, or a **folder ID inside a Shared Drive**. From the URL: `https://drive.google.com/drive/folders/`**`THIS_ID`**. You need write access. |
| `KNACK_OBJECTS` | JSON array mapping Knack objects → sheet tab names (see below) |

**Example `KNACK_OBJECTS` value:**

```json
[
  {"tabName": "users", "objectName": "object_1"},
  {"tabName": "inventory", "objectName": "object_2"},
  {"tabName": "customers", "objectName": "object_3"}
]
```

| Field | Meaning |
|-------|---------|
| `tabName` | Tab name in the Google Spreadsheet |
| `objectName` | Knack object key (`object_XX`) |

#### Optional (with defaults)

| Property | Default | Notes |
|----------|---------|--------|
| `BACKUP_TIMEZONE` | `America/Chicago` | Used in the backup filename date stamp |
| `BACKUP_MAX_RETRIES` | `7` | Retries for Knack API + Sheets timeouts |
| `BACKUP_INITIAL_DELAY_MS` | `5000` | First backoff delay (ms); doubles each retry |
| `BACKUP_PAGE_SIZE` | `1000` | Knack records per API page |
| `BACKUP_CHUNK_ROWS` | `2000` | Rows written per Sheets `setValues` batch |

> Keep credentials and `KNACK_OBJECTS` in **Script Properties only**. Do not hardcode them in the `.gs` file.

### 4. Run once and approve permissions

1. Select `runKnackBackup` in the function dropdown
2. Click **Run**
3. Approve the OAuth prompts when asked

On success, **View → Logs** (or Executions) will show something like:

```text
object_1 exported 142 rows to tab "users"
Backup file: https://docs.google.com/spreadsheets/d/...
Completed in 12.34 seconds
```

### 5. (Optional) Schedule automatic backups

1. Left sidebar → **Triggers** (clock icon)
2. **+ Add Trigger**
3. Choose:
   - Function: `runKnackBackup`
   - Event source: **Time-driven**
   - Type / interval: daily, hourly, etc. — whatever fits your needs
4. Save

---

## How it works

```text
┌─────────────┐     REST API      ┌──────────────────┐
│  Knack app  │ ───────────────▶  │  Apps Script     │
│  object_XX  │   paginated       │  runKnackBackup  │
└─────────────┘                   └────────┬─────────┘
                                           │
                                           ▼
                                  ┌──────────────────┐
                                  │  Shared Drive    │
                                  │  knack_backup_…  │
                                  │  (one tab / obj) │
                                  └──────────────────┘
```

- Fetches **all pages** for each configured Knack object
- Creates a **new dated spreadsheet** in your Shared Drive
- Reuses the default tab for the first object, then creates tabs for the rest
- Writes headers + rows in **chunks**, with **retries / backoff** for transient Sheets and API errors
- Serializes object/array cell values as JSON strings

---

## Finding your IDs

<details>
<summary><strong>Knack App ID &amp; API key</strong></summary>

<br>

In Knack Builder: **Settings → API &amp; Code** (wording may vary slightly by plan). Copy the Application ID and REST API key. Treat the API key like a password.

</details>

<details>
<summary><strong>Shared Drive / folder ID</strong></summary>

<br>

1. Open the Shared Drive (or a folder inside it) in Google Drive  
2. Copy the ID from the URL:

```text
https://drive.google.com/drive/folders/0ABCdefGhIjKlMnOpQrStUvWxYz
                                         └──────────── ID ────────────┘
```

3. Paste that value as `BACKUP_SHARED_DRIVE_ID`  
4. Confirm your Google account can **create files** there

</details>

<details>
<summary><strong>Knack object keys</strong></summary>

<br>

In Builder, open each table/object. The key is typically shown as `object_1`, `object_2`, etc. Those are the `objectName` values in `KNACK_OBJECTS`.

</details>

---

## Troubleshooting

| Symptom | What to check |
|---------|----------------|
| `Missing required Script Property: …` | Add the named property under Project Settings → Script Properties |
| `KNACK_OBJECTS must be valid JSON` | Validate the JSON array; use double quotes; no trailing commas |
| Drive / permission errors | Shared Drive write access? Drive API service enabled? Folder must be in a Shared Drive |
| `Knack API request failed with status 401/403` | Wrong `KNACK_APP_ID` or `KNACK_API_KEY` |
| Spreadsheet timeouts on large exports | Raise `BACKUP_MAX_RETRIES` / `BACKUP_INITIAL_DELAY_MS`; lower `BACKUP_CHUNK_ROWS` if writes are huge |
| Empty tab | Knack returned zero records for that object — check Logs; export still succeeds |

---

## Security notes

- Store secrets only in **Script Properties**, never in source control or the script body  
- Limit who can edit the Apps Script project — editors can read Script Properties  
- Prefer a Knack API key scoped to what you need for backup  
- Share the output Drive folder carefully; backups can contain PII

---

## Contributing

This repo is a **community share** of Knack-related scripts. PRs that add clear setup docs, safer defaults, or new reusable utilities are welcome.

---

## License

Use and adapt freely in your own Knack / Google Workspace workflows. If you share improvements back, the next builder will thank you.
