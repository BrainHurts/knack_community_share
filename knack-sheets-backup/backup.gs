/**
 * Knack -> Google Sheets backup script.
 *
 * SETUP
 * 1. Paste this into a new Apps Script project.
 * 2. Services (+) → enable Drive API.
 * 3. Project Settings → Script Properties — set:
 *      KNACK_APP_ID
 *      KNACK_API_KEY
 *      BACKUP_SHARED_DRIVE_ID   ← Shared Drive ID, or a folder ID inside one
 *                                 (from the Drive URL: /drive/folders/THIS_ID)
 *                                 You need write access. Personal My Drive
 *                                 folders are not supported as-is.
 *      KNACK_OBJECTS            ← JSON array of tables to export. Example:
 *                                 [
 *                                   {"tabName": "users", "objectName": "object_1"},
 *                                   {"tabName": "inventory", "objectName": "object_2"},
 *                                   {"tabName": "customers", "objectName": "object_3"}
 *                                 ]
 *                                 tabName    = Google Sheet tab name
 *                                 objectName = Knack object key (object_XX)
 * 4. Run runKnackBackup() once and approve permissions.
 * 5. Optional: schedule — left sidebar Triggers (clock icon) → + Add Trigger
 *    → choose runKnackBackup → Time-driven → set your schedule.
 *
 * Optional Script Properties (defaults live in getConfig_):
 *   BACKUP_TIMEZONE          (default: America/Chicago)
 *   BACKUP_MAX_RETRIES       (default: 7)
 *   BACKUP_INITIAL_DELAY_MS  (default: 5000)
 *   BACKUP_PAGE_SIZE         (default: 1000)
 *   BACKUP_CHUNK_ROWS        (default: 2000)
 *
 * Keep credentials and KNACK_OBJECTS in Script Properties only — do not
 * hardcode them in this file.
 */

function runKnackBackup() {
  const startedAt = Date.now();
  const cfg = getConfig_();

  const stamp = Utilities.formatDate(new Date(), cfg.timezone, 'yyyy-MM-dd');
  let spreadsheet = createSpreadsheetInSharedDrive_(`knack_backup_${stamp}`, cfg.sharedDriveId);
  const spreadsheetId = spreadsheet.getId();

  // The new Spreadsheet comes with one default "Sheet1" tab — reuse it for the
  // first export, then get-or-create additional sheets for the rest.
  let firstSheet = true;

  cfg.knackObjects.forEach((obj) => {
    const records = fetchAllRecords_(cfg, obj.objectName);

    // Re-open by ID between objects so a stale Spreadsheet handle after a
    // heavy write is less likely to time out on the next structural change.
    spreadsheet = SpreadsheetApp.openById(spreadsheetId);

    let sheet;
    if (firstSheet) {
      // Rename the default sheet instead of deleting + recreating it.
      // setName is idempotent on the same sheet, so retries are safe.
      sheet = spreadsheet.getSheets()[0];
      renameSheet_(sheet, obj.tabName, cfg);
      firstSheet = false;
    } else {
      sheet = getOrCreateSheet_(spreadsheetId, obj.tabName, cfg);
    }

    writeRecordsToSheet_(sheet, records, cfg);
    Logger.log('%s exported %s rows to tab "%s"', obj.objectName, records.length, obj.tabName);
  });

  Logger.log('Backup file: %s', spreadsheet.getUrl());
  Logger.log('Completed in %s seconds', ((Date.now() - startedAt) / 1000).toFixed(2));
}

// ─── Configuration ────────────────────────────────────────────────────────────

/**
 * Reads all Script Properties in one call and returns a single config object.
 * Throws before any Drive file is created if a required property is missing.
 * The returned object doubles as the retry/paging options passed to helpers.
 */
function getConfig_() {
  const p = PropertiesService.getScriptProperties().getProperties();

  const required = (name) => {
    if (!p[name]) throw new Error(`Missing required Script Property: ${name}`);
    return p[name];
  };
  const int = (name, dflt) => {
    const n = parseInt(p[name], 10);
    return Number.isFinite(n) && n > 0 ? n : dflt;
  };

  return {
    appId: required('KNACK_APP_ID'),
    apiKey: required('KNACK_API_KEY'),
    sharedDriveId: required('BACKUP_SHARED_DRIVE_ID'),
    knackObjects: parseKnackObjects_(required('KNACK_OBJECTS')),
    timezone: p.BACKUP_TIMEZONE || 'America/Chicago',
    maxRetries: int('BACKUP_MAX_RETRIES', 7),
    initialDelayMs: int('BACKUP_INITIAL_DELAY_MS', 5000),
    pageSize: int('BACKUP_PAGE_SIZE', 1000),
    chunkRows: int('BACKUP_CHUNK_ROWS', 2000),
  };
}

/**
 * Parses and validates the KNACK_OBJECTS property.
 * Expected: a JSON array of { tabName, objectName }.
 */
function parseKnackObjects_(raw) {
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (e) {
    throw new Error(`KNACK_OBJECTS must be valid JSON: ${e.message || e}`);
  }
  if (!Array.isArray(parsed) || parsed.length === 0) {
    throw new Error('KNACK_OBJECTS must be a non-empty JSON array');
  }
  parsed.forEach((item, i) => {
    if (!item || typeof item.tabName !== 'string' || typeof item.objectName !== 'string') {
      throw new Error(
        `KNACK_OBJECTS[${i}] must look like {"tabName":"Tab Name","objectName":"object_XX"}`,
      );
    }
  });
  return parsed;
}

// ─── Spreadsheet helpers ──────────────────────────────────────────────────────

/**
 * Creates a new Google Spreadsheet inside a Shared Drive using the Drive REST
 * API. Apps Script's SpreadsheetApp.create() does not support Shared Drives,
 * so we use Drive.Files.create with supportsAllDrives.
 *
 * Requires the Drive API advanced service (Services (+) → Drive API).
 */
function createSpreadsheetInSharedDrive_(fileName, sharedDriveId) {
  const fileMetadata = Drive.Files.create(
    {
      name: fileName,
      mimeType: 'application/vnd.google-apps.spreadsheet',
      parents: [sharedDriveId],
    },
    null, // no media upload
    {
      supportsAllDrives: true,
      fields: 'id',
    },
  );

  return SpreadsheetApp.openById(fileMetadata.id);
}

/**
 * Idempotently acquires a sheet by name.
 *
 * The whole lookup-then-insert runs inside runWithRetries_, so a transient
 * failure that throws *after* the insert already succeeded server-side does
 * not cause a "sheet already exists" crash on retry: the retry simply finds
 * the existing tab and returns it. Each attempt re-opens the workbook by ID
 * so a timed-out client handle does not poison every subsequent retry.
 */
function getOrCreateSheet_(spreadsheetId, name, cfg) {
  // Commit any pending writes from the previous export before mutating the
  // workbook structure — reduces "Service Spreadsheets timed out" contention.
  // flush() itself can time out, so it also runs inside runWithRetries_.
  flushWithRetries_(cfg);

  return runWithRetries_(
    () => {
      const spreadsheet = SpreadsheetApp.openById(spreadsheetId);
      const existing = spreadsheet.getSheetByName(name);
      return existing || spreadsheet.insertSheet(name);
    },
    cfg,
    `getOrCreateSheet ${name}`,
  );
}

/**
 * SpreadsheetApp.flush() with the same retry policy as other sheet mutations.
 * Unwrapped flush was the failure point for Shared Drive timeout errors.
 */
function flushWithRetries_(cfg) {
  runWithRetries_(() => SpreadsheetApp.flush(), cfg, 'SpreadsheetApp.flush');
}

/**
 * Renames a sheet, retry-safe. setName to a name the sheet already has is a
 * no-op, so re-attempts after a transient failure don't throw.
 */
function renameSheet_(sheet, name, cfg) {
  runWithRetries_(() => sheet.setName(name), cfg, `setName ${name}`);
}

/**
 * Writes records to an existing sheet (headers on row 1, data from row 2).
 * Clears the sheet first so a re-acquired tab never carries stale data.
 */
function writeRecordsToSheet_(sheet, records, cfg) {
  runWithRetries_(() => sheet.clear(), cfg, `clear ${sheet.getName()}`);

  if (records.length === 0) {
    Logger.log('No rows returned for tab "%s"', sheet.getName());
    return;
  }

  const headers = getHeaderRow_(records);
  const rows = records.map((record) => headers.map((header) => formatCellValue_(record[header])));

  runWithRetries_(
    () => sheet.getRange(1, 1, 1, headers.length).setValues([headers]),
    cfg,
    'setValues header',
  );

  const chunk = Math.max(1, cfg.chunkRows);
  for (let start = 0; start < rows.length; start += chunk) {
    const slice = rows.slice(start, start + chunk);
    runWithRetries_(
      () => sheet.getRange(2 + start, 1, slice.length, headers.length).setValues(slice),
      cfg,
      `setValues rows ${start + 1}-${start + slice.length}`,
    );
    flushWithRetries_(cfg);
  }

  // Cosmetic only — never let a slow autoresize fail an otherwise-good backup.
  try {
    runWithRetries_(() => sheet.autoResizeColumns(1, headers.length), cfg, 'autoResizeColumns');
  } catch (e) {
    Logger.log('autoResizeColumns skipped for "%s": %s', sheet.getName(), e.message || e);
  }
}

// ─── Knack API helpers ────────────────────────────────────────────────────────

function fetchAllRecords_(cfg, objectName) {
  const allRecords = [];
  let page = 1;
  let totalPages = 1;

  while (page <= totalPages) {
    const url = `https://api.knack.com/v1/objects/${objectName}/records?page=${page}&rows_per_page=${cfg.pageSize}`;
    const payload = fetchWithRetry_(url, cfg);

    if (!payload || !Array.isArray(payload.records)) {
      throw new Error(`Unexpected response format while pulling ${objectName}, page ${page}`);
    }

    allRecords.push(...payload.records);
    totalPages = Number(payload.total_pages || 1);
    page += 1;
  }

  return allRecords;
}

function fetchWithRetry_(url, cfg) {
  let delayMs = cfg.initialDelayMs;

  for (let attempt = 1; attempt <= cfg.maxRetries; attempt += 1) {
    let response;
    try {
      response = UrlFetchApp.fetch(url, {
        method: 'get',
        muteHttpExceptions: true,
        headers: {
          'X-Knack-Application-Id': cfg.appId,
          'X-Knack-REST-API-Key': cfg.apiKey,
        },
      });
    } catch (e) {
      if (attempt < cfg.maxRetries && isRetryableFetchException_(e)) {
        Logger.log('UrlFetch error on attempt %s/%s: %s. Retrying in %s ms...', attempt, cfg.maxRetries, e.message || e, delayMs);
        Utilities.sleep(delayMs);
        delayMs *= 2;
        continue;
      }
      throw e;
    }

    const status = response.getResponseCode();

    if (status >= 200 && status < 300) {
      try {
        return JSON.parse(response.getContentText());
      } catch (parseErr) {
        if (attempt < cfg.maxRetries) {
          Logger.log('JSON parse failed on attempt %s/%s: %s. Retrying in %s ms...', attempt, cfg.maxRetries, parseErr.message || parseErr, delayMs);
          Utilities.sleep(delayMs);
          delayMs *= 2;
          continue;
        }
        throw parseErr;
      }
    }

    if (attempt < cfg.maxRetries && isTransientHttpStatus_(status)) {
      Logger.log('HTTP %s on attempt %s/%s. Retrying in %s ms...', status, attempt, cfg.maxRetries, delayMs);
      Utilities.sleep(delayMs);
      delayMs *= 2;
      continue;
    }

    throw new Error(`Knack API request failed with status ${status}: ${response.getContentText()}`);
  }

  throw new Error('Knack API request failed after retries');
}

// ─── Retry / error helpers ────────────────────────────────────────────────────

function runWithRetries_(fn, cfg, label) {
  let delayMs = cfg.initialDelayMs;
  for (let attempt = 1; attempt <= cfg.maxRetries; attempt += 1) {
    try {
      return fn();
    } catch (e) {
      if (attempt < cfg.maxRetries && isRetryableSpreadsheetException_(e)) {
        Logger.log('%s failed on attempt %s/%s: %s. Retrying in %s ms...', label, attempt, cfg.maxRetries, e.message || e, delayMs);
        Utilities.sleep(delayMs);
        delayMs *= 2;
        continue;
      }
      throw e;
    }
  }
  throw new Error(`${label} failed after retries`);
}

function isTransientHttpStatus_(status) {
  return status === 408 || status === 429 || status === 500 || status === 502 || status === 503 || status === 504;
}

function isRetryableFetchException_(e) {
  const msg = String(e && e.message ? e.message : e);
  return /timeout|timed out|connection|lost connection|unavailable|dns|ssl|host|network|Address unavailable|Service error|please try again/i.test(msg);
}

function isRetryableSpreadsheetException_(e) {
  const msg = String(e && e.message ? e.message : e);
  return /timeout|timed out|connection|lost connection|server|unavailable|Service Spreadsheets|try again|Internal error|Temporary failure/i.test(msg);
}

// ─── Utility helpers ──────────────────────────────────────────────────────────

function getHeaderRow_(records) {
  const keys = new Set();
  records.forEach((record) => Object.keys(record).forEach((key) => keys.add(key)));
  return Array.from(keys);
}

function formatCellValue_(value) {
  if (value === null || value === undefined) return '';
  if (typeof value === 'object') return JSON.stringify(value);
  return value;
}